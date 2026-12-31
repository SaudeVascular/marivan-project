-- Faturamento de convênios (TISS), etapa 2: guias (homologação, 03/12/2026).
--
--   1. procedimentos.exige_autorizacao: o procedimento precisa de senha de
--      autorização prévia da operadora. Vai no catálogo de quem agenda.
--   2. agendamentos ganha a autorização obtida pela Recepção antes do
--      atendimento: senha, validade da senha e número da guia na operadora.
--   3. guias: uma por cobrança de convênio de operadora (não particular).
--      Nasce sozinha com a cobrança (atendimento concluído), com número
--      sequencial da clínica ("número da guia no prestador"), tipo
--      (Consulta para procedimento do tipo Consulta; SP/SADT para exame e
--      procedimento) e a autorização copiada do agendamento. Acompanha a
--      cobrança enquanto Aberta; cobrança cancelada (ou que vira
--      particular) cancela a guia. Leitura e ajuste da autorização:
--      Financeiro e Administrador. Ninguém cria nem apaga direto.
--   4. guias_do_periodo(de, até, convênio): as guias com tudo o que a guia
--      e o lote TISS pedem e a lista do que falta (pendências) — carteirinha,
--      código do procedimento, senha, dados do profissional, do convênio e
--      da clínica. Sem pendência, a guia está pronta para entrar num lote
--      (etapa 3).
BEGIN;

-- 1. Procedimento que exige autorização ---------------------------------------
ALTER TABLE public.procedimentos ADD COLUMN IF NOT EXISTS exige_autorizacao BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN public.procedimentos.exige_autorizacao IS 'Convênio só paga com senha de autorização prévia da operadora.';

DROP FUNCTION IF EXISTS public.catalogo_procedimentos(UUID);
CREATE FUNCTION public.catalogo_procedimentos(p_convenio_id UUID DEFAULT NULL)
RETURNS TABLE (id UUID, nome TEXT, codigo TEXT, tipo TEXT, valor NUMERIC, exige_autorizacao BOOLEAN)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id, p.nome, p.codigo, p.tipo, privado.valor_procedimento(p_convenio_id, p.id), p.exige_autorizacao
    FROM public.procedimentos p
   WHERE p.ativo AND public.current_user_ativo()
   ORDER BY p.nome;
