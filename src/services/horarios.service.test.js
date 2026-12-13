import { resumoHorarios } from './horarios.service';

jest.mock('./supabase');

test('resumo junta os dias com os mesmos períodos', () => {
  const p = (diaSemana, inicio, fim) => ({ diaSemana, inicio, fim });
  expect(resumoHorarios([
    p(1, '08:00', '12:00'), p(1, '14:00', '18:00'), p(3, '14:00', '18:00'), p(3, '08:00', '12:00'), p(5, '08:00', '12:00'),
  ])).toBe('Seg, Qua 08:00–12:00, 14:00–18:00 · Sex 08:00–12:00');
  expect(resumoHorarios([])).toBe('');
});
