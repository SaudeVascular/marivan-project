import { test, expect } from '@playwright/test';
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { entrar, idPaciente, limparAtendimentos, sql } from '../apoio.mjs';

test('agenda → atendimento → cobrança: a Recepção agenda com o procedimento, a médica assina e o Financeiro vê a cobrança pendente', async ({ page }) => {
  const a = idPaciente('E2E Paciente A');
  const medica = sql("SELECT id FROM auth.users WHERE email = 'e2e-medico@example.invalid'");
  limparAtendimentos(a);

  await entrar(page, 'recepcao');
  await page.goto('/recepcao'); // endereço antigo: abre a Agenda
  await expect(page).toHaveURL(/\/agenda$/);
  await expect(page.getByRole('link', { name: /Recepção/ })).toHaveCount(0);
  await page.getByRole('button', { name: '+ Novo agendamento' }).click();
  await page.getByPlaceholder(/Buscar paciente por nome/).fill('E2E Paciente A');
  await page.getByText(/E2E Paciente A/i).last().click();
  await expect(page.getByLabel('Convênio')).toHaveValue(sql("SELECT id FROM public.convenios WHERE nome = 'E2E Convênio'"));
  await page.getByLabel('Procedimento').selectOption({ label: 'E2E Consulta' });
  await expect(page.getByText('R$ 180,00')).toBeVisible();
  const hora = new Date(Date.now() + 60 * 60 * 1000).toTimeString().slice(0, 5);
  await page.locator('input[type=time]').fill(hora);
  await page.locator('#agendamento-profissional').selectOption(medica);
  await page.getByRole('button', { name: '✓ Agendar' }).click();
  const linhaA = page.getByRole('table', { name: 'Agendamentos do dia' }).getByRole('row', { name: /E2E Paciente A/i });
  await expect(linhaA).toContainText('E2E Consulta');
  await expect(linhaA).toContainText('E2E Convênio');
  // Chegada: check-in.
  await linhaA.getByRole('button', { name: /^Chegou:/ }).click();
  await expect.poll(() => sql(`SELECT status FROM public.agendamentos WHERE paciente_id = '${a}'`)).toBe('Aguardando');
  await page.getByRole('button', { name: 'Sair' }).click();

  await entrar(page, 'medico');
  await page.goto('/prontuario/' + a);
  await page.getByPlaceholder(/História clínica/).fill('Consulta de teste do fluxo agenda → cobrança.');
  await page.getByRole('button', { name: /Finalizar e Assinar/ }).click();
  await expect.poll(() => sql(`SELECT status FROM public.agendamentos WHERE paciente_id = '${a}'`), { timeout: 15000 }).toBe('Realizado');
  await page.getByRole('button', { name: 'Sair' }).click();

  await entrar(page, 'financeiro');
  await page.goto('/financeiro');
  const linha = page.getByRole('table', { name: 'Atendimentos do período' }).getByRole('row', { name: /E2E Paciente A/i });
  await expect(linha).toContainText('R$ 180,00');
  await expect(linha).toContainText('Pendente');
  expect(sql(`SELECT status || ' ' || valor || ' ' || valor_repasse FROM public.cobrancas WHERE paciente_id = '${a}'`)).toBe('Pendente 180.00 108.00');
});

test('Recepção recebe o particular com 10% de desconto; o repasse sai do que entrou', async ({ page }) => {
  const b = idPaciente('E2E Paciente B');
  limparAtendimentos(b);
  sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, procedimento_id, convenio_id)
       SELECT '${b}', u.id, (now() AT TIME ZONE 'America/Sao_Paulo')::date, '07:30', p.id, NULL
         FROM auth.users u, public.procedimentos p WHERE u.email = 'e2e-medico@example.invalid' AND p.nome = 'E2E Consulta'`);

  await entrar(page, 'recepcao');
  await expect(page.getByRole('button', { name: /^Receber:/ })).toHaveCount(0); // ainda não chegou
  await page.getByRole('button', { name: /^Chegou:/ }).click();
  await page.getByRole('button', { name: /^Receber:/ }).click();
  await expect(page.getByText(/Valor da tabela/)).toContainText('R$ 300,00');
  await page.getByLabel('Desconto', { exact: true }).fill('10');
  await page.getByLabel('Tipo do desconto').selectOption('%');
  await expect(page.getByText(/A pagar:/)).toContainText('R$ 270,00');
  await page.getByLabel('Forma de pagamento').selectOption('PIX');
  await page.getByRole('button', { name: 'Confirmar recebimento' }).click();
  await expect(page.getByText(/✓ Recebido R\$\s*270,00/)).toBeVisible();
  expect(sql(`SELECT status || ' ' || valor || ' ' || desconto || ' ' || forma_pagamento || ' ' || valor_repasse FROM public.cobrancas WHERE paciente_id = '${b}'`))
    .toBe('Pago 300.00 30.00 PIX 162.00');
});

test('a médica assina e a tela da Recepção, aberta, passa a mostrar Atendido sozinha', async ({ page, browser }) => {
  const b = idPaciente('E2E Paciente B');
  limparAtendimentos(b);
  sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, procedimento_id, status)
       SELECT '${b}', u.id, (now() AT TIME ZONE 'America/Sao_Paulo')::date, '06:45', p.id, 'Agendado'
         FROM auth.users u, public.procedimentos p WHERE u.email = 'e2e-medico@example.invalid' AND p.nome = 'E2E Consulta'`);
  sql(`UPDATE public.agendamentos SET status = 'Aguardando' WHERE paciente_id = '${b}'`);

  await entrar(page, 'recepcao');
  const linha = page.getByRole('table', { name: 'Agendamentos do dia' }).getByRole('row', { name: /E2E Paciente B/i });
  await expect(linha.getByText('Aguardando', { exact: true })).toBeVisible();

  // Outra janela: a médica atende e assina.
  const janelaMedica = await browser.newContext({ timezoneId: 'America/Sao_Paulo' });
  const medica = await janelaMedica.newPage();
  await entrar(medica, 'medico');
  await medica.goto('/prontuario/' + b);
  await medica.getByPlaceholder(/História clínica/).fill('Consulta assinada com a Recepção aberta.');
  await medica.getByRole('button', { name: /Finalizar e Assinar/ }).click();
  await expect.poll(() => sql(`SELECT status FROM public.agendamentos WHERE paciente_id = '${b}'`), { timeout: 15000 }).toBe('Realizado');
  await janelaMedica.close();

  // A Recepção volta para a própria janela: a tela se atualiza sozinha.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const atendido = page.getByRole('table', { name: 'Pacientes atendidos' }).getByRole('row', { name: /E2E Paciente B/i });
  await expect(atendido.getByText('Atendido', { exact: true })).toBeVisible();
  await expect(linha).toHaveCount(0);
});

