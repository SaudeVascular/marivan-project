import React from 'react';
import { agendamentosService } from '../../services/agendamentos.service';
import { novoId } from '../../utils/operacaoClinica';
import { comTimeout } from '../../utils/comTimeout';
import { VagasProfissional } from './VagasProfissional';

// Remarcar um agendamento (migração 59), aberto na própria linha da
// Agenda: escolhe profissional, dia e horário na agenda de vagas; o
// original fica "Remarcou" e o novo nasce Agendado na data escolhida.
export function RemarcarAgendamento({ ag, nomePaciente, profissionais, pacientes, onRemarcado, onCancelar }) {
  const [medicoId, setMedicoId] = React.useState(ag.medicoId || '');
  const [data, setData] = React.useState('');
  const [hora, setHora] = React.useState('');
  const [salvando, setSalvando] = React.useState(false);
  const [erro, setErro] = React.useState('');
  // Mesma operação nas repetições deste painel: repetir não cria dois.
  const operacaoId = React.useRef(novoId());

  const confirmar = async () => {
    setErro('');
    if (!data || !hora) { setErro('Escolha o novo dia e o horário.'); return; }
    setSalvando(true);
    try {
      const novo = await comTimeout(agendamentosService.remarcar(ag, { data, hora, medicoId, operacaoId: operacaoId.current }));
      onRemarcado(novo);
    } catch (err) {
      setErro(err.message || 'Não foi possível remarcar.');
      setSalvando(false);
    }
  };

  return (
    <div role="region" aria-label={`Remarcar ${nomePaciente}`} style={{ backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px', padding: '12px' }}>
      <strong style={{ display: 'block', marginBottom: '8px' }}>Remarcar {nomePaciente} (estava {ag.data.slice(8, 10)}/{ag.data.slice(5, 7)} às {ag.hora.slice(0, 5)})</strong>
      <label htmlFor={`remarcar-prof-${ag.id}`} style={{ fontWeight: 'bold', display: 'block', marginBottom: '4px' }}>Profissional</label>
      <select id={`remarcar-prof-${ag.id}`} value={medicoId} onChange={e => setMedicoId(e.target.value)} style={{ width: '100%', maxWidth: '420px', padding: '8px', marginBottom: '10px' }}>
        <option value="">Não definido</option>
        {profissionais.map(p => <option key={p.id} value={p.id}>{p.nome} ({p.funcao})</option>)}
      </select>
      {medicoId && (
        <VagasProfissional medicoId={medicoId} nomeProfissional={profissionais.find(p => p.id === medicoId)?.nome || 'profissional'}
          data={data} duracao={Number(ag.duracaoMin) || 30} hora={hora} pacientes={pacientes}
          onEscolherData={setData} onEscolherHora={setHora} />
      )}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '10px' }}>
        <div>
          <label htmlFor={`remarcar-data-${ag.id}`} style={{ fontWeight: 'bold', display: 'block', marginBottom: '4px' }}>Nova data</label>
          <input id={`remarcar-data-${ag.id}`} type="date" value={data} onChange={e => setData(e.target.value)} style={{ padding: '8px' }} />
        </div>
        <div>
          <label htmlFor={`remarcar-hora-${ag.id}`} style={{ fontWeight: 'bold', display: 'block', marginBottom: '4px' }}>Novo horário</label>
          <input id={`remarcar-hora-${ag.id}`} type="time" value={hora} onChange={e => setHora(e.target.value)} style={{ padding: '8px' }} />
        </div>
      </div>
      {erro && <p role="alert" style={{ color: '#dc2626', margin: '0 0 8px' }}>{erro}</p>}
      <div style={{ display: 'flex', gap: '8px' }}>
        <button type="button" onClick={confirmar} disabled={salvando}
          style={{ padding: '8px 16px', backgroundColor: salvando ? '#9ca3af' : '#a16207', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: salvando ? 'not-allowed' : 'pointer' }}>
          {salvando ? 'Remarcando...' : 'Confirmar remarcação'}
        </button>
        <button type="button" onClick={onCancelar} disabled={salvando} style={{ padding: '8px 16px', backgroundColor: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px', cursor: 'pointer' }}>
          Voltar
        </button>
      </div>
    </div>
  );
}
