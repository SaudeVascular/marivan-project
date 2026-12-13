import React from 'react';
import { dataLocalISO } from '../../utils/formatters';
import { diaDaSemana, somarDias } from '../../utils/horariosAgenda';

export const DIAS_SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const DIAS_LONGOS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];

export const rotuloDia = (iso) => `${DIAS_SEMANA[diaDaSemana(iso)]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
export const rotuloLongo = (iso) => `${DIAS_LONGOS[diaDaSemana(iso)]}, ${Number(iso.slice(8, 10))} de ${MESES[Number(iso.slice(5, 7)) - 1]}`;
const primeiroDoMes = (iso) => iso.slice(0, 8) + '01';
const mudarMes = (mes, n) => { const d = new Date(mes + 'T12:00:00'); d.setDate(1); d.setMonth(d.getMonth() + n); return dataLocalISO(d); };

// Tons das células: o texto de cada dia é decidido por quem usa o calendário.
const ESTILO_DIA = {
  livre: { backgroundColor: '#f0fdf4', borderColor: '#bbf7d0', color: '#166534' },
  lotado: { backgroundColor: '#fef2f2', borderColor: '#fecaca', color: '#991b1b' },
  marcado: { backgroundColor: '#eff6ff', borderColor: '#bfdbfe', color: '#1d4ed8' },
  vazio: { backgroundColor: '#fff', borderColor: '#e5e7eb', color: '#6b7280' },
  inativo: { backgroundColor: '#f9fafb', borderColor: '#e5e7eb', color: '#9ca3af' },
};

/**
 * Mês exibido no calendário, acompanhando o dia escolhido: quando o dia
 * muda para outro mês (digitado, clicado nos dias do mês vizinho, "próximo
 * livre"), o calendário vai até ele; as setas ‹ › navegam livremente.
 * Devolve também as 6 semanas visíveis (de, ate), para buscar os dados.
 */
export function useMesDoCalendario(data) {
  const [mes, setMes] = React.useState(primeiroDoMes(data || dataLocalISO()));
  const ultimaData = React.useRef(data);
  React.useEffect(() => {
    if (data === ultimaData.current) return;
    ultimaData.current = data;
    if (data) setMes(primeiroDoMes(data));
  }, [data]);
  const de = somarDias(mes, -diaDaSemana(mes));
  return { mes, setMes, de, ate: somarDias(de, 41) };
}

// situacao(dia) → { texto (na célula), descricao (nome do botão), tom }.
// legenda: [{ cor, texto }].
export function CalendarioMes({ mes, onMudarMes, data, onEscolher, situacao, legenda = [] }) {
  const hoje = dataLocalISO();
  const de = somarDias(mes, -diaDaSemana(mes));
  const dias = Array.from({ length: 42 }, (_, i) => somarDias(de, i));
  const mesNumero = Number(mes.slice(5, 7));

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
        <button type="button" onClick={() => onMudarMes(mudarMes(mes, -1))} aria-label="Mês anterior" style={{ padding: '4px 10px', cursor: 'pointer' }}>‹</button>
        <strong>{MESES[mesNumero - 1][0].toUpperCase() + MESES[mesNumero - 1].slice(1)} de {mes.slice(0, 4)}</strong>
        <button type="button" onClick={() => onMudarMes(mudarMes(mes, 1))} aria-label="Próximo mês" style={{ padding: '4px 10px', cursor: 'pointer' }}>›</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '3px' }}>
        {DIAS_SEMANA.map(d => <div key={d} style={{ textAlign: 'center', fontSize: '12px', fontWeight: 'bold', color: '#6b7280' }}>{d}</div>)}
        {dias.map(dia => {
          const s = situacao(dia);
          const tom = ESTILO_DIA[s.tom] || ESTILO_DIA.vazio;
          const escolhido = dia === data;
          const apagado = s.tom === 'inativo';
          return (
            <button key={dia} type="button" onClick={() => onEscolher(dia)} aria-pressed={escolhido}
              aria-label={`${rotuloDia(dia)}${s.descricao ? ` — ${s.descricao}` : ''}`}
              style={{ ...tom, borderWidth: escolhido ? '2px' : '1px', borderStyle: 'solid', borderColor: escolhido ? '#0369a1' : tom.borderColor,
                backgroundColor: escolhido ? '#e0f2fe' : tom.backgroundColor,
                borderRadius: '6px', padding: '3px 1px', minHeight: '44px', cursor: 'pointer', opacity: Number(dia.slice(5, 7)) !== mesNumero ? 0.45 : 1, lineHeight: 1.15 }}>
              <div style={{ fontWeight: apagado ? 'normal' : 'bold', fontSize: '15px', textDecoration: dia === hoje ? 'underline' : 'none',
                color: dia === hoje ? '#0369a1' : (apagado ? '#9ca3af' : '#111827') }}>{Number(dia.slice(8, 10))}</div>
              <div style={{ fontSize: '10.5px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.texto}</div>
            </button>
          );
        })}
      </div>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', fontSize: '12px', color: '#6b7280', marginTop: '6px' }}>
        {legenda.map(l => <span key={l.texto}><span style={{ color: l.cor }}>■</span> {l.texto}</span>)}
        <span><u style={{ color: '#0369a1' }}>hoje</u></span>
      </div>
    </div>
  );
}