test('Recepção vê a agenda do profissional ao marcar: ocupados, livres, clique para marcar e aviso de conflito', async ({ page }) => {
  const a = idPaciente('E2E Paciente A');
  const b = idPaciente('E2E Paciente B');
  limparAtendimentos(a);
  limparAtendimentos(b);
  const amanha = sql(`SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date + 1)::text`);
  sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, duracao_min)
       SELECT '${a}', u.id, DATE '${amanha}', '09:00', 30 FROM auth.users u WHERE u.email = 'e2e-medico@example.invalid'`);

  await entrar(page, 'recepcao');
  await page.getByRole('button', { name: '+ Novo agendamento' }).click();
  await page.getByPlaceholder(/Buscar paciente por nome/).fill('E2E Paciente B');
  await page.getByText(/E2E Paciente B/i).last().click();
  await page.locator('#agendamento-profissional').selectOption({ label: 'Médica E2E (Médico)' });
  const agenda = page.getByRole('region', { name: /Agenda de Médica E2E/ });
  const dia = `${amanha.slice(8, 10)}/${amanha.slice(5, 7)}`;
  await agenda.getByRole('button', { name: new RegExp(dia) }).click();
  await expect(agenda.getByText(/09:00 · ocupado/)).toBeVisible();
  await expect(agenda.getByRole('button', { name: new RegExp(dia) })).toContainText('23 livres');

  // Hora digitada em cima de um ocupado: aviso.
  await page.locator('input[type=time]').fill('09:15');
  await expect(page.getByText(/coincide com outro agendamento/)).toBeVisible();
  // Clique num livre: preenche o horário e o aviso some.
  await agenda.getByRole('button', { name: '09:30', exact: true }).click();
  await expect(page.locator('input[type=time]')).toHaveValue('09:30');
  await expect(page.getByText(/coincide com outro agendamento/)).toHaveCount(0);
  await page.getByRole('button', { name: '✓ Agendar' }).click();
  await expect.poll(() => sql(`SELECT data::text || ' ' || left(hora, 5) FROM public.agendamentos WHERE paciente_id = '${b}'`)).toBe(`${amanha} 09:30`);
});

test('com horário de atendimento cadastrado, a agenda mostra só os períodos do dia e os dias em que não atende', async ({ page }) => {
  limparAtendimentos(idPaciente('E2E Paciente A'));
  limparAtendimentos(idPaciente('E2E Paciente B'));
  const amanha = sql(`SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date + 1)::text`);
  const diaSemana = Number(sql(`SELECT extract(dow FROM DATE '${amanha}')::int`));
  const medica = "(SELECT id FROM auth.users WHERE email = 'e2e-medico@example.invalid')";
  sql(`DELETE FROM public.horarios_atendimento WHERE profissional_id = ${medica};
       INSERT INTO public.horarios_atendimento (profissional_id, dia_semana, inicio, fim) VALUES
         (${medica}, ${diaSemana}, '08:00', '10:00'), (${medica}, ${diaSemana}, '14:00', '15:00')`);
  try {
    await entrar(page, 'recepcao');
    await page.getByRole('button', { name: '+ Novo agendamento' }).click();
    await page.locator('#agendamento-profissional').selectOption({ label: 'Médica E2E (Médico)' });
    const agenda = page.getByRole('region', { name: /Agenda de Médica E2E/ });
    const dia = `${amanha.slice(8, 10)}/${amanha.slice(5, 7)}`;
    await agenda.getByRole('button', { name: new RegExp(dia) }).click();
    await expect(agenda.getByRole('button', { name: new RegExp(dia) })).toContainText('6 livres');
    await expect(agenda.getByRole('button', { name: '08:00', exact: true })).toBeVisible();
    await expect(agenda.getByRole('button', { name: '14:30', exact: true })).toBeVisible();
    await expect(agenda.getByRole('button', { name: '12:00', exact: true })).toHaveCount(0); // almoço fora
    await expect(agenda.getByRole('button', { name: /— não atende/ }).first()).toBeVisible(); // os outros dias

    // Próximo horário livre: a partir de hoje, cai amanhã às 08:00; de novo, 08:30.
    await page.getByLabel('Data *').fill(sql(`SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text`));
    await agenda.getByRole('button', { name: /Próximo horário livre/ }).click();
    await expect(page.getByLabel('Data *')).toHaveValue(amanha);
    await expect(page.getByLabel('Horário *')).toHaveValue('08:00');
    await agenda.getByRole('button', { name: /Próximo horário livre/ }).click();
    await expect(page.getByLabel('Horário *')).toHaveValue('08:30');
    // Datas futuras: as setas trocam o mês; o mesmo dia da semana segue com vagas.
    await agenda.getByRole('button', { name: 'Próximo mês' }).click();
    await expect(agenda.getByRole('button', { name: /— 6 livres/ }).first()).toBeVisible();
  } finally {
    sql(`DELETE FROM public.horarios_atendimento WHERE profissional_id = ${medica}`);
  }
});

test('Médico e Recepção entram pela Agenda; o médico vê o calendário do mês com os próprios pacientes', async ({ page }) => {
  const a = idPaciente('E2E Paciente A');
  limparAtendimentos(a);
  limparAtendimentos(idPaciente('E2E Paciente B'));
  const daqui3 = sql(`SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date + 3)::text`);
  sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora)
       SELECT '${a}', u.id, DATE '${daqui3}', '10:00' FROM auth.users u WHERE u.email = 'e2e-medico@example.invalid'`);

  await entrar(page, 'medico');
  await expect(page).toHaveURL(/\/agenda$/);
  const calendario = page.getByRole('region', { name: 'Calendário da agenda' });
  // O médico só vê a própria agenda: sem escolher outro profissional.
  await expect(page.getByRole('heading', { name: 'Minha agenda' })).toBeVisible();
  await expect(page.getByLabel('Profissional')).toHaveCount(0);
  const dia = `${daqui3.slice(8, 10)}/${daqui3.slice(5, 7)}`;
  const celula = calendario.getByRole('button', { name: new RegExp(`${dia} — 1 paciente$`) });
  await expect(celula).toBeVisible();
  await celula.click();
  await expect(page.getByText(/E2E Paciente A/i)).toBeVisible();
  await page.getByRole('button', { name: 'Sair' }).click();

  await entrar(page, 'recepcao');
  await expect(page).toHaveURL(/\/agenda$/);
  await expect(page.getByLabel('Profissional')).toHaveValue(''); // Recepção: todos
});

