-- Somente banco descartável: fixtures e verificações são revertidas no final.
-- Migração 65: guia nasce com a cobrança de convênio, com a autorização do
-- agendamento, e lista o que falta para ser faturada.
-- Migração 66: lotes de guias prontas (um convênio, um tipo).
-- Migração 67: retorno da operadora, glosa e recurso.
-- Migração 68: a data de pagamento do convênio é a mesma na guia e na cobrança.
-- Migração 70: cobrança de guia faturada só se baixa pelo retorno.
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
 ('e1000000-0000-4000-8000-000000000040', 'Consulta GU', 'Consulta', '90000001', false),
 ('e1000000-0000-4000-8000-000000000041', 'Ecocardiograma GU', 'Exame', NULL, true);
INSERT INTO public.convenio_valores (convenio_id, procedimento_id, valor) VALUES
 ('e1000000-0000-4000-8000-000000000030', 'e1000000-0000-4000-8000-000000000040', 150),
 ('e1000000-0000-4000-8000-000000000030', 'e1000000-0000-4000-8000-000000000041', 400);
INSERT INTO public.pacientes (id, nome, convenio_id) VALUES ('e1000000-0000-4000-8000-000000000010', 'Paciente GU', 'e1000000-0000-4000-8000-000000000030');
-- Começa sem CNES (outro teste pode ter deixado um); tudo é desfeito no fim.
UPDATE public.configuracoes_clinica SET cnes = NULL;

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
  ag_cons UUID; ag_eco UUID; ag_total UUID; g RECORD; n INTEGER; lote public.lotes; dados JSONB;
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
  -- Migração 69: o Financeiro corrige só a carteirinha, com a versão do cadastro.
  n := (SELECT versao_cadastro FROM public.pacientes_view WHERE id = pac);
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.atualizar_carteirinha(%L, %s, %L, NULL)', pac, n + 5, 'X1')) = 'P4090', 'carteirinha com versão velha');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.atualizar_carteirinha(%L, %s, %L, NULL)', pac, n, '')) = '22023', 'carteirinha sem número');
  PERFORM pg_temp.assert_ok(public.atualizar_carteirinha(pac, n, 'tmp-001', hoje + 10) = n + 1, 'carteirinha corrigida sobe a versão do cadastro');
  PERFORM pg_temp.assert_ok((SELECT carteirinha_numero = 'TMP001' AND carteirinha_validade = hoje + 10 FROM public.pacientes_view WHERE id = pac), 'número limpo e validade gravados');
  UPDATE public.pacientes SET telefone = '9' WHERE id = pac;  -- a RLS não deixa: nenhuma linha muda
  PERFORM pg_temp.assert_ok((SELECT telefone IS DISTINCT FROM '9' FROM public.pacientes_view WHERE id = pac), 'o resto do cadastro continua fechado ao Financeiro');
  PERFORM pg_temp.como(medica);
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.atualizar_carteirinha(%L, %s, %L, NULL)', pac, n + 1, 'X1')) = '42501', 'médico não usa esta função');
  RESET ROLE;
  UPDATE public.pacientes SET carteirinha_numero = NULL, carteirinha_validade = NULL WHERE id = pac;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.como('e1000000-0000-4000-8000-000000000003');
  SELECT count(*) INTO n FROM public.guias WHERE paciente_id = pac;
  PERFORM pg_temp.assert_ok(n = 2, format('uma guia por atendimento de convênio: %s', n));
  SELECT * INTO g FROM public.guias_do_periodo(hoje, hoje) WHERE procedimento_nome = 'Ecocardiograma GU';
  PERFORM pg_temp.assert_ok(g.tipo = 'SP/SADT' AND g.senha_autorizacao = 'S998877' AND g.numero_guia_operadora = 'OP555' AND g.valor = 400,
    format('exame vira SP/SADT com a autorização do agendamento: %s', to_jsonb(g)));
  PERFORM pg_temp.assert_ok(g.pendencias @> ARRAY['Nº da carteirinha do paciente', 'Código do procedimento (TUSS)', 'CBO do profissional',
    'Código da clínica no convênio', 'Versão TISS do convênio', 'CNES da clínica'] AND NOT g.pendencias @> ARRAY['Senha de autorização'],
    format('pendências do eco: %s', g.pendencias));
  SELECT * INTO g FROM public.guias_do_periodo(hoje, hoje) WHERE procedimento_nome = 'Consulta GU';
  PERFORM pg_temp.assert_ok(g.tipo = 'Consulta' AND g.procedimento_codigo = '90000001' AND NOT g.pendencias @> ARRAY['Código do procedimento (TUSS)'],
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
  PERFORM pg_temp.assert_ok(g.pendencias = ARRAY['Versão TISS do convênio (o PEP gera 4.03.00)'], format('só a versão TISS: %s', g.pendencias));
  RESET ROLE;
  UPDATE public.convenios SET versao_tiss = '4.03.00' WHERE id = conv;
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.como('e1000000-0000-4000-8000-000000000003');
  SELECT * INTO g FROM public.guias_do_periodo(hoje, hoje) WHERE procedimento_nome = 'Consulta GU';
  PERFORM pg_temp.assert_ok(cardinality(g.pendencias) = 0, format('consulta pronta: %s', g.pendencias));

  -- Financeiro ajusta a autorização; o resto da guia não se edita à mão.
  UPDATE public.guias SET senha_autorizacao = 'NOVA1' WHERE id = g.id;
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.guias SET valor = 1 WHERE id = %L', g.id)) = '42501', 'valor da guia acompanha a cobrança');
  PERFORM pg_temp.assert_ok(pg_temp.erro('INSERT INTO public.guias (cobranca_id, paciente_id, convenio_id, tipo, data_atendimento) SELECT cobranca_id, paciente_id, convenio_id, tipo, data_atendimento FROM public.guias LIMIT 1') = '42501',
    'guia não se cria à mão');

  -- Lote: só guias prontas, do convênio e do tipo do lote.
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.criar_lote(%L, %L, ARRAY[%L]::uuid[])', conv, 'SP/SADT', g.id)) = '22023', 'tipo diferente do lote');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.criar_lote(%L, %L, ARRAY(SELECT id FROM public.guias WHERE tipo = %L AND paciente_id = %L))', conv, 'SP/SADT', 'SP/SADT', pac)) = '22023',
    'guia com pendência não entra no lote');
  SELECT * INTO lote FROM public.criar_lote(conv, 'Consulta', ARRAY[g.id]);
  PERFORM pg_temp.assert_ok(lote.quantidade = 1 AND lote.valor_total = 150 AND lote.status = 'Gerado', 'lote gerado');
  PERFORM pg_temp.assert_ok((SELECT status = 'Em lote' AND lote_id = lote.id FROM public.guias WHERE id = g.id), 'guia fica no lote');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.guias SET senha_autorizacao = %L WHERE id = %L', 'X', g.id)) = '22023', 'guia em lote não se altera');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.criar_lote(%L, %L, ARRAY[%L]::uuid[])', conv, 'Consulta', g.id)) = '22023', 'guia não entra em dois lotes');
  dados := public.dados_lote_tiss(lote.id);
  PERFORM pg_temp.assert_ok(dados->>'numero' = lote.numero AND dados->'convenio'->>'codigoPrestador' = 'PREST9' AND dados->'clinica'->>'cnes' = '1234567'
    AND dados->'guias'->0->>'carteirinha' = 'CART1' AND dados->'guias'->0->'procedimento'->>'codigo' = '90000001'
    AND dados->'guias'->0->'profissional'->>'cbo' = '225120', format('dados do XML: %s', dados));

  -- Cancelar devolve as guias; enviar registra o protocolo e fecha o lote.
  PERFORM public.cancelar_lote(lote.id);
  PERFORM pg_temp.assert_ok((SELECT status = 'Aberta' AND lote_id IS NULL FROM public.guias WHERE id = g.id), 'lote cancelado devolve a guia');
  SELECT * INTO lote FROM public.criar_lote(conv, 'Consulta', ARRAY[g.id]);
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.marcar_lote_enviado(%L, %L, %L)', lote.id, '', hoje)) = '22023', 'envio sem protocolo');
  PERFORM public.marcar_lote_enviado(lote.id, 'PROT-2026-001', hoje);
  PERFORM pg_temp.assert_ok((SELECT status = 'Enviado' AND protocolo = 'PROT-2026-001' FROM public.lotes WHERE id = lote.id)
    AND (SELECT status FROM public.guias WHERE id = g.id) = 'Enviada', 'enviado com protocolo');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.cancelar_lote(%L)', lote.id)) = '22023', 'lote enviado não se cancela');

  -- Retorno: pagou 120 de 150, glosa de 30 com código; a cobrança acompanha.
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.registrar_retorno_guia(%L, 120, %L, NULL, NULL)', g.id, hoje)) = '22023', 'glosa sem motivo');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.registrar_retorno_guia(%L, 151, %L, NULL, NULL)', g.id, hoje)) = '22023', 'pago acima do valor');
  PERFORM public.registrar_retorno_guia(g.id, 120, hoje - 1, '1801', 'Procedimento inválido');
  PERFORM pg_temp.assert_ok((SELECT status = 'Paga com glosa' AND valor_pago = 120 AND valor_glosa = 30 AND codigo_glosa = '1801' FROM public.guias WHERE id = g.id),
    'guia paga com glosa');
  PERFORM pg_temp.assert_ok((SELECT status = 'Pago' AND valor_glosa = 30 AND forma_pagamento = 'Convênio' FROM public.cobrancas WHERE agendamento_id = ag_cons),
    'cobrança paga com a glosa');
  -- Conciliação: pago ontem, lançado hoje — a mesma data nas duas.
  PERFORM pg_temp.assert_ok((SELECT c.data_pagamento = hoje - 1 AND c.data_pagamento = gg.data_pagamento
    FROM public.cobrancas c JOIN public.guias gg ON gg.cobranca_id = c.id WHERE gg.id = g.id), 'data do pagamento igual na guia e na cobrança');
  PERFORM pg_temp.assert_ok((SELECT status FROM public.lotes WHERE id = lote.id) = 'Concluído', 'lote com todas as guias respondidas fica concluído');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.registrar_retorno_guia(%L, 150, %L, NULL, NULL)', g.id, hoje)) = '22023', 'retorno só uma vez');

  -- Recurso: aceito em parte (20 de 30), depois o resto não entra mais.
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.resultado_recurso_glosa(%L, 10, %L)', g.id, hoje)) = '22023', 'resultado sem recurso aberto');
  PERFORM public.registrar_recurso_glosa(g.id, hoje, 'REC-1', 'Código e procedimento conferem com a autorização.');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.resultado_recurso_glosa(%L, 31, %L)', g.id, hoje)) = '22023', 'recuperado acima da glosa');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.resultado_recurso_glosa(%L, 20, %L)', g.id, hoje + 1)) = '22023', 'pagamento do recurso no futuro');
  PERFORM public.resultado_recurso_glosa(g.id, 20, hoje);
  PERFORM pg_temp.assert_ok((SELECT recurso_status = 'Aceito em parte' AND valor_pago = 140 AND status = 'Paga com glosa' FROM public.guias WHERE id = g.id),
    'recurso aceito em parte');
  PERFORM pg_temp.assert_ok((SELECT valor_glosa FROM public.cobrancas WHERE agendamento_id = ag_cons) = 10, 'cobrança fica só com a glosa que restou');
  PERFORM pg_temp.assert_ok((SELECT c.data_pagamento = hoje - 1 AND gg.recurso_data_pagamento = hoje AND gg.data_pagamento = hoje - 1
    FROM public.cobrancas c JOIN public.guias gg ON gg.cobranca_id = c.id WHERE gg.id = g.id),
    'recurso sobre pagamento parcial: a data do pagamento original continua; a do recurso fica na guia');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.registrar_recurso_glosa(%L, %L, NULL, %L)', g.id, hoje, 'de novo')) = '22023', 'um recurso por guia');
  PERFORM pg_temp.assert_ok((SELECT count(*) FROM public.guias_do_lote(lote.id)) = 1, 'guias do lote');

  -- Glosa total e recurso aceito: a cobrança vira Paga na data do recurso.
  PERFORM pg_temp.como('e1000000-0000-4000-8000-000000000002');
  INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, procedimento_id, convenio_id)
    VALUES (pac, medica, hoje, '11:00', 'e1000000-0000-4000-8000-000000000040', conv) RETURNING id INTO ag_total;
  UPDATE public.agendamentos SET status = 'Aguardando' WHERE id = ag_total;
  PERFORM pg_temp.como(medica);
  UPDATE public.agendamentos SET status = 'Em atendimento' WHERE id = ag_total;
  UPDATE public.agendamentos SET status = 'Realizado' WHERE id = ag_total;
  PERFORM pg_temp.como('e1000000-0000-4000-8000-000000000003');
  -- Baixada à mão no Financeiro antes do lote (guia ainda aberta: pode).
  UPDATE public.cobrancas SET status = 'Pago', forma_pagamento = 'Convênio' WHERE agendamento_id = ag_total;
  SELECT * INTO lote FROM public.criar_lote(conv, 'Consulta', ARRAY(SELECT id FROM public.guias WHERE agendamento_id = ag_total));
  PERFORM public.marcar_lote_enviado(lote.id, 'PROT-2', hoje);
  -- Com a guia enviada, a baixa manual é recusada com o caminho certo.
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.cobrancas SET status = %L WHERE agendamento_id = %L', 'Pendente', ag_total)) = '22023',
    'cobrança de guia enviada não se altera à mão');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.cobrancas SET valor_glosa = 10 WHERE agendamento_id = %L', ag_total)) = '22023',
    'nem a glosa');
  PERFORM public.registrar_retorno_guia((SELECT id FROM public.guias WHERE agendamento_id = ag_total), 0, hoje - 3, NULL, 'Sem cobertura');
  PERFORM pg_temp.assert_ok((SELECT status = 'Glosado' AND data_pagamento IS NULL FROM public.cobrancas WHERE agendamento_id = ag_total),
    'glosa total: o retorno substitui a baixa manual anterior');
  PERFORM public.registrar_recurso_glosa((SELECT id FROM public.guias WHERE agendamento_id = ag_total), hoje - 2, NULL, 'Procedimento coberto pelo contrato.');
  PERFORM public.resultado_recurso_glosa((SELECT id FROM public.guias WHERE agendamento_id = ag_total), 150, hoje - 1);
  PERFORM pg_temp.assert_ok((SELECT c.status = 'Pago' AND c.valor_glosa = 0 AND c.data_pagamento = hoje - 1 AND gg.data_pagamento = hoje - 1 AND gg.status = 'Paga'
    FROM public.cobrancas c JOIN public.guias gg ON gg.cobranca_id = c.id WHERE gg.agendamento_id = ag_total),
    'recurso sobre glosa total: paga na data do recurso, igual na guia e na cobrança');

  UPDATE public.cobrancas SET status = 'Cancelado' WHERE agendamento_id = ag_eco;
  PERFORM pg_temp.assert_ok((SELECT status FROM public.guias WHERE agendamento_id = ag_eco) = 'Cancelada', 'cobrança cancelada cancela a guia');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.guias SET senha_autorizacao = %L WHERE agendamento_id = %L', 'X', ag_eco)) = '22023', 'guia cancelada não se altera');

  -- Recepção e médico não abrem a lista de guias.
  PERFORM pg_temp.como(medica);
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT * FROM public.guias_do_periodo(%L, %L)', hoje, hoje)) = '42501', 'só Financeiro/Administrador lista as guias');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.dados_lote_tiss(%L)', lote.id)) = '42501', 'só Financeiro/Administrador lê o lote');
  PERFORM pg_temp.assert_ok(NOT EXISTS (SELECT 1 FROM public.lotes), 'médico não vê os lotes');
END;
$$;
ROLLBACK;
