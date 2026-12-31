-- Faturamento de convênios (TISS), etapa 4: retorno e glosa (homologação,
-- 13/12/2026).
--
--   1. A guia enviada recebe o retorno da operadora (demonstrativo): quanto
--      pagou, em que data, e o que glosou com o código (Tabela 38 da TUSS)
--      e o motivo. A cobrança acompanha: paga com a glosa parcial, ou
--      Glosado quando nada foi pago — e o repasse do profissional sai do
--      que de fato entrou (migração 54).
--      Guia: Enviada → Paga | Paga com glosa | Glosada.
--   2. Recurso de glosa: a guia com glosa entra em recurso (data, protocolo
--      e justificativa); o resultado (aceito, aceito em parte, negado)
--      devolve à cobrança o valor recuperado.
--   3. guias_do_lote(lote): as guias de um lote com o retorno, para a tela.
--   4. Lote enviado passa a Concluído quando todas as guias têm retorno.
BEGIN;

ALTER TABLE public.guias
  ADD COLUMN IF NOT EXISTS valor_pago NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS valor_glosa NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS codigo_glosa TEXT CHECK (codigo_glosa IS NULL OR codigo_glosa ~ '^[0-9]{4}$'),
  ADD COLUMN IF NOT EXISTS motivo_glosa TEXT CHECK (motivo_glosa IS NULL OR length(motivo_glosa) <= 500),
  ADD COLUMN IF NOT EXISTS data_pagamento DATE,
  ADD COLUMN IF NOT EXISTS recurso_status TEXT CHECK (recurso_status IS NULL OR recurso_status IN ('Em recurso', 'Aceito', 'Aceito em parte', 'Negado')),
  ADD COLUMN IF NOT EXISTS recurso_data DATE,
  ADD COLUMN IF NOT EXISTS recurso_protocolo TEXT CHECK (recurso_protocolo IS NULL OR length(recurso_protocolo) <= 40),
  ADD COLUMN IF NOT EXISTS recurso_justificativa TEXT CHECK (recurso_justificativa IS NULL OR length(recurso_justificativa) <= 500),
  ADD COLUMN IF NOT EXISTS valor_recuperado NUMERIC(10,2);
ALTER TABLE public.guias DROP CONSTRAINT IF EXISTS guias_status_check;
ALTER TABLE public.guias ADD CONSTRAINT guias_status_check
  CHECK (status IN ('Aberta', 'Em lote', 'Enviada', 'Paga', 'Paga com glosa', 'Glosada', 'Cancelada'));

ALTER TABLE public.lotes DROP CONSTRAINT IF EXISTS lotes_status_check;
ALTER TABLE public.lotes ADD CONSTRAINT lotes_status_check CHECK (status IN ('Gerado', 'Enviado', 'Concluído', 'Cancelado'));

