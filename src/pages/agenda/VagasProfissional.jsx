import React from 'react';
import { agendamentosService } from '../../services/agendamentos.service';
import { horariosService, resumoHorarios } from '../../services/horarios.service';
import { bloqueiosService, textoHorasBloqueio } from '../../services/bloqueios.service';
import { usePacientesPorIds } from '../../hooks/usePacientesCache';
import { useAtualizacaoAutomatica } from '../../hooks/useAtualizacaoAutomatica';
import { dataLocalISO } from '../../utils/formatters';
import { JANELA_PADRAO, bloqueiosDoDia, diaDaSemana, horariosDoDia, paraMinutos, proximoLivre, somarDias } from '../../utils/horariosAgenda';
import { CalendarioMes, rotuloDia, rotuloLongo, useMesDoCalendario } from './CalendarioMes';

// "Próximo horário livre" procura até esta distância.
const DIAS_BUSCA = 180;

const agoraEmMinutos = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const TURNOS = [
  { nome: 'Manhã', ate: 12 * 60 },
  { nome: 'Tarde', ate: 18 * 60 },
  { nome: 'Noite', ate: 24 * 60 },
];

// Agenda do profissional escolhido, dentro do formulário de agendamento:
// calendário do mês com as vagas de cada dia e, ao lado, os horários do
// dia escolhido por turno (livre = clique para marcar; ocupado = paciente).
export function VagasProfissional({ medicoId, nomeProfissional, data, duracao, hora, pacientes, onEscolherData, onEscolherHora }) {
  const hoje = dataLocalISO();
  const { mes, setMes, de: inicioGrade, ate: fimGrade } = useMesDoCalendario(data);
  const [agendamentos, setAgendamentos] = React.useState([]);
  const [estado, setEstado] = React.useState('carregando');
  // Horário de atendimento cadastrado (migração 58); vazio = janela padrão.
  const [periodos, setPeriodos] = React.useState([]);
  // Bloqueios da agenda (migração 71): não são vagas.
  const [bloqueios, setBloqueios] = React.useState([]);
  const [buscaLivre, setBuscaLivre] = React.useState({ procurando: false, aviso: '' });

  const carregar = React.useCallback(({ silencioso = false } = {}) => {
    if (!medicoId) return;
    if (!silencioso) setEstado('carregando');
    Promise.all([agendamentosService.listarDoProfissional(medicoId, inicioGrade, fimGrade), horariosService.listar(medicoId),
      bloqueiosService.listar({ profissionalId: medicoId, de: inicioGrade, ate: fimGrade })])
      .then(([lista, horarios, bloq]) => { setAgendamentos(lista); setPeriodos(horarios); setBloqueios(bloq); setEstado('pronto'); })
      .catch(() => { if (!silencioso) setEstado('erro'); });
  }, [medicoId, inicioGrade, fimGrade]);
  React.useEffect(() => { carregar(); }, [carregar]);
  useAtualizacaoAutomatica(React.useCallback(() => carregar({ silencioso: true }), [carregar]));

  usePacientesPorIds(React.useMemo(() => agendamentos.map(a => a.pacienteId), [agendamentos]));
  const nomePaciente = (id) => (pacientes.find(p => p.id === id)?.nome || 'Paciente').split(' ')[0];

  const temHorario = periodos.length > 0;
  const opcoes = { agendamentos, periodos, duracao, hoje, agoraMin: agoraEmMinutos(), bloqueios };
  const bloqueadoODia = (dia) => bloqueiosDoDia(bloqueios, dia).find(b => b.diaInteiro);
  const atendeNo = (dia) => !temHorario || periodos.some(p => p.diaSemana === diaDaSemana(dia));
  const horarios = data ? horariosDoDia(data, opcoes) : [];
  const livresNoDia = horarios.filter(h => h.livre).length;

  const situacao = (dia) => {
    // `texto` vai na célula; `descricao`, no nome do botão (leitor de tela).
    if (estado !== 'pronto') return { texto: '…', descricao: '', tom: 'inativo' };
    if (dia < hoje) return { texto: '', descricao: 'já passou', tom: 'inativo' };
    if (!atendeNo(dia)) return { texto: '', descricao: 'não atende', tom: 'inativo' };
    const diaBloqueado = bloqueadoODia(dia);
    if (diaBloqueado) return { texto: 'bloqueado', descricao: `bloqueado: ${diaBloqueado.motivo}`, tom: 'lotado' };
    const livres = horariosDoDia(dia, opcoes).filter(h => h.livre).length;
    const texto = livres ? `${livres} livre${livres === 1 ? '' : 's'}` : 'lotado';
    return { texto, descricao: texto, tom: livres ? 'livre' : 'lotado' };
  };

  const irParaProximoLivre = async () => {
    setBuscaLivre({ procurando: true, aviso: '' });
    try {
      const de = data && data > hoje ? data : hoje;
      const ate = somarDias(de, DIAS_BUSCA - 1);
      const [lista, horariosCadastrados, bloq] = await Promise.all([agendamentosService.listarDoProfissional(medicoId, de, ate), horariosService.listar(medicoId),
        bloqueiosService.listar({ profissionalId: medicoId, de, ate })]);
      // A partir do dia escolhido, depois do horário já escolhido nele.
      const achado = proximoLivre(de, DIAS_BUSCA, { ...opcoes, agendamentos: lista, periodos: horariosCadastrados, bloqueios: bloq }, de === data ? hora : null);
      if (achado) { onEscolherData(achado.data); onEscolherHora(achado.hora); setBuscaLivre({ procurando: false, aviso: '' }); }
      else setBuscaLivre({ procurando: false, aviso: `Nenhum horário livre nos próximos ${DIAS_BUSCA} dias.` });
    } catch {
      setBuscaLivre({ procurando: false, aviso: 'Não foi possível procurar o próximo horário livre.' });
    }
  };


  return (
    <div aria-label={`Agenda de ${nomeProfissional}`} role="region" style={{ border: '1px solid #e5e7eb', backgroundColor: '#fff', borderRadius: '10px', padding: '14px', marginBottom: '14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
        <div>
          <strong style={{ fontSize: '17px' }}>Agenda de {nomeProfissional}</strong>
          <div style={{ fontSize: '13px', color: '#6b7280' }}>
            {temHorario
              ? <>Atende: {resumoHorarios(periodos)}</>
              : <>Horário de atendimento não cadastrado — considerando {JANELA_PADRAO.inicio.slice(0, 2)}h às {JANELA_PADRAO.fim.slice(0, 2)}h todos os dias (cadastre em Administração → Usuários).</>}
          </div>
        </div>
        <button type="button" onClick={irParaProximoLivre} disabled={buscaLivre.procurando}
          style={{ padding: '8px 14px', borderRadius: '6px', border: '1px solid #166534', backgroundColor: '#166534', color: 'white', fontWeight: 'bold', cursor: buscaLivre.procurando ? 'wait' : 'pointer' }}>
          {buscaLivre.procurando ? 'Procurando...' : '⏭ Próximo horário livre'}
        </button>
      </div>
      {buscaLivre.aviso && <p role="alert" style={{ color: '#991b1b', margin: '0 0 8px' }}>{buscaLivre.aviso}</p>}

      {estado === 'erro' ? (
        <p role="alert" style={{ color: '#991b1b', margin: 0 }}>Não foi possível carregar a agenda do profissional. <button type="button" onClick={() => carregar()}>Tentar de novo</button></p>
      ) : (
        <div className="agenda-vagas">
          <CalendarioMes mes={mes} onMudarMes={setMes} data={data} onEscolher={onEscolherData} situacao={situacao}
            legenda={[{ cor: '#166534', texto: 'com vagas' }, { cor: '#dc2626', texto: 'lotado / bloqueado' }, { cor: '#d1d5db', texto: 'não atende / passou' }]} />

          {/* Horários do dia escolhido */}
          <div style={{ minWidth: 0 }}>
            {!data ? (
              <p style={{ color: '#6b7280' }}>Escolha um dia no calendário.</p>
            ) : (
              <>
                <div style={{ borderBottom: '1px solid #e5e7eb', paddingBottom: '6px', marginBottom: '8px' }}>
                  <strong>{rotuloLongo(data)}</strong>
                  {estado === 'pronto' && atendeNo(data) && (
                    <span style={{ marginLeft: '8px', fontSize: '14px', color: livresNoDia ? '#166534' : '#991b1b' }}>
                      {livresNoDia ? `${livresNoDia} horário${livresNoDia === 1 ? '' : 's'} livre${livresNoDia === 1 ? '' : 's'}` : (data < hoje ? 'dia já passou' : 'sem vagas')}
                    </span>
                  )}
                </div>
                {estado === 'pronto' && bloqueiosDoDia(bloqueios, data).map(b => (
                  <p key={b.original.id} style={{ margin: '0 0 6px', padding: '5px 9px', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', color: '#991b1b', fontSize: '14px' }}>
                    🚫 Bloqueado {textoHorasBloqueio(b.original)} — {b.motivo}
                  </p>
                ))}
                {estado === 'carregando' ? (
                  <p style={{ margin: 0, color: '#6b7280' }}>Carregando a agenda...</p>
                ) : !atendeNo(data) ? (
                  <p style={{ margin: 0, color: '#991b1b' }}>{nomeProfissional} não atende neste dia da semana.</p>
                ) : (
                  TURNOS.map((turno, i) => {
                    // Só o que aparece: livres e ocupados (os que já passaram somem).
                    // Bloqueados também, para não parecer que o horário sumiu.
                    const doTurno = horarios.filter(h => (h.livre || h.ocupante || (h.bloqueio && !h.passado)) && paraMinutos(h.hora) >= (i ? TURNOS[i - 1].ate : 0) && paraMinutos(h.hora) < turno.ate);
                    if (!doTurno.length) return null;
                    return (
                      <div key={turno.nome} style={{ marginBottom: '8px' }}>
                        <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#6b7280', textTransform: 'uppercase', marginBottom: '4px' }}>{turno.nome}</div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
                          {doTurno.map(h => {
                            const escolhido = hora && hora.slice(0, 5) === h.hora;
                            if (h.ocupante) {
                              return (
                                <span key={h.hora + h.ocupante.id} title={`${nomePaciente(h.ocupante.pacienteId)} · ${h.ocupante.status}`}
                                  style={{ padding: '5px 8px', borderRadius: '6px', fontSize: '13px', backgroundColor: '#f3f4f6', color: '#4b5563', border: '1px solid #e5e7eb' }}>
                                  <strong>{h.hora}</strong> · ocupado ({nomePaciente(h.ocupante.pacienteId)})
                                </span>
                              );
                            }
                            if (h.bloqueio && !h.passado) {
                              return (
                                <span key={h.hora} title={`Bloqueado: ${h.bloqueio.motivo}`}
                                  style={{ padding: '5px 8px', borderRadius: '6px', fontSize: '13px', backgroundColor: '#fef2f2', color: '#991b1b', border: '1px dashed #fca5a5' }}>
                                  <strong>{h.hora}</strong> · bloqueado
                                </span>
                              );
                            }
                            if (!h.livre) return null; // já passou
                            return (
                              <button key={h.hora} type="button" onClick={() => onEscolherHora(h.hora)} aria-pressed={!!escolhido} title="Livre — clique para marcar"
                                style={{ padding: '5px 10px', minWidth: '62px', borderRadius: '6px', fontSize: '14px', fontWeight: 'bold', cursor: 'pointer',
                                  border: escolhido ? '2px solid #166534' : '1px solid #86efac', backgroundColor: escolhido ? '#166534' : '#f0fdf4',
                                  color: escolhido ? 'white' : '#166534' }}>
                                {h.hora}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
                {hora && (
                  <p style={{ margin: '8px 0 0', padding: '6px 10px', backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '6px', color: '#166534' }}>
                    ✓ Marcando para <strong>{rotuloDia(data)} às {hora.slice(0, 5)}</strong>
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
