-- =====================================================================
-- Verificação somente-leitura das correções P0.
-- Pode ser executada no SQL Editor depois das migrações de segurança.
-- Se algo estiver ausente ou amplo demais, a consulta falha com uma
-- mensagem explícita. Nenhum dado ou objeto do banco é alterado.
-- =====================================================================

DO $$
DECLARE
  trigger_pacientes_ok BOOLEAN;
  trigger_perfis_ok BOOLEAN;
  trigger_consultas_ok BOOLEAN;
  funcao_pacientes TEXT;
  funcao_consultas TEXT;
  funcao_usuario TEXT;
BEGIN
  IF to_regclass('public.pacientes_view') IS NULL
     OR to_regclass('public.perfis_view') IS NULL THEN
    RAISE EXCEPTION 'P0 incompleto: views seguras ausentes';
  END IF;

  IF has_column_privilege('authenticated', 'public.pacientes', 'alergias', 'SELECT') THEN
    RAISE EXCEPTION 'P0 inseguro: authenticated ainda lê pacientes.alergias diretamente';
  END IF;

  IF has_column_privilege('authenticated', 'public.pacientes', 'outras_comorbidades', 'SELECT') THEN
    RAISE EXCEPTION 'P0 inseguro: authenticated ainda lê pacientes.outras_comorbidades diretamente';
  END IF;

  -- Migração 36: auditoria guarda linhas inteiras (conteúdo clínico,
  -- assinaturas) — só pode ser lida pela auditoria_view mascarada.
  IF has_table_privilege('authenticated', 'public.auditoria', 'SELECT')
     OR to_regclass('public.auditoria_view') IS NULL THEN
    RAISE EXCEPTION 'P0 inseguro: auditoria legível diretamente (aplique a migração 36)';
  END IF;

  -- Migrações 41/42: paciente só é editado pela função, que precisa
  -- obedecer à RLS de quem chama (SECURITY DEFINER a contornaria).
  IF to_regprocedure('public.atualizar_paciente(uuid,text,integer,jsonb)') IS NULL
     OR (SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure('public.atualizar_paciente(uuid,text,integer,jsonb)'))
     OR has_function_privilege('anon', 'public.atualizar_paciente(uuid,text,integer,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P0 inseguro: atualizar_paciente ausente, SECURITY DEFINER ou aberta a anon (aplique a migração 41)';
  END IF;
  IF position('pep.atualizar_paciente' IN pg_get_functiondef('public.versionar_paciente()'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'P0 inseguro: UPDATE direto em pacientes sem conferência de versão (aplique a migração 42)';
  END IF;
  IF position('identidade_profissional_validada' IN pg_get_functiondef('public.validar_consulta_clinica()'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'P0 inseguro: assinatura sem validar a identidade profissional (aplique a migração 44)';
  END IF;
  IF to_regprocedure('privado.registrar_acesso_interno(uuid,text,text,uuid)') IS NULL
     OR position('paciente_id = p_paciente_id' IN pg_get_functiondef('privado.registrar_acesso_interno(uuid,text,text,uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'P0 inseguro: acesso aceita registro de outro paciente (aplique as migrações 43 e 48)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.consultas'::regclass AND polname = 'ver consultas'
                   AND pg_get_expr(polqual, polrelid) LIKE '%pep.leitura_clinica%') THEN
    RAISE EXCEPTION 'P0 inseguro: registros clínicos legíveis sem registro de acesso (aplique a migração 48)';
  END IF;
  IF to_regprocedure('public.ler_registros_paciente(uuid,integer,integer)') IS NULL
     OR has_function_privilege('anon', 'public.ler_registros_paciente(uuid,integer,integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.exportar_clinica(integer,integer)', 'EXECUTE')
     OR has_schema_privilege('anon', 'privado', 'USAGE') THEN
    RAISE EXCEPTION 'P0 inseguro: leitura/exportação ausente ou aberta a anon (aplique a migração 48)';
  END IF;
  IF to_regprocedure('public.catalogo_procedimentos(uuid)') IS NULL
     OR has_function_privilege('anon', 'public.catalogo_procedimentos(uuid)', 'EXECUTE')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_gerar_cobranca_do_agendamento') THEN
    RAISE EXCEPTION 'P0 inseguro: agenda sem geração de cobrança, ou catálogo aberto a anon (aplique a migração 49)';
  END IF;
  IF to_regclass('public.repasse_profissional') IS NULL
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.repasse_profissional'::regclass)
     OR has_table_privilege('anon', 'public.repasse_profissional', 'SELECT')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_repasse_da_cobranca' AND tgrelid = 'public.cobrancas'::regclass)
     OR to_regprocedure('public.relatorio_producao(date,date,uuid)') IS NULL
     OR has_function_privilege('anon', 'public.relatorio_producao(date,date,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.importar_tabela_convenio(uuid,jsonb,boolean)', 'EXECUTE')
     OR to_regprocedure('public.importar_procedimentos(jsonb)') IS NULL
     OR has_function_privilege('anon', 'public.importar_procedimentos(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P0 inseguro: repasse por profissional ou relatório de produção ausente ou aberto a anon (aplique as migrações 50 e 51)';
  END IF;
  IF to_regprocedure('public.receber_atendimento(uuid,numeric,text)') IS NULL
     OR has_function_privilege('anon', 'public.receber_atendimento(uuid,numeric,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.pagamentos_do_dia(date)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.resumo_financeiro(date,date,uuid)', 'EXECUTE')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_validar_desconto_glosa' AND tgrelid = 'public.cobrancas'::regclass) THEN
    RAISE EXCEPTION 'P0 inseguro: recebimento/desconto/glosa ausente ou aberto a anon (aplique a migração 54)';
  END IF;
  IF to_regprocedure('public.ler_paciente_clinico(uuid)') IS NULL
     OR has_function_privilege('anon', 'public.ler_paciente_clinico(uuid)', 'EXECUTE')
     OR position('leitura_clinica_liberada' IN pg_get_viewdef('public.pacientes_view'::regclass)) = 0 THEN
    RAISE EXCEPTION 'P0 inseguro: antecedentes legíveis sem registro de acesso (aplique a migração 57)';
  END IF;
  IF to_regclass('public.horarios_atendimento') IS NULL
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.horarios_atendimento'::regclass)
     OR has_table_privilege('anon', 'public.horarios_atendimento', 'SELECT')
     OR has_function_privilege('anon', 'public.definir_horarios_atendimento(uuid,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P0 inseguro: horário de atendimento ausente ou aberto a anon (aplique a migração 58)';
  END IF;
  IF to_regprocedure('public.remarcar_agendamento(uuid,integer,date,text,uuid,uuid)') IS NULL
     OR has_function_privilege('anon', 'public.remarcar_agendamento(uuid,integer,date,text,uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P0 inseguro: remarcação ausente ou aberta a anon (aplique a migração 59)';
  END IF;
  IF to_regclass('public.cobranca_pagamentos') IS NULL
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.cobranca_pagamentos'::regclass)
     OR has_table_privilege('anon', 'public.cobranca_pagamentos', 'SELECT')
     OR has_table_privilege('authenticated', 'public.cobranca_pagamentos', 'INSERT')
     OR to_regprocedure('public.receber_atendimento(uuid,numeric,jsonb)') IS NULL
     OR has_function_privilege('anon', 'public.receber_atendimento(uuid,numeric,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P0 inseguro: pagamento em mais de uma forma ausente ou aberto (aplique a migração 63)';
  END IF;
  IF to_regclass('public.guias') IS NULL
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.guias'::regclass)
     OR has_table_privilege('anon', 'public.guias', 'SELECT')
     OR has_table_privilege('authenticated', 'public.guias', 'INSERT')
     OR has_table_privilege('authenticated', 'public.guias', 'DELETE')
     OR has_function_privilege('anon', 'public.guias_do_periodo(date,date,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P0 inseguro: guias de convênio ausentes ou abertas (aplique a migração 65)';
  END IF;
  IF to_regclass('public.lotes') IS NULL
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.lotes'::regclass)
     OR has_table_privilege('anon', 'public.lotes', 'SELECT')
     OR has_table_privilege('authenticated', 'public.lotes', 'INSERT')
     OR has_function_privilege('anon', 'public.criar_lote(uuid,text,uuid[])', 'EXECUTE')
     OR has_function_privilege('anon', 'public.dados_lote_tiss(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P0 inseguro: lotes de guias ausentes ou abertos (aplique a migração 66)';
  END IF;
  IF to_regprocedure('public.atualizar_carteirinha(uuid,integer,text,date)') IS NULL
     OR has_function_privilege('anon', 'public.atualizar_carteirinha(uuid,integer,text,date)', 'EXECUTE') THEN
    RAISE EXCEPTION 'P0 inseguro: correção da carteirinha ausente ou aberta a anon (aplique a migração 69)';
  END IF;
  IF to_regclass('public.agenda_bloqueios') IS NULL
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.agenda_bloqueios'::regclass)
     OR has_table_privilege('anon', 'public.agenda_bloqueios', 'SELECT')
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_recusar_horario_bloqueado' AND tgrelid = 'public.agendamentos'::regclass) THEN
    RAISE EXCEPTION 'P0 inseguro: bloqueio de agenda ausente ou aberto a anon (aplique a migração 71)';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_validar_agendamento' AND tgrelid = 'public.agendamentos'::regclass)
     OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_validar_cobranca' AND tgrelid = 'public.cobrancas'::regclass)
     OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'pacientes_operacao_id_key') THEN
    RAISE EXCEPTION 'P0 inseguro: agenda/cobranças sem versão e transições, ou criação sem idempotência (aplique a migração 47)';
  END IF;

  IF has_column_privilege('authenticated', 'public.perfis', 'cpf', 'SELECT') THEN
    RAISE EXCEPTION 'P0 inseguro: authenticated ainda lê perfis.cpf diretamente';
  END IF;

  IF NOT has_table_privilege('authenticated', 'public.pacientes_view', 'SELECT')
     OR NOT has_table_privilege('authenticated', 'public.perfis_view', 'SELECT') THEN
    RAISE EXCEPTION 'P0 incompleto: authenticated não consegue ler uma das views seguras';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.pacientes'::regclass
      AND tgname = 'trg_proteger_dados_clinicos_paciente'
      AND tgenabled <> 'D' AND NOT tgisinternal
  ) INTO trigger_pacientes_ok;

  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.perfis'::regclass
      AND tgname = 'trg_proteger_campos_seguranca_perfil'
      AND tgenabled <> 'D' AND NOT tgisinternal
  ) INTO trigger_perfis_ok;

  SELECT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.consultas'::regclass
      AND tgname = 'trg_validar_consulta_clinica'
      AND tgenabled <> 'D' AND NOT tgisinternal
  ) INTO trigger_consultas_ok;

  IF NOT trigger_pacientes_ok OR NOT trigger_perfis_ok OR NOT trigger_consultas_ok THEN
    RAISE EXCEPTION 'P0 incompleto: um ou mais triggers de segurança estão ausentes/desativados';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'perfis'
      AND policyname = 'inserir perfis'
  ) THEN
    RAISE EXCEPTION 'P0 inseguro: policy antiga de inserção direta de perfis ainda existe';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'pacientes'
      AND cmd = 'DELETE'
  ) THEN
    RAISE EXCEPTION 'P0 inseguro: exclusão física de pacientes ainda está exposta por RLS';
  END IF;

  SELECT pg_get_functiondef('public.proteger_dados_clinicos_paciente()'::regprocedure)
    INTO funcao_pacientes;
  SELECT pg_get_functiondef('public.validar_consulta_clinica()'::regprocedure)
    INTO funcao_consultas;
  SELECT pg_get_functiondef('public.criar_perfil_usuario()'::regprocedure)
    INTO funcao_usuario;

  IF position('NEW.alergias := OLD.alergias' IN funcao_pacientes) = 0 THEN
    RAISE EXCEPTION 'Hotfix da Recepção ausente: dados clínicos não são preservados';
  END IF;

  IF position('NEW.outras_comorbidades := OLD.outras_comorbidades' IN funcao_pacientes) = 0 THEN
    RAISE EXCEPTION 'Proteção de outras comorbidades ausente para perfis administrativos';
  END IF;

  IF position('NEW.created_by := auth.uid()' IN funcao_consultas) = 0
     OR position('NEW.assinado_por_nome := profissional_nome' IN funcao_consultas) = 0 THEN
    RAISE EXCEPTION 'P0 incompleto: autoria/assinatura ainda não estão controladas pelo banco';
  END IF;

  IF position('''Pendente''' IN funcao_usuario) = 0
     OR position('false' IN lower(funcao_usuario)) = 0 THEN
    RAISE EXCEPTION 'P0 incompleto: novos perfis não nascem pendentes e inativos';
  END IF;
END;
$$;

DO $$
DECLARE
  definicao TEXT;
BEGIN
  SELECT pg_get_functiondef('public.proteger_campos_seguranca_perfil()'::regprocedure)
    INTO definicao;
  IF definicao ILIKE '%service_role%' THEN
    RAISE EXCEPTION 'Trigger de perfis ainda contém bypass de service_role';
  END IF;
END;
$$;

SELECT
  'OK' AS resultado,
  'Views, privilégios, policies, triggers, autoria, assinatura e hotfix da Recepção validados.' AS verificacao;
