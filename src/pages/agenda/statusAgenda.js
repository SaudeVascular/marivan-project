import { paraMinutos } from '../../utils/horariosAgenda';

export const STATUS_CORES = {
  'Agendado': '#3b82f6',
  'Confirmado': '#0891b2',
  'Aguardando': '#f59e0b',
  'Em atendimento': '#8b5cf6',
  'Realizado': '#28a745',
  'Cancelado': '#ef4444',
  'Faltou': '#6c757d',
  'Remarcado': '#a16207',
};

// Mesmas transições do banco (validar_agendamento, migração 59).
// Remarcado não está aqui: é o botão Remarcar (remarcar_agendamento).
export const PROXIMOS_STATUS = {
  'Agendado': ['Confirmado', 'Aguardando', 'Cancelado', 'Faltou'],
  'Confirmado': ['Aguardando', 'Cancelado', 'Faltou'],
  'Aguardando': ['Em atendimento', 'Cancelado', 'Faltou'],
  'Em atendimento': ['Realizado', 'Cancelado'],
  'Realizado': [],
  'Cancelado': [],
  'Faltou': [],
  'Remarcado': [],
};

export const PODE_REMARCAR = ['Agendado', 'Confirmado', 'Aguardando'];

// O que a Recepção pode marcar (migração 60): iniciar e concluir o
// atendimento é do profissional de saúde.
export const STATUS_DA_RECEPCAO = ['Confirmado', 'Aguardando', 'Cancelado', 'Faltou'];
export const proximosDaRecepcao = (status) => (PROXIMOS_STATUS[status] || []).filter(s => STATUS_DA_RECEPCAO.includes(s));

// Profissional: inicia o atendimento (passando por Aguardando, se a
// chegada não foi registrada) e continua o que já começou.
export const PODE_INICIAR = ['Agendado', 'Confirmado', 'Aguardando'];

// Nome do botão que leva a cada status, na lista da Agenda.
export const ACAO_PARA_STATUS = {
  'Confirmado': 'Confirmar',
  'Aguardando': 'Chegou',
  'Cancelado': 'Cancelou',
  'Faltou': 'Faltou',
};

const ROTULOS = { 'Realizado': 'Atendido', 'Cancelado': 'Cancelou', 'Faltou': 'Faltou', 'Remarcado': 'Remarcou' };
export const rotuloStatus = (status) => ROTULOS[status] || status;

// Agenda e Recepção se releem neste intervalo: o que um muda (chegada,
// atendimento assinado) aparece logo na tela do outro.
export const ATUALIZAR_AGENDA_MS = 10000;

// Tolerância antes de mostrar "Atrasado".
export const TOLERANCIA_ATRASO_MIN = 10;

// Status como a Recepção lê na lista: "Atrasado" é Agendado/Confirmado
// de hoje com o horário (mais a tolerância) já passado — não é gravado.
export function statusExibido(ag, { hoje, agoraMin }) {
  if (['Agendado', 'Confirmado'].includes(ag.status) && ag.data === hoje
      && agoraMin > paraMinutos(ag.hora) + TOLERANCIA_ATRASO_MIN) {
    return { rotulo: 'Atrasado', cor: '#dc2626' };
  }
  return { rotulo: rotuloStatus(ag.status), cor: STATUS_CORES[ag.status] || '#6b7280' };
}
