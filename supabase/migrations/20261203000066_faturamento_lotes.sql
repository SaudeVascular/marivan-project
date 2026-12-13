-- Faturamento de convênios (TISS), etapa 3: lotes (homologação, 03/12/2026).
--
-- O arquivo XML do lote é montado no navegador (src/utils/tiss), no
-- formato do Componente de Comunicação TISS 4.03.00 (XSD oficial da ANS em
-- tiss/xsd/4.03.00). O banco guarda os lotes e entrega, num só JSON, tudo o
-- que o arquivo precisa.
--
--   1. lotes: guias prontas de UM convênio e UM tipo (Consulta ou SP/SADT —
--      o lote TISS não mistura tipos), no máximo 100. Número sequencial da
--      clínica (numeroLote e sequencialTransacao). Gerado → Enviado (com o
--      protocolo da operadora) ou Cancelado (as guias voltam a Aberta).
--   2. guias: status Aberta → Em lote → Enviada (ou Cancelada); a guia num
--      lote não muda mais (nem pela cobrança, nem à mão). Ganha a data da
--      autorização (obrigatória na SP/SADT com senha), também no agendamento:
--      é o dia em que a senha foi registrada.
--   3. Pendências numa função só (guias_do_periodo e criar_lote), com as
--      conferências que o XSD faz: CBO da lista TISS, versão 4.03.00,
--      tamanhos.
BEGIN;

-- 2. Data da autorização ---------------------------------------------------------
ALTER TABLE public.agendamentos ADD COLUMN IF NOT EXISTS autorizacao_data DATE;
ALTER TABLE public.guias ADD COLUMN IF NOT EXISTS autorizacao_data DATE;
UPDATE public.guias SET autorizacao_data = created_at::date WHERE senha_autorizacao IS NOT NULL AND autorizacao_data IS NULL;
-- Agendamento encerrado não se altera (validar_agendamento); a guia dele já tem a data.
UPDATE public.agendamentos SET autorizacao_data = updated_at::date
 WHERE senha_autorizacao IS NOT NULL AND autorizacao_data IS NULL
   AND status NOT IN ('Realizado', 'Cancelado', 'Faltou', 'Remarcado');

CREATE OR REPLACE FUNCTION privado.data_da_autorizacao()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.senha_autorizacao IS NULL THEN
    NEW.autorizacao_data := NULL;
  ELSIF NEW.autorizacao_data IS NULL
     OR (TG_OP = 'UPDATE' AND NEW.senha_autorizacao IS DISTINCT FROM OLD.senha_autorizacao AND NEW.autorizacao_data IS NOT DISTINCT FROM OLD.autorizacao_data) THEN
    NEW.autorizacao_data := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  END IF;
  RETURN NEW;
END;
$$;
GRANT EXECUTE ON FUNCTION privado.data_da_autorizacao() TO authenticated;
DROP TRIGGER IF EXISTS trg_data_da_autorizacao ON public.agendamentos;
CREATE TRIGGER trg_data_da_autorizacao BEFORE INSERT OR UPDATE OF senha_autorizacao ON public.agendamentos
  FOR EACH ROW EXECUTE FUNCTION privado.data_da_autorizacao();
DROP TRIGGER IF EXISTS trg_data_da_autorizacao ON public.guias;
CREATE TRIGGER trg_data_da_autorizacao BEFORE INSERT OR UPDATE OF senha_autorizacao ON public.guias
  FOR EACH ROW EXECUTE FUNCTION privado.data_da_autorizacao();
GRANT UPDATE (autorizacao_data) ON public.guias TO authenticated;

-- 1. Lotes -----------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.lotes_numero_seq;
REVOKE ALL ON SEQUENCE public.lotes_numero_seq FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.lotes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  numero       TEXT NOT NULL UNIQUE DEFAULT lpad(nextval('public.lotes_numero_seq')::text, 6, '0'),
  convenio_id  UUID NOT NULL REFERENCES public.convenios(id),
  tipo         TEXT NOT NULL CHECK (tipo IN ('Consulta', 'SP/SADT')),
  status       TEXT NOT NULL DEFAULT 'Gerado' CHECK (status IN ('Gerado', 'Enviado', 'Cancelado')),
  quantidade   INTEGER NOT NULL DEFAULT 0,
  valor_total  NUMERIC(12,2) NOT NULL DEFAULT 0,
  protocolo    TEXT CHECK (protocolo IS NULL OR length(protocolo) BETWEEN 1 AND 40),
  data_envio   DATE,
  created_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.lotes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "ver lotes" ON public.lotes;
