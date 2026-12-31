-- Pagamento em mais de uma forma (homologação, 30/11/2026).
--
-- O paciente particular pode pagar parte em uma forma e parte em outra
-- (cartão e PIX, dinheiro e PIX...). A Recepção marca as partes na hora
-- de receber; elas precisam somar o valor a pagar (tabela − desconto).
--
--   1. cobranca_pagamentos: as partes (forma e valor) de cada cobrança
--      paga pela Recepção. Leitura para quem vê a cobrança; gravação só
--      pela função de receber.
--   2. cobrancas.forma_pagamento aceita "Mais de uma forma", e
--      cobrancas.pagamento_detalhe guarda o texto ("PIX R$ 100,00 +
--      Dinheiro R$ 80,00") para as telas do Financeiro.
--   3. receber_atendimento(agendamento, desconto, pagamentos JSONB). A
--      versão antiga, com uma forma só, continua e passa a chamar esta.
--   4. Desfazer o pagamento (Pago → Pendente) apaga as partes.
--   5. pagamentos_do_dia devolve também o detalhe.
BEGIN;

-- 1. Partes do pagamento ---------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cobranca_pagamentos (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cobranca_id     UUID NOT NULL REFERENCES public.cobrancas(id) ON DELETE CASCADE,
  forma_pagamento TEXT NOT NULL CHECK (forma_pagamento IN ('Dinheiro', 'Cartão de Débito', 'Cartão de Crédito', 'PIX', 'Boleto')),
  valor           NUMERIC(10,2) NOT NULL CHECK (valor >= 0),
  created_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (cobranca_id, forma_pagamento)
);
CREATE INDEX IF NOT EXISTS idx_cobranca_pagamentos_cobranca ON public.cobranca_pagamentos (cobranca_id);
ALTER TABLE public.cobranca_pagamentos ENABLE ROW LEVEL SECURITY;
-- Vê as partes quem vê a cobrança (a política de cobrancas vale aqui dentro).
DROP POLICY IF EXISTS "ver partes do pagamento" ON public.cobranca_pagamentos;
CREATE POLICY "ver partes do pagamento" ON public.cobranca_pagamentos
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.cobrancas c WHERE c.id = cobranca_id));
REVOKE ALL ON public.cobranca_pagamentos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cobranca_pagamentos TO authenticated;

-- 2. Forma "Mais de uma forma" e o detalhe ------------------------------------
ALTER TABLE public.cobrancas DROP CONSTRAINT IF EXISTS cobrancas_forma_pagamento_check;
ALTER TABLE public.cobrancas ADD CONSTRAINT cobrancas_forma_pagamento_check
  CHECK (forma_pagamento IN ('Dinheiro', 'Cartão de Débito', 'Cartão de Crédito', 'PIX', 'Boleto', 'Convênio', 'Mais de uma forma'));
ALTER TABLE public.cobrancas ADD COLUMN IF NOT EXISTS pagamento_detalhe TEXT;

