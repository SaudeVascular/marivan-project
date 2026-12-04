import { NOMES_DIAS } from '../../services/horarios.service';

const ORDEM = [1, 2, 3, 4, 5, 6, 0];
const botao = { padding: '3px 8px', fontSize: '14px', backgroundColor: 'white', border: '1px solid #d1d5db', borderRadius: '4px', cursor: 'pointer' };

// Períodos de atendimento por dia da semana (migração 58). Manhã e tarde
// em períodos separados deixam o almoço de fora.
export function EditorHorarios({ periodos, onChange }) {
  const doDia = (dia) => periodos.filter(p => p.diaSemana === dia);
  const trocarDia = (dia, novos) => onChange([...periodos.filter(p => p.diaSemana !== dia), ...novos]);
  const copiarSegunda = () => {
    const seg = doDia(1);
    onChange([...periodos.filter(p => ![2, 3, 4, 5].includes(p.diaSemana)),
      ...[2, 3, 4, 5].flatMap(dia => seg.map(p => ({ ...p, diaSemana: dia })))]);
  };
  return (
    <div>
      {ORDEM.map(dia => {
        const lista = doDia(dia);
        return (
          <div key={dia} style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', padding: '4px 0', borderBottom: '1px solid #e0f2fe' }}>
            <span style={{ width: '80px', fontWeight: lista.length ? 'bold' : 'normal', color: lista.length ? '#111' : '#9ca3af' }}>{NOMES_DIAS[dia]}</span>
            {lista.length === 0 && <span style={{ color: '#9ca3af', fontSize: '14px' }}>não atende</span>}
            {lista.map((p, i) => (
              <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: 'white', border: '1px solid #bae6fd', borderRadius: '6px', padding: '2px 6px' }}>
                <input type="time" aria-label={`${NOMES_DIAS[dia]} início ${i + 1}`} value={p.inicio}
                  onChange={e => trocarDia(dia, lista.map((x, k) => (k === i ? { ...x, inicio: e.target.value } : x)))} style={{ padding: '2px' }} />
                até
                <input type="time" aria-label={`${NOMES_DIAS[dia]} fim ${i + 1}`} value={p.fim}
                  onChange={e => trocarDia(dia, lista.map((x, k) => (k === i ? { ...x, fim: e.target.value } : x)))} style={{ padding: '2px' }} />
                <button type="button" aria-label={`Tirar período ${i + 1} de ${NOMES_DIAS[dia]}`} onClick={() => trocarDia(dia, lista.filter((_, k) => k !== i))} style={{ ...botao, border: 'none', color: '#991b1b' }}>×</button>
              </span>
            ))}
            <button type="button" onClick={() => trocarDia(dia, [...lista, lista.length ? { diaSemana: dia, inicio: '14:00', fim: '18:00' } : { diaSemana: dia, inicio: '08:00', fim: '12:00' }])} style={botao}>
              + período
            </button>
          </div>
        );
      })}
      {doDia(1).length > 0 && (
        <button type="button" onClick={copiarSegunda} style={{ ...botao, marginTop: '6px' }}>Copiar o horário de segunda para terça a sexta</button>
      )}
    </div>
  );
}

// Mesmas regras do banco, para avisar antes de enviar.
export function problemaHorarios(periodos) {
  for (const p of periodos) {
    if (!/^\d{2}:\d{2}$/.test(p.inicio) || !/^\d{2}:\d{2}$/.test(p.fim)) return `${NOMES_DIAS[p.diaSemana]}: preencha início e fim.`;
    if (p.inicio >= p.fim) return `${NOMES_DIAS[p.diaSemana]}: o fim (${p.fim}) precisa ser depois do início (${p.inicio}).`;
  }
  for (const a of periodos) {
    for (const b of periodos) {
      if (a !== b && a.diaSemana === b.diaSemana && a.inicio < b.fim && b.inicio < a.fim) return `${NOMES_DIAS[a.diaSemana]}: períodos sobrepostos.`;
    }
  }
  return null;
}

export const chaveHorarios = (periodos) => JSON.stringify([...periodos].map(p => [p.diaSemana, p.inicio, p.fim]).sort());