CREATE POLICY "ver lotes" ON public.lotes FOR SELECT TO authenticated
  USING (COALESCE(public.current_user_ativo(), false) AND public.current_user_funcao() IN ('Financeiro', 'Administrador'));
REVOKE ALL ON public.lotes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lotes TO authenticated;

ALTER TABLE public.guias ADD COLUMN IF NOT EXISTS lote_id UUID REFERENCES public.lotes(id) ON DELETE SET NULL;
ALTER TABLE public.guias DROP CONSTRAINT IF EXISTS guias_status_check;
ALTER TABLE public.guias ADD CONSTRAINT guias_status_check CHECK (status IN ('Aberta', 'Em lote', 'Enviada', 'Cancelada'));

-- Guia fora de Aberta só muda pelas funções de lote (ou sincronização).
CREATE OR REPLACE FUNCTION privado.guia_tocar()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status <> 'Aberta' AND NEW IS DISTINCT FROM OLD
     AND current_setting('pep.sincronizar_guia', true) IS DISTINCT FROM 'sim' THEN
    RAISE EXCEPTION 'Guia % não pode ser alterada.', CASE OLD.status WHEN 'Cancelada' THEN 'cancelada' ELSE 'que já está num lote' END
      USING ERRCODE = '22023';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- A cobrança só mexe na guia ainda aberta (ou cancelada, que reabre).
CREATE OR REPLACE FUNCTION privado.sincronizar_guia()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tipo TEXT;
  ag public.agendamentos%ROWTYPE;
  de_operadora BOOLEAN := NEW.convenio_id IS NOT NULL AND NOT privado.cobranca_particular(NEW.convenio_id);
BEGIN
  PERFORM set_config('pep.sincronizar_guia', 'sim', true);
  IF NEW.status = 'Cancelado' OR NOT de_operadora THEN
    UPDATE public.guias SET status = 'Cancelada' WHERE cobranca_id = NEW.id AND status = 'Aberta';
    PERFORM set_config('pep.sincronizar_guia', '', true);
    RETURN NEW;
  END IF;
  SELECT CASE WHEN p.tipo = 'Consulta' THEN 'Consulta' ELSE 'SP/SADT' END INTO v_tipo
    FROM public.procedimentos p WHERE p.id = NEW.procedimento_id;
  v_tipo := COALESCE(v_tipo, 'Consulta');

  IF EXISTS (SELECT 1 FROM public.guias WHERE cobranca_id = NEW.id) THEN
    UPDATE public.guias
       SET convenio_id = NEW.convenio_id, medico_id = NEW.medico_id, procedimento_id = NEW.procedimento_id,
           tipo = v_tipo, valor = NEW.valor, data_atendimento = NEW.data_cobranca, status = 'Aberta'
     WHERE cobranca_id = NEW.id AND status IN ('Aberta', 'Cancelada');
  ELSE
    IF NEW.agendamento_id IS NOT NULL THEN
      SELECT * INTO ag FROM public.agendamentos WHERE id = NEW.agendamento_id;
    END IF;
    INSERT INTO public.guias (cobranca_id, agendamento_id, paciente_id, convenio_id, medico_id, procedimento_id,
                              tipo, numero_guia_operadora, senha_autorizacao, autorizacao_validade, autorizacao_data,
                              data_atendimento, valor)
    VALUES (NEW.id, NEW.agendamento_id, NEW.paciente_id, NEW.convenio_id, NEW.medico_id, NEW.procedimento_id,
            v_tipo, ag.numero_guia_operadora, ag.senha_autorizacao, ag.autorizacao_validade, ag.autorizacao_data,
            NEW.data_cobranca, NEW.valor);
  END IF;
  PERFORM set_config('pep.sincronizar_guia', '', true);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION privado.autorizacao_para_guia()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.guias
     SET senha_autorizacao = NEW.senha_autorizacao, autorizacao_validade = NEW.autorizacao_validade,
         numero_guia_operadora = NEW.numero_guia_operadora, autorizacao_data = NEW.autorizacao_data
   WHERE agendamento_id = NEW.id AND status = 'Aberta';
  RETURN NEW;
