-- Agenda: só o profissional do agendamento inicia e conclui o atendimento
-- (homologação, 29/11/2026).
--
-- Migração 60 reservou "Em atendimento" e "Realizado" ao profissional de
-- saúde; agora também precisa ser o profissional para quem o paciente foi
-- agendado. Um médico tentando atender o paciente de outro → 42501.
-- Agendamento sem profissional definido passa a ser de quem inicia. Com o
-- atendimento em andamento, o profissional não pode mais ser trocado.
-- Assinar o registro continua concluindo só o agendamento do próprio
-- profissional (ou sem profissional) — migração 53.
BEGIN;

CREATE OR REPLACE FUNCTION public.validar_agendamento()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'Agendado' THEN
      RAISE EXCEPTION 'Agendamento novo começa como Agendado.' USING ERRCODE = '22023';
    END IF;
    IF NEW.remarcado_para IS NOT NULL THEN
      RAISE EXCEPTION 'Agendamento novo não pode nascer remarcado.' USING ERRCODE = '22023';
    END IF;
    NEW.versao := 1;
    RETURN NEW;
  END IF;
  IF NEW.operacao_id IS DISTINCT FROM OLD.operacao_id THEN
    RAISE EXCEPTION 'O identificador da operação não pode ser alterado.' USING ERRCODE = '22023';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'Agendado'       AND NEW.status IN ('Confirmado', 'Aguardando', 'Cancelado', 'Faltou', 'Remarcado'))
    OR (OLD.status = 'Confirmado'     AND NEW.status IN ('Aguardando', 'Cancelado', 'Faltou', 'Remarcado'))
    OR (OLD.status = 'Aguardando'     AND NEW.status IN ('Em atendimento', 'Cancelado', 'Faltou', 'Remarcado'))
    OR (OLD.status = 'Em atendimento' AND NEW.status IN ('Realizado', 'Cancelado'))
  ) THEN
    RAISE EXCEPTION 'Mudança de status não permitida: % → %.', OLD.status, NEW.status USING ERRCODE = '22023';
  END IF;
  -- Iniciar e concluir o atendimento é do profissional de saúde; a
  -- Recepção só confirma, registra a chegada, cancela, falta e remarca.
  -- Sem usuário (auth.uid() nulo) é manutenção direta no banco.
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('Em atendimento', 'Realizado')
     AND auth.uid() IS NOT NULL AND public.current_user_papel_clinico() IS NULL THEN
    RAISE EXCEPTION 'Somente o profissional de saúde inicia ou conclui o atendimento.' USING ERRCODE = '42501';
  END IF;
  -- E só o profissional do agendamento: um médico não atende o paciente
  -- marcado para outro. Agendamento sem profissional fica de quem iniciar.
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('Em atendimento', 'Realizado')
     AND auth.uid() IS NOT NULL THEN
    IF COALESCE(OLD.medico_id, auth.uid()) <> auth.uid() OR COALESCE(NEW.medico_id, auth.uid()) <> auth.uid() THEN
      RAISE EXCEPTION 'Este paciente está agendado para outro profissional.' USING ERRCODE = '42501';
    END IF;
    NEW.medico_id := auth.uid();
  END IF;
  -- Atendimento em andamento não troca de profissional.
  IF OLD.status = 'Em atendimento' AND NEW.medico_id IS DISTINCT FROM OLD.medico_id THEN
    RAISE EXCEPTION 'O atendimento já começou: o profissional não pode ser trocado.' USING ERRCODE = '22023';
  END IF;
  -- remarcado_para só junto com a passagem a Remarcado (pela função).
  IF (NEW.status = 'Remarcado') IS DISTINCT FROM (NEW.remarcado_para IS NOT NULL)
     OR (OLD.remarcado_para IS NOT NULL AND NEW.remarcado_para IS DISTINCT FROM OLD.remarcado_para) THEN
    RAISE EXCEPTION 'Para remarcar, use Remarcar na agenda.' USING ERRCODE = '22023';
  END IF;
  IF OLD.status IN ('Realizado', 'Cancelado', 'Faltou', 'Remarcado') AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Agendamento % não pode mais ser alterado.', lower(OLD.status) USING ERRCODE = '22023';
  END IF;
  IF NEW IS DISTINCT FROM OLD THEN
    NEW.versao := OLD.versao + 1;
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