test('dia da Recepção: lista em colunas, filtro por médico, Atrasado, Chegou e Remarcar', async ({ page }) => {
  const a = idPaciente('E2E Paciente A');
  const b = idPaciente('E2E Paciente B');
  limparAtendimentos(a);
  limparAtendimentos(b);
  const hoje = sql(`SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text`);
  // A: com a médica, uma hora atrás (atrasado). B: sem profissional, 23:50.
  const horaAtras = sql(`SELECT to_char((now() AT TIME ZONE 'America/Sao_Paulo') - interval '1 hour', 'HH24:MI')`);
  test.skip(horaAtras > sql(`SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI')`), 'logo depois da meia-noite');
  sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, procedimento_id)
       SELECT '${a}', u.id, DATE '${hoje}', '${horaAtras}', p.id FROM auth.users u, public.procedimentos p
        WHERE u.email = 'e2e-medico@example.invalid' AND p.nome = 'E2E Consulta';
       INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora) VALUES ('${b}', NULL, DATE '${hoje}', '23:50');`);

  await entrar(page, 'recepcao');
  await expect(page).toHaveURL(/\/agenda$/);
  const tabela = page.getByRole('table', { name: 'Agendamentos do dia' });
  for (const coluna of ['Horário', 'Paciente', 'Procedimento', 'Profissional', 'Status']) {
    await expect(tabela.getByRole('columnheader', { name: coluna })).toBeVisible();
  }
  const linhaA = tabela.getByRole('row', { name: /E2E Paciente A/i });
  await expect(linhaA).toContainText('E2E Consulta');
  await expect(linhaA).toContainText('Médica E2E');
  await expect(linhaA.getByRole('cell').nth(4)).toHaveText('Atrasado');
  await expect(tabela.getByRole('row', { name: /E2E Paciente B/i })).toBeVisible();

  // Só a agenda da médica: B (sem profissional) some.
  await page.getByLabel('Profissional').selectOption({ label: 'Médica E2E' });
  await expect(tabela.getByRole('row', { name: /E2E Paciente B/i })).toHaveCount(0);
  await expect(linhaA).toBeVisible();

  // Chegou: Aguardando. A Recepção não inicia nem conclui atendimento.
  await linhaA.getByRole('button', { name: /^Chegou/ }).click();
  await expect(linhaA.getByRole('cell').nth(4)).toHaveText('Aguardando');
  await expect(tabela.getByRole('button', { name: /Iniciar atendimento|Concluir/ })).toHaveCount(0);

  // Remarcar para daqui a 7 dias, às 10:00, pelos campos do painel.
  const daqui7 = sql(`SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date + 7)::text`);
  await linhaA.getByRole('button', { name: /^Remarcar/ }).click();
  const painel = page.getByRole('region', { name: /Remarcar E2E Paciente A/i });
  await painel.getByLabel('Nova data').fill(daqui7);
  await painel.getByLabel('Novo horário').fill('10:00');
  await painel.getByRole('button', { name: 'Confirmar remarcação' }).click();
  await expect(linhaA.getByRole('cell').nth(4)).toContainText('Remarcou');
  expect(sql(`SELECT string_agg(status || ' ' || data::text, ', ' ORDER BY data) FROM public.agendamentos WHERE paciente_id = '${a}'`))
    .toBe(`Remarcado ${hoje}, Agendado ${daqui7}`);

  // Clique no nome: abre o cadastro do paciente para edição.
  await linhaA.getByRole('link', { name: /E2E Paciente A/i }).click();
  await expect(page).toHaveURL(/\/pacientes$/);
  await expect(page.getByText('Editar Paciente')).toBeVisible();
  await expect(page.getByPlaceholder('Digite o nome completo')).toHaveValue(/E2E Paciente A/i);
});

test('médico inicia o atendimento pela agenda, assina, volta para a agenda e reabre pelo Atendidos', async ({ page }) => {
  const a = idPaciente('E2E Paciente A');
  limparAtendimentos(a);
  const hoje = sql(`SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text`);
  sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora)
       SELECT '${a}', u.id, DATE '${hoje}', '00:05' FROM auth.users u WHERE u.email = 'e2e-medico@example.invalid'`);

  await entrar(page, 'medico');
  const tabela = page.getByRole('table', { name: 'Agendamentos do dia' });
  const linha = tabela.getByRole('row', { name: /E2E Paciente A/i });
  await expect(linha.getByRole('button', { name: /^Chegou|^Confirmar|^Remarcar/ })).toHaveCount(0); // é da Recepção
  await linha.getByRole('button', { name: /^Iniciar atendimento/ }).click();
  await expect(page).toHaveURL(new RegExp('/prontuario/' + a));
  expect(sql(`SELECT status FROM public.agendamentos WHERE paciente_id = '${a}'`)).toBe('Em atendimento');

  await page.getByPlaceholder(/História clínica/).fill('Atendimento iniciado pela agenda.');
  await page.getByRole('button', { name: /Finalizar e Assinar/ }).click();
  await expect(page).toHaveURL(/\/agenda$/);
  await expect.poll(() => sql(`SELECT status FROM public.agendamentos WHERE paciente_id = '${a}'`), { timeout: 15000 }).toBe('Realizado');

  const atendidos = page.getByRole('table', { name: 'Pacientes atendidos' });
  await expect(atendidos.getByRole('row', { name: /E2E Paciente A/i })).toContainText('Atendido');
  await expect(tabela.getByRole('row', { name: /E2E Paciente A/i })).toHaveCount(0);
  await atendidos.getByRole('link', { name: /Abrir prontuário/ }).click();
  await expect(page).toHaveURL(new RegExp('/prontuario/' + a));
});

