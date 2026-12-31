-- Carteirinha do convênio corrigida pelo Financeiro (homologação,
-- 31/12/2026).
--
-- O Financeiro (faturamento) não edita o cadastro do paciente, mas a
-- pendência mais comum antes de fechar um lote é a carteirinha: número
-- errado ou validade vencida. Esta função muda SÓ esses dois campos.
--
--   1. atualizar_carteirinha(paciente, versão, número, validade): Financeiro,
--      Administrador e Recepção; versão do cadastro obrigatória (quem editou
--      antes vence com aviso, como em atualizar_paciente); mesmo formato da
--      migração 64; auditada pelo trigger de auditoria de pacientes.
--   2. versionar_paciente passa a contar a carteirinha como alteração do
--      cadastro (faltou na migração 64): mudar a carteirinha sobe a versão,
--      e uma edição concorrente do cadastro recebe o aviso de conflito em
--      vez de sobrescrevê-la.
BEGIN;

CREATE OR REPLACE FUNCTION public.versionar_paciente()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.versao_cadastro := 1;
    NEW.versao_clinica := 1;
    RETURN NEW;
  END IF;

  IF current_user = 'authenticated'
     AND COALESCE(current_setting('pep.atualizar_paciente', true), '') <> 'sim' THEN
    RAISE EXCEPTION 'Atualize o paciente pela função atualizar_paciente (com a versão que estava na tela).'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.versao_cadastro IS DISTINCT FROM OLD.versao_cadastro THEN
    RAISE EXCEPTION 'O cadastro deste paciente foi alterado por outra pessoa enquanto você editava.'
      USING ERRCODE = 'P4090', DETAIL = format('versao_cadastro atual: %s', OLD.versao_cadastro);
  END IF;
  IF NEW.versao_clinica IS DISTINCT FROM OLD.versao_clinica THEN
    RAISE EXCEPTION 'Os dados clínicos deste paciente foram alterados por outra pessoa enquanto você editava.'
      USING ERRCODE = 'P4090', DETAIL = format('versao_clinica atual: %s', OLD.versao_clinica);
  END IF;

  IF (NEW.nome, NEW.cpf, NEW.nascimento, NEW.nome_mae, NEW.telefone, NEW.convenio, NEW.convenio_id,
      NEW.cep, NEW.endereco, NEW.numero, NEW.complemento, NEW.cns, NEW.ativo,
      NEW.carteirinha_numero, NEW.carteirinha_validade)
     IS DISTINCT FROM
     (OLD.nome, OLD.cpf, OLD.nascimento, OLD.nome_mae, OLD.telefone, OLD.convenio, OLD.convenio_id,
      OLD.cep, OLD.endereco, OLD.numero, OLD.complemento, OLD.cns, OLD.ativo,
      OLD.carteirinha_numero, OLD.carteirinha_validade) THEN
    NEW.versao_cadastro := OLD.versao_cadastro + 1;
  END IF;

  IF (NEW.alergias, NEW.has, NEW.dm, NEW.dac, NEW.dislipidemia, NEW.tabagismo, NEW.etilismo,
      NEW.cirurgias, NEW.medicamentos_uso, NEW.outras_comorbidades)
     IS DISTINCT FROM
     (OLD.alergias, OLD.has, OLD.dm, OLD.dac, OLD.dislipidemia, OLD.tabagismo, OLD.etilismo,
      OLD.cirurgias, OLD.medicamentos_uso, OLD.outras_comorbidades) THEN
    NEW.versao_clinica := OLD.versao_clinica + 1;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.atualizar_carteirinha(
  p_paciente_id UUID, p_versao_esperada INTEGER, p_numero TEXT, p_validade DATE
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_numero TEXT := NULLIF(upper(regexp_replace(COALESCE(p_numero, ''), '[^0-9A-Za-z]', '', 'g')), '');
  v_versao INTEGER;
BEGIN
  IF NOT (COALESCE(public.current_user_ativo(), false)
          AND COALESCE(public.current_user_funcao() IN ('Financeiro', 'Administrador', 'Recepcionista'), false)) THEN
    RAISE EXCEPTION 'Somente Financeiro, Recepção ou Administrador corrige a carteirinha.' USING ERRCODE = '42501';
  END IF;
  IF p_versao_esperada IS NULL OR p_versao_esperada < 1 THEN
    RAISE EXCEPTION 'Recarregue o paciente antes de corrigir a carteirinha.' USING ERRCODE = '22023';
  END IF;
  IF v_numero IS NULL THEN
    RAISE EXCEPTION 'Informe o número da carteirinha.' USING ERRCODE = '22023';
  END IF;
  -- versao_cadastro = a esperada: diferente da atual, versionar_paciente avisa o conflito (P4090).
  UPDATE public.pacientes
     SET carteirinha_numero = v_numero, carteirinha_validade = p_validade, versao_cadastro = p_versao_esperada
   WHERE id = p_paciente_id AND ativo
  RETURNING versao_cadastro INTO v_versao;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Paciente não encontrado ou desativado.' USING ERRCODE = '22023';
  END IF;
  RETURN v_versao;
END;
$$;
REVOKE ALL ON FUNCTION public.atualizar_carteirinha(UUID, INTEGER, TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atualizar_carteirinha(UUID, INTEGER, TEXT, DATE) TO authenticated;

COMMIT;
