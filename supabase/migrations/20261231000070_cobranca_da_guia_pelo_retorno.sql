-- Cobrança de guia faturada só se baixa pelo retorno (homologação,
-- 31/12/2026; achado no teste: "a cobrança desta guia já foi baixada").
--
-- A guia num lote (ou já enviada) tinha a cobrança ainda livre na página do
-- Financeiro: alguém podia dar baixa ali e o retorno da guia era recusado.
--
--   1. Enquanto a guia está num lote, enviada ou com retorno registrado, o
--      status e a glosa da cobrança só mudam pelas funções do retorno e do
--      recurso (liberação pep.retorno_guia na transação). A baixa manual
--      recebe a mensagem com o caminho certo. Cancelar o lote devolve a
--      guia a Aberta e libera a cobrança.
--   2. Se a cobrança já tinha sido baixada à mão antes disso, registrar o
--      retorno substitui aquela baixa pelo demonstrativo da operadora (valor,
--      glosa e data), em vez de recusar.
BEGIN;

CREATE OR REPLACE FUNCTION privado.cobranca_da_guia_faturada()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (NEW.status IS DISTINCT FROM OLD.status OR NEW.valor_glosa IS DISTINCT FROM OLD.valor_glosa)
     AND current_setting('pep.retorno_guia', true) IS DISTINCT FROM 'sim'
     AND EXISTS (SELECT 1 FROM public.guias g
                  WHERE g.cobranca_id = NEW.id AND g.status IN ('Em lote', 'Enviada', 'Paga', 'Paga com glosa', 'Glosada')) THEN
    RAISE EXCEPTION 'Esta cobrança é de uma guia já faturada para o convênio: registre o pagamento e a glosa pelo retorno da guia (Financeiro → Guias de convênio → Lotes → Retorno e glosas).'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION privado.cobranca_da_guia_faturada() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION privado.cobranca_da_guia_faturada() TO authenticated;
DROP TRIGGER IF EXISTS trg_cobranca_da_guia_faturada ON public.cobrancas;
CREATE TRIGGER trg_cobranca_da_guia_faturada BEFORE UPDATE ON public.cobrancas
  FOR EACH ROW EXECUTE FUNCTION privado.cobranca_da_guia_faturada();

-- Mesmas funções da migração 68, com a liberação acima.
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

  -- A cobrança acompanha o que a operadora pagou, na data informada. Se ela
  -- já tinha sido baixada à mão no Financeiro, o demonstrativo (oficial)
  -- substitui aquela baixa: volta a Pendente e é paga de novo com estes
  -- valores. O percentual de repasse não muda (migração 55).
  PERFORM set_config('pep.data_pagamento', p_data_pagamento::text, true);
  PERFORM set_config('pep.retorno_guia', 'sim', true);
  UPDATE public.cobrancas SET status = 'Pendente' WHERE id = g.cobranca_id AND status IN ('Pago', 'Glosado');
  IF v_pago = 0 THEN
    UPDATE public.cobrancas SET status = 'Glosado', forma_pagamento = 'Convênio' WHERE id = g.cobranca_id AND status = 'Pendente';
  ELSE
    UPDATE public.cobrancas SET status = 'Pago', valor_glosa = v_glosa, forma_pagamento = 'Convênio'
     WHERE id = g.cobranca_id AND status = 'Pendente';
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A cobrança desta guia foi cancelada no Financeiro: confira lá antes de registrar o retorno.' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('pep.data_pagamento', '', true);
  PERFORM set_config('pep.retorno_guia', '', true);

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

CREATE OR REPLACE FUNCTION public.resultado_recurso_glosa(p_guia_id UUID, p_valor_recuperado NUMERIC, p_data_pagamento DATE)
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
    PERFORM set_config('pep.retorno_guia', 'sim', true);
    UPDATE public.cobrancas SET status = 'Pendente' WHERE id = g.cobranca_id AND status = 'Glosado';
    UPDATE public.cobrancas SET status = 'Pago', valor_glosa = v_glosa_final, forma_pagamento = 'Convênio'
     WHERE id = g.cobranca_id AND status = 'Pendente';
    UPDATE public.cobrancas SET valor_glosa = v_glosa_final WHERE id = g.cobranca_id AND status = 'Pago';
    PERFORM set_config('pep.data_pagamento', '', true);
    PERFORM set_config('pep.retorno_guia', '', true);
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

COMMIT;
