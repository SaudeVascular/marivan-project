// Horários livres e ocupados de um profissional num dia.
//
// Ainda não há cadastro dos dias e horas de atendimento de cada
// profissional: a grade usa uma janela padrão (JANELA_PADRAO). Um horário
// está ocupado se qualquer agendamento ativo do profissional se sobrepõe a
// [início, início + duração).

export const JANELA_PADRAO = { inicio: '07:00', fim: '19:00' };

export const paraMinutos = (hora) => {
  const [h, m] = String(hora || '').slice(0, 5).split(':').map(Number);
  return h * 60 + (m || 0);
};
export const paraHora = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

// agendamentos: [{ hora, duracaoMin, ... }] do profissional no dia (já sem
// cancelados/faltas). agoraMin: minutos de agora, para marcar o passado
// quando o dia é hoje (null para outros dias).
// periodos: [{ inicio, fim }] de atendimento do profissional naquele dia
// da semana (migração 58). Sem cadastro (undefined), a janela padrão; lista
// vazia = não atende neste dia.
export function montarHorarios(agendamentos, { duracao = 30, periodos, inicio = JANELA_PADRAO.inicio, fim = JANELA_PADRAO.fim, agoraMin = null } = {}) {
  const passo = Number(duracao) || 30;
  const janelas = (periodos ?? [{ inicio, fim }]).map(p => ({ de: paraMinutos(p.inicio), ate: paraMinutos(p.fim) }));
  const ocupacoes = agendamentos.map(a => ({ a, de: paraMinutos(a.hora), ate: paraMinutos(a.hora) + (Number(a.duracaoMin) || 30) }));
  const horarios = [];
  for (const j of janelas) {
    for (let t = j.de; t + passo <= j.ate; t += passo) {
      const ocupante = ocupacoes.find(o => o.de < t + passo && t < o.ate)?.a || null;
      horarios.push({ hora: paraHora(t), livre: !ocupante && (agoraMin == null || t >= agoraMin), passado: agoraMin != null && t < agoraMin, ocupante });
    }
  }
  // Agendamentos fora do horário de atendimento também aparecem (ocupados).
  for (const o of ocupacoes) {
    if (!janelas.some(j => o.de >= j.de && o.de < j.ate)) horarios.push({ hora: paraHora(o.de), livre: false, passado: false, ocupante: o.a });
  }
  return horarios.sort((x, y) => paraMinutos(x.hora) - paraMinutos(y.hora));
}

// Conflito do horário escolhido (digitado à mão) com a agenda do dia.
export function conflito(agendamentos, hora, duracao) {
  if (!hora) return null;
  const de = paraMinutos(hora);
  const ate = de + (Number(duracao) || 30);
  return agendamentos.find(a => paraMinutos(a.hora) < ate && de < paraMinutos(a.hora) + (Number(a.duracaoMin) || 30)) || null;
}
