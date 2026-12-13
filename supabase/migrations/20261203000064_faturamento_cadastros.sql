-- Faturamento de convênios (TISS), etapa 1: cadastros (homologação,
-- 03/12/2026).
--
-- Dados que as guias e os lotes TISS pedem e que ainda não tinham lugar
-- (CNS, Registro ANS, código da clínica na operadora e CBO já existem —
-- migrações 34 e 50):
--   * pacientes.carteirinha_numero / carteirinha_validade: carteira do
--     beneficiário no convênio (campos 8 e 9 da guia SP/SADT). Entram no
--     grupo "cadastro" de atualizar_paciente e na pacientes_view.
--   * convenios.versao_tiss: versão do padrão TISS que a operadora aceita
--     (vai no cabeçalho do lote XML); convenios.dia_fechamento: dia do mês
--     em que o lote é fechado e enviado.
--   * configuracoes_clinica.cnes: CNES da clínica (7 dígitos), na guia e
--     no lote.
BEGIN;

ALTER TABLE public.pacientes ADD COLUMN IF NOT EXISTS carteirinha_numero TEXT;
ALTER TABLE public.pacientes ADD COLUMN IF NOT EXISTS carteirinha_validade DATE;
ALTER TABLE public.pacientes DROP CONSTRAINT IF EXISTS pacientes_carteirinha_formato;
ALTER TABLE public.pacientes ADD CONSTRAINT pacientes_carteirinha_formato
  CHECK (carteirinha_numero IS NULL OR carteirinha_numero ~ '^[0-9A-Za-z]{1,20}$');
COMMENT ON COLUMN public.pacientes.carteirinha_numero IS 'Número da carteira do beneficiário no convênio (até 20 letras/dígitos), campo 8 da guia SP/SADT.';
COMMENT ON COLUMN public.pacientes.carteirinha_validade IS 'Validade da carteira do beneficiário, campo 9 da guia SP/SADT.';

ALTER TABLE public.convenios ADD COLUMN IF NOT EXISTS versao_tiss TEXT;
ALTER TABLE public.convenios ADD COLUMN IF NOT EXISTS dia_fechamento SMALLINT;
ALTER TABLE public.convenios DROP CONSTRAINT IF EXISTS convenios_versao_tiss_formato;
ALTER TABLE public.convenios ADD CONSTRAINT convenios_versao_tiss_formato
  CHECK (versao_tiss IS NULL OR versao_tiss ~ '^[0-9]\.[0-9]{2}\.[0-9]{2}$');
ALTER TABLE public.convenios DROP CONSTRAINT IF EXISTS convenios_dia_fechamento_valido;
ALTER TABLE public.convenios ADD CONSTRAINT convenios_dia_fechamento_valido
  CHECK (dia_fechamento IS NULL OR dia_fechamento BETWEEN 1 AND 31);
COMMENT ON COLUMN public.convenios.versao_tiss IS 'Versão do padrão TISS aceita pela operadora (ex.: 4.01.00), no cabeçalho do lote.';
COMMENT ON COLUMN public.convenios.dia_fechamento IS 'Dia do mês em que o lote de guias é fechado e enviado à operadora.';

ALTER TABLE public.configuracoes_clinica ADD COLUMN IF NOT EXISTS cnes TEXT;
ALTER TABLE public.configuracoes_clinica DROP CONSTRAINT IF EXISTS configuracoes_clinica_cnes_formato;
ALTER TABLE public.configuracoes_clinica ADD CONSTRAINT configuracoes_clinica_cnes_formato
  CHECK (cnes IS NULL OR cnes ~ '^[0-9]{7}$');
COMMENT ON COLUMN public.configuracoes_clinica.cnes IS 'Cadastro Nacional de Estabelecimentos de Saúde (7 dígitos).';

-- Mesma view da migração 57, com a carteirinha no fim.
CREATE OR REPLACE VIEW public.pacientes_view
WITH (security_barrier = true, security_invoker = false) AS
SELECT
  p.id, p.nome, p.cpf, p.nascimento, p.nome_mae, p.telefone,
  p.convenio_id, c.nome AS convenio_nome, p.cep, p.endereco,
  p.ativo, p.created_by, p.created_at, p.updated_at,
  CASE WHEN privado.leitura_clinica_liberada() THEN p.alergias END AS alergias,
  CASE WHEN privado.leitura_clinica_liberada() THEN p.has END AS has,
  CASE WHEN privado.leitura_clinica_liberada() THEN p.dm END AS dm,
  CASE WHEN privado.leitura_clinica_liberada() THEN p.dac END AS dac,
  CASE WHEN privado.leitura_clinica_liberada() THEN p.dislipidemia END AS dislipidemia,
  CASE WHEN privado.leitura_clinica_liberada() THEN p.tabagismo END AS tabagismo,
  CASE WHEN privado.leitura_clinica_liberada() THEN p.etilismo END AS etilismo,
  CASE WHEN privado.leitura_clinica_liberada() THEN p.cirurgias END AS cirurgias,
  CASE WHEN privado.leitura_clinica_liberada() THEN p.medicamentos_uso END AS medicamentos_uso,
  CASE WHEN privado.leitura_clinica_liberada() THEN p.outras_comorbidades END AS outras_comorbidades,
  p.numero,
  p.complemento,
  p.cns,
  c.registro_ans AS convenio_registro_ans,
  p.versao_cadastro,
  p.versao_clinica,
  p.carteirinha_numero,
  p.carteirinha_validade
