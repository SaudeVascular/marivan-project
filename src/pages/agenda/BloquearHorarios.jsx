import React from 'react';
import { agendamentosService } from '../../services/agendamentos.service';
import { bloqueiosService } from '../../services/bloqueios.service';
import { usePacientesPorIds } from '../../hooks/usePacientesCache';
import { comTimeout } from '../../utils/comTimeout';
import { paraMinutos } from '../../utils/horariosAgenda';

// Bloquear horários na agenda de um profissional, a pedido dele (migração
// 71): um ou vários dias, inteiros ou num intervalo de horas. Quem já está
// marcado no período continua marcado — o painel avisa antes, para remarcar.
const dataBr = (iso) => iso.split('-').reverse().join('/');
const rotulo = { fontSize: '14px', fontWeight: 'bold', display: 'block', marginBottom: '3px' };

export function BloquearHorarios({ profissionais, profissionalPadrao, dataPadrao, pacientes, userId, onBloqueado, onCancelar }) {
  const [dados, setDados] = React.useState({
    profissionalId: profissionalPadrao || '', dataInicio: dataPadrao, dataFim: dataPadrao, diaInteiro: true, horaInicio: '', horaFim: '', motivo: '',
  });
  const [faltando, setFaltando] = React.useState([]);
  const [afetados, setAfetados] = React.useState(null); // agendamentos no período, antes de confirmar
  const [erro, setErro] = React.useState('');
  const [salvando, setSalvando] = React.useState(false);
  const mudar = (campo, valor) => { setAfetados(null); setDados(d => ({ ...d, [campo]: valor })); };

  usePacientesPorIds(React.useMemo(() => (afetados || []).map(a => a.pacienteId), [afetados]));
  const nomePaciente = (id) => pacientes.find(p => p.id === id)?.nome || 'Paciente';

  const salvar = async (confirmado) => {
    setErro('');
    const falta = [
      !dados.profissionalId && 'o profissional',
      !dados.dataInicio && 'a data',
      !dados.diaInteiro && !dados.horaInicio && 'a hora inicial',
      !dados.diaInteiro && !dados.horaFim && 'a hora final',
      !dados.motivo.trim() && 'o motivo',
    ].filter(Boolean);
    setFaltando(falta);
    if (falta.length) return;
    const dataFim = dados.dataFim || dados.dataInicio;
    if (dataFim < dados.dataInicio) { setErro('A data final é antes da inicial.'); return; }
    if (!dados.diaInteiro && dados.horaFim <= dados.horaInicio) { setErro('A hora final precisa ser depois da inicial.'); return; }

    setSalvando(true);
    try {
      if (!confirmado) {
        // Quem já está marcado dentro do bloqueio: avisa antes.
        const lista = await comTimeout(agendamentosService.listarDoProfissional(dados.profissionalId, dados.dataInicio, dataFim));
        const de = dados.diaInteiro ? 0 : paraMinutos(dados.horaInicio);
        const ate = dados.diaInteiro ? 24 * 60 : paraMinutos(dados.horaFim);
        const dentro = lista.filter(a => {
          const ini = paraMinutos(a.hora);
          return ini < ate && de < ini + (Number(a.duracaoMin) || 30);
        });
        if (dentro.length) { setAfetados(dentro); setSalvando(false); return; }
      }
      const criado = await comTimeout(bloqueiosService.criar({
        ...dados, dataFim, horaInicio: dados.diaInteiro ? '' : dados.horaInicio, horaFim: dados.diaInteiro ? '' : dados.horaFim,
      }, userId));
      onBloqueado(criado, afetados?.length || 0);
    } catch (err) {
      setErro(err.message || 'Não foi possível bloquear.');
      setSalvando(false);
    }
  };

  return (
    <div role="region" aria-label="Bloquear horários" style={{ border: '1px solid #fecaca', backgroundColor: '#fff7f7', borderRadius: '8px', padding: '12px', marginBottom: '14px' }}>
      <strong style={{ display: 'block', marginBottom: '8px' }}>🚫 Bloquear horários na agenda (a pedido do profissional)</strong>
      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div>
          <label htmlFor="bloqueio-profissional" style={rotulo}>Profissional *</label>
          <select id="bloqueio-profissional" value={dados.profissionalId} onChange={e => mudar('profissionalId', e.target.value)} style={{ minWidth: '240px' }}>
            <option value="">Escolha o profissional...</option>
            {profissionais.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="bloqueio-de" style={rotulo}>De *</label>
          <input id="bloqueio-de" type="date" value={dados.dataInicio} onChange={e => mudar('dataInicio', e.target.value)} style={{ padding: '7px' }} />
        </div>
        <div>
          <label htmlFor="bloqueio-ate" style={rotulo}>Até (vários dias)</label>
          <input id="bloqueio-ate" type="date" value={dados.dataFim} min={dados.dataInicio} onChange={e => mudar('dataFim', e.target.value)} style={{ padding: '7px' }} />
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '15px', paddingBottom: '8px' }}>
          <input type="checkbox" checked={dados.diaInteiro} onChange={e => mudar('diaInteiro', e.target.checked)} />
          Dia inteiro
        </label>
        {!dados.diaInteiro && (
          <>
            <div>
              <label htmlFor="bloqueio-hora-de" style={rotulo}>Das *</label>
              <input id="bloqueio-hora-de" type="time" value={dados.horaInicio} onChange={e => mudar('horaInicio', e.target.value)} style={{ padding: '7px' }} />
            </div>
            <div>
              <label htmlFor="bloqueio-hora-ate" style={rotulo}>Às *</label>
              <input id="bloqueio-hora-ate" type="time" value={dados.horaFim} onChange={e => mudar('horaFim', e.target.value)} style={{ padding: '7px' }} />
            </div>
          </>
        )}
        <div style={{ flex: 1, minWidth: '220px' }}>
          <label htmlFor="bloqueio-motivo" style={rotulo}>Motivo *</label>
          <input id="bloqueio-motivo" value={dados.motivo} maxLength={200} placeholder="Ex.: congresso, férias, reunião" onChange={e => mudar('motivo', e.target.value)} style={{ width: '100%', padding: '7px' }} />
        </div>
      </div>

      {faltando.length > 0 && (
        <p role="alert" style={{ color: '#b91c1c', fontWeight: 'bold', margin: '8px 0 0' }}>⚠ Para bloquear, falta: {faltando.join(' · ')}.</p>
      )}
      {erro && <p role="alert" style={{ color: '#b91c1c', fontWeight: 'bold', margin: '8px 0 0' }}>⚠ {erro}</p>}
      {afetados && (
        <div role="alert" style={{ marginTop: '10px', padding: '8px 12px', backgroundColor: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '6px', color: '#92400e' }}>
          <strong>Já há {afetados.length} paciente{afetados.length === 1 ? '' : 's'} marcado{afetados.length === 1 ? '' : 's'} neste período:</strong>
          <ul style={{ margin: '4px 0', paddingLeft: '18px' }}>
            {afetados.map(a => <li key={a.id}>{dataBr(a.data)} às {a.hora.slice(0, 5)} — {nomePaciente(a.pacienteId)}</li>)}
          </ul>
          Eles continuam marcados: depois de bloquear, remarque-os (botão Remarcar na Agenda).
        </div>
      )}
      <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
        <button type="button" onClick={() => salvar(!!afetados)} disabled={salvando}
          style={{ padding: '7px 16px', backgroundColor: salvando ? '#9ca3af' : '#b91c1c', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: salvando ? 'not-allowed' : 'pointer' }}>
          {salvando ? 'Bloqueando...' : afetados ? 'Bloquear mesmo assim' : 'Bloquear'}
        </button>
        <button type="button" onClick={onCancelar} disabled={salvando} style={{ padding: '7px 16px', backgroundColor: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px', cursor: 'pointer' }}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
