-- Somente banco descartável: fixtures e verificações são revertidas no final.
-- Migração 71: bloqueio de horários na agenda do profissional.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
 ('e2000000-0000-4000-8000-000000000001', 'medica-bl@example.invalid'),
 ('e2000000-0000-4000-8000-000000000002', 'recepcao-bl@example.invalid'),
 ('e2000000-0000-4000-8000-000000000003', 'financeiro-bl@example.invalid');
SET LOCAL session_replication_role = replica;
UPDATE public.perfis SET ativo = true, funcao = 'Médico', nome = 'Médica BL' WHERE id = 'e2000000-0000-4000-8000-000000000001';
UPDATE public.perfis SET ativo = true, funcao = 'Recepcionista', nome = 'Recepção BL' WHERE id = 'e2000000-0000-4000-8000-000000000002';
UPDATE public.perfis SET ativo = true, funcao = 'Financeiro', nome = 'Financeiro BL' WHERE id = 'e2000000-0000-4000-8000-000000000003';
SET LOCAL session_replication_role = origin;
INSERT INTO public.pacientes (id, nome) VALUES ('e2000000-0000-4000-8000-000000000010', 'Paciente BL');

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
  pac UUID := 'e2000000-0000-4000-8000-000000000010';
  medica UUID := 'e2000000-0000-4000-8000-000000000001';
  dia DATE := DATE '2027-03-10';
  ja UUID; ag UUID; bloq UUID;
BEGIN
  -- Já marcado antes do bloqueio: continua marcado.
  PERFORM pg_temp.como('e2000000-0000-4000-8000-000000000002');
  INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora) VALUES (pac, medica, dia, '14:30') RETURNING id INTO ja;

  -- Médico e Financeiro não bloqueiam; Recepção sim.
  PERFORM pg_temp.como(medica);
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$INSERT INTO public.agenda_bloqueios (profissional_id, data_inicio, data_fim, motivo) VALUES (%L, %L, %L, 'x')$q$, medica, dia, dia)) = '42501', 'médico não bloqueia');
  PERFORM pg_temp.como('e2000000-0000-4000-8000-000000000003');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$INSERT INTO public.agenda_bloqueios (profissional_id, data_inicio, data_fim, motivo) VALUES (%L, %L, %L, 'x')$q$, medica, dia, dia)) = '42501', 'financeiro não bloqueia');
  PERFORM pg_temp.como('e2000000-0000-4000-8000-000000000002');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$INSERT INTO public.agenda_bloqueios (profissional_id, data_inicio, data_fim, hora_inicio, motivo) VALUES (%L, %L, %L, '14:00', 'x')$q$, medica, dia, dia)) = '23514', 'hora inicial sem a final');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$INSERT INTO public.agenda_bloqueios (profissional_id, data_inicio, data_fim, motivo) VALUES (%L, %L, %L, ' ')$q$, medica, dia, dia)) = '23514', 'motivo obrigatório');
  INSERT INTO public.agenda_bloqueios (profissional_id, data_inicio, data_fim, hora_inicio, hora_fim, motivo)
    VALUES (medica, dia, dia, '14:00', '18:00', 'Reunião no hospital') RETURNING id INTO bloq;

  -- Dentro do bloqueio: recusado; encostado (13:30 + 30 min) e depois: passa.
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora) VALUES (%L, %L, %L, %L)', pac, medica, dia, '15:00')) = '22023', 'agendar no horário bloqueado');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, duracao_min) VALUES (%L, %L, %L, %L, 60)', pac, medica, dia, '13:30')) = '22023', 'consulta que invade o bloqueio');
  INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora) VALUES (pac, medica, dia, '13:30') RETURNING id INTO ag;
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora) VALUES (%L, %L, %L, %L)', pac, medica, dia, '18:00')) = 'ok', 'logo depois do bloqueio');
  -- Mudar para dentro do bloqueio também é recusado; mexer no status do que já estava marcado, não.
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.agendamentos SET hora = %L WHERE id = %L', '16:00', ag)) = '22023', 'mudar a hora para dentro do bloqueio');
  UPDATE public.agendamentos SET status = 'Confirmado' WHERE id = ja;
  PERFORM pg_temp.assert_ok((SELECT status FROM public.agendamentos WHERE id = ja) = 'Confirmado', 'quem já estava marcado continua e muda de status');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.remarcar_agendamento(%L, %s, %L, %L, %L, %L)', ag, (SELECT versao FROM public.agendamentos WHERE id = ag), dia, '17:00', medica, gen_random_uuid())) = '22023',
    'remarcar para dentro do bloqueio');

  -- Dia inteiro, vários dias (férias).
  INSERT INTO public.agenda_bloqueios (profissional_id, data_inicio, data_fim, motivo) VALUES (medica, dia + 5, dia + 9, 'Férias');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora) VALUES (%L, %L, %L, %L)', pac, medica, dia + 7, '08:00')) = '22023', 'férias: dia inteiro');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora) VALUES (%L, %L, %L, %L)', pac, medica, dia + 10, '08:00')) = 'ok', 'dia seguinte às férias');

  -- Todos leem; desbloquear libera o horário.
  PERFORM pg_temp.como('e2000000-0000-4000-8000-000000000003');
  PERFORM pg_temp.assert_ok((SELECT count(*) FROM public.agenda_bloqueios WHERE profissional_id = medica) = 2, 'financeiro lê os bloqueios');
  PERFORM pg_temp.como('e2000000-0000-4000-8000-000000000002');
  DELETE FROM public.agenda_bloqueios WHERE id = bloq;
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora) VALUES (%L, %L, %L, %L)', pac, medica, dia, '15:00')) = 'ok', 'desbloqueado, o horário volta');
END;
$$;
ROLLBACK;