test('assinar volta para a agenda mesmo com o prontuário aberto por fora dela, e a Recepção vê Atendido', async ({ page, browser }) => {
  const a = idPaciente('E2E Paciente A');
  limparAtendimentos(a);
  sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, status)
       SELECT '${a}', u.id, (now() AT TIME ZONE 'America/Sao_Paulo')::date, '00:10', 'Agendado'
         FROM auth.users u WHERE u.email = 'e2e-medico@example.invalid'`);
  sql(`UPDATE public.agendamentos SET status = 'Aguardando' WHERE paciente_id = '${a}'`);

  // A Recepção deixa a Agenda aberta na outra janela.
  const janelaRecepcao = await browser.newContext({ timezoneId: 'America/Sao_Paulo' });
  const recepcao = await janelaRecepcao.newPage();
  await entrar(recepcao, 'recepcao');
  const daRecepcao = recepcao.getByRole('table', { name: 'Agendamentos do dia' }).getByRole('row', { name: /E2E Paciente A/i });
  await expect(daRecepcao).toContainText('Aguardando');

  await entrar(page, 'medico');
  await page.goto('/prontuario/' + a);
  await page.getByPlaceholder(/História clínica/).fill('Aberto pela lista de pacientes.');
  await page.getByRole('button', { name: /Finalizar e Assinar/ }).click();
  await expect(page).toHaveURL(/\/agenda$/);
  await expect(page.getByRole('table', { name: 'Pacientes atendidos' }).getByRole('row', { name: /E2E Paciente A/i })).toContainText('Atendido');

  // Sem recarregar: a Agenda da Recepção se relê sozinha.
  await expect(recepcao.getByRole('table', { name: 'Pacientes atendidos' }).getByRole('row', { name: /E2E Paciente A/i })).toContainText('Atendido', { timeout: 15000 });
  await janelaRecepcao.close();
});

test('o médico não atende o paciente agendado para outro profissional', async ({ page }) => {
  const a = idPaciente('E2E Paciente A');
  limparAtendimentos(a);
  // Agendado para outra conta (aqui, a do Financeiro, fazendo as vezes de outro médico).
  sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora)
       SELECT '${a}', u.id, (now() AT TIME ZONE 'America/Sao_Paulo')::date, '00:15' FROM auth.users u WHERE u.email = 'e2e-financeiro@example.invalid'`);
  sql(`UPDATE public.agendamentos SET status = 'Aguardando' WHERE paciente_id = '${a}'`);

  await entrar(page, 'medico');
  await expect(page.getByRole('table', { name: 'Agendamentos do dia' }).getByRole('row', { name: /E2E Paciente A/i })).toHaveCount(0);
  await page.goto('/prontuario/' + a);
  await page.getByPlaceholder(/História clínica/).fill('Registro sem o agendamento ser dele.');
  await page.getByRole('button', { name: /Finalizar e Assinar/ }).click();
  await expect(page).toHaveURL(/\/agenda$/);
  expect(sql(`SELECT status FROM public.agendamentos WHERE paciente_id = '${a}'`)).toBe('Aguardando');
});

