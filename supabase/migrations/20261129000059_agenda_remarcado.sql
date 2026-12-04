-- Agenda do dia: status "Remarcado" (homologação, 29/11/2026).
--
-- A Recepção precisa ver, na lista do dia, quem remarcou — sem perder o
-- agendamento original de vista. Remarcar não move o agendamento: cria
-- outro na nova data e o original fica como "Remarcado", apontando para o
-- novo (remarcado_para).
--
--   1. status aceita 'Remarcado' (final, como Cancelado e Faltou).
--   2. Transições (validar_agendamento, migração 47), com duas mudanças:
--        Agendado | Confirmado | Aguardando → Remarcado (só pela função
--        abaixo, que preenche remarcado_para);
--        Agendado → Faltou (paciente que não confirmou e não veio).
--   3. remarcar_agendamento(id, versão, data, hora, profissional, operação):
--      cria o novo agendamento com o mesmo paciente, procedimento,
--      convênio, duração e observações, e marca o original. Idempotente
--      pelo operacao_id; versão desatualizada → P4090. SECURITY INVOKER:
--      vale a RLS da agenda (Financeiro não remarca).
--   4. receber_atendimento recusa agendamento remarcado (recebe-se no novo).
--
-- O status "Atrasado" da tela não é gravado: é Agendado/Confirmado com o
-- horário já passado, calculado no app.
BEGIN;

ALTER TABLE public.agendamentos
  ADD COLUMN IF NOT EXISTS remarcado_para UUID REFERENCES public.agendamentos(id) ON DELETE SET NULL;

ALTER TABLE public.agendamentos DROP CONSTRAINT IF EXISTS agendamentos_status_check;
ALTER TABLE public.agendamentos ADD CONSTRAINT agendamentos_status_check
  CHECK (status IN ('Agendado', 'Confirmado', 'Aguardando', 'Em atendimento', 'Realizado', 'Cancelado', 'Faltou', 'Remarcado'));

CREATE OR REPLACE FUNCTION public.validar_agendamento()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'Agendado' THEN
      RAISE EXCEPTION 'Agendamento novo começa como Agendado.' USING ERRCODE = '22023';
    END IF;
    IF NEW.remarcado_para IS NOT NULL THEN
      RAISE EXCEPTION 'Agendamento novo não pode nascer remarcado.' USING ERRCODE = '22023';
    END IF;
    NEW.versao := 1;
    RETURN NEW;
  END IF;
  IF NEW.operacao_id IS DISTINCT FROM OLD.operacao_id THEN
    RAISE EXCEPTION 'O identificador da operação não pode ser alterado.' USING ERRCODE = '22023';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'Agendado'       AND NEW.status IN ('Confirmado', 'Aguardando', 'Cancelado', 'Faltou', 'Remarcado'))
    OR (OLD.status = 'Confirmado'     AND NEW.status IN ('Aguardando', 'Cancelado', 'Faltou', 'Remarcado'))
    OR (OLD.status = 'Aguardando'     AND NEW.status IN ('Em atendimento', 'Cancelado', 'Faltou', 'Remarcado'))
    OR (OLD.status = 'Em atendimento' AND NEW.status IN ('Realizado', 'Cancelado'))
  ) THEN
    RAISE EXCEPTION 'Mudança de status não permitida: % → %.', OLD.status, NEW.status USING ERRCODE = '22023';
  END IF;
  -- remarcado_para só junto com a passagem a Remarcado (pela função).
  IF (NEW.status = 'Remarcado') IS DISTINCT FROM (NEW.remarcado_para IS NOT NULL)
     OR (OLD.remarcado_para IS NOT NULL AND NEW.remarcado_para IS DISTINCT FROM OLD.remarcado_para) THEN
    RAISE EXCEPTION 'Para remarcar, use Remarcar na agenda.' USING ERRCODE = '22023';
  END IF;
  IF OLD.status IN ('Realizado', 'Cancelado', 'Faltou', 'Remarcado') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Agendamento % não pode mais ser alterado.', lower(OLD.status) USING ERRCODE = '22023';
  END IF;
  IF NEW IS DISTINCT FROM OLD THEN
    NEW.versao := OLD.versao + 1;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.remarcar_agendamento(
  p_agendamento_id UUID, p_versao INTEGER, p_data DATE, p_hora TEXT, p_medico_id UUID, p_operacao_id UUID
)
RETURNS public.agendamentos
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  antigo public.agendamentos%ROWTYPE;
  novo public.agendamentos%ROWTYPE;
