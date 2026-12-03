-- Somente banco descartável: fixtures e verificações são revertidas no final.
-- Migração 65: guia nasce com a cobrança de convênio, com a autorização do
-- agendamento, e lista o que falta para ser faturada.
BEGIN;
SELECT set_config('pep.leitura_clinica', 'sim', true);
INSERT INTO auth.users (id, email) VALUES
 ('e1000000-0000-4000-8000-000000000001', 'medica-gu@example.invalid'),
 ('e1000000-0000-4000-8000-000000000002', 'recepcao-gu@example.invalid'),
 ('e1000000-0000-4000-8000-000000000003', 'financeiro-gu@example.invalid');
SET LOCAL session_replication_role = replica;
UPDATE public.perfis SET ativo = true, funcao = 'Médico', nome = 'Médica GU', crm = '123', uf = 'BA', cbo = NULL WHERE id = 'e1000000-0000-4000-8000-000000000001';
UPDATE public.perfis SET ativo = true, funcao = 'Recepcionista', nome = 'Recepção GU' WHERE id = 'e1000000-0000-4000-8000-000000000002';
UPDATE public.perfis SET ativo = true, funcao = 'Financeiro', nome = 'Financeiro GU' WHERE id = 'e1000000-0000-4000-8000-000000000003';
SET LOCAL session_replication_role = origin;
INSERT INTO public.convenios (id, nome, registro_ans) VALUES ('e1000000-0000-4000-8000-000000000030', 'Convênio GU', '123456');
INSERT INTO public.procedimentos (id, nome, tipo, codigo, exige_autorizacao) VALUES
 ('e1000000-0000-4000-8000-000000000040', 'Consulta GU', 'Consulta', '10101012', false),
 ('e1000000-0000-4000-8000-000000000041', 'Ecocardiograma GU', 'Exame', NULL, true);
INSERT INTO public.convenio_valores (convenio_id, procedimento_id, valor) VALUES
 ('e1000000-0000-4000-8000-000000000030', 'e1000000-0000-4000-8000-000000000040', 150),
 ('e1000000-0000-4000-8000-000000000030', 'e1000000-0000-4000-8000-000000000041', 400);
INSERT INTO public.pacientes (id, nome, convenio_id) VALUES ('e1000000-0000-4000-8000-000000000010', 'Paciente GU', 'e1000000-0000-4000-8000-000000000030');