test('atendimento iniciado num agendamento de amanhã também vira Atendido ao assinar', async ({ page }) => {
  const a = idPaciente('E2E Paciente A');
  limparAtendimentos(a);
  const amanha = sql(`SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date + 1)::text`);
  sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora)
       SELECT '${a}', u.id, DATE '${amanha}', '08:30' FROM auth.users u WHERE u.email = 'e2e-medico@example.invalid'`);

  await entrar(page, 'medico');
  await page.getByRole('button', { name: 'Dia seguinte →' }).click();
  const linha = page.getByRole('table', { name: 'Agendamentos do dia' }).getByRole('row', { name: /E2E Paciente A/i });
  await linha.getByRole('button', { name: /^Iniciar atendimento/ }).click();
  await page.getByPlaceholder(/História clínica/).fill('Atendido antes da data marcada.');
  await page.getByRole('button', { name: /Finalizar e Assinar/ }).click();
  await expect(page).toHaveURL(/\/agenda$/);
  await expect.poll(() => sql(`SELECT status FROM public.agendamentos WHERE paciente_id = '${a}'`), { timeout: 15000 }).toBe('Realizado');
});

test('Agendar sem escolher o paciente: alerta junto do campo e nada é gravado', async ({ page }) => {
  const antes = sql('SELECT count(*) FROM public.agendamentos');
  await entrar(page, 'recepcao');
  await page.getByRole('button', { name: '+ Novo agendamento' }).click();
  await page.getByRole('button', { name: '✓ Agendar' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Escolha o paciente ou digite o nome do paciente' })).toBeVisible();
  await expect(page.getByLabel('Buscar paciente')).toBeFocused();
  // Digitou mas não clicou na lista: o alerta diz o que falta.
  await page.getByLabel('Buscar paciente').fill('E2E Paciente');
  await page.getByRole('button', { name: '✓ Agendar' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'e clique nele na lista' })).toBeVisible();
  await page.getByText(/E2E Paciente A/i).last().click();
  await expect(page.getByRole('alert').filter({ hasText: 'Escolha o paciente' })).toHaveCount(0);
  expect(sql('SELECT count(*) FROM public.agendamentos')).toBe(antes);
});

test('Agendar com campos faltando: o alerta lista exatamente o que falta', async ({ page }) => {
  await entrar(page, 'recepcao');
  await page.getByRole('button', { name: '+ Novo agendamento' }).click();
  await page.getByLabel('Data *').fill('');
  await page.getByRole('button', { name: '✓ Agendar' }).click();
  const resumo = page.getByRole('alert', { name: 'O que falta para agendar' });
  await expect(resumo).toContainText('escolher o paciente');
  await expect(resumo).toContainText('escolher o profissional');
  await expect(resumo).toContainText('a data');
  await expect(resumo).toContainText('o horário');
  // Preenchendo, cada item sai da lista.
  await page.locator('#agendamento-profissional').selectOption({ label: 'Médica E2E (Médico)' });
  await page.getByLabel('Horário *').fill('10:00');
  await expect(resumo).not.toContainText('profissional');
  await expect(resumo).not.toContainText('horário');
  await expect(resumo).toContainText('a data');
});

test('paciente novo: cadastro rápido dentro do agendamento, já escolhido para agendar', async ({ page }) => {
  sql(`DELETE FROM public.agendamentos WHERE paciente_id IN (SELECT id FROM public.pacientes WHERE nome ILIKE 'E2E Novo Rapido%');
       DELETE FROM public.pacientes WHERE nome ILIKE 'E2E Novo Rapido%'`);
  await entrar(page, 'recepcao');
  await page.getByRole('button', { name: '+ Novo agendamento' }).click();
  await page.getByLabel('Buscar paciente').fill('E2E Novo Rapido');
  await page.getByRole('button', { name: /Cadastrar "E2E Novo Rapido" como paciente novo/ }).click();
  const cadastro = page.getByRole('region', { name: 'Cadastrar paciente novo' });
  await expect(cadastro.getByLabel('Nome completo *')).toHaveValue('E2E Novo Rapido');
  await cadastro.getByRole('button', { name: 'Cadastrar e usar no agendamento' }).click();
  await expect(cadastro.getByRole('alert')).toContainText('Telefone com DDD');
  await expect(cadastro.getByRole('alert')).toContainText('CPF, data de nascimento ou nome da mãe');
  await cadastro.getByLabel('Telefone *').fill('71999990000');
  await cadastro.getByLabel('Nascimento').fill('10051980');
  await cadastro.getByRole('button', { name: 'Cadastrar e usar no agendamento' }).click();
  await expect(cadastro).toHaveCount(0);
  await expect(page.getByText(/E2e Novo Rapido/i).first()).toBeVisible();
  await page.locator('#agendamento-profissional').selectOption({ label: 'Médica E2E (Médico)' });
  await page.getByLabel('Horário *').fill('23:50');
  await page.getByRole('button', { name: '✓ Agendar' }).click();
  await expect.poll(() => sql(`SELECT count(*) FROM public.agendamentos a JOIN public.pacientes p ON p.id = a.paciente_id WHERE p.nome ILIKE 'E2E Novo Rapido%'`)).toBe('1');
  expect(sql(`SELECT telefone || ' ' || nascimento::text FROM public.pacientes WHERE nome ILIKE 'E2E Novo Rapido%'`)).toBe('(71) 99999-0000 1980-05-10');
  sql(`DELETE FROM public.agendamentos WHERE paciente_id IN (SELECT id FROM public.pacientes WHERE nome ILIKE 'E2E Novo Rapido%');
       DELETE FROM public.pacientes WHERE nome ILIKE 'E2E Novo Rapido%'`);
});

test('Recepção recebe em cartão e PIX; as duas partes ficam gravadas', async ({ page }) => {
  const b = idPaciente('E2E Paciente B');
  limparAtendimentos(b);
  sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, procedimento_id, convenio_id)
       SELECT '${b}', u.id, (now() AT TIME ZONE 'America/Sao_Paulo')::date, '07:40', p.id, NULL
         FROM auth.users u, public.procedimentos p WHERE u.email = 'e2e-medico@example.invalid' AND p.nome = 'E2E Consulta'`);
  sql(`UPDATE public.agendamentos SET status = 'Aguardando' WHERE paciente_id = '${b}'`);

  await entrar(page, 'recepcao');
  await page.getByRole('button', { name: /^Receber:/ }).click();
  await page.getByRole('button', { name: '+ Outra forma de pagamento' }).click();
  await page.getByLabel('Forma de pagamento 1').selectOption('Cartão de Crédito');
  await page.getByLabel('Valor da forma 1').fill('200');
  await page.getByLabel('Forma de pagamento 2').selectOption('PIX');
  await expect(page.getByLabel('Valor da forma 2')).toHaveValue('');
  await page.getByLabel('Valor da forma 2').fill('100');
  await expect(page.getByText('✓ Soma confere')).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar recebimento' }).click();
  await expect(page.getByText(/Recebido R\$\s*300,00 · Cartão de Crédito R\$ 200,00 \+ PIX R\$ 100,00/)).toBeVisible();
  expect(sql(`SELECT string_agg(cp.forma_pagamento || ' ' || cp.valor, ', ' ORDER BY cp.valor DESC) FROM public.cobranca_pagamentos cp
              JOIN public.cobrancas c ON c.id = cp.cobranca_id WHERE c.paciente_id = '${b}'`)).toBe('Cartão de Crédito 200.00, PIX 100.00');
});

