import { conflito, montarHorarios } from './horariosAgenda';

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