CREATE FUNCTION pg_temp.assert_ok(ok BOOLEAN, mensagem TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FALHOU: %', mensagem; END IF; END;
$$;
CREATE FUNCTION pg_temp.como(usuario UUID) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', usuario::TEXT, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', usuario, 'role', 'authenticated')::TEXT, true);
END;
$$;
CREATE FUNCTION pg_temp.erro(comando TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN EXECUTE comando; RETURN 'ok'; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE; END;
$$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  pac UUID := 'e1000000-0000-4000-8000-000000000010';
  medica UUID := 'e1000000-0000-4000-8000-000000000001';
  conv UUID := 'e1000000-0000-4000-8000-000000000030';
  hoje DATE := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  ag_cons UUID; ag_eco UUID; g RECORD; n INTEGER;
BEGIN
  PERFORM pg_temp.como('e1000000-0000-4000-8000-000000000002');
  INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, procedimento_id, convenio_id)
    VALUES (pac, medica, hoje, '08:00', 'e1000000-0000-4000-8000-000000000040', conv) RETURNING id INTO ag_cons;
  INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, procedimento_id, convenio_id)
    VALUES (pac, medica, hoje, '09:00', 'e1000000-0000-4000-8000-000000000041', conv) RETURNING id INTO ag_eco;
  -- A Recepção registra a senha do eco antes do atendimento.
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.agendamentos SET senha_autorizacao = %L WHERE id = %L', '12 34', ag_eco)) = '23514', 'senha só letras e dígitos');
  UPDATE public.agendamentos SET senha_autorizacao = 'S998877', autorizacao_validade = hoje + 30, numero_guia_operadora = 'OP555' WHERE id = ag_eco;
  UPDATE public.agendamentos SET status = 'Aguardando' WHERE id IN (ag_cons, ag_eco);
  PERFORM pg_temp.assert_ok(NOT EXISTS (SELECT 1 FROM public.guias), 'Recepção não lê guias');

  PERFORM pg_temp.como(medica);
  UPDATE public.agendamentos SET status = 'Em atendimento' WHERE id IN (ag_cons, ag_eco);
  UPDATE public.agendamentos SET status = 'Realizado' WHERE id IN (ag_cons, ag_eco);

  PERFORM pg_temp.como('e1000000-0000-4000-8000-000000000003');
  SELECT count(*) INTO n FROM public.guias;
  PERFORM pg_temp.assert_ok(n = 2, format('uma guia por atendimento de convênio: %s', n));
  SELECT * INTO g FROM public.guias_do_periodo(hoje, hoje) WHERE procedimento_nome = 'Ecocardiograma GU';
  PERFORM pg_temp.assert_ok(g.tipo = 'SP/SADT' AND g.senha_autorizacao = 'S998877' AND g.numero_guia_operadora = 'OP555' AND g.valor = 400,
    format('exame vira SP/SADT com a autorização do agendamento: %s', to_jsonb(g)));
  PERFORM pg_temp.assert_ok(g.pendencias @> ARRAY['Nº da carteirinha do paciente', 'Código do procedimento (TUSS)', 'CBO do profissional',
    'Código da clínica no convênio', 'Versão TISS do convênio', 'CNES da clínica'] AND NOT g.pendencias @> ARRAY['Senha de autorização'],
    format('pendências do eco: %s', g.pendencias));
  SELECT * INTO g FROM public.guias_do_periodo(hoje, hoje) WHERE procedimento_nome = 'Consulta GU';
  PERFORM pg_temp.assert_ok(g.tipo = 'Consulta' AND g.procedimento_codigo = '10101012' AND NOT g.pendencias @> ARRAY['Código do procedimento (TUSS)'],
    'consulta vira Guia de Consulta com o código');

  -- Completar os cadastros zera as pendências da consulta.
  RESET ROLE;
  UPDATE public.pacientes SET carteirinha_numero = 'CART1', carteirinha_validade = hoje + 365 WHERE id = pac;
  UPDATE public.perfis SET cbo = '225120' WHERE id = medica;
  UPDATE public.convenios SET codigo_prestador = 'PREST9', versao_tiss = '4.01.00' WHERE id = conv;
  UPDATE public.configuracoes_clinica SET cnes = '1234567';
  INSERT INTO public.configuracoes_clinica (nome, cnes) SELECT 'Clínica GU', '1234567' WHERE NOT EXISTS (SELECT 1 FROM public.configuracoes_clinica);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.como('e1000000-0000-4000-8000-000000000003');
  SELECT * INTO g FROM public.guias_do_periodo(hoje, hoje) WHERE procedimento_nome = 'Consulta GU';
  PERFORM pg_temp.assert_ok(cardinality(g.pendencias) = 0, format('consulta pronta: %s', g.pendencias));

  -- Financeiro ajusta a autorização; o resto da guia não se edita à mão.
  UPDATE public.guias SET senha_autorizacao = 'NOVA1' WHERE id = g.id;
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.guias SET valor = 1 WHERE id = %L', g.id)) = '42501', 'valor da guia acompanha a cobrança');
  PERFORM pg_temp.assert_ok(pg_temp.erro('INSERT INTO public.guias (cobranca_id, paciente_id, convenio_id, tipo, data_atendimento) SELECT cobranca_id, paciente_id, convenio_id, tipo, data_atendimento FROM public.guias LIMIT 1') = '42501',
    'guia não se cria à mão');

  -- Cobrança cancelada cancela a guia.
  UPDATE public.cobrancas SET status = 'Cancelado' WHERE agendamento_id = ag_cons;
  PERFORM pg_temp.assert_ok((SELECT status FROM public.guias WHERE id = g.id) = 'Cancelada', 'cobrança cancelada cancela a guia');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.guias SET senha_autorizacao = %L WHERE id = %L', 'X', g.id)) = '22023', 'guia cancelada não se altera');

  -- Recepção e médico não abrem a lista de guias.
  PERFORM pg_temp.como(medica);
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT * FROM public.guias_do_periodo(%L, %L)', hoje, hoje)) = '42501', 'só Financeiro/Administrador lista as guias');
END;
$$;
ROLLBACK;