-- Lote enviado com todas as guias respondidas vira Concluído.
CREATE OR REPLACE FUNCTION privado.concluir_lote_se_respondido(p_lote_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.lotes SET status = 'Concluído', updated_at = now()
   WHERE id = p_lote_id AND status = 'Enviado'
     AND NOT EXISTS (SELECT 1 FROM public.guias g WHERE g.lote_id = p_lote_id AND g.status = 'Enviada');
$$;
REVOKE ALL ON FUNCTION privado.concluir_lote_se_respondido(UUID) FROM PUBLIC, anon;

-- 1. Retorno da operadora ------------------------------------------------------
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

  -- A cobrança acompanha o que a operadora pagou.
  IF v_pago = 0 THEN
    UPDATE public.cobrancas SET status = 'Glosado', forma_pagamento = 'Convênio' WHERE id = g.cobranca_id AND status = 'Pendente';
  ELSE
    UPDATE public.cobrancas SET status = 'Pago', valor_glosa = v_glosa, forma_pagamento = 'Convênio'
     WHERE id = g.cobranca_id AND status = 'Pendente';
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A cobrança desta guia já foi baixada no Financeiro: confira lá antes de registrar o retorno.' USING ERRCODE = '22023';
  END IF;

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
REVOKE ALL ON FUNCTION public.registrar_retorno_guia(UUID, NUMERIC, DATE, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_retorno_guia(UUID, NUMERIC, DATE, TEXT, TEXT) TO authenticated;

-- 2. Recurso de glosa ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.registrar_recurso_glosa(
  p_guia_id UUID, p_data DATE, p_protocolo TEXT, p_justificativa TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  g public.guias%ROWTYPE;
BEGIN
  PERFORM privado.exigir_financeiro();
  SELECT * INTO g FROM public.guias WHERE id = p_guia_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Guia não encontrada.' USING ERRCODE = '22023'; END IF;
  IF g.status NOT IN ('Paga com glosa', 'Glosada') OR g.recurso_status IS NOT NULL THEN
    RAISE EXCEPTION 'Só guia com glosa, ainda sem recurso, entra em recurso.' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(btrim(COALESCE(p_justificativa, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Escreva a justificativa do recurso.' USING ERRCODE = '22023';
  END IF;
  IF p_data IS NULL OR p_data > (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'Informe a data do recurso, hoje ou antes.' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('pep.sincronizar_guia', 'sim', true);
  UPDATE public.guias
     SET recurso_status = 'Em recurso', recurso_data = p_data,
         recurso_protocolo = NULLIF(btrim(COALESCE(p_protocolo, '')), ''), recurso_justificativa = btrim(p_justificativa)
   WHERE id = g.id;
  PERFORM set_config('pep.sincronizar_guia', '', true);
END;
$$;
REVOKE ALL ON FUNCTION public.registrar_recurso_glosa(UUID, DATE, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_recurso_glosa(UUID, DATE, TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.resultado_recurso_glosa(p_guia_id UUID, p_valor_recuperado NUMERIC)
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
  v_glosa_final := g.valor_glosa - v_rec;

  IF v_rec > 0 THEN
    -- Glosado → Pendente → Pago (transições da cobrança); Pago só reduz a glosa.
    UPDATE public.cobrancas SET status = 'Pendente' WHERE id = g.cobranca_id AND status = 'Glosado';
    UPDATE public.cobrancas SET status = 'Pago', valor_glosa = v_glosa_final, forma_pagamento = 'Convênio'
     WHERE id = g.cobranca_id AND status = 'Pendente';
    UPDATE public.cobrancas SET valor_glosa = v_glosa_final WHERE id = g.cobranca_id AND status = 'Pago';
  END IF;

  PERFORM set_config('pep.sincronizar_guia', 'sim', true);
  UPDATE public.guias
     SET recurso_status = CASE WHEN v_rec = 0 THEN 'Negado' WHEN v_glosa_final = 0 THEN 'Aceito' ELSE 'Aceito em parte' END,
         valor_recuperado = v_rec,
         valor_pago = valor_pago + v_rec,
         status = CASE WHEN v_rec = 0 THEN status WHEN v_glosa_final = 0 THEN 'Paga' ELSE 'Paga com glosa' END
   WHERE id = g.id;
  PERFORM set_config('pep.sincronizar_guia', '', true);
END;
$$;
REVOKE ALL ON FUNCTION public.resultado_recurso_glosa(UUID, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resultado_recurso_glosa(UUID, NUMERIC) TO authenticated;

-- 3. Guias de um lote, com o retorno ----------------------------------------------
CREATE OR REPLACE FUNCTION public.guias_do_lote(p_lote_id UUID)
RETURNS TABLE (
  id UUID, numero_guia_prestador TEXT, tipo TEXT, status TEXT, data_atendimento DATE, valor NUMERIC,
  paciente_nome TEXT, procedimento_nome TEXT, procedimento_codigo TEXT,
  valor_pago NUMERIC, valor_glosa NUMERIC, codigo_glosa TEXT, motivo_glosa TEXT, data_pagamento DATE,
  recurso_status TEXT, recurso_data DATE, recurso_protocolo TEXT, recurso_justificativa TEXT, valor_recuperado NUMERIC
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
         g.recurso_status, g.recurso_data, g.recurso_protocolo, g.recurso_justificativa, g.valor_recuperado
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