END;
$$;

-- CBOs aceitos pelo TISS 4.03.00 (dm_CBOS, tissSimpleTypesV4_03_00.xsd).
CREATE OR REPLACE FUNCTION privado.cbos_tiss()
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
AS $$ SELECT ARRAY['131220','201115','203015','213150','221105','221205','223204','223208','223212','223216','223220','223224','223228','223232','223236','223240','223244','223248','223252','223256','223260','223264','223268','223272','223276','223280','223284','223288','223293','223405','223415','223420','223425','223430','223435','223440','223445','223505','223510','223515','223520','223525','223530','223535','223540','223545','223550','223555','223560','223565','223570','223575','223605','223625','223630','223635','223640','223645','223650','223655','223660','223705','223710','223810','223815','223820','223825','223830','223835','223840','223845','223905','223910','223915','224105','224110','224115','224120','224125','224130','224135','224140','225103','225105','225106','225109','225110','225112','225115','225118','225120','225121','225122','225124','225125','225127','225130','225133','225135','225136','225139','225140','225142','225145','225148','225150','225151','225154','225155','225160','225165','225170','225175','225180','225185','225190','225195','225203','225210','225215','225220','225225','225230','225235','225240','225245','225250','225255','225260','225265','225270','225275','225280','225285','225290','225295','225305','225310','225315','225320','225325','225330','225335','225340','225345','225350','225355','226105','226110','226305','226310','226315','226320','239425','239440','239445','251510','251545','251550','251555','251605','322120','322125','322135','322205','322220','322225','322230','516210','999999']::TEXT[] $$;
GRANT EXECUTE ON FUNCTION privado.cbos_tiss() TO authenticated;

-- 3. Pendências --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION privado.pendencias_guia(p_guia_id UUID)
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN pa.carteirinha_numero IS NULL THEN 'Nº da carteirinha do paciente' END,
    CASE WHEN pa.carteirinha_validade < g.data_atendimento THEN 'Carteirinha vencida na data do atendimento' END,
    CASE WHEN g.procedimento_id IS NULL THEN 'Procedimento' END,
    CASE WHEN g.procedimento_id IS NOT NULL AND COALESCE(cv.codigo, pr.codigo) IS NULL THEN 'Código do procedimento (TUSS)' END,
    CASE WHEN length(COALESCE(cv.codigo, pr.codigo)) > 10 THEN 'Código do procedimento com mais de 10 caracteres' END,
    CASE WHEN g.valor <= 0 THEN 'Valor do procedimento na tabela do convênio' END,
    CASE WHEN pr.exige_autorizacao AND g.senha_autorizacao IS NULL THEN 'Senha de autorização' END,
    CASE WHEN g.senha_autorizacao IS NOT NULL AND g.autorizacao_validade < g.data_atendimento THEN 'Senha de autorização vencida' END,
    CASE WHEN g.medico_id IS NULL THEN 'Profissional' END,
    CASE WHEN g.medico_id IS NOT NULL AND (COALESCE(pe.crm, '') = '' OR COALESCE(pe.uf, '') = '') THEN 'Conselho e UF do profissional' END,
    CASE WHEN g.medico_id IS NOT NULL AND pe.cbo IS NULL THEN 'CBO do profissional' END,
    CASE WHEN pe.cbo IS NOT NULL AND pe.cbo <> ALL (privado.cbos_tiss()) THEN 'CBO do profissional fora da lista TISS' END,
    CASE WHEN co.registro_ans IS NULL THEN 'Registro ANS do convênio' END,
    CASE WHEN co.codigo_prestador IS NULL THEN 'Código da clínica no convênio' END,
    CASE WHEN length(co.codigo_prestador) > 14 THEN 'Código da clínica no convênio com mais de 14 caracteres' END,
    CASE WHEN co.versao_tiss IS NULL THEN 'Versão TISS do convênio' END,
    CASE WHEN co.versao_tiss IS NOT NULL AND co.versao_tiss <> '4.03.00' THEN 'Versão TISS do convênio (o PEP gera 4.03.00)' END,
    CASE WHEN NOT EXISTS (SELECT 1 FROM public.configuracoes_clinica cc WHERE cc.cnes IS NOT NULL) THEN 'CNES da clínica' END
  ], NULL)
    FROM public.guias g
    JOIN public.pacientes pa ON pa.id = g.paciente_id
    JOIN public.convenios co ON co.id = g.convenio_id
    LEFT JOIN public.perfis pe ON pe.id = g.medico_id
    LEFT JOIN public.procedimentos pr ON pr.id = g.procedimento_id
    LEFT JOIN public.convenio_valores cv ON cv.convenio_id = g.convenio_id AND cv.procedimento_id = g.procedimento_id
   WHERE g.id = p_guia_id;
