import React from 'react';
import { agendamentosService } from '../../services/agendamentos.service';
import { horariosService, resumoHorarios } from '../../services/horarios.service';
import { usePacientesPorIds } from '../../hooks/usePacientesCache';
import { useAtualizacaoAutomatica } from '../../hooks/useAtualizacaoAutomatica';
import { dataLocalISO } from '../../utils/formatters';
import { JANELA_PADRAO, montarHorarios } from '../../utils/horariosAgenda';

const DIAS_SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const somarDias = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return dataLocalISO(d); };
const rotuloDia = (iso) => { const d = new Date(iso + 'T12:00:00'); return `${DIAS_SEMANA[d.getDay()]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`; };
const agoraEmMinutos = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

// Agenda do profissional escolhido, dentro do formulário de agendamento:
// faixa de 7 dias com quantos horários livres há em cada um, e a grade do
// dia escolhido (livre = clique para marcar; ocupado = paciente e status).
export function VagasProfissional({ medicoId, nomeProfissional, data, duracao, hora, pacientes, onEscolherData, onEscolherHora }) {
  const hoje = dataLocalISO();
  const [inicio, setInicio] = React.useState(data || hoje);
  const [agendamentos, setAgendamentos] = React.useState([]);
  const [estado, setEstado] = React.useState('carregando');
  // Horário de atendimento cadastrado (migração 58); vazio = janela padrão.
  const [periodos, setPeriodos] = React.useState([]);
  const fim = somarDias(inicio, 6);

  // Dia escolhido fora da faixa: a faixa passa a começar nele.
  React.useEffect(() => {
    if (data && (data < inicio || data > fim)) setInicio(data);
  }, [data, inicio, fim]);

  const carregar = React.useCallback(({ silencioso = false } = {}) => {
    if (!medicoId) return;
    if (!silencioso) setEstado('carregando');
    Promise.all([agendamentosService.listarDoProfissional(medicoId, inicio, fim), horariosService.listar(medicoId)])
      .then(([lista, horarios]) => { setAgendamentos(lista); setPeriodos(horarios); setEstado('pronto'); })
      .catch(() => { if (!silencioso) setEstado('erro'); });
  }, [medicoId, inicio, fim]);
  React.useEffect(() => { carregar(); }, [carregar]);
  useAtualizacaoAutomatica(React.useCallback(() => carregar({ silencioso: true }), [carregar]));

  usePacientesPorIds(React.useMemo(() => agendamentos.map(a => a.pacienteId), [agendamentos]));
  const nomePaciente = (id) => (pacientes.find(p => p.id === id)?.nome || 'Paciente').split(' ')[0];

  const dias = Array.from({ length: 7 }, (_, i) => somarDias(inicio, i));
  const temHorario = periodos.length > 0;
  const periodosDe = (dia) => (temHorario ? periodos.filter(p => p.diaSemana === new Date(dia + 'T12:00:00').getDay()) : undefined);
  const horariosDe = (dia) => montarHorarios(agendamentos.filter(a => a.data === dia), {
    duracao, periodos: periodosDe(dia), agoraMin: dia === hoje ? agoraEmMinutos() : (dia < hoje ? 24 * 60 : null),
  });
  const horarios = data ? horariosDe(data) : [];

  return (
    <div aria-label={`Agenda de ${nomeProfissional}`} role="region" style={{ border: '1px solid #bae6fd', backgroundColor: '#f8fbff', borderRadius: '8px', padding: '10px 12px', marginBottom: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
        <strong style={{ marginRight: '6px' }}>Agenda de {nomeProfissional}</strong>
        <button type="button" onClick={() => setInicio(somarDias(inicio, -7))} aria-label="Semana anterior" style={{ padding: '4px 8px' }}>←</button>
        {dias.map(dia => {
          const livres = estado === 'pronto' ? horariosDe(dia).filter(h => h.livre).length : null;
          const escolhido = dia === data;
          return (
            <button key={dia} type="button" onClick={() => onEscolherData(dia)} aria-pressed={escolhido}
              style={{ padding: '4px 8px', borderRadius: '6px', cursor: 'pointer', fontSize: '15px', lineHeight: 1.2,
                border: escolhido ? '2px solid #0369a1' : '1px solid #d1d5db', backgroundColor: escolhido ? '#e0f2fe' : 'white', opacity: dia < hoje ? 0.5 : 1 }}>
              <div style={{ fontWeight: 'bold' }}>{rotuloDia(dia)}</div>
              <div style={{ fontSize: '13px', color: livres ? '#166534' : '#991b1b' }}>
                {livres == null ? '…' : (temHorario && periodosDe(dia).length === 0 ? 'não atende' : `${livres} livre${livres === 1 ? '' : 's'}`)}
              </div>
            </button>
          );
        })}
        <button type="button" onClick={() => setInicio(somarDias(inicio, 7))} aria-label="Próxima semana" style={{ padding: '4px 8px' }}>→</button>
      </div>

      {estado === 'erro' ? (
        <p role="alert" style={{ color: '#991b1b', margin: 0 }}>Não foi possível carregar a agenda do profissional. <button type="button" onClick={() => carregar()}>Tentar de novo</button></p>
      ) : estado === 'carregando' ? (
        <p style={{ margin: 0, color: '#6b7280' }}>Carregando a agenda...</p>
      ) : (
        <>
          {temHorario && data && periodosDe(data).length === 0 && (
            <p style={{ margin: '0 0 6px', color: '#991b1b' }}>{nomeProfissional} não atende neste dia da semana.</p>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {horarios.map(h => {
              const escolhido = hora && hora.slice(0, 5) === h.hora;
              if (h.ocupante) {
                return (
                  <span key={h.hora + h.ocupante.id} title={`${nomePaciente(h.ocupante.pacienteId)} · ${h.ocupante.status}`}
                    style={{ padding: '5px 8px', borderRadius: '6px', fontSize: '14px', backgroundColor: '#e5e7eb', color: '#4b5563', border: '1px solid #d1d5db' }}>
                    <strong>{h.hora}</strong> · ocupado ({nomePaciente(h.ocupante.pacienteId)})
                  </span>
                );
              }
              return (
                <button key={h.hora} type="button" disabled={!h.livre} onClick={() => onEscolherHora(h.hora)} aria-pressed={!!escolhido}
                  title={h.passado ? 'Horário já passou' : 'Livre — clique para marcar'}
                  style={{ padding: '5px 10px', borderRadius: '6px', fontSize: '14px', fontWeight: 'bold', cursor: h.livre ? 'pointer' : 'not-allowed',
                    border: escolhido ? '2px solid #166534' : '1px solid #86efac', backgroundColor: escolhido ? '#166534' : (h.livre ? '#f0fdf4' : '#f9fafb'),
                    color: escolhido ? 'white' : (h.livre ? '#166534' : '#9ca3af') }}>
                  {h.hora}
                </button>
              );
            })}
          </div>
          <p style={{ fontSize: '13px', color: '#6b7280', margin: '6px 0 0' }}>
            Verde = livre (clique para marcar) · cinza = ocupado.{' '}
            {temHorario
              ? <>Atende: {resumoHorarios(periodos)}.</>
              : <>Horário de atendimento não cadastrado — considerando {JANELA_PADRAO.inicio.slice(0, 2)}h às {JANELA_PADRAO.fim.slice(0, 2)}h todos os dias (cadastre em Administração → Usuários).</>}
          </p>
        </>
      )}
    </div>
  );
}
