-- Bloqueio de horários na agenda do profissional (homologação, 31/12/2026).
--
-- A Recepção (ou o Administrador) bloqueia, a pedido do médico, um período
-- da agenda dele: um ou vários dias (férias, congresso), o dia inteiro ou
-- só um intervalo de horas (reunião, compromisso). O horário bloqueado não
-- aparece como vaga, e o banco recusa agendamento novo, mudança de horário
-- e remarcação para dentro dele. Quem já estava marcado no período continua
-- marcado: a tela avisa para remarcar.
--
--   agenda_bloqueios: profissional, data inicial e final, horas (vazias =
--   dia inteiro) e motivo. Todos leem; Recepção e Administrador criam e
--   desbloqueiam (apagam). Auditado.
BEGIN;

CREATE TABLE IF NOT EXISTS public.agenda_bloqueios (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profissional_id UUID NOT NULL REFERENCES public.perfis(id) ON DELETE CASCADE,
  data_inicio     DATE NOT NULL,
  data_fim        DATE NOT NULL,
  hora_inicio     TEXT CHECK (hora_inicio IS NULL OR hora_inicio ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  hora_fim        TEXT CHECK (hora_fim IS NULL OR hora_fim ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$'),
  motivo          TEXT NOT NULL CHECK (length(btrim(motivo)) BETWEEN 1 AND 200),
  created_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (data_fim >= data_inicio AND data_fim <= data_inicio + 366),
  CHECK ((hora_inicio IS NULL) = (hora_fim IS NULL)),
  CHECK (hora_inicio IS NULL OR hora_inicio < hora_fim)
);
CREATE INDEX IF NOT EXISTS idx_agenda_bloqueios_profissional ON public.agenda_bloqueios (profissional_id, data_inicio, data_fim);

ALTER TABLE public.agenda_bloqueios ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agenda_bloqueios FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.agenda_bloqueios TO authenticated;
DROP POLICY IF EXISTS "ver bloqueios" ON public.agenda_bloqueios;
CREATE POLICY "ver bloqueios" ON public.agenda_bloqueios FOR SELECT TO authenticated
  USING (COALESCE(public.current_user_ativo(), false));
DROP POLICY IF EXISTS "bloquear agenda" ON public.agenda_bloqueios;
CREATE POLICY "bloquear agenda" ON public.agenda_bloqueios FOR INSERT TO authenticated
  WITH CHECK (COALESCE(public.current_user_ativo(), false) AND public.current_user_funcao() IN ('Recepcionista', 'Administrador')
              AND created_by = auth.uid());
DROP POLICY IF EXISTS "desbloquear agenda" ON public.agenda_bloqueios;
CREATE POLICY "desbloquear agenda" ON public.agenda_bloqueios FOR DELETE TO authenticated
  USING (COALESCE(public.current_user_ativo(), false) AND public.current_user_funcao() IN ('Recepcionista', 'Administrador'));

DROP TRIGGER IF EXISTS trg_auditoria_agenda_bloqueios ON public.agenda_bloqueios;
CREATE TRIGGER trg_auditoria_agenda_bloqueios
  AFTER INSERT OR UPDATE OR DELETE ON public.agenda_bloqueios
  FOR EACH ROW EXECUTE FUNCTION public.registrar_auditoria();

-- Bloqueio que pega [hora, hora + duração) do profissional no dia (o primeiro).
CREATE OR REPLACE FUNCTION privado.bloqueio_no_horario(p_profissional UUID, p_data DATE, p_hora TEXT, p_duracao INTEGER)
RETURNS public.agenda_bloqueios
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT b.* FROM public.agenda_bloqueios b
   WHERE b.profissional_id = p_profissional
     AND p_data BETWEEN b.data_inicio AND b.data_fim
     AND (b.hora_inicio IS NULL
          OR (b.hora_inicio::time < (p_hora::time + make_interval(mins => COALESCE(p_duracao, 30)))
              AND p_hora::time < CASE WHEN b.hora_fim = '24:00' THEN time '23:59:59.999' ELSE b.hora_fim::time END))
   ORDER BY b.hora_inicio NULLS FIRST
   LIMIT 1;
$$;
REVOKE ALL ON FUNCTION privado.bloqueio_no_horario(UUID, DATE, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION privado.bloqueio_no_horario(UUID, DATE, TEXT, INTEGER) TO authenticated;

-- Agendamento novo (ou que muda de dia, hora, duração ou profissional) não
-- entra em horário bloqueado.
CREATE OR REPLACE FUNCTION privado.recusar_horario_bloqueado()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b public.agenda_bloqueios%ROWTYPE;
  nome TEXT;
BEGIN
  IF NEW.medico_id IS NULL OR NEW.status NOT IN ('Agendado', 'Confirmado', 'Aguardando') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.data, NEW.hora, NEW.duracao_min, NEW.medico_id)
                          IS NOT DISTINCT FROM (OLD.data, OLD.hora, OLD.duracao_min, OLD.medico_id) THEN
    RETURN NEW;
  END IF;
  b := privado.bloqueio_no_horario(NEW.medico_id, NEW.data, NEW.hora, NEW.duracao_min);
  IF b.id IS NOT NULL THEN
    SELECT p.nome INTO nome FROM public.perfis p WHERE p.id = NEW.medico_id;
    RAISE EXCEPTION 'Horário bloqueado na agenda de %: % (%).', COALESCE(nome, 'o profissional'), b.motivo,
      CASE WHEN b.hora_inicio IS NULL THEN 'dia inteiro' ELSE b.hora_inicio || '–' || b.hora_fim END
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION privado.recusar_horario_bloqueado() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION privado.recusar_horario_bloqueado() TO authenticated;
DROP TRIGGER IF EXISTS trg_recusar_horario_bloqueado ON public.agendamentos;
CREATE TRIGGER trg_recusar_horario_bloqueado BEFORE INSERT OR UPDATE ON public.agendamentos
  FOR EACH ROW EXECUTE FUNCTION privado.recusar_horario_bloqueado();

COMMIT;
