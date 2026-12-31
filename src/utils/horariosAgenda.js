// Horários livres e ocupados de um profissional num dia.
//
// Usa os períodos de atendimento cadastrados (migração 58) ou, sem
// cadastro, uma janela padrão (JANELA_PADRAO). Um horário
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
// bloqueios: [{ de, ate, motivo }] em minutos, já os do dia (migração 71):
// o horário que toca um bloqueio não é vaga (`bloqueio` = o bloqueio).
export function montarHorarios(agendamentos, { duracao = 30, periodos, inicio = JANELA_PADRAO.inicio, fim = JANELA_PADRAO.fim, agoraMin = null, bloqueios = [] } = {}) {
  const passo = Number(duracao) || 30;
  const janelas = (periodos ?? [{ inicio, fim }]).map(p => ({ de: paraMinutos(p.inicio), ate: paraMinutos(p.fim) }));
  const ocupacoes = agendamentos.map(a => ({ a, de: paraMinutos(a.hora), ate: paraMinutos(a.hora) + (Number(a.duracaoMin) || 30) }));
  const horarios = [];
  for (const j of janelas) {
    for (let t = j.de; t + passo <= j.ate; t += passo) {
      const ocupante = ocupacoes.find(o => o.de < t + passo && t < o.ate)?.a || null;
      const bloqueio = ocupante ? null : (bloqueios.find(b => b.de < t + passo && t < b.ate) || null);
      horarios.push({ hora: paraHora(t), livre: !ocupante && !bloqueio && (agoraMin == null || t >= agoraMin), passado: agoraMin != null && t < agoraMin, ocupante, bloqueio });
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

// Bloqueios (migração 71) que valem num dia, em minutos; o de dia inteiro
// cobre o dia todo.
export function bloqueiosDoDia(bloqueios, dia) {
  return (bloqueios || [])
    .filter(b => b.dataInicio <= dia && dia <= b.dataFim)
    .map(b => (b.horaInicio
      ? { de: paraMinutos(b.horaInicio), ate: b.horaFim === '24:00' ? 24 * 60 : paraMinutos(b.horaFim), motivo: b.motivo, original: b }
      : { de: 0, ate: 24 * 60, motivo: b.motivo, diaInteiro: true, original: b }));
}

// Bloqueio que pega o horário escolhido [hora, hora + duração).
export function bloqueioNoHorario(bloqueios, dia, hora, duracao) {
  if (!hora || !dia) return null;
  const de = paraMinutos(hora);
  const ate = de + (Number(duracao) || 30);
  return bloqueiosDoDia(bloqueios, dia).find(b => b.de < ate && de < b.ate) || null;
}

// Datas 'YYYY-MM-DD' ao meio-dia local: somar dias não esbarra no horário de verão.
export const somarDias = (iso, n) => {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const diaDaSemana = (iso) => new Date(iso + 'T12:00:00').getDay();

// Grade de um dia da agenda do profissional. periodos: todos os do
// profissional (migração 58); lista vazia = sem cadastro (janela padrão).
// hoje/agoraMin: o que já passou não é vaga.
export function horariosDoDia(dia, { agendamentos, periodos = [], duracao, hoje, agoraMin, bloqueios = [] }) {
  const doDia = periodos.length ? periodos.filter(p => p.diaSemana === diaDaSemana(dia)) : undefined;
  return montarHorarios(agendamentos.filter(a => a.data === dia), {
    duracao, periodos: doDia, agoraMin: dia === hoje ? agoraMin : (dia < hoje ? 24 * 60 : null),
    bloqueios: bloqueiosDoDia(bloqueios, dia),
  });
}

// Primeiro horário livre a partir de `de`, olhando `dias` dias à frente;
// `depoisDe` (HH:MM): no primeiro dia, só depois deste horário.
export function proximoLivre(de, dias, opcoes, depoisDe = null) {
  for (let i = 0; i < dias; i++) {
    const dia = somarDias(de, i);
    const minimo = i === 0 && depoisDe ? paraMinutos(depoisDe) : -1;
    const livre = horariosDoDia(dia, opcoes).find(h => h.livre && paraMinutos(h.hora) > minimo);
    if (livre) return { data: dia, hora: livre.hora };
  }
  return null;
}
