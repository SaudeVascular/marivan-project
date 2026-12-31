import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

// Nunca executar fixtures em um projeto remoto. CI usa Supabase descartável.
const connection = process.env.CLINICAL_TEST_DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const url = new URL(connection);
if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.search) {
  throw new Error('Testes clínicos exigem PostgreSQL local descartável, sem parâmetros extras na URL.');
}
const quote = value => `'${String(value).replaceAll("'", "''")}'`;

function iniciar(sql) {
  const child = spawn('psql', [connection, '-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'], {
    stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PGCONNECT_TIMEOUT: '5' },
  });
  let stdout = '';
  let stderr = '';
  let sinalizar;
  const locked = new Promise(resolve => { sinalizar = resolve; });
  const timer = setTimeout(() => child.kill('SIGTERM'), 20000);
  child.stdout.on('data', chunk => {
    stdout += chunk.toString();
    if (stdout.includes('LOCKED')) sinalizar(true);
  });
  child.stderr.on('data', chunk => { stderr += chunk.toString(); });
  const done = new Promise((resolve, reject) => {
    child.on('error', error => { clearTimeout(timer); sinalizar(false); reject(error); });
    child.on('close', code => { clearTimeout(timer); sinalizar(false); resolve({ code, stdout, stderr }); });
  });
  child.stdin.end(sql);
  return { done, locked };
}
async function executar(sql) {
  const result = await iniciar(sql).done;
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}
const registro = output => JSON.parse(output.split('\n').find(line => line.startsWith('{')));
const autor = randomUUID();
const paciente = randomUUID();
const auth = `BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL "request.jwt.claim.sub" = ${quote(autor)};
SET LOCAL "request.jwt.claim.role" = 'authenticated';
SET LOCAL "request.jwt.claims" = ${quote(JSON.stringify({ sub: autor, role: 'authenticated' }))};
SELECT set_config('pep.leitura_clinica', 'sim', true);`;
const transacao = (sql, hold = false) => `${auth}\n${sql}\n${hold ? "SELECT 'LOCKED'; SELECT pg_sleep(0.5);" : ''}\nCOMMIT;`;
const rpc = (op, acao, id, versao, dados) => `SELECT public.salvar_registro_clinico(${quote(op)}, ${quote(acao)}, ${quote(paciente)}, ${id ? quote(id) : 'NULL'}, ${versao ?? 'NULL'}, ${quote(JSON.stringify(dados))}::jsonb);`;

