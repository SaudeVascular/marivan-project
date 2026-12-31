-- Data de pagamento do convênio igual na guia e na cobrança (homologação,
-- 13/12/2026; apontado na avaliação externa).
--
-- validar_cobranca (migração 47) grava a data de hoje ao passar a cobrança
-- para Pago ("a data é do banco, nunca do relógio de quem clicou"). No
-- retorno da operadora (migração 67), a guia guardava a data informada do
-- pagamento e a cobrança, a do lançamento: um pagamento de ontem lançado
-- hoje ficava com duas datas.
--
--   1. validar_cobranca aceita a data informada SÓ quando ela vem das
--      funções do retorno (liberação pep.data_pagamento na transação, como
--      pep.atualizar_paciente na migração 42) e não é futura; o resto
--      continua com a data de hoje.
--   2. registrar_retorno_guia passa a data informada para a cobrança.
--   3. resultado_recurso_glosa ganha a data em que o valor recuperado foi
--      pago; a guia guarda essa data e, quando a cobrança estava Glosado,
--      ela passa a Pago nessa data.
BEGIN;

CREATE OR REPLACE FUNCTION public.validar_cobranca()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  data_informada DATE := NULLIF(current_setting('pep.data_pagamento', true), '')::date;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'Pendente' THEN
      RAISE EXCEPTION 'Cobrança nova começa como Pendente.' USING ERRCODE = '22023';
    END IF;
    NEW.data_pagamento := NULL;
    NEW.versao := 1;
    RETURN NEW;
  END IF;
  IF NEW.operacao_id IS DISTINCT FROM OLD.operacao_id THEN
    RAISE EXCEPTION 'O identificador da operação não pode ser alterado.' USING ERRCODE = '22023';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'Pendente' AND NEW.status IN ('Pago', 'Cancelado', 'Glosado'))
    OR (OLD.status = 'Pago'     AND NEW.status = 'Pendente')
    OR (OLD.status = 'Glosado'  AND NEW.status = 'Pendente')
  ) THEN
    RAISE EXCEPTION 'Mudança de status não permitida: % → %.', OLD.status, NEW.status USING ERRCODE = '22023';
  END IF;
  IF OLD.status = 'Cancelado' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Cobrança cancelada não pode mais ser alterada.' USING ERRCODE = '22023';
  END IF;
  -- Data de pagamento é do banco, nunca do relógio de quem clicou — exceto
  -- a data do demonstrativo da operadora, passada pelas funções do retorno.
  IF data_informada IS NOT NULL AND data_informada > (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN
    data_informada := NULL;
  END IF;
  IF NEW.status = 'Pago' AND OLD.status IS DISTINCT FROM 'Pago' THEN
    NEW.data_pagamento := COALESCE(data_informada, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  ELSIF NEW.status <> 'Pago' THEN
    NEW.data_pagamento := NULL;
  ELSE
    NEW.data_pagamento := OLD.data_pagamento;
  END IF;
  IF NEW IS DISTINCT FROM OLD THEN
    NEW.versao := OLD.versao + 1;
  END IF;
  RETURN NEW;
END;
$$;

ALTER TABLE public.guias ADD COLUMN IF NOT EXISTS recurso_data_pagamento DATE;

CREATE OR REPLACE FUNCTION public.registrar_retorno_guia(
  p_guia_id UUID, p_valor_pago NUMERIC, p_data_pagamento DATE, p_codigo_glosa TEXT, p_motivo_glosa TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  g public.guias%ROWTYPE;
  v_pago NUMERIC := round(p_valor_pago, 2);
  v_glosa NUMERIC;
  v_codigo TEXT := NULLIF(btrim(COALESCE(p_codigo_glosa, '')), '');
  v_motivo TEXT := NULLIF(btrim(COALESCE(p_motivo_glosa, '')), '');
BEGIN
  PERFORM privado.exigir_financeiro();
  SELECT * INTO g FROM public.guias WHERE id = p_guia_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Guia não encontrada.' USING ERRCODE = '22023'; END IF;
  IF g.status <> 'Enviada' THEN
    RAISE EXCEPTION 'Só guia enviada recebe o retorno (a guia % está %).', g.numero_guia_prestador, lower(g.status) USING ERRCODE = '22023';
  END IF;
  IF v_pago IS NULL OR v_pago < 0 OR v_pago > g.valor THEN
    RAISE EXCEPTION 'Valor pago entre R$ 0,00 e o valor da guia.' USING ERRCODE = '22023';
  END IF;
  IF p_data_pagamento IS NULL OR p_data_pagamento > (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'Informe a data do pagamento (ou do demonstrativo), hoje ou antes.' USING ERRCODE = '22023';
  END IF;
  v_glosa := g.valor - v_pago;
  IF v_glosa > 0 AND v_codigo IS NULL AND v_motivo IS NULL THEN
    RAISE EXCEPTION 'Houve glosa: informe o código ou o motivo que a operadora deu.' USING ERRCODE = '22023';
  END IF;

  -- A cobrança acompanha o que a operadora pagou, na data informada.
  PERFORM set_config('pep.data_pagamento', p_data_pagamento::text, true);
  IF v_pago = 0 THEN
    UPDATE public.cobrancas SET status = 'Glosado', forma_pagamento = 'Convênio' WHERE id = g.cobranca_id AND status = 'Pendente';
  ELSE
    UPDATE public.cobrancas SET status = 'Pago', valor_glosa = v_glosa, forma_pagamento = 'Convênio'
     WHERE id = g.cobranca_id AND status = 'Pendente';
  END IF;
  IF NOT FOUND THEN
    PERFORM set_config('pep.data_pagamento', '', true);
    RAISE EXCEPTION 'A cobrança desta guia já foi baixada no Financeiro: confira lá antes de registrar o retorno.' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('pep.data_pagamento', '', true);

  PERFORM set_config('pep.sincronizar_guia', 'sim', true);
  UPDATE public.guias
     SET status = CASE WHEN v_pago = 0 THEN 'Glosada' WHEN v_glosa > 0 THEN 'Paga com glosa' ELSE 'Paga' END,
         valor_pago = v_pago, valor_glosa = v_glosa, data_pagamento = p_data_pagamento,
         codigo_glosa = CASE WHEN v_glosa > 0 THEN v_codigo END,
         motivo_glosa = CASE WHEN v_glosa > 0 THEN v_motivo END
   WHERE id = g.id;
  PERFORM set_config('pep.sincronizar_guia', '', true);
  PERFORM privado.concluir_lote_se_respondido(g.lote_id);
END;
$$;

DROP FUNCTION IF EXISTS public.resultado_recurso_glosa(UUID, NUMERIC);
CREATE FUNCTION public.resultado_recurso_glosa(p_guia_id UUID, p_valor_recuperado NUMERIC, p_data_pagamento DATE)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  g public.guias%ROWTYPE;
  v_rec NUMERIC := round(p_valor_recuperado, 2);
  v_glosa_final NUMERIC;
BEGIN
  PERFORM privado.exigir_financeiro();
  SELECT * INTO g FROM public.guias WHERE id = p_guia_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Guia não encontrada.' USING ERRCODE = '22023'; END IF;
  IF g.recurso_status IS DISTINCT FROM 'Em recurso' THEN
    RAISE EXCEPTION 'A guia % não está em recurso.', g.numero_guia_prestador USING ERRCODE = '22023';
  END IF;
  IF v_rec IS NULL OR v_rec < 0 OR v_rec > g.valor_glosa THEN
    RAISE EXCEPTION 'Valor recuperado entre R$ 0,00 e o valor glosado.' USING ERRCODE = '22023';
  END IF;
  IF v_rec > 0 AND (p_data_pagamento IS NULL OR p_data_pagamento > (now() AT TIME ZONE 'America/Sao_Paulo')::date
                    OR p_data_pagamento < g.recurso_data) THEN
    RAISE EXCEPTION 'Informe a data em que a operadora pagou o valor recuperado (entre o recurso e hoje).' USING ERRCODE = '22023';
  END IF;
  v_glosa_final := g.valor_glosa - v_rec;

  IF v_rec > 0 THEN
    -- Glosado → Pendente → Pago na data do pagamento; Pago só reduz a glosa
    -- (a data do pagamento original continua sendo a da cobrança).
    PERFORM set_config('pep.data_pagamento', p_data_pagamento::text, true);
    UPDATE public.cobrancas SET status = 'Pendente' WHERE id = g.cobranca_id AND status = 'Glosado';
    UPDATE public.cobrancas SET status = 'Pago', valor_glosa = v_glosa_final, forma_pagamento = 'Convênio'
     WHERE id = g.cobranca_id AND status = 'Pendente';
    UPDATE public.cobrancas SET valor_glosa = v_glosa_final WHERE id = g.cobranca_id AND status = 'Pago';
    PERFORM set_config('pep.data_pagamento', '', true);
  END IF;

  PERFORM set_config('pep.sincronizar_guia', 'sim', true);
  UPDATE public.guias
     SET recurso_status = CASE WHEN v_rec = 0 THEN 'Negado' WHEN v_glosa_final = 0 THEN 'Aceito' ELSE 'Aceito em parte' END,
         valor_recuperado = v_rec,
         recurso_data_pagamento = CASE WHEN v_rec > 0 THEN p_data_pagamento END,
         -- Nada pago antes (glosa total): o pagamento da guia é o do recurso.
         data_pagamento = CASE WHEN v_rec > 0 AND COALESCE(valor_pago, 0) = 0 THEN p_data_pagamento ELSE data_pagamento END,
         valor_pago = valor_pago + v_rec,
         status = CASE WHEN v_rec = 0 THEN status WHEN v_glosa_final = 0 THEN 'Paga' ELSE 'Paga com glosa' END
   WHERE id = g.id;
  PERFORM set_config('pep.sincronizar_guia', '', true);
END;
$$;
REVOKE ALL ON FUNCTION public.resultado_recurso_glosa(UUID, NUMERIC, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resultado_recurso_glosa(UUID, NUMERIC, DATE) TO authenticated;

-- guias_do_lote devolve também a data do pagamento do recurso.
DROP FUNCTION IF EXISTS public.guias_do_lote(UUID);
CREATE FUNCTION public.guias_do_lote(p_lote_id UUID)
RETURNS TABLE (
  id UUID, numero_guia_prestador TEXT, tipo TEXT, status TEXT, data_atendimento DATE, valor NUMERIC,
  paciente_nome TEXT, procedimento_nome TEXT, procedimento_codigo TEXT,
  valor_pago NUMERIC, valor_glosa NUMERIC, codigo_glosa TEXT, motivo_glosa TEXT, data_pagamento DATE,
  recurso_status TEXT, recurso_data DATE, recurso_protocolo TEXT, recurso_justificativa TEXT, valor_recuperado NUMERIC,
  recurso_data_pagamento DATE
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM privado.exigir_financeiro();
  RETURN QUERY
  SELECT g.id, g.numero_guia_prestador, g.tipo, g.status, g.data_atendimento, g.valor,
         pa.nome, pr.nome, COALESCE(cv.codigo, pr.codigo),
         g.valor_pago, g.valor_glosa, g.codigo_glosa, g.motivo_glosa, g.data_pagamento,
         g.recurso_status, g.recurso_data, g.recurso_protocolo, g.recurso_justificativa, g.valor_recuperado,
         g.recurso_data_pagamento
    FROM public.guias g
    JOIN public.pacientes pa ON pa.id = g.paciente_id
    LEFT JOIN public.procedimentos pr ON pr.id = g.procedimento_id
    LEFT JOIN public.convenio_valores cv ON cv.convenio_id = g.convenio_id AND cv.procedimento_id = g.procedimento_id
   WHERE g.lote_id = p_lote_id
   ORDER BY g.numero_guia_prestador;
END;
$$;
REVOKE ALL ON FUNCTION public.guias_do_lote(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guias_do_lote(UUID) TO authenticated;

COMMIT;
