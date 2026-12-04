-- Horário de atendimento de cada profissional (28/11/2026), para a grade
-- de vagas do agendamento mostrar só os horários em que ele atende.
--
--   horarios_atendimento: um ou mais períodos por dia da semana (0 =
--   domingo … 6 = sábado), em HH:MM — manhã e tarde em períodos separados
--   deixam o almoço de fora. Quem não tem nenhum período cadastrado
--   continua na janela padrão da tela.
--   definir_horarios_atendimento(profissional, periodos): troca todos os
--   períodos do profissional de uma vez (tudo ou nada). Só Administrador.
BEGIN;

CREATE TABLE IF NOT EXISTS public.horarios_atendimento (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profissional_id UUID NOT NULL REFERENCES public.perfis(id) ON DELETE CASCADE,
  dia_semana      SMALLINT NOT NULL CHECK (dia_semana BETWEEN 0 AND 6),
  inicio          TEXT NOT NULL CHECK (inicio ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  fim             TEXT NOT NULL CHECK (fim ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$|^24:00$'),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (inicio < fim)
);
CREATE INDEX IF NOT EXISTS idx_horarios_atendimento_profissional ON public.horarios_atendimento (profissional_id, dia_semana, inicio);

ALTER TABLE public.horarios_atendimento ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.horarios_atendimento FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.horarios_atendimento TO authenticated;

DROP POLICY IF EXISTS "ver horarios" ON public.horarios_atendimento;
CREATE POLICY "ver horarios" ON public.horarios_atendimento FOR SELECT
  USING (public.current_user_ativo());
DROP POLICY IF EXISTS "definir horarios" ON public.horarios_atendimento;
CREATE POLICY "definir horarios" ON public.horarios_atendimento FOR ALL
  USING (public.current_user_ativo() AND public.current_user_funcao() = 'Administrador')
  WITH CHECK (public.current_user_ativo() AND public.current_user_funcao() = 'Administrador');

DROP TRIGGER IF EXISTS trg_auditoria_horarios_atendimento ON public.horarios_atendimento;
CREATE TRIGGER trg_auditoria_horarios_atendimento
  AFTER INSERT OR UPDATE OR DELETE ON public.horarios_atendimento
  FOR EACH ROW EXECUTE FUNCTION public.registrar_auditoria();

CREATE OR REPLACE FUNCTION public.definir_horarios_atendimento(p_profissional_id UUID, p_periodos JSONB)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  sobreposto RECORD;
  total INTEGER;
BEGIN
  IF NOT (COALESCE(public.current_user_ativo(), false) AND public.current_user_funcao() IS NOT DISTINCT FROM 'Administrador') THEN
    RAISE EXCEPTION 'Somente o Administrador define horários de atendimento.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(COALESCE(p_periodos, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'Períodos inválidos.' USING ERRCODE = '22023';
  END IF;

  -- Dois períodos do mesmo dia não podem se sobrepor.
  SELECT a.dia, a.ini AS a_ini, a.fim AS a_fim, b.ini AS b_ini, b.fim AS b_fim INTO sobreposto
    FROM (SELECT (e->>'dia_semana')::INT AS dia, e->>'inicio' AS ini, e->>'fim' AS fim, o
            FROM jsonb_array_elements(COALESCE(p_periodos, '[]'::jsonb)) WITH ORDINALITY AS x(e, o)) a
    JOIN (SELECT (e->>'dia_semana')::INT AS dia, e->>'inicio' AS ini, e->>'fim' AS fim, o
            FROM jsonb_array_elements(COALESCE(p_periodos, '[]'::jsonb)) WITH ORDINALITY AS x(e, o)) b
      ON a.dia = b.dia AND a.o < b.o AND a.ini < b.fim AND b.ini < a.fim
   LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Períodos sobrepostos no mesmo dia (% – % e % – %).', sobreposto.a_ini, sobreposto.a_fim, sobreposto.b_ini, sobreposto.b_fim
      USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.horarios_atendimento WHERE profissional_id = p_profissional_id;
  INSERT INTO public.horarios_atendimento (profissional_id, dia_semana, inicio, fim)
  SELECT p_profissional_id, (e->>'dia_semana')::SMALLINT, e->>'inicio', e->>'fim'
    FROM jsonb_array_elements(COALESCE(p_periodos, '[]'::jsonb)) e;
  GET DIAGNOSTICS total = ROW_COUNT;
  RETURN total;
END;
$$;
REVOKE ALL ON FUNCTION public.definir_horarios_atendimento(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.definir_horarios_atendimento(UUID, JSONB) TO authenticated;

COMMIT;
