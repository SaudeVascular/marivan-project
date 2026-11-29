-- Somente banco descartável: fixtures e verificações são revertidas no final.
-- Migração 61: só o profissional do agendamento inicia e conclui o atendimento.
-- Migração 62: assinar conclui o atendimento iniciado em outra data.
BEGIN;
SELECT set_config('pep.leitura_clinica', 'sim', true);
INSERT INTO auth.users (id, email) VALUES
 ('ee000000-0000-4000-8000-000000000001', 'medica-a-ap@example.invalid'),
 ('ee000000-0000-4000-8000-000000000002', 'medico-b-ap@example.invalid');
SET LOCAL session_replication_role = replica;
UPDATE public.perfis SET ativo = true, funcao = 'Médico', nome = 'Médica A', crm = '1', uf = 'BA' WHERE id = 'ee000000-0000-4000-8000-000000000001';
UPDATE public.perfis SET ativo = true, funcao = 'Médico', nome = 'Médico B', crm = '2', uf = 'BA' WHERE id = 'ee000000-0000-4000-8000-000000000002';
SET LOCAL session_replication_role = origin;
INSERT INTO public.pacientes (id, nome) VALUES ('ee000000-0000-4000-8000-000000000010', 'Paciente do profissional');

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
  pac UUID := 'ee000000-0000-4000-8000-000000000010';
  a UUID := 'ee000000-0000-4000-8000-000000000001';
  b UUID := 'ee000000-0000-4000-8000-000000000002';
  ag UUID; sem UUID; amanha UUID;
BEGIN
  PERFORM pg_temp.como(a);
  INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora) VALUES (pac, a, DATE '2026-12-01', '09:00') RETURNING id INTO ag;
  INSERT INTO public.agendamentos (paciente_id, data, hora) VALUES (pac, DATE '2026-12-01', '10:00') RETURNING id INTO sem;
  UPDATE public.agendamentos SET status = 'Aguardando' WHERE id IN (ag, sem);

  PERFORM pg_temp.como(b);
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.agendamentos SET status = %L WHERE id = %L', 'Em atendimento', ag)) = '42501',
    'médico B não inicia o atendimento do paciente da médica A');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.agendamentos SET status = %L, medico_id = %L WHERE id = %L', 'Em atendimento', b, ag)) = '42501',
    'nem trocando o profissional junto');

  PERFORM pg_temp.como(a);
  UPDATE public.agendamentos SET status = 'Em atendimento' WHERE id = ag;
  PERFORM pg_temp.como(b);
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.agendamentos SET status = %L WHERE id = %L', 'Realizado', ag)) = '42501',
    'médico B não conclui o atendimento da médica A');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.agendamentos SET medico_id = %L WHERE id = %L', b, ag)) = '22023',
    'atendimento em andamento não troca de profissional');
  PERFORM pg_temp.como(a);
  UPDATE public.agendamentos SET status = 'Realizado' WHERE id = ag;
  PERFORM pg_temp.assert_ok((SELECT status FROM public.agendamentos WHERE id = ag) = 'Realizado', 'a médica A conclui o próprio');

  PERFORM pg_temp.como(b);
  UPDATE public.agendamentos SET status = 'Em atendimento' WHERE id = sem;
  PERFORM pg_temp.assert_ok((SELECT medico_id FROM public.agendamentos WHERE id = sem) = b, 'sem profissional: fica de quem inicia');
  PERFORM pg_temp.como(a);
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.agendamentos SET status = %L WHERE id = %L', 'Realizado', sem)) = '42501',
    'e o outro não conclui');

  -- Atendimento iniciado num agendamento de amanhã: assinar conclui.
  INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora)
  VALUES (pac, a, (now() AT TIME ZONE 'America/Sao_Paulo')::date + 1, '08:30') RETURNING id INTO amanha;
  UPDATE public.agendamentos SET status = 'Aguardando' WHERE id = amanha;
  UPDATE public.agendamentos SET status = 'Em atendimento' WHERE id = amanha;
  PERFORM public.salvar_registro_clinico(gen_random_uuid(), 'criar', pac, NULL, NULL,
    '{"tipo":"Consulta","titulo":"Consulta","conteudo":"Atendido antes da data","status":"Assinado"}');
  PERFORM pg_temp.assert_ok((SELECT status FROM public.agendamentos WHERE id = amanha) = 'Realizado',
    'assinar conclui o atendimento iniciado em agendamento de outra data');
END;
$$;
ROLLBACK;