await executar(await readFile(new URL('../supabase/tests/clinical_writes.sql', import.meta.url), 'utf8'));
console.log('OK: testes transacionais de integridade e autorização.');
await executar(await readFile(new URL('../supabase/tests/authorization.sql', import.meta.url), 'utf8'));
console.log('OK: matriz de autorização das 16 tabelas, contas inativas e privilégios mínimos.');
await executar(await readFile(new URL('../supabase/tests/profissoes_clinicas.sql', import.meta.url), 'utf8'));
console.log('OK: psicólogo e fisioterapeuta — acesso clínico, tipos de registro e sigla do conselho.');
await executar(await readFile(new URL('../supabase/tests/auditoria_mascarada.sql', import.meta.url), 'utf8'));
console.log('OK: auditoria sem conteúdo clínico para Administrador sem papel clínico e sem assinaturas.');
await executar(await readFile(new URL('../supabase/tests/pacientes_versao.sql', import.meta.url), 'utf8'));
console.log('OK: cadastro e antecedentes do paciente com controle de versão.');
await executar(await readFile(new URL('../supabase/tests/auditoria_acessos.sql', import.meta.url), 'utf8'));
console.log('OK: auditoria de leitura — autor fixo, ações fechadas, leitura só por Administrador.');
await executar(await readFile(new URL('../supabase/tests/identidade_assinatura.sql', import.meta.url), 'utf8'));
console.log('OK: assinar exige nome, número do conselho e UF; rascunho não.');
await executar(await readFile(new URL('../supabase/tests/pacientes_validacao.sql', import.meta.url), 'utf8'));
console.log('OK: CPF único pelos dígitos e validado; CNS, nascimento e tamanhos no banco.');
await executar(await readFile(new URL('../supabase/tests/emissao_preservada.sql', import.meta.url), 'utf8'));
console.log('OK: documento emitido preservado (paciente, clínica, profissional, datas) com hash.');
await executar(await readFile(new URL('../supabase/tests/gravacao_segura.sql', import.meta.url), 'utf8'));
console.log('OK: criação idempotente, versão e transições de status em agenda e cobranças.');
await executar(await readFile(new URL('../supabase/tests/leitura_auditada.sql', import.meta.url), 'utf8'));
console.log('OK: leitura clínica só com registro de acesso no banco; exportação do prontuário e da clínica.');
await executar(await readFile(new URL('../supabase/tests/agenda_cobranca.sql', import.meta.url), 'utf8'));
console.log('OK: procedimento no agendamento; assinar conclui; Realizado gera a cobrança pendente.');
await executar(await readFile(new URL('../supabase/tests/resumo_cobrancas.sql', import.meta.url), 'utf8'));
console.log('OK: totais do Financeiro no banco, além de 1000 linhas e sob a RLS.');
await executar(await readFile(new URL('../supabase/tests/convenios_repasse_producao.sql', import.meta.url), 'utf8'));
console.log('OK: operadora e tabela do convênio importada; repasse por profissional; relatório de produção.');
await executar(await readFile(new URL('../supabase/tests/desconto_glosa.sql', import.meta.url), 'utf8'));
console.log('OK: desconto no particular pela Recepção, glosa no convênio, repasse sobre o recebido.');
await executar(await readFile(new URL('../supabase/tests/convites_pendentes.sql', import.meta.url), 'utf8'));
console.log('OK: convites pendentes só para Administrador.');
await executar(await readFile(new URL('../supabase/tests/antecedentes_auditados.sql', import.meta.url), 'utf8'));
console.log('OK: antecedentes só com registro de acesso.');
await executar(await readFile(new URL('../supabase/tests/horarios_atendimento.sql', import.meta.url), 'utf8'));
console.log('OK: horário de atendimento por profissional.');
await executar(await readFile(new URL('../supabase/tests/agenda_remarcado.sql', import.meta.url), 'utf8'));
console.log('OK: remarcar cria outro agendamento; o original fica Remarcado.');
await executar(await readFile(new URL('../supabase/tests/atendimento_do_profissional.sql', import.meta.url), 'utf8'));
console.log('OK: só o profissional do agendamento inicia e conclui; assinar conclui o atendimento de qualquer data.');
await executar(await readFile(new URL('../supabase/tests/pagamento_dividido.sql', import.meta.url), 'utf8'));
console.log('OK: pagamento em mais de uma forma, somando o valor a pagar.');
await executar(await readFile(new URL('../supabase/tests/guias.sql', import.meta.url), 'utf8'));
console.log('OK: guias de convênio nascem com a cobrança, listam o que falta, entram em lotes e recebem o retorno.');
await executar(await readFile(new URL('../supabase/tests/bloqueios_agenda.sql', import.meta.url), 'utf8'));
console.log('OK: bloqueio de horários na agenda: Recepção bloqueia, o banco recusa agendar dentro.');
try {
  await executar(`BEGIN;
    INSERT INTO auth.users(id, email) VALUES (${quote(autor)}, ${quote(`estabilidade-${autor}@example.invalid`)});
    SET LOCAL session_replication_role = replica;
    UPDATE public.perfis SET ativo = true, funcao = 'Médico', nome = 'Médico fictício', crm = '123', uf = 'BA' WHERE id = ${quote(autor)};
    SET LOCAL session_replication_role = origin;
    INSERT INTO public.pacientes(id, nome) VALUES (${quote(paciente)}, 'Paciente fictício de concorrência');
    COMMIT;`);

  const criar = rpc(randomUUID(), 'criar', null, null, { tipo: 'Consulta', conteudo: 'Inicial', status: 'Rascunho' });
  const primeira = iniciar(transacao(criar, true));
  assert.equal(await primeira.locked, true, 'Primeira transação não obteve o lock');
  const segunda = iniciar(transacao(criar));
  const [a, b] = await Promise.all([primeira.done, segunda.done]);
  assert.equal(a.code, 0, a.stderr);
  assert.equal(b.code, 0, b.stderr);
  assert.deepEqual(registro(a.stdout), registro(b.stdout));
  const id = registro(a.stdout).id;
  assert.equal((await executar(`SELECT count(*) FROM public.consultas WHERE paciente_id = ${quote(paciente)};`)).trim(), '1');
  console.log('OK: duas conexões repetindo a mesma criação produzem um registro e o mesmo recibo.');

  const edicaoA = iniciar(transacao(rpc(randomUUID(), 'atualizar', id, 1, { conteudo: 'Edição A' }), true));
  assert.equal(await edicaoA.locked, true);
  const edicaoB = iniciar(transacao(rpc(randomUUID(), 'atualizar', id, 1, { conteudo: 'Edição B obsoleta' })));
  const [ea, eb] = await Promise.all([edicaoA.done, edicaoB.done]);
  assert.equal(ea.code, 0, ea.stderr);
  assert.notEqual(eb.code, 0);
  assert.match(eb.stderr, /P4090/);
  assert.equal(registro(ea.stdout).versao, 2);
  console.log('OK: duas edições na mesma versão não sobrescrevem uma à outra.');

  const assinatura = iniciar(transacao(rpc(randomUUID(), 'assinar', id, 2, { conteudo: 'Texto final assinado' }), true));
  assert.equal(await assinatura.locked, true);
  const edicaoTardia = iniciar(transacao(rpc(randomUUID(), 'atualizar', id, 2, { conteudo: 'Edição concorrente à assinatura' })));
  const [sa, st] = await Promise.all([assinatura.done, edicaoTardia.done]);
  assert.equal(sa.code, 0, sa.stderr);
  assert.notEqual(st.code, 0);
  assert.match(st.stderr, /P4090/);
  const final = registro(await executar(`SELECT to_jsonb(c) FROM public.consultas c WHERE id = ${quote(id)};`));
  assert.equal(final.status, 'Assinado');
  assert.equal(final.conteudo, 'Texto final assinado');
  assert.equal(final.versao, 3);
  assert.equal((await executar(`SELECT count(*) FROM public.auditoria WHERE tabela = 'consultas' AND registro_id = ${quote(id)};`)).trim(), '3');
  console.log('OK: assinatura atômica vence edição obsoleta; auditoria contém somente três gravações efetivas.');
} finally {
  await executar(`BEGIN;
    DELETE FROM public.operacoes_registro WHERE autor_id = ${quote(autor)};
    DELETE FROM public.consultas WHERE paciente_id = ${quote(paciente)};
    DELETE FROM public.pacientes WHERE id = ${quote(paciente)};
    DELETE FROM public.auditoria WHERE alterado_por = ${quote(autor)} OR registro_id IN (${quote(autor)}, ${quote(paciente)});
    DELETE FROM auth.users WHERE id = ${quote(autor)};
    DELETE FROM public.auditoria WHERE registro_id IN (${quote(autor)}, ${quote(paciente)})
      OR dados_antigos->>'paciente_id' = ${quote(paciente)} OR dados_novos->>'paciente_id' = ${quote(paciente)};
    COMMIT;`);
}
