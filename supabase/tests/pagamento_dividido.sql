-- Somente banco descartável: fixtures e verificações são revertidas no final.
-- Migração 63: o particular paga em mais de uma forma, somando o valor a pagar.
BEGIN;
INSERT INTO auth.users (id, email) VALUES
 ('ef000000-0000-4000-8000-000000000001', 'medica-pd@example.invalid'),
 ('ef000000-0000-4000-8000-000000000002', 'recepcao-pd@example.invalid'),
 ('ef000000-0000-4000-8000-000000000003', 'financeiro-pd@example.invalid');
SET LOCAL session_replication_role = replica;
UPDATE public.perfis SET ativo = true, funcao = 'Médico', nome = 'Médica PD' WHERE id = 'ef000000-0000-4000-8000-000000000001';
UPDATE public.perfis SET ativo = true, funcao = 'Recepcionista', nome = 'Recepção PD' WHERE id = 'ef000000-0000-4000-8000-000000000002';
UPDATE public.perfis SET ativo = true, funcao = 'Financeiro', nome = 'Financeiro PD' WHERE id = 'ef000000-0000-4000-8000-000000000003';
SET LOCAL session_replication_role = origin;
INSERT INTO public.procedimentos (id, nome, tipo, valor_particular) VALUES ('ef000000-0000-4000-8000-000000000040', 'Consulta PD', 'Consulta', 300);
INSERT INTO public.pacientes (id, nome) VALUES ('ef000000-0000-4000-8000-000000000010', 'Paciente PD');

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
  pac UUID := 'ef000000-0000-4000-8000-000000000010';
  medica UUID := 'ef000000-0000-4000-8000-000000000001';
  consulta UUID := 'ef000000-0000-4000-8000-000000000040';
  hoje DATE := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  ag UUID; ag2 UUID; r JSONB; p RECORD;
BEGIN
  PERFORM pg_temp.como('ef000000-0000-4000-8000-000000000002');
  INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, procedimento_id) VALUES (pac, medica, hoje, '08:00', consulta) RETURNING id INTO ag;
  INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, procedimento_id) VALUES (pac, medica, hoje, '09:00', consulta) RETURNING id INTO ag2;

  -- 300 − 30 de desconto = 270: soma errada, forma repetida e forma inválida são recusadas.
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$SELECT public.receber_atendimento(%L, 30, '[{"forma":"PIX","valor":100},{"forma":"Dinheiro","valor":100}]'::jsonb)$q$, ag)) = '22023', 'partes que não somam o valor a pagar');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$SELECT public.receber_atendimento(%L, 30, '[{"forma":"PIX","valor":170},{"forma":"PIX","valor":100}]'::jsonb)$q$, ag)) = '22023', 'mesma forma duas vezes');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$SELECT public.receber_atendimento(%L, 30, '[{"forma":"Cheque","valor":270}]'::jsonb)$q$, ag)) = '22023', 'forma desconhecida');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$SELECT public.receber_atendimento(%L, 30, '[{"forma":"PIX","valor":270},{"forma":"Dinheiro","valor":0}]'::jsonb)$q$, ag)) = '22023', 'parte sem valor');
  PERFORM pg_temp.assert_ok(pg_temp.erro(format($q$SELECT public.receber_atendimento(%L, 30, '[]'::jsonb)$q$, ag)) = '22023', 'sem forma');

  r := public.receber_atendimento(ag, 30, '[{"forma":"Cartão de Crédito","valor":200},{"forma":"PIX","valor":70}]'::jsonb);
  PERFORM pg_temp.assert_ok(r->>'forma_pagamento' = 'Mais de uma forma' AND r->>'pagamento_detalhe' = 'Cartão de Crédito R$ 200,00 + PIX R$ 70,00'
    AND (r->>'valor_pago')::numeric = 270, format('cartão + PIX: %s', r));
  SELECT * INTO p FROM public.pagamentos_do_dia(hoje) WHERE agendamento_id = ag;
  PERFORM pg_temp.assert_ok(p.status = 'Pago' AND p.pagamento_detalhe = 'Cartão de Crédito R$ 200,00 + PIX R$ 70,00', 'Recepção vê o detalhe do dia');

  -- Uma forma só, pela versão antiga: o total nessa forma, sem detalhe.
  r := public.receber_atendimento(ag2, 0, 'Dinheiro');
  PERFORM pg_temp.assert_ok(r->>'forma_pagamento' = 'Dinheiro' AND r->'pagamento_detalhe' = 'null'::jsonb, format('forma única: %s', r));

  -- Financeiro vê as partes e, ao desfazer o pagamento, elas somem.
  PERFORM pg_temp.como('ef000000-0000-4000-8000-000000000003');
  PERFORM pg_temp.assert_ok((SELECT sum(cp.valor) FROM public.cobranca_pagamentos cp JOIN public.cobrancas c ON c.id = cp.cobranca_id WHERE c.agendamento_id = ag) = 270,
    'as partes ficam gravadas');
  PERFORM pg_temp.assert_ok(pg_temp.erro($q$INSERT INTO public.cobranca_pagamentos (cobranca_id, forma_pagamento, valor) SELECT id, 'Boleto', 1 FROM public.cobrancas LIMIT 1$q$) = '42501',
    'partes só pela função de receber');
  UPDATE public.cobrancas SET status = 'Pendente' WHERE agendamento_id = ag;
  PERFORM pg_temp.assert_ok(NOT EXISTS (SELECT 1 FROM public.cobranca_pagamentos cp JOIN public.cobrancas c ON c.id = cp.cobranca_id WHERE c.agendamento_id = ag)
    AND (SELECT pagamento_detalhe FROM public.cobrancas WHERE agendamento_id = ag) IS NULL, 'desfazer o pagamento apaga as partes');
END;
$$;
ROLLBACK;
