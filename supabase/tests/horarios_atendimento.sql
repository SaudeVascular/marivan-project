-- Somente banco descartável: fixtures e verificações são revertidas no final.
-- Migração 58: horário de atendimento por profissional.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
 ('ea000000-0000-4000-8000-000000000001', 'admin-ha@example.invalid'),
 ('ea000000-0000-4000-8000-000000000002', 'medica-ha@example.invalid'),
 ('ea000000-0000-4000-8000-000000000003', 'recepcao-ha@example.invalid');
SET LOCAL session_replication_role = replica;
UPDATE public.perfis SET ativo = true, funcao = 'Administrador', nome = 'Admin HA' WHERE id = 'ea000000-0000-4000-8000-000000000001';
UPDATE public.perfis SET ativo = true, funcao = 'Médico', nome = 'Médica HA' WHERE id = 'ea000000-0000-4000-8000-000000000002';
UPDATE public.perfis SET ativo = true, funcao = 'Recepcionista', nome = 'Recepção HA' WHERE id = 'ea000000-0000-4000-8000-000000000003';
SET LOCAL session_replication_role = origin;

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
DECLARE medica UUID := 'ea000000-0000-4000-8000-000000000002';
BEGIN
  PERFORM pg_temp.como('ea000000-0000-4000-8000-000000000001');
  PERFORM pg_temp.assert_ok(public.definir_horarios_atendimento(medica, '[
    {"dia_semana":1,"inicio":"08:00","fim":"12:00"},{"dia_semana":1,"inicio":"14:00","fim":"18:00"},
    {"dia_semana":3,"inicio":"13:00","fim":"19:00"}]') = 3, 'Administrador define manhã e tarde');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$SELECT public.definir_horarios_atendimento(%L, '[{"dia_semana":2,"inicio":"08:00","fim":"12:00"},{"dia_semana":2,"inicio":"11:00","fim":"15:00"}]')$q$, medica)) = '22023',
    'períodos sobrepostos no mesmo dia são recusados');
  PERFORM pg_temp.assert_ok((SELECT count(*) FROM public.horarios_atendimento WHERE profissional_id = medica) = 3, 'recusa não muda nada');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$SELECT public.definir_horarios_atendimento(%L, '[{"dia_semana":1,"inicio":"12:00","fim":"08:00"}]')$q$, medica)) = '23514',
    'fim antes do início é recusado');
  PERFORM public.definir_horarios_atendimento(medica, '[{"dia_semana":5,"inicio":"08:00","fim":"12:00"}]');
  PERFORM pg_temp.assert_ok((SELECT count(*) FROM public.horarios_atendimento WHERE profissional_id = medica) = 1, 'definir troca todos os períodos');

  PERFORM pg_temp.como('ea000000-0000-4000-8000-000000000003');
  PERFORM pg_temp.assert_ok((SELECT count(*) FROM public.horarios_atendimento WHERE profissional_id = medica) = 1, 'Recepção lê o horário para marcar');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$SELECT public.definir_horarios_atendimento(%L, '[]')$q$, medica)) = '42501', 'Recepção não define');
  PERFORM pg_temp.como(medica);
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$SELECT public.definir_horarios_atendimento(%L, '[]')$q$, medica)) = '42501', 'nem o próprio profissional');
END;
$$;
RESET ROLE;
DO $$ BEGIN
  PERFORM pg_temp.assert_ok((SELECT count(*) FROM public.auditoria WHERE tabela = 'horarios_atendimento') >= 4, 'alterações auditadas');
END $$;
ROLLBACK;