FROM public.pacientes p
LEFT JOIN public.convenios c ON c.id = p.convenio_id
WHERE public.current_user_ativo();

REVOKE ALL ON public.pacientes_view FROM anon;
GRANT SELECT ON public.pacientes_view TO authenticated;

-- Mesma função da migração 41, com a carteirinha no grupo "cadastro".
CREATE OR REPLACE FUNCTION public.atualizar_paciente(
  p_id UUID, p_grupo TEXT, p_versao_esperada INTEGER, p_dados JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  campos TEXT[];
  faltando TEXT[];
  sobrando TEXT[];
  r public.pacientes;
BEGIN
  IF p_versao_esperada IS NULL OR p_versao_esperada < 1 THEN
    RAISE EXCEPTION 'Recarregue o paciente antes de editar: a versão que estava na tela não foi informada.'
      USING ERRCODE = '22023';
  END IF;
  IF p_dados IS NULL OR jsonb_typeof(p_dados) <> 'object' THEN
    RAISE EXCEPTION 'Dados do paciente inválidos.' USING ERRCODE = '22023';
  END IF;

  campos := CASE p_grupo
    WHEN 'cadastro' THEN ARRAY['nome','cpf','nascimento','nome_mae','telefone','convenio_id','cep','endereco','numero','complemento','cns','carteirinha_numero','carteirinha_validade']
    WHEN 'clinico'  THEN ARRAY['alergias','has','dm','dac','dislipidemia','tabagismo','etilismo','cirurgias','medicamentos_uso','outras_comorbidades']
    WHEN 'ativo'    THEN ARRAY['ativo']
  END;
  IF campos IS NULL THEN
    RAISE EXCEPTION 'Grupo de campos desconhecido: %', p_grupo USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(c) INTO faltando FROM unnest(campos) c WHERE NOT p_dados ? c;
  SELECT array_agg(k) INTO sobrando FROM jsonb_object_keys(p_dados) k WHERE k <> ALL (campos);
  IF faltando IS NOT NULL OR sobrando IS NOT NULL THEN
    RAISE EXCEPTION 'Campos inválidos para %: faltando %, fora do grupo %', p_grupo,
      COALESCE(faltando, '{}'), COALESCE(sobrando, '{}') USING ERRCODE = '22023';
  END IF;
  IF p_grupo = 'clinico' AND public.current_user_papel_clinico() IS NULL THEN
    RAISE EXCEPTION 'Perfil sem permissão para alterar dados clínicos.' USING ERRCODE = '42501';
  END IF;

  -- Converte o JSON para os tipos das colunas sem ler a linha atual (o
  -- app não tem SELECT na tabela base, só no id).
  r := jsonb_populate_record(NULL::public.pacientes, p_dados);

  -- Liberação lida pelo gatilho da migração 42; vale só nesta transação.
  PERFORM set_config('pep.atualizar_paciente', 'sim', true);
  IF p_grupo = 'cadastro' THEN
    UPDATE public.pacientes SET
      nome = r.nome, cpf = r.cpf, nascimento = r.nascimento, nome_mae = r.nome_mae,
      telefone = r.telefone, convenio_id = r.convenio_id, cep = r.cep, endereco = r.endereco,
      numero = r.numero, complemento = r.complemento, cns = r.cns,
      carteirinha_numero = r.carteirinha_numero, carteirinha_validade = r.carteirinha_validade,
      versao_cadastro = p_versao_esperada
    WHERE id = p_id;
  ELSIF p_grupo = 'clinico' THEN
    UPDATE public.pacientes SET
      alergias = r.alergias, has = r.has, dm = r.dm, dac = r.dac, dislipidemia = r.dislipidemia,
      tabagismo = r.tabagismo, etilismo = r.etilismo, cirurgias = r.cirurgias,
      medicamentos_uso = r.medicamentos_uso, outras_comorbidades = r.outras_comorbidades,
      versao_clinica = p_versao_esperada
    WHERE id = p_id;
  ELSE
    IF r.ativo IS NULL THEN
      RAISE EXCEPTION 'Informe ativo = true ou false.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.pacientes SET ativo = r.ativo, versao_cadastro = p_versao_esperada WHERE id = p_id;
  END IF;
  IF NOT FOUND THEN
    PERFORM set_config('pep.atualizar_paciente', '', true);
    RAISE EXCEPTION 'Paciente não encontrado ou sem permissão para editar.' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('pep.atualizar_paciente', '', true);
END;
$$;

REVOKE ALL ON FUNCTION public.atualizar_paciente(UUID, TEXT, INTEGER, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atualizar_paciente(UUID, TEXT, INTEGER, JSONB) TO authenticated;

COMMIT;
