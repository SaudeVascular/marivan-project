import { bloqueioNoHorario, bloqueiosDoDia, conflito, horariosDoDia, montarHorarios, proximoLivre } from './horariosAgenda';

const ag = (hora, duracaoMin = 30, nome = 'X') => ({ hora: hora + ':00', duracaoMin, nome });

test('grade de 30 em 30 min das 7h às 19h, com os ocupados', () => {
  const h = montarHorarios([ag('08:00'), ag('09:15', 45)], { duracao: 30 });
  expect(h).toHaveLength(24);
  expect(h.find(x => x.hora === '08:00')).toMatchObject({ livre: false });
  expect(h.find(x => x.hora === '08:30')).toMatchObject({ livre: true });
  // 09:15–10:00 ocupa os horários de 09:00 e de 09:30
  expect(h.filter(x => ['09:00', '09:30'].includes(x.hora)).every(x => !x.livre)).toBe(true);
  expect(h.find(x => x.hora === '10:00')).toMatchObject({ livre: true });
});

test('hoje: horário que já passou não é vaga; duração maior junta horários', () => {
  const h = montarHorarios([], { duracao: 60, agoraMin: 10 * 60 + 5 });
  expect(h).toHaveLength(12);
  expect(h.find(x => x.hora === '10:00')).toMatchObject({ livre: false, passado: true });
  expect(h.find(x => x.hora === '11:00')).toMatchObject({ livre: true });
});

test('agendamento fora da janela aparece como ocupado', () => {
  const h = montarHorarios([ag('06:30')], { duracao: 30 });
  expect(h[0]).toMatchObject({ hora: '06:30', livre: false });
});

test('conflito com o horário digitado', () => {
  expect(conflito([ag('09:00', 30, 'Ana')], '09:15', 30)?.nome).toBe('Ana');
  expect(conflito([ag('09:00', 30, 'Ana')], '09:30', 30)).toBeNull();
  expect(conflito([], '09:30', 30)).toBeNull();
});

test('com horário de atendimento: só os períodos do dia, almoço fora; dia sem período não tem vaga', () => {
  const h = montarHorarios([ag('12:30')], { duracao: 60, periodos: [{ inicio: '08:00', fim: '12:00' }, { inicio: '14:00', fim: '16:00' }] });
  expect(h.map(x => x.hora)).toEqual(['08:00', '09:00', '10:00', '11:00', '12:30', '14:00', '15:00']);
  expect(h.find(x => x.hora === '12:30')).toMatchObject({ livre: false }); // encaixe no almoço aparece ocupado
  expect(montarHorarios([], { periodos: [] })).toEqual([]);
});

test('próximo horário livre: pula o que passou, os dias sem atendimento e os lotados', () => {
  // 2026-11-30 é segunda; atende só às terças (2), 08:00–09:00.
  const periodos = [{ diaSemana: 2, inicio: '08:00', fim: '09:00' }];
  const agendamentos = [
    { data: '2026-12-01', hora: '08:00', duracaoMin: 60 }, // terça lotada
  ];
  const opcoes = { agendamentos, periodos, duracao: 30, hoje: '2026-11-30', agoraMin: 10 * 60 };
  expect(proximoLivre('2026-11-30', 30, opcoes)).toEqual({ data: '2026-12-08', hora: '08:00' });
  expect(proximoLivre('2026-11-30', 7, opcoes)).toBeNull();
  // Depois do horário já escolhido no primeiro dia.
  expect(proximoLivre('2026-12-08', 30, opcoes, '08:00')).toEqual({ data: '2026-12-08', hora: '08:30' });
  expect(proximoLivre('2026-12-08', 30, opcoes, '08:30')).toEqual({ data: '2026-12-15', hora: '08:00' });
  // Sem cadastro: janela padrão; hoje às 10h, a primeira vaga é 10:00.
  expect(proximoLivre('2026-11-30', 1, { agendamentos: [], duracao: 30, hoje: '2026-11-30', agoraMin: 10 * 60 })).toEqual({ data: '2026-11-30', hora: '10:00' });
});

test('bloqueios (migração 71): horário bloqueado não é vaga; dia inteiro bloqueia tudo', () => {
  const bloqueios = [
    { dataInicio: '2027-03-10', dataFim: '2027-03-10', horaInicio: '14:00', horaFim: '16:00', motivo: 'Reunião' },
    { dataInicio: '2027-03-15', dataFim: '2027-03-19', horaInicio: '', horaFim: '', motivo: 'Férias' },
  ];
  const opcoes = { agendamentos: [], periodos: [], duracao: 30, hoje: '2027-01-01', agoraMin: 0, bloqueios };
  const dia = horariosDoDia('2027-03-10', opcoes);
  expect(dia.find(h => h.hora === '13:30')).toMatchObject({ livre: true, bloqueio: null });
  expect(dia.find(h => h.hora === '14:00')).toMatchObject({ livre: false, bloqueio: expect.objectContaining({ motivo: 'Reunião' }) });
  expect(dia.find(h => h.hora === '15:30').livre).toBe(false);
  expect(dia.find(h => h.hora === '16:00').livre).toBe(true);
  expect(horariosDoDia('2027-03-17', opcoes).every(h => !h.livre)).toBe(true);
  expect(bloqueioNoHorario(bloqueios, '2027-03-10', '13:45', 30)).toMatchObject({ motivo: 'Reunião' });
  expect(bloqueioNoHorario(bloqueios, '2027-03-10', '13:30', 30)).toBeNull();
  expect(bloqueiosDoDia(bloqueios, '2027-03-19')[0]).toMatchObject({ diaInteiro: true, motivo: 'Férias' });
  // "Próximo horário livre" pula os dias bloqueados.
  expect(proximoLivre('2027-03-15', 10, { ...opcoes, hoje: '2027-01-01' })).toEqual({ data: '2027-03-20', hora: '07:00' });
});