$$;
REVOKE ALL ON FUNCTION public.catalogo_procedimentos(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.catalogo_procedimentos(UUID) TO authenticated;

-- 2. Autorização no agendamento -------------------------------------------------
ALTER TABLE public.agendamentos
  ADD COLUMN IF NOT EXISTS senha_autorizacao TEXT,
  ADD COLUMN IF NOT EXISTS autorizacao_validade DATE,
  ADD COLUMN IF NOT EXISTS numero_guia_operadora TEXT;
ALTER TABLE public.agendamentos DROP CONSTRAINT IF EXISTS agendamentos_autorizacao_formato;
ALTER TABLE public.agendamentos ADD CONSTRAINT agendamentos_autorizacao_formato CHECK (
  (senha_autorizacao IS NULL OR senha_autorizacao ~ '^[0-9A-Za-z]{1,20}$')
  AND (numero_guia_operadora IS NULL OR numero_guia_operadora ~ '^[0-9A-Za-z]{1,20}$')
);

-- 3. Guias ---------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.guias_numero_seq;
REVOKE ALL ON SEQUENCE public.guias_numero_seq FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.guias (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cobranca_id            UUID NOT NULL UNIQUE REFERENCES public.cobrancas(id) ON DELETE CASCADE,
  agendamento_id         UUID REFERENCES public.agendamentos(id) ON DELETE SET NULL,
  paciente_id            UUID NOT NULL REFERENCES public.pacientes(id),
  convenio_id            UUID NOT NULL REFERENCES public.convenios(id),
  medico_id              UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  procedimento_id        UUID REFERENCES public.procedimentos(id) ON DELETE SET NULL,
  tipo                   TEXT NOT NULL CHECK (tipo IN ('Consulta', 'SP/SADT')),
  numero_guia_prestador  TEXT NOT NULL UNIQUE DEFAULT lpad(nextval('public.guias_numero_seq')::text, 8, '0'),
  numero_guia_operadora  TEXT CHECK (numero_guia_operadora IS NULL OR numero_guia_operadora ~ '^[0-9A-Za-z]{1,20}$'),
  senha_autorizacao      TEXT CHECK (senha_autorizacao IS NULL OR senha_autorizacao ~ '^[0-9A-Za-z]{1,20}$'),
  autorizacao_validade   DATE,
  data_atendimento       DATE NOT NULL,
  valor                  NUMERIC(10,2) NOT NULL DEFAULT 0,
  status                 TEXT NOT NULL DEFAULT 'Aberta' CHECK (status IN ('Aberta', 'Cancelada')),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_guias_convenio_data ON public.guias (convenio_id, data_atendimento);

ALTER TABLE public.guias ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "ver guias" ON public.guias;
CREATE POLICY "ver guias" ON public.guias FOR SELECT TO authenticated
  USING (COALESCE(public.current_user_ativo(), false) AND public.current_user_funcao() IN ('Financeiro', 'Administrador'));
DROP POLICY IF EXISTS "ajustar autorizacao da guia" ON public.guias;
CREATE POLICY "ajustar autorizacao da guia" ON public.guias FOR UPDATE TO authenticated
  USING (COALESCE(public.current_user_ativo(), false) AND public.current_user_funcao() IN ('Financeiro', 'Administrador'))
  WITH CHECK (COALESCE(public.current_user_ativo(), false) AND public.current_user_funcao() IN ('Financeiro', 'Administrador'));
REVOKE ALL ON public.guias FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.guias TO authenticated;
-- Só a autorização se ajusta à mão; o resto acompanha a cobrança.
GRANT UPDATE (numero_guia_operadora, senha_autorizacao, autorizacao_validade) ON public.guias TO authenticated;

CREATE OR REPLACE FUNCTION privado.guia_tocar()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'Cancelada' AND NEW IS DISTINCT FROM OLD
     AND current_setting('pep.sincronizar_guia', true) IS DISTINCT FROM 'sim' THEN
    RAISE EXCEPTION 'Guia cancelada não pode ser alterada.' USING ERRCODE = '22023';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
GRANT EXECUTE ON FUNCTION privado.guia_tocar() TO authenticated;
DROP TRIGGER IF EXISTS trg_guia_tocar ON public.guias;
CREATE TRIGGER trg_guia_tocar BEFORE UPDATE ON public.guias
  FOR EACH ROW EXECUTE FUNCTION privado.guia_tocar();

-- A guia acompanha a cobrança.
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
     WHERE cobranca_id = NEW.id;
  ELSE
    IF NEW.agendamento_id IS NOT NULL THEN
      SELECT * INTO ag FROM public.agendamentos WHERE id = NEW.agendamento_id;
    END IF;
    INSERT INTO public.guias (cobranca_id, agendamento_id, paciente_id, convenio_id, medico_id, procedimento_id,
                              tipo, numero_guia_operadora, senha_autorizacao, autorizacao_validade,
                              data_atendimento, valor)
    VALUES (NEW.id, NEW.agendamento_id, NEW.paciente_id, NEW.convenio_id, NEW.medico_id, NEW.procedimento_id,
            v_tipo, ag.numero_guia_operadora, ag.senha_autorizacao, ag.autorizacao_validade,
            NEW.data_cobranca, NEW.valor);
  END IF;
  PERFORM set_config('pep.sincronizar_guia', '', true);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_sincronizar_guia ON public.cobrancas;
CREATE TRIGGER trg_sincronizar_guia AFTER INSERT OR UPDATE OF convenio_id, procedimento_id, medico_id, valor, status, data_cobranca
  ON public.cobrancas FOR EACH ROW EXECUTE FUNCTION privado.sincronizar_guia();

-- Autorização registrada (ou corrigida) no agendamento chega à guia aberta.
CREATE OR REPLACE FUNCTION privado.autorizacao_para_guia()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.guias
     SET senha_autorizacao = NEW.senha_autorizacao, autorizacao_validade = NEW.autorizacao_validade,
         numero_guia_operadora = NEW.numero_guia_operadora
   WHERE agendamento_id = NEW.id AND status = 'Aberta';
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_autorizacao_para_guia ON public.agendamentos;
CREATE TRIGGER trg_autorizacao_para_guia
  AFTER UPDATE OF senha_autorizacao, autorizacao_validade, numero_guia_operadora ON public.agendamentos
  FOR EACH ROW WHEN (NEW.senha_autorizacao IS DISTINCT FROM OLD.senha_autorizacao
                     OR NEW.autorizacao_validade IS DISTINCT FROM OLD.autorizacao_validade
                     OR NEW.numero_guia_operadora IS DISTINCT FROM OLD.numero_guia_operadora)
  EXECUTE FUNCTION privado.autorizacao_para_guia();

-- Cobranças de convênio ainda não canceladas ganham a guia.
INSERT INTO public.guias (cobranca_id, agendamento_id, paciente_id, convenio_id, medico_id, procedimento_id,
                          tipo, numero_guia_operadora, senha_autorizacao, autorizacao_validade, data_atendimento, valor)
SELECT c.id, c.agendamento_id, c.paciente_id, c.convenio_id, c.medico_id, c.procedimento_id,
       CASE WHEN p.tipo = 'Consulta' OR p.id IS NULL THEN 'Consulta' ELSE 'SP/SADT' END,
       a.numero_guia_operadora, a.senha_autorizacao, a.autorizacao_validade, c.data_cobranca, c.valor
  FROM public.cobrancas c
  LEFT JOIN public.procedimentos p ON p.id = c.procedimento_id
  LEFT JOIN public.agendamentos a ON a.id = c.agendamento_id
 WHERE c.status <> 'Cancelado' AND c.convenio_id IS NOT NULL AND NOT privado.cobranca_particular(c.convenio_id)
   AND NOT EXISTS (SELECT 1 FROM public.guias g WHERE g.cobranca_id = c.id);

-- 4. Guias com o que falta -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.guias_do_periodo(p_de DATE, p_ate DATE, p_convenio_id UUID DEFAULT NULL)
RETURNS TABLE (
  id UUID, cobranca_id UUID, numero_guia_prestador TEXT, numero_guia_operadora TEXT, tipo TEXT, status TEXT,
  data_atendimento DATE, valor NUMERIC, senha_autorizacao TEXT, autorizacao_validade DATE, exige_autorizacao BOOLEAN,
  paciente_id UUID, paciente_nome TEXT, carteirinha_numero TEXT, carteirinha_validade DATE,
  convenio_id UUID, convenio_nome TEXT, profissional_nome TEXT, procedimento_nome TEXT, procedimento_codigo TEXT,
  pendencias TEXT[]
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
         array_remove(ARRAY[
           CASE WHEN pa.carteirinha_numero IS NULL THEN 'Nº da carteirinha do paciente' END,
           CASE WHEN pa.carteirinha_validade < g.data_atendimento THEN 'Carteirinha vencida na data do atendimento' END,
           CASE WHEN g.procedimento_id IS NULL THEN 'Procedimento' END,
           CASE WHEN g.procedimento_id IS NOT NULL AND COALESCE(cv.codigo, pr.codigo) IS NULL THEN 'Código do procedimento (TUSS)' END,
           CASE WHEN g.valor <= 0 THEN 'Valor do procedimento na tabela do convênio' END,
           CASE WHEN pr.exige_autorizacao AND g.senha_autorizacao IS NULL THEN 'Senha de autorização' END,
           CASE WHEN g.senha_autorizacao IS NOT NULL AND g.autorizacao_validade < g.data_atendimento THEN 'Senha de autorização vencida' END,
           CASE WHEN g.medico_id IS NULL THEN 'Profissional' END,
           CASE WHEN g.medico_id IS NOT NULL AND (COALESCE(pe.crm, '') = '' OR COALESCE(pe.uf, '') = '') THEN 'Conselho e UF do profissional' END,
           CASE WHEN g.medico_id IS NOT NULL AND pe.cbo IS NULL THEN 'CBO do profissional' END,
           CASE WHEN co.registro_ans IS NULL THEN 'Registro ANS do convênio' END,
           CASE WHEN co.codigo_prestador IS NULL THEN 'Código da clínica no convênio' END,
           CASE WHEN co.versao_tiss IS NULL THEN 'Versão TISS do convênio' END,
           CASE WHEN NOT EXISTS (SELECT 1 FROM public.configuracoes_clinica cc WHERE cc.cnes IS NOT NULL) THEN 'CNES da clínica' END
         ], NULL)
    FROM public.guias g
    JOIN public.pacientes pa ON pa.id = g.paciente_id
    JOIN public.convenios co ON co.id = g.convenio_id
    LEFT JOIN public.perfis pe ON pe.id = g.medico_id
    LEFT JOIN public.procedimentos pr ON pr.id = g.procedimento_id
    LEFT JOIN public.convenio_valores cv ON cv.convenio_id = g.convenio_id AND cv.procedimento_id = g.procedimento_id
   WHERE g.data_atendimento BETWEEN p_de AND p_ate
     AND (p_convenio_id IS NULL OR g.convenio_id = p_convenio_id)
   ORDER BY g.data_atendimento, g.numero_guia_prestador;
END;
$$;
REVOKE ALL ON FUNCTION public.guias_do_periodo(DATE, DATE, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guias_do_periodo(DATE, DATE, UUID) TO authenticated;

COMMIT;