$$;
REVOKE ALL ON FUNCTION privado.pendencias_guia(UUID) FROM PUBLIC, anon;

DROP FUNCTION IF EXISTS public.guias_do_periodo(DATE, DATE, UUID);
CREATE FUNCTION public.guias_do_periodo(p_de DATE, p_ate DATE, p_convenio_id UUID DEFAULT NULL)
RETURNS TABLE (
  id UUID, cobranca_id UUID, numero_guia_prestador TEXT, numero_guia_operadora TEXT, tipo TEXT, status TEXT,
  data_atendimento DATE, valor NUMERIC, senha_autorizacao TEXT, autorizacao_validade DATE, exige_autorizacao BOOLEAN,
  paciente_id UUID, paciente_nome TEXT, carteirinha_numero TEXT, carteirinha_validade DATE,
  convenio_id UUID, convenio_nome TEXT, profissional_nome TEXT, procedimento_nome TEXT, procedimento_codigo TEXT,
  pendencias TEXT[], lote_id UUID, lote_numero TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (COALESCE(public.current_user_ativo(), false)
          AND COALESCE(public.current_user_funcao() IN ('Financeiro', 'Administrador'), false)) THEN
    RAISE EXCEPTION 'Somente Financeiro ou Administrador vê as guias.' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT g.id, g.cobranca_id, g.numero_guia_prestador, g.numero_guia_operadora, g.tipo, g.status,
         g.data_atendimento, g.valor, g.senha_autorizacao, g.autorizacao_validade, COALESCE(pr.exige_autorizacao, false),
         g.paciente_id, pa.nome, pa.carteirinha_numero, pa.carteirinha_validade,
         g.convenio_id, co.nome, pe.nome, pr.nome, COALESCE(cv.codigo, pr.codigo),
         CASE WHEN g.status = 'Aberta' THEN privado.pendencias_guia(g.id) ELSE ARRAY[]::TEXT[] END,
         g.lote_id, l.numero
    FROM public.guias g
    JOIN public.pacientes pa ON pa.id = g.paciente_id
    JOIN public.convenios co ON co.id = g.convenio_id
    LEFT JOIN public.perfis pe ON pe.id = g.medico_id
    LEFT JOIN public.procedimentos pr ON pr.id = g.procedimento_id
    LEFT JOIN public.convenio_valores cv ON cv.convenio_id = g.convenio_id AND cv.procedimento_id = g.procedimento_id
    LEFT JOIN public.lotes l ON l.id = g.lote_id
   WHERE g.data_atendimento BETWEEN p_de AND p_ate
     AND (p_convenio_id IS NULL OR g.convenio_id = p_convenio_id)
   ORDER BY g.data_atendimento, g.numero_guia_prestador;
END;
$$;
REVOKE ALL ON FUNCTION public.guias_do_periodo(DATE, DATE, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guias_do_periodo(DATE, DATE, UUID) TO authenticated;

-- Funções dos lotes ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION privado.exigir_financeiro()
RETURNS VOID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (COALESCE(public.current_user_ativo(), false)
          AND COALESCE(public.current_user_funcao() IN ('Financeiro', 'Administrador'), false)) THEN
    RAISE EXCEPTION 'Somente Financeiro ou Administrador cuida dos lotes.' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION privado.exigir_financeiro() FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.criar_lote(p_convenio_id UUID, p_tipo TEXT, p_guia_ids UUID[])
RETURNS public.lotes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  lote public.lotes%ROWTYPE;
  g RECORD;
  n INTEGER := COALESCE(cardinality(p_guia_ids), 0);
  faltas TEXT[];
BEGIN
  PERFORM privado.exigir_financeiro();
  IF n = 0 THEN RAISE EXCEPTION 'Escolha as guias do lote.' USING ERRCODE = '22023'; END IF;
  IF n > 100 THEN RAISE EXCEPTION 'No máximo 100 guias por lote (vieram %).', n USING ERRCODE = '22023'; END IF;
  IF p_tipo NOT IN ('Consulta', 'SP/SADT') THEN RAISE EXCEPTION 'Tipo de lote inválido.' USING ERRCODE = '22023'; END IF;
  FOR g IN SELECT * FROM public.guias WHERE id = ANY (p_guia_ids) FOR UPDATE LOOP
    IF g.status <> 'Aberta' THEN
      RAISE EXCEPTION 'A guia % não está aberta (%).', g.numero_guia_prestador, lower(g.status) USING ERRCODE = '22023';
    END IF;
    IF g.convenio_id <> p_convenio_id OR g.tipo <> p_tipo THEN
      RAISE EXCEPTION 'A guia % é de outro convênio ou de outro tipo.', g.numero_guia_prestador USING ERRCODE = '22023';
    END IF;
    faltas := privado.pendencias_guia(g.id);
    IF cardinality(faltas) > 0 THEN
      RAISE EXCEPTION 'A guia % tem pendências: %.', g.numero_guia_prestador, array_to_string(faltas, ', ') USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.guias WHERE id = ANY (p_guia_ids)) <> n THEN
    RAISE EXCEPTION 'Alguma guia escolhida não existe.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.lotes (convenio_id, tipo, quantidade, valor_total, created_by)
  SELECT p_convenio_id, p_tipo, n, sum(valor), auth.uid() FROM public.guias WHERE id = ANY (p_guia_ids)
  RETURNING * INTO lote;
  PERFORM set_config('pep.sincronizar_guia', 'sim', true);
  UPDATE public.guias SET status = 'Em lote', lote_id = lote.id WHERE id = ANY (p_guia_ids);
  PERFORM set_config('pep.sincronizar_guia', '', true);
  RETURN lote;
END;
$$;
REVOKE ALL ON FUNCTION public.criar_lote(UUID, TEXT, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.criar_lote(UUID, TEXT, UUID[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancelar_lote(p_lote_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  lote public.lotes%ROWTYPE;
BEGIN
  PERFORM privado.exigir_financeiro();
  SELECT * INTO lote FROM public.lotes WHERE id = p_lote_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lote não encontrado.' USING ERRCODE = '22023'; END IF;
  IF lote.status <> 'Gerado' THEN
    RAISE EXCEPTION 'Lote % já está %: não pode ser cancelado aqui.', lote.numero, lower(lote.status) USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('pep.sincronizar_guia', 'sim', true);
  UPDATE public.guias SET status = 'Aberta', lote_id = NULL WHERE lote_id = lote.id;
  PERFORM set_config('pep.sincronizar_guia', '', true);
  UPDATE public.lotes SET status = 'Cancelado', updated_at = now() WHERE id = lote.id;
END;
$$;
REVOKE ALL ON FUNCTION public.cancelar_lote(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_lote(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.marcar_lote_enviado(p_lote_id UUID, p_protocolo TEXT, p_data_envio DATE)
RETURNS public.lotes
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  lote public.lotes%ROWTYPE;
BEGIN
  PERFORM privado.exigir_financeiro();
  IF NULLIF(btrim(p_protocolo), '') IS NULL OR length(btrim(p_protocolo)) > 40 THEN
    RAISE EXCEPTION 'Informe o número do protocolo que a operadora devolveu.' USING ERRCODE = '22023';
  END IF;
  IF p_data_envio IS NULL OR p_data_envio > (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN
    RAISE EXCEPTION 'Informe a data do envio (hoje ou antes).' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO lote FROM public.lotes WHERE id = p_lote_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lote não encontrado.' USING ERRCODE = '22023'; END IF;
  IF lote.status <> 'Gerado' THEN
    RAISE EXCEPTION 'Lote % já está %.', lote.numero, lower(lote.status) USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('pep.sincronizar_guia', 'sim', true);
  UPDATE public.guias SET status = 'Enviada' WHERE lote_id = lote.id;
  PERFORM set_config('pep.sincronizar_guia', '', true);
  UPDATE public.lotes SET status = 'Enviado', protocolo = btrim(p_protocolo), data_envio = p_data_envio, updated_at = now()
   WHERE id = lote.id RETURNING * INTO lote;
  RETURN lote;
END;
$$;
REVOKE ALL ON FUNCTION public.marcar_lote_enviado(UUID, TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.marcar_lote_enviado(UUID, TEXT, DATE) TO authenticated;

-- Tudo o que o arquivo XML do lote precisa, num JSON.
CREATE OR REPLACE FUNCTION public.dados_lote_tiss(p_lote_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  lote public.lotes%ROWTYPE;
  resultado JSONB;
BEGIN
  PERFORM privado.exigir_financeiro();
  SELECT * INTO lote FROM public.lotes WHERE id = p_lote_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lote não encontrado.' USING ERRCODE = '22023'; END IF;
  SELECT jsonb_build_object(
    'numero', lote.numero,
    'tipo', lote.tipo,
    'status', lote.status,
    'data', to_char(lote.created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD'),
    'hora', to_char(lote.created_at AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI:SS'),
    'convenio', jsonb_build_object('nome', co.nome, 'registroAns', co.registro_ans, 'codigoPrestador', co.codigo_prestador,
                                   'versaoTiss', co.versao_tiss, 'tabelaReferencia', co.tabela_referencia),
    'clinica', (SELECT jsonb_build_object('nome', COALESCE(NULLIF(cc.nome, ''), cc.nome_fantasia), 'cnes', cc.cnes)
                  FROM public.configuracoes_clinica cc ORDER BY cc.cnes IS NULL LIMIT 1),
    'guias', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'numeroGuiaPrestador', g.numero_guia_prestador,
        'numeroGuiaOperadora', g.numero_guia_operadora,
        'senha', g.senha_autorizacao,
        'dataAutorizacao', g.autorizacao_data,
        'validadeSenha', g.autorizacao_validade,
        'dataAtendimento', g.data_atendimento,
        'valor', g.valor,
        'carteirinha', pa.carteirinha_numero,
        'procedimento', jsonb_build_object('codigo', COALESCE(cv.codigo, pr.codigo), 'nome', pr.nome, 'tipo', pr.tipo),
        'profissional', jsonb_build_object('nome', pe.nome, 'funcao', pe.funcao, 'numeroConselho', pe.crm, 'uf', pe.uf, 'cbo', pe.cbo)
      ) ORDER BY g.numero_guia_prestador), '[]'::jsonb)
        FROM public.guias g
        JOIN public.pacientes pa ON pa.id = g.paciente_id
        LEFT JOIN public.perfis pe ON pe.id = g.medico_id
        LEFT JOIN public.procedimentos pr ON pr.id = g.procedimento_id
        LEFT JOIN public.convenio_valores cv ON cv.convenio_id = g.convenio_id AND cv.procedimento_id = g.procedimento_id
       WHERE g.lote_id = lote.id)
  ) INTO resultado
  FROM public.convenios co WHERE co.id = lote.convenio_id;
  RETURN resultado;
END;
$$;
REVOKE ALL ON FUNCTION public.dados_lote_tiss(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dados_lote_tiss(UUID) TO authenticated;

COMMIT;