test('carteirinha do convênio: a Agenda avisa quando falta, e o cadastro do paciente guarda número e validade', async ({ page }) => {
  const a = idPaciente('E2E Paciente A');
  limparAtendimentos(a);
  const conv = sql("SELECT id FROM public.convenios WHERE nome = 'E2E Convênio'");
  sql(`UPDATE public.pacientes SET convenio_id = '${conv}', carteirinha_numero = NULL, carteirinha_validade = NULL WHERE id = '${a}'`);
  sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, convenio_id)
       SELECT '${a}', u.id, (now() AT TIME ZONE 'America/Sao_Paulo')::date, '07:20', '${conv}' FROM auth.users u WHERE u.email = 'e2e-medico@example.invalid'`);

  await entrar(page, 'recepcao');
  const linha = page.getByRole('table', { name: 'Agendamentos do dia' }).getByRole('row', { name: /E2E Paciente A/i });
  await expect(linha).toContainText('⚠ Sem nº da carteirinha');
  await linha.getByRole('button', { name: /^Chegou:/ }).click();
  await expect(page.getByText(/sem nº da carteirinha\. Confira o cartão do convênio/)).toBeVisible();

  // Pelo nome, o cadastro: número e validade da carteirinha.
  await linha.getByRole('link', { name: /E2E Paciente A/i }).click();
  await page.getByLabel('Nº da carteirinha do convênio').fill('abc-123 456');
  await expect(page.getByLabel('Nº da carteirinha do convênio')).toHaveValue('ABC123456');
  await page.getByLabel('Validade da carteirinha').fill('2030-06-30');
  await page.getByRole('button', { name: 'Salvar Alterações' }).click();
  await expect.poll(() => sql(`SELECT carteirinha_numero || ' ' || carteirinha_validade::text FROM public.pacientes WHERE id = '${a}'`)).toBe('ABC123456 2030-06-30');

  await page.goto('/agenda');
  await expect(page.getByRole('table', { name: 'Agendamentos do dia' }).getByRole('row', { name: /E2E Paciente A/i })).toContainText('💳 ABC123456 · válida até 06/2030');
  sql(`UPDATE public.pacientes SET carteirinha_numero = NULL, carteirinha_validade = NULL WHERE id = '${a}'`);
});

test('autorização prévia: a Recepção registra a senha, o exame concluído vira guia SP/SADT e o Financeiro vê o que falta', async ({ page }) => {
  const a = idPaciente('E2E Paciente A');
  limparAtendimentos(a);
  const conv = sql("SELECT id FROM public.convenios WHERE nome = 'E2E Convênio'");
  sql(`DELETE FROM public.guias WHERE paciente_id = '${a}';
       INSERT INTO public.procedimentos (nome, tipo, exige_autorizacao) SELECT 'E2E Eco Autorizado', 'Exame', true
        WHERE NOT EXISTS (SELECT 1 FROM public.procedimentos WHERE nome = 'E2E Eco Autorizado');
       INSERT INTO public.convenio_valores (convenio_id, procedimento_id, valor)
       SELECT '${conv}', id, 400 FROM public.procedimentos WHERE nome = 'E2E Eco Autorizado'
        AND NOT EXISTS (SELECT 1 FROM public.convenio_valores v WHERE v.convenio_id = '${conv}' AND v.procedimento_id = procedimentos.id);
       UPDATE public.pacientes SET convenio_id = '${conv}', carteirinha_numero = 'E2ECART', carteirinha_validade = DATE '2031-01-31' WHERE id = '${a}';
       INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, procedimento_id, convenio_id)
       SELECT '${a}', u.id, (now() AT TIME ZONE 'America/Sao_Paulo')::date, '07:10', p.id, '${conv}'
         FROM auth.users u, public.procedimentos p WHERE u.email = 'e2e-medico@example.invalid' AND p.nome = 'E2E Eco Autorizado'`);

  await entrar(page, 'recepcao');
  // A linha do paciente (não a do painel aberto embaixo dela).
  const linha = page.getByRole('table', { name: 'Agendamentos do dia' }).getByRole('row', { name: /^07:10 E2E Paciente A/i });
  await expect(linha).toContainText('⚠ Falta a senha de autorização');
  await linha.getByRole('button', { name: /^Autorização:/ }).click();
  const painel = page.getByRole('region', { name: /Autorização de/ });
  await painel.getByRole('button', { name: 'Salvar autorização' }).click();
  await expect(painel.getByRole('alert')).toContainText('Falta a senha e a validade da senha');
  await painel.getByLabel('Senha de autorização *').fill('aut-778899');
  await painel.getByLabel('Válida até *').fill('2031-01-31');
  await painel.getByLabel('Nº da guia na operadora').fill('OP123');
  await painel.getByRole('button', { name: 'Salvar autorização' }).click();
  await expect(linha).toContainText('🔒 Senha AUT778899 · válida até 31/01/2031');

  // Exame concluído (como se a médica tivesse assinado): nasce a guia.
  sql(`UPDATE public.agendamentos SET status = 'Aguardando' WHERE paciente_id = '${a}';
       UPDATE public.agendamentos SET status = 'Em atendimento' WHERE paciente_id = '${a}';
       UPDATE public.agendamentos SET status = 'Realizado' WHERE paciente_id = '${a}'`);
  expect(sql(`SELECT tipo || ' ' || senha_autorizacao || ' ' || numero_guia_operadora || ' ' || valor FROM public.guias WHERE paciente_id = '${a}'`))
    .toBe('SP/SADT AUT778899 OP123 400.00');
  await page.getByRole('button', { name: 'Sair' }).click();

  await entrar(page, 'financeiro');
  await page.goto('/financeiro');
  await page.getByRole('link', { name: /Guias de convênio/ }).click();
  const guia = page.getByRole('table', { name: 'Guias de convênio' }).getByRole('row', { name: /E2E Paciente A/i });
  await expect(guia).toContainText('SP/SADT');
  await expect(guia).toContainText('🔒 AUT778899');
  await expect(guia).toContainText('Código do procedimento (TUSS)');
  await expect(guia).not.toContainText('Nº da carteirinha do paciente');
  sql(`UPDATE public.pacientes SET carteirinha_numero = NULL, carteirinha_validade = NULL WHERE id = '${a}'`);
});

test('lote TISS: o Financeiro junta a guia pronta num lote, baixa o XML (válido no XSD da ANS) e registra o protocolo', async ({ page }) => {
  const a = idPaciente('E2E Paciente A');
  limparAtendimentos(a);
  const conv = sql("SELECT id FROM public.convenios WHERE nome = 'E2E Convênio'");
  const antes = sql(`SELECT registro_ans || '|' || COALESCE(codigo_prestador, '') || '|' || COALESCE(versao_tiss, '') FROM public.convenios WHERE id = '${conv}'`);
  sql(`UPDATE public.convenios SET codigo_prestador = 'E2EPREST', versao_tiss = '4.03.00', registro_ans = COALESCE(registro_ans, '123456') WHERE id = '${conv}';
       UPDATE public.configuracoes_clinica SET cnes = '7654321';
       UPDATE public.perfis SET cbo = '225120', crm = COALESCE(NULLIF(crm, ''), '12345'), uf = COALESCE(NULLIF(uf, ''), 'BA')
        WHERE id = (SELECT id FROM auth.users WHERE email = 'e2e-medico@example.invalid');
       UPDATE public.procedimentos SET codigo = '10101012' WHERE nome = 'E2E Consulta';
       UPDATE public.pacientes SET convenio_id = '${conv}', carteirinha_numero = 'E2ECART', carteirinha_validade = DATE '2031-01-31' WHERE id = '${a}';
       INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, procedimento_id, convenio_id)
       SELECT '${a}', u.id, (now() AT TIME ZONE 'America/Sao_Paulo')::date, '06:50', p.id, '${conv}'
         FROM auth.users u, public.procedimentos p WHERE u.email = 'e2e-medico@example.invalid' AND p.nome = 'E2E Consulta';
       UPDATE public.agendamentos SET status = 'Aguardando' WHERE paciente_id = '${a}';
       UPDATE public.agendamentos SET status = 'Em atendimento' WHERE paciente_id = '${a}';
       UPDATE public.agendamentos SET status = 'Realizado' WHERE paciente_id = '${a}'`);
  try {
    await entrar(page, 'financeiro');
    await page.goto('/financeiro/guias');
    await page.getByLabel('Convênio', { exact: true }).selectOption({ label: 'E2E Convênio' });
    const guia = page.getByRole('table', { name: 'Guias de convênio' }).getByRole('row', { name: /E2E Paciente A/i });
    await expect(guia).toContainText('✓ Pronta');

    page.once('dialog', d => d.accept());
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /Gerar lote de Consultas \(\d+ pronta/ }).click();
    const arquivo = await download;
    expect(arquivo.suggestedFilename()).toMatch(/^\d{6}_[0-9a-f]{32}\.xml$/);
    const caminho = await arquivo.path();
    // Validado no XSD oficial da ANS (TISS 4.03.00).
    execFileSync('xmllint', ['--noout', '--nonet', '--schema', 'tiss/xsd/4.03.00/tissV4_03_00.xsd', caminho], { stdio: 'pipe' });
    const xml = readFileSync(caminho, 'latin1');
    expect(xml).toContain('<ans:numeroCarteira>E2ECART</ans:numeroCarteira>');
    expect(xml).toContain('<ans:codigoPrestadorNaOperadora>E2EPREST</ans:codigoPrestadorNaOperadora>');

    // Saiu das abertas; aparece em "Em lote / enviadas".
    await expect(guia).toHaveCount(0);
    await page.getByLabel('Situação').selectOption('lote');
    await expect(guia).toContainText(/No lote \d{6}/);
    const numero = sql(`SELECT l.numero FROM public.lotes l JOIN public.guias g ON g.lote_id = l.id WHERE g.paciente_id = '${a}'`);
    const lote = page.getByRole('table', { name: 'Lotes de guias' }).getByRole('row', { name: new RegExp(`^${numero}`) });
    await expect(lote).toContainText('Gerado — falta enviar');
    await expect(lote).toContainText('E2E Convênio');
    await lote.getByRole('button', { name: /Registrar envio/ }).click();
    await page.getByLabel('Nº do protocolo da operadora').fill('PROT-E2E-1');
    await page.getByRole('button', { name: 'Confirmar envio' }).click();
    await expect(lote).toContainText('✓ Enviado');
    await expect(lote).toContainText('protocolo PROT-E2E-1');
    expect(sql(`SELECT status FROM public.guias WHERE paciente_id = '${a}'`)).toBe('Enviada');

    // Retorno: a operadora pagou R$ 150 de R$ 180 e glosou R$ 30.
    await lote.getByRole('button', { name: /^Retorno do lote/ }).click();
    const retorno = page.getByRole('region', { name: `Retorno do lote ${numero}` });
    await retorno.getByRole('button', { name: /Registrar retorno da guia/ }).click();
    const form = retorno.getByRole('region', { name: /Formulário da guia/ });
    await form.getByLabel('Valor pago pela operadora').fill('150');
    await expect(form).toContainText('Glosa: R$ 30,00');
    await form.getByRole('button', { name: 'Salvar' }).click();
    await expect(page.getByText('Houve glosa: informe o código ou o motivo')).toBeVisible();
    await form.getByLabel('Código da glosa').fill('1801');
    await form.getByLabel('Motivo da glosa').fill('Procedimento inválido');
    await form.getByRole('button', { name: 'Salvar' }).click();
    await expect(retorno).toContainText('Paga com glosa');
    await expect(retorno).toContainText('glosa R$ 30,00 · cód. 1801 · Procedimento inválido');
    await expect(lote).toContainText('Concluído');
    expect(sql(`SELECT status || ' ' || valor_glosa FROM public.cobrancas WHERE paciente_id = '${a}'`)).toBe('Pago 30.00');

    // Recurso aceito: recupera os R$ 30.
    await retorno.getByRole('button', { name: /Recorrer da glosa/ }).click();
    await retorno.getByLabel('Justificativa *').fill('Código e procedimento conferem com a autorização.');
    await retorno.getByRole('button', { name: 'Salvar' }).click();
    await expect(retorno).toContainText('Em recurso');
    await retorno.getByRole('button', { name: /Resultado do recurso/ }).click();
    await retorno.getByRole('button', { name: 'Salvar' }).click();
    await expect(retorno).toContainText('Aceito');
    expect(sql(`SELECT status || ' ' || valor_glosa FROM public.cobrancas WHERE paciente_id = '${a}'`)).toBe('Pago 0.00');
    expect(sql(`SELECT status || ' ' || valor_pago FROM public.guias WHERE paciente_id = '${a}'`)).toBe('Paga 180.00');
  } finally {
    const [ans, prest, versao] = antes.split('|');
    sql(`UPDATE public.convenios SET registro_ans = ${ans ? `'${ans}'` : 'NULL'}, codigo_prestador = ${prest ? `'${prest}'` : 'NULL'}, versao_tiss = ${versao ? `'${versao}'` : 'NULL'} WHERE id = '${conv}';
         UPDATE public.pacientes SET carteirinha_numero = NULL, carteirinha_validade = NULL WHERE id = '${a}';
         UPDATE public.procedimentos SET codigo = NULL WHERE nome = 'E2E Consulta'`);
    limparAtendimentos(a);
  }
});

test('Financeiro corrige a carteirinha na própria guia, sem abrir o cadastro do paciente', async ({ page }) => {
  const b = idPaciente('E2E Paciente B');
  limparAtendimentos(b);
  const conv = sql("SELECT id FROM public.convenios WHERE nome = 'E2E Convênio'");
  sql(`UPDATE public.pacientes SET convenio_id = '${conv}', carteirinha_numero = NULL, carteirinha_validade = NULL WHERE id = '${b}';
       INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora, procedimento_id, convenio_id)
       SELECT '${b}', u.id, (now() AT TIME ZONE 'America/Sao_Paulo')::date, '06:40', p.id, '${conv}'
         FROM auth.users u, public.procedimentos p WHERE u.email = 'e2e-medico@example.invalid' AND p.nome = 'E2E Consulta';
       UPDATE public.agendamentos SET status = 'Aguardando' WHERE paciente_id = '${b}';
       UPDATE public.agendamentos SET status = 'Em atendimento' WHERE paciente_id = '${b}';
       UPDATE public.agendamentos SET status = 'Realizado' WHERE paciente_id = '${b}'`);
  try {
    await entrar(page, 'financeiro');
    await page.goto('/financeiro/guias');
    const guia = page.getByRole('table', { name: 'Guias de convênio' }).getByRole('row', { name: /^\d+ .*E2E Paciente B/i });
    await expect(guia).toContainText('Nº da carteirinha do paciente');
    await guia.getByRole('button', { name: /Corrigir carteirinha/ }).click();
    const painel = page.getByRole('region', { name: /Carteirinha de/ });
    await painel.getByLabel('Nº da carteirinha').fill('fin-778');
    await painel.getByLabel('Validade').fill('2032-03-31');
    await painel.getByRole('button', { name: 'Salvar carteirinha' }).click();
    await expect(page.getByText('Carteirinha corrigida.')).toBeVisible();
    await expect(guia).not.toContainText('Nº da carteirinha do paciente');
    await expect(guia).toContainText('💳 FIN778');
    expect(sql(`SELECT carteirinha_numero || ' ' || carteirinha_validade FROM public.pacientes WHERE id = '${b}'`)).toBe('FIN778 2032-03-31');
  } finally {
    sql(`UPDATE public.pacientes SET carteirinha_numero = NULL, carteirinha_validade = NULL WHERE id = '${b}'`);
    limparAtendimentos(b);
  }
});

test('Recepção bloqueia a tarde do médico: vagas somem, aviso dos já marcados, banco recusa e desbloquear libera', async ({ page }) => {
  const a = idPaciente('E2E Paciente A');
  const b = idPaciente('E2E Paciente B');
  limparAtendimentos(a);
  limparAtendimentos(b);
  const medica = "(SELECT id FROM auth.users WHERE email = 'e2e-medico@example.invalid')";
  sql(`DELETE FROM public.agenda_bloqueios WHERE profissional_id = ${medica}`);
  const amanha = sql(`SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date + 1)::text`);
  const dia = `${amanha.slice(8, 10)}/${amanha.slice(5, 7)}`;
  sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora) SELECT '${a}', ${medica}, DATE '${amanha}', '15:00'`);
  try {
    await entrar(page, 'recepcao');
    await page.getByRole('button', { name: '🚫 Bloquear horários' }).click();
    const painel = page.getByRole('region', { name: 'Bloquear horários' });
    await painel.getByRole('button', { name: 'Bloquear' }).click();
    await expect(painel.getByRole('alert')).toContainText('o profissional');
    await expect(painel.getByRole('alert')).toContainText('o motivo');
    await painel.getByLabel('Profissional *').selectOption({ label: 'Médica E2E' });
    await painel.getByLabel('De *').fill(amanha);
    await painel.getByLabel('Até (vários dias)').fill(amanha);
    await painel.getByLabel('Dia inteiro').uncheck();
    await painel.getByLabel('Das *').fill('14:00');
    await painel.getByLabel('Às *').fill('18:00');
    await painel.getByLabel('Motivo *').fill('Congresso');
    await painel.getByRole('button', { name: 'Bloquear' }).click();
    // Paciente A já estava às 15:00: aviso antes de bloquear.
    await expect(painel).toContainText('Já há 1 paciente marcado neste período');
    await expect(painel).toContainText(/E2E Paciente A/i);
    await painel.getByRole('button', { name: 'Bloquear mesmo assim' }).click();
    await expect(painel).toHaveCount(0);
    expect(sql(`SELECT hora_inicio || '-' || hora_fim || ' ' || motivo FROM public.agenda_bloqueios WHERE profissional_id = ${medica}`)).toBe('14:00-18:00 Congresso');

    // No dia: o bloqueio aparece e o paciente marcado pede remarcação.
    await page.getByRole('button', { name: 'Dia seguinte →' }).click();
    await expect(page.getByLabel('Bloqueios do dia')).toContainText('Bloqueado 14:00–18:00');
    await expect(page.getByRole('table', { name: 'Agendamentos do dia' }).getByRole('row', { name: /E2E Paciente A/i })).toContainText('horário bloqueado — remarcar');

    // Na grade de vagas, 14:00–17:30 aparecem bloqueados e não se escolhem.
    await page.getByRole('button', { name: '+ Novo agendamento' }).click();
    await page.locator('#agendamento-profissional').selectOption({ label: 'Médica E2E (Médico)' });
    const agenda = page.getByRole('region', { name: /Agenda de Médica E2E/ });
    await agenda.getByRole('button', { name: new RegExp(dia) }).click();
    await expect(agenda).toContainText('🚫 Bloqueado 14:00–18:00 — Congresso');
    await expect(agenda.getByText(/16:00 · bloqueado/)).toBeVisible();
    await expect(agenda.getByRole('button', { name: '16:00', exact: true })).toHaveCount(0);
    await expect(agenda.getByRole('button', { name: '18:00', exact: true })).toBeVisible();
    // Digitado à mão: aviso na tela e o banco recusa.
    await page.getByLabel('Horário *').fill('16:30');
    await expect(page.getByText(/Este horário está bloqueado na agenda do profissional \(Congresso\)/)).toBeVisible();
    expect(() => sql(`INSERT INTO public.agendamentos (paciente_id, medico_id, data, hora) SELECT '${b}', ${medica}, DATE '${amanha}', '16:30'`)).toThrow(/bloqueado/);
    await page.getByRole('button', { name: 'Cancelar' }).click();

    // Desbloquear libera.
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: /^Desbloquear/ }).click();
    await expect(page.getByLabel('Bloqueios do dia')).toHaveCount(0);
    expect(sql(`SELECT count(*) FROM public.agenda_bloqueios WHERE profissional_id = ${medica}`)).toBe('0');
  } finally {
    sql(`DELETE FROM public.agenda_bloqueios WHERE profissional_id = ${medica}`);
    limparAtendimentos(a);
    limparAtendimentos(b);
  }
});