BEGIN
  IF p_operacao_id IS NULL OR p_data IS NULL OR p_hora !~ '^([01][0-9]|2[0-3]):[0-5][0-9]' THEN
    RAISE EXCEPTION 'Informe a nova data e o horário.' USING ERRCODE = '22023';
  END IF;
  -- Repetição da mesma remarcação (resposta perdida): devolve a já feita.
  SELECT * INTO novo FROM public.agendamentos WHERE operacao_id = p_operacao_id;
  IF FOUND THEN
    RETURN novo;
  END IF;
  SELECT * INTO antigo FROM public.agendamentos WHERE id = p_agendamento_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agendamento não encontrado.' USING ERRCODE = '22023';
  END IF;
  IF antigo.versao IS DISTINCT FROM p_versao THEN
    RAISE EXCEPTION 'Este agendamento foi alterado por outra pessoa. A agenda foi recarregada; confira e tente de novo.' USING ERRCODE = 'P4090';
  END IF;
  IF antigo.status NOT IN ('Agendado', 'Confirmado', 'Aguardando') THEN
    RAISE EXCEPTION 'Agendamento % não pode ser remarcado.', lower(antigo.status) USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, duracao_min, observacoes,
                                   procedimento_id, convenio_id, created_by, operacao_id)
  VALUES (antigo.paciente_id, p_medico_id, p_data, left(p_hora, 5), antigo.duracao_min, antigo.observacoes,
          antigo.procedimento_id, antigo.convenio_id, auth.uid(), p_operacao_id)
  RETURNING * INTO novo;

  UPDATE public.agendamentos SET status = 'Remarcado', remarcado_para = novo.id WHERE id = antigo.id;
  RETURN novo;
END;
$$;
REVOKE ALL ON FUNCTION public.remarcar_agendamento(UUID, INTEGER, DATE, TEXT, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remarcar_agendamento(UUID, INTEGER, DATE, TEXT, UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.receber_atendimento(
  p_agendamento_id UUID, p_desconto NUMERIC, p_forma_pagamento TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ag public.agendamentos%ROWTYPE;
  proc public.procedimentos%ROWTYPE;
  cob public.cobrancas%ROWTYPE;
  v_valor NUMERIC;
  v_desconto NUMERIC := round(COALESCE(p_desconto, 0), 2);
BEGIN
  IF NOT (COALESCE(public.current_user_ativo(), false)
          AND COALESCE(public.current_user_funcao() IN ('Recepcionista', 'Financeiro', 'Administrador'), false)) THEN
    RAISE EXCEPTION 'Somente Recepção, Financeiro ou Administrador recebe pagamentos.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ag FROM public.agendamentos WHERE id = p_agendamento_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agendamento não encontrado.' USING ERRCODE = '22023';
  END IF;
  IF ag.status IN ('Cancelado', 'Faltou', 'Remarcado') THEN
    RAISE EXCEPTION 'Agendamento % não pode ser cobrado.', lower(ag.status) USING ERRCODE = '22023';
  END IF;
  IF NOT privado.cobranca_particular(ag.convenio_id) THEN
    RAISE EXCEPTION 'Atendimento de convênio: quem paga é a operadora, não a Recepção.' USING ERRCODE = '22023';
  END IF;
  IF ag.procedimento_id IS NULL THEN
    RAISE EXCEPTION 'Defina o procedimento antes de receber.' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO proc FROM public.procedimentos WHERE id = ag.procedimento_id;
  v_valor := privado.valor_procedimento(ag.convenio_id, ag.procedimento_id);
  IF v_valor IS NULL OR v_valor <= 0 THEN
    RAISE EXCEPTION 'O procedimento não tem valor particular na tabela.' USING ERRCODE = '22023';
  END IF;
  IF v_desconto < 0 OR v_desconto > v_valor THEN
    RAISE EXCEPTION 'Desconto entre R$ 0,00 e o valor do procedimento.' USING ERRCODE = '22023';
  END IF;
  IF p_forma_pagamento IS NULL OR p_forma_pagamento NOT IN ('Dinheiro', 'Cartão de Débito', 'Cartão de Crédito', 'PIX', 'Boleto') THEN
    RAISE EXCEPTION 'Escolha a forma de pagamento.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO cob FROM public.cobrancas WHERE agendamento_id = ag.id FOR UPDATE;
  IF FOUND THEN
    IF cob.status <> 'Pendente' THEN
      RAISE EXCEPTION 'Este atendimento já está %.', lower(cob.status) USING ERRCODE = '22023';
    END IF;
    UPDATE public.cobrancas
       SET procedimento_id = ag.procedimento_id, convenio_id = ag.convenio_id, medico_id = ag.medico_id,
           descricao = proc.nome, valor = v_valor, desconto = v_desconto
     WHERE id = cob.id;
  ELSE
    INSERT INTO public.cobrancas (paciente_id, agendamento_id, procedimento_id, medico_id, convenio_id,
                                  descricao, valor, desconto, data_cobranca, created_by)
    VALUES (ag.paciente_id, ag.id, ag.procedimento_id, ag.medico_id, ag.convenio_id,
            proc.nome, v_valor, v_desconto, ag.data, auth.uid())
    RETURNING * INTO cob;
  END IF;
  UPDATE public.cobrancas SET status = 'Pago', forma_pagamento = p_forma_pagamento
   WHERE id = cob.id RETURNING * INTO cob;

  RETURN jsonb_build_object('cobranca_id', cob.id, 'valor', cob.valor, 'desconto', cob.desconto,
                            'valor_pago', cob.valor - cob.desconto, 'forma_pagamento', cob.forma_pagamento);
END;
$$;
REVOKE ALL ON FUNCTION public.receber_atendimento(UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receber_atendimento(UUID, NUMERIC, TEXT) TO authenticated;

COMMIT;
