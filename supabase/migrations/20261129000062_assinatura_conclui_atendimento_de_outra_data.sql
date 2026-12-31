-- Assinar conclui o atendimento iniciado em qualquer data (homologação,
-- 29/11/2026).
--
-- A migração 53 só concluía agendamento de hoje. Um atendimento iniciado
-- na Agenda num agendamento de outro dia ficava "Em atendimento" mesmo
-- depois de assinada a consulta. Agora a assinatura conclui primeiro o
-- atendimento que o próprio profissional iniciou para o paciente (qualquer
-- data); sem ele, segue como antes (agendamento de hoje).
--
-- Também conclui os que já ficaram presos assim: "Em atendimento" com
-- registro do mesmo profissional assinado depois do início.
BEGIN;

CREATE OR REPLACE FUNCTION privado.concluir_agendamento_do_atendimento()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ag public.agendamentos%ROWTYPE;
  hoje DATE := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF NEW.status <> 'Assinado' OR NEW.retificacao_de IS NOT NULL
     OR NEW.tipo NOT IN ('Consulta', 'Evolução de Enfermagem')
     OR (TG_OP = 'UPDATE' AND OLD.status = 'Assinado') THEN
    RETURN NEW;
  END IF;
  -- Primeiro, o atendimento que este profissional iniciou na Agenda, de
  -- qualquer dia (o agendamento pode ser de outra data que não hoje).
  SELECT * INTO ag FROM public.agendamentos a
   WHERE a.paciente_id = NEW.paciente_id
     AND a.status = 'Em atendimento'
     AND a.medico_id = NEW.created_by
   ORDER BY a.updated_at DESC
   LIMIT 1
   FOR UPDATE;
  IF NOT FOUND THEN
    SELECT * INTO ag FROM public.agendamentos a
     WHERE a.paciente_id = NEW.paciente_id
       AND a.data = hoje
       AND a.status IN ('Agendado', 'Confirmado', 'Aguardando', 'Em atendimento')
       AND (a.medico_id = NEW.created_by OR a.medico_id IS NULL)
     ORDER BY CASE a.status WHEN 'Em atendimento' THEN 0 WHEN 'Aguardando' THEN 1 ELSE 2 END,
              (a.medico_id IS NULL), a.hora, a.created_at
     LIMIT 1
     FOR UPDATE;
  END IF;

  IF FOUND THEN
    -- Mesmas transições da agenda (validar_agendamento, migração 47).
    IF ag.status IN ('Agendado', 'Confirmado') THEN
      UPDATE public.agendamentos SET status = 'Aguardando' WHERE id = ag.id;
    END IF;
    IF ag.status <> 'Em atendimento' THEN
      UPDATE public.agendamentos SET status = 'Em atendimento' WHERE id = ag.id;
    END IF;
    UPDATE public.agendamentos SET status = 'Realizado' WHERE id = ag.id;
    RETURN NEW;
  END IF;

  -- Sem agendamento: a Consulta assinada gera a cobrança, uma por dia.
  IF NEW.tipo = 'Consulta' AND NOT EXISTS (
       SELECT 1 FROM public.cobrancas c
        WHERE c.paciente_id = NEW.paciente_id
          AND c.medico_id IS NOT DISTINCT FROM NEW.created_by
          AND c.data_cobranca = hoje
          AND c.status <> 'Cancelado') THEN
    INSERT INTO public.cobrancas (paciente_id, medico_id, convenio_id, descricao, valor, data_cobranca, created_by)
    SELECT NEW.paciente_id, NEW.created_by, p.convenio_id,
           'Consulta sem agendamento — procedimento a definir', 0, hoje, NEW.created_by
      FROM public.pacientes p WHERE p.id = NEW.paciente_id;
  END IF;
  RETURN NEW;
END;
$$;

-- Os que ficaram presos (manutenção: sem usuário, as regras da 60/61 não
-- se aplicam; a cobrança nasce pelo gatilho da migração 49).
UPDATE public.agendamentos a SET status = 'Realizado'
 WHERE a.status = 'Em atendimento'
   AND EXISTS (
     SELECT 1 FROM public.consultas c
      WHERE c.paciente_id = a.paciente_id
        AND c.created_by = a.medico_id
        AND c.status = 'Assinado'
        AND c.retificacao_de IS NULL
        AND c.tipo IN ('Consulta', 'Evolução de Enfermagem')
        AND c.assinado_em >= a.updated_at);

COMMIT;
