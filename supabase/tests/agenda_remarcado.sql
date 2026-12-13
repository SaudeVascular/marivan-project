-- Somente banco descartável: fixtures e verificações são revertidas no final.
-- Migração 59: remarcar cria outro agendamento e o original fica "Remarcado".
BEGIN;
INSERT INTO auth.users (id, email) VALUES
 ('eb000000-0000-4000-8000-000000000001', 'recepcao-rm@example.invalid'),
 ('eb000000-0000-4000-8000-000000000002', 'financeiro-rm@example.invalid'),
 ('eb000000-0000-4000-8000-000000000003', 'medica-rm@example.invalid');
SET LOCAL session_replication_role = replica;
UPDATE public.perfis SET ativo = true, funcao = 'Recepcionista', nome = 'Recepção RM' WHERE id = 'eb000000-0000-4000-8000-000000000001';
UPDATE public.perfis SET ativo = true, funcao = 'Financeiro', nome = 'Financeiro RM' WHERE id = 'eb000000-0000-4000-8000-000000000002';
UPDATE public.perfis SET ativo = true, funcao = 'Médico', nome = 'Médica RM' WHERE id = 'eb000000-0000-4000-8000-000000000003';
SET LOCAL session_replication_role = origin;
INSERT INTO public.pacientes (id, nome) VALUES ('eb000000-0000-4000-8000-000000000010', 'Paciente remarcação');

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
  pac UUID := 'eb000000-0000-4000-8000-000000000010';
  medica UUID := 'eb000000-0000-4000-8000-000000000003';
  op UUID := gen_random_uuid();
  ag UUID; ag2 UUID; novo public.agendamentos; repetido public.agendamentos; antigo public.agendamentos;
BEGIN
  PERFORM pg_temp.como('eb000000-0000-4000-8000-000000000001');
  INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, duracao_min, observacoes)
  VALUES (pac, medica, DATE '2026-12-01', '09:00', 45, 'Trazer exames') RETURNING id INTO ag;

  novo := public.remarcar_agendamento(ag, 1, DATE '2026-12-08', '14:30', medica, op);
  SELECT * INTO antigo FROM public.agendamentos WHERE id = ag;
  PERFORM pg_temp.assert_ok(antigo.status = 'Remarcado' AND antigo.remarcado_para = novo.id, 'original fica Remarcado, apontando para o novo');
  PERFORM pg_temp.assert_ok(novo.status = 'Agendado' AND novo.data = DATE '2026-12-08' AND novo.hora = '14:30'
    AND novo.duracao_min = 45 AND novo.observacoes = 'Trazer exames' AND novo.paciente_id = pac, 'novo herda paciente, duração e observações');

  repetido := public.remarcar_agendamento(ag, 1, DATE '2026-12-08', '14:30', medica, op);
  PERFORM pg_temp.assert_ok(repetido.id = novo.id AND (SELECT count(*) FROM public.agendamentos WHERE paciente_id = pac) = 2,
    'repetir a mesma remarcação não cria outro');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.remarcar_agendamento(%L, 2, DATE %L, %L, NULL, %L)', ag, '2026-12-09', '10:00', gen_random_uuid())) = '22023',
    'remarcado não remarca de novo');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.remarcar_agendamento(%L, 7, DATE %L, %L, NULL, %L)', novo.id, '2026-12-09', '10:00', gen_random_uuid())) = 'P4090',
    'versão desatualizada é recusada');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.agendamentos SET status = %L WHERE id = %L', 'Remarcado', novo.id)) = '22023',
    'Remarcado só pela função');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('UPDATE public.agendamentos SET observacoes = %L WHERE id = %L', 'x', ag)) = '22023',
    'remarcado é final');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.receber_atendimento(%L, 0, %L)', ag, 'PIX')) = '22023',
    'agendamento remarcado não é cobrado');

  INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora) VALUES (pac, medica, DATE '2026-12-02', '10:00') RETURNING id INTO ag2;
  UPDATE public.agendamentos SET status = 'Faltou' WHERE id = ag2;
  PERFORM pg_temp.assert_ok((SELECT status FROM public.agendamentos WHERE id = ag2) = 'Faltou', 'Agendado pode ir direto a Faltou');

  PERFORM pg_temp.como('eb000000-0000-4000-8000-000000000002');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format('SELECT public.remarcar_agendamento(%L, 1, DATE %L, %L, NULL, %L)', novo.id, '2026-12-09', '10:00', gen_random_uuid())) <> 'ok',
    'Financeiro não remarca');
END;
$$;
ROLLBACK;