-- 3. Receber com uma ou mais formas -------------------------------------------
CREATE OR REPLACE FUNCTION public.receber_atendimento(
  p_agendamento_id UUID, p_desconto NUMERIC, p_pagamentos JSONB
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
  v_pago NUMERIC;
  v_partes JSONB := '[]'::jsonb;
  v_soma NUMERIC := 0;
  v_forma TEXT;
  v_parte_valor NUMERIC;
  v_detalhe TEXT;
  item JSONB;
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
  v_pago := v_valor - v_desconto;

  -- Partes do pagamento: [{forma, valor}], de 1 a 4, formas diferentes,
  -- somando exatamente o valor a pagar. Uma parte só pode vir sem valor
  -- (é o total).
  IF p_pagamentos IS NULL OR jsonb_typeof(p_pagamentos) <> 'array' OR jsonb_array_length(p_pagamentos) = 0 THEN
    RAISE EXCEPTION 'Escolha a forma de pagamento.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_pagamentos) > 4 THEN
    RAISE EXCEPTION 'No máximo 4 formas de pagamento.' USING ERRCODE = '22023';
  END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(p_pagamentos) LOOP
    v_forma := item->>'forma';
    IF v_forma IS NULL OR v_forma NOT IN ('Dinheiro', 'Cartão de Débito', 'Cartão de Crédito', 'PIX', 'Boleto') THEN
      RAISE EXCEPTION 'Escolha a forma de pagamento.' USING ERRCODE = '22023';
    END IF;
    IF v_partes @> jsonb_build_array(jsonb_build_object('forma', v_forma)) THEN
      RAISE EXCEPTION 'A forma % aparece duas vezes: junte os valores.', v_forma USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(p_pagamentos) = 1 AND (item->'valor' IS NULL OR item->'valor' = 'null'::jsonb) THEN
      v_parte_valor := v_pago;
    ELSE
      BEGIN
        v_parte_valor := round((item->>'valor')::numeric, 2);
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Valor inválido em %.', v_forma USING ERRCODE = '22023';
      END;
    END IF;
    IF v_parte_valor IS NULL OR v_parte_valor < 0 OR (v_parte_valor = 0 AND v_pago > 0) THEN
      RAISE EXCEPTION 'Informe o valor pago em %.', v_forma USING ERRCODE = '22023';
    END IF;
    v_partes := v_partes || jsonb_build_array(jsonb_build_object('forma', v_forma, 'valor', v_parte_valor));
    v_soma := v_soma + v_parte_valor;
  END LOOP;
  IF v_soma <> v_pago THEN
    RAISE EXCEPTION 'As formas de pagamento somam R$ %, mas o valor a pagar é R$ %.',
      replace(to_char(v_soma, 'FM999999990.00'), '.', ','), replace(to_char(v_pago, 'FM999999990.00'), '.', ',')
      USING ERRCODE = '22023';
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
  SELECT string_agg(p->>'forma' || ' R$ ' || replace(to_char((p->>'valor')::numeric, 'FM999999990.00'), '.', ','), ' + ' ORDER BY ord)
    INTO v_detalhe FROM jsonb_array_elements(v_partes) WITH ORDINALITY AS t(p, ord);
  UPDATE public.cobrancas
     SET status = 'Pago',
         forma_pagamento = CASE WHEN jsonb_array_length(v_partes) = 1 THEN v_partes->0->>'forma' ELSE 'Mais de uma forma' END,
         pagamento_detalhe = CASE WHEN jsonb_array_length(v_partes) = 1 THEN NULL ELSE v_detalhe END
   WHERE id = cob.id RETURNING * INTO cob;
  INSERT INTO public.cobranca_pagamentos (cobranca_id, forma_pagamento, valor, created_by)
  SELECT cob.id, p->>'forma', (p->>'valor')::numeric, auth.uid()
    FROM jsonb_array_elements(v_partes) AS t(p);

  RETURN jsonb_build_object('cobranca_id', cob.id, 'valor', cob.valor, 'desconto', cob.desconto,
                            'valor_pago', cob.valor - cob.desconto, 'forma_pagamento', cob.forma_pagamento,
                            'pagamento_detalhe', cob.pagamento_detalhe, 'pagamentos', v_partes);
END;
$$;
REVOKE ALL ON FUNCTION public.receber_atendimento(UUID, NUMERIC, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receber_atendimento(UUID, NUMERIC, JSONB) TO authenticated;

-- Uma forma só (versão anterior): o total nessa forma.
CREATE OR REPLACE FUNCTION public.receber_atendimento(
  p_agendamento_id UUID, p_desconto NUMERIC, p_forma_pagamento TEXT
)
RETURNS JSONB
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT public.receber_atendimento(p_agendamento_id, p_desconto,
    CASE WHEN p_forma_pagamento IS NULL THEN NULL ELSE jsonb_build_array(jsonb_build_object('forma', p_forma_pagamento)) END);
$$;
REVOKE ALL ON FUNCTION public.receber_atendimento(UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receber_atendimento(UUID, NUMERIC, TEXT) TO authenticated;

-- 4. Desfazer o pagamento apaga as partes ------------------------------------
CREATE OR REPLACE FUNCTION privado.limpar_partes_do_pagamento()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.status = 'Pago' AND NEW.status <> 'Pago' THEN
    DELETE FROM public.cobranca_pagamentos WHERE cobranca_id = NEW.id;
    UPDATE public.cobrancas SET pagamento_detalhe = NULL WHERE id = NEW.id AND pagamento_detalhe IS NOT NULL;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_limpar_partes_do_pagamento ON public.cobrancas;
CREATE TRIGGER trg_limpar_partes_do_pagamento AFTER UPDATE OF status ON public.cobrancas
  FOR EACH ROW EXECUTE FUNCTION privado.limpar_partes_do_pagamento();

-- 5. O que já foi recebido no dia, com o detalhe ------------------------------
DROP FUNCTION IF EXISTS public.pagamentos_do_dia(DATE);
CREATE FUNCTION public.pagamentos_do_dia(p_data DATE)
RETURNS TABLE (agendamento_id UUID, cobranca_id UUID, status TEXT, valor NUMERIC, desconto NUMERIC,
               forma_pagamento TEXT, pagamento_detalhe TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.agendamento_id, c.id, c.status, c.valor, c.desconto, c.forma_pagamento, c.pagamento_detalhe
    FROM public.cobrancas c
    JOIN public.agendamentos a ON a.id = c.agendamento_id
   WHERE a.data = p_data
     AND COALESCE(public.current_user_ativo(), false)
     AND public.current_user_funcao() IN ('Recepcionista', 'Financeiro', 'Administrador');
$$;
REVOKE ALL ON FUNCTION public.pagamentos_do_dia(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pagamentos_do_dia(DATE) TO authenticated;

COMMIT;
