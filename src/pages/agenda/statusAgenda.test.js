import { statusExibido } from './statusAgenda';

const ag = (status, hora = '09:00', data = '2026-11-29') => ({ status, hora, data });
const agora = { hoje: '2026-11-29', agoraMin: 9 * 60 + 11 };

test('Agendado ou Confirmado de hoje, passado da tolerância: Atrasado', () => {
  expect(statusExibido(ag('Agendado'), agora).rotulo).toBe('Atrasado');
  expect(statusExibido(ag('Confirmado'), agora).rotulo).toBe('Atrasado');
  expect(statusExibido(ag('Agendado', '09:01'), agora).rotulo).toBe('Agendado'); // dentro dos 10 min
  expect(statusExibido(ag('Agendado', '09:00', '2026-11-30'), agora).rotulo).toBe('Agendado'); // outro dia
  expect(statusExibido(ag('Aguardando'), agora).rotulo).toBe('Aguardando'); // já chegou
});

test('rótulos da Recepção: Cancelou, Faltou, Remarcou', () => {
  expect(statusExibido(ag('Cancelado'), agora).rotulo).toBe('Cancelou');
  expect(statusExibido(ag('Faltou'), agora).rotulo).toBe('Faltou');
  expect(statusExibido(ag('Remarcado'), agora).rotulo).toBe('Remarcou');
  expect(statusExibido(ag('Em atendimento'), agora).rotulo).toBe('Em atendimento');
});
