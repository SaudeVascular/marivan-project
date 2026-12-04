-- Agenda: iniciar e concluir atendimento só pelo profissional de saúde
-- (homologação, 29/11/2026).
--
-- A Recepção muda o status para Confirmado, Aguardando (chegou),
-- Cancelado, Faltou e Remarcado. "Em atendimento" e "Realizado" são do
-- profissional (papel clínico): ele inicia o atendimento na Agenda, e
-- assinar o registro conclui (migrações 49 e 53, que rodam como quem
-- assina). Recepção ou Financeiro tentando → 42501.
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
