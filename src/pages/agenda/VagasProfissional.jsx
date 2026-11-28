import React from 'react';
import { agendamentosService } from '../../services/agendamentos.service';
import { horariosService, resumoHorarios } from '../../services/horarios.service';
import { usePacientesPorIds } from '../../hooks/usePacientesCache';
import { useAtualizacaoAutomatica } from '../../hooks/useAtualizacaoAutomatica';
import { dataLocalISO } from '../../utils/formatters';
import { JANELA_PADRAO, diaDaSemana, horariosDoDia, paraMinutos, proximoLivre, somarDias } from '../../utils/horariosAgenda';

const DIAS_SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
// "Próximo horário livre" procura até esta distância.
const DIAS_BUSCA = 180;

const rotuloDia = (iso) => `${DIAS_SEMANA[diaDaSemana(iso)]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const DIAS_LONGOS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const rotuloLongo = (iso) => `${DIAS_LONGOS[diaDaSemana(iso)]}, ${Number(iso.slice(8, 10))} de ${MESES[Number(iso.slice(5, 7)) - 1]}`;
const agoraEmMinutos = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const primeiroDoMes = (iso) => iso.slice(0, 8) + '01';
const mudarMes = (mes, n) => { const d = new Date(mes + 'T12:00:00'); d.setDate(1); d.setMonth(d.getMonth() + n); return dataLocalISO(d); };

const TURNOS = [
  { nome: 'Manhã', ate: 12 * 60 },
  { nome: 'Tarde', ate: 18 * 60 },
  { nome: 'Noite', ate: 24 * 60 },
];

const ESTILO_DIA = {
  livre: { backgroundColor: '#f0fdf4', borderColor: '#bbf7d0', color: '#166534' },
  lotado: { backgroundColor: '#fef2f2', borderColor: '#fecaca', color: '#991b1b' },
  inativo: { backgroundColor: '#f9fafb', borderColor: '#e5e7eb', color: '#9ca3af' },
};

// Agenda do profissional escolhido, dentro do formulário de agendamento:
// calendário do mês com as vagas de cada dia e, ao lado, os horários do
// dia escolhido por turno (livre = clique para marcar; ocupado = paciente).
export function VagasProfissional({ medicoId, nomeProfissional, data, duracao, hora, pacientes, onEscolherData, onEscolherHora }) {
  const hoje = dataLocalISO();
  const [mes, setMes] = React.useState(primeiroDoMes(data || hoje));
  const [agendamentos, setAgendamentos] = React.useState([]);
  const [estado, setEstado] = React.useState('carregando');
  // Horário de atendimento cadastrado (migração 58); vazio = janela padrão.
  const [periodos, setPeriodos] = React.useState([]);
  const [buscaLivre, setBuscaLivre] = React.useState({ procurando: false, aviso: '' });

  // 6 semanas, de domingo a sábado, cobrindo o mês inteiro.
  const inicioGrade = somarDias(mes, -diaDaSemana(mes));
  const fimGrade = somarDias(inicioGrade, 41);

  // Dia escolhido mudou para outro mês (digitado, clicado nos dias do mês
  // vizinho ou pelo "próximo livre"): o calendário vai até ele. Só quando
  // o dia muda — as setas ‹ › navegam livremente.
  const ultimaData = React.useRef(data);
  React.useEffect(() => {
    if (data === ultimaData.current) return;
    ultimaData.current = data;
    if (data) setMes(primeiroDoMes(data));
  }, [data]);

  const carregar = React.useCallback(({ silencioso = false } = {}) => {
    if (!medicoId) return;
    if (!silencioso) setEstado('carregando');
    Promise.all([agendamentosService.listarDoProfissional(medicoId, inicioGrade, fimGrade), horariosService.listar(medicoId)])
      .then(([lista, horarios]) => { setAgendamentos(lista); setPeriodos(horarios); setEstado('pronto'); })
      .catch(() => { if (!silencioso) setEstado('erro'); });
  }, [medicoId, inicioGrade, fimGrade]);
  React.useEffect(() => { carregar(); }, [carregar]);
  useAtualizacaoAutomatica(React.useCallback(() => carregar({ silencioso: true }), [carregar]));

  usePacientesPorIds(React.useMemo(() => agendamentos.map(a => a.pacienteId), [agendamentos]));
  const nomePaciente = (id) => (pacientes.find(p => p.id === id)?.nome || 'Paciente').split(' ')[0];

  const temHorario = periodos.length > 0;
  const opcoes = { agendamentos, periodos, duracao, hoje, agoraMin: agoraEmMinutos() };
  const atendeNo = (dia) => !temHorario || periodos.some(p => p.diaSemana === diaDaSemana(dia));
  const horarios = data ? horariosDoDia(data, opcoes) : [];
  const livresNoDia = horarios.filter(h => h.livre).length;

  const situacao = (dia) => {
    // `texto` vai na célula; `descricao`, no nome do botão (leitor de tela).
    if (estado !== 'pronto') return { texto: '…', descricao: '', tom: 'inativo' };
    if (dia < hoje) return { texto: '', descricao: 'já passou', tom: 'inativo' };
    if (!atendeNo(dia)) return { texto: '', descricao: 'não atende', tom: 'inativo' };
    const livres = horariosDoDia(dia, opcoes).filter(h => h.livre).length;
    const texto = livres ? `${livres} livre${livres === 1 ? '' : 's'}` : 'lotado';
    return { texto, descricao: texto, tom: livres ? 'livre' : 'lotado' };
  };

  const irParaProximoLivre = async () => {
    setBuscaLivre({ procurando: true, aviso: '' });
    try {
      const de = data && data > hoje ? data : hoje;
      const ate = somarDias(de, DIAS_BUSCA - 1);
      const [lista, horariosCadastrados] = await Promise.all([agendamentosService.listarDoProfissional(medicoId, de, ate), horariosService.listar(medicoId)]);
      // A partir do dia escolhido, depois do horário já escolhido nele.
      const achado = proximoLivre(de, DIAS_BUSCA, { ...opcoes, agendamentos: lista, periodos: horariosCadastrados }, de === data ? hora : null);
      if (achado) { onEscolherData(achado.data); onEscolherHora(achado.hora); setBuscaLivre({ procurando: false, aviso: '' }); }
      else setBuscaLivre({ procurando: false, aviso: `Nenhum horário livre nos próximos ${DIAS_BUSCA} dias.` });
    } catch {
      setBuscaLivre({ procurando: false, aviso: 'Não foi possível procurar o próximo horário livre.' });
    }
  };

  const dias = Array.from({ length: 42 }, (_, i) => somarDias(inicioGrade, i));
  const mesNumero = Number(mes.slice(5, 7));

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
          {/* Calendário do mês */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
              <button type="button" onClick={() => setMes(mudarMes(mes, -1))} aria-label="Mês anterior" style={{ padding: '4px 10px', cursor: 'pointer' }}>‹</button>
              <strong>{MESES[mesNumero - 1][0].toUpperCase() + MESES[mesNumero - 1].slice(1)} de {mes.slice(0, 4)}</strong>
              <button type="button" onClick={() => setMes(mudarMes(mes, 1))} aria-label="Próximo mês" style={{ padding: '4px 10px', cursor: 'pointer' }}>›</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '3px' }}>
              {DIAS_SEMANA.map(d => <div key={d} style={{ textAlign: 'center', fontSize: '12px', fontWeight: 'bold', color: '#6b7280' }}>{d}</div>)}
              {dias.map(dia => {
                const s = situacao(dia);
                const escolhido = dia === data;
                const foraDoMes = Number(dia.slice(5, 7)) !== mesNumero;
                return (
                  <button key={dia} type="button" onClick={() => onEscolherData(dia)} aria-pressed={escolhido}
                    aria-label={`${rotuloDia(dia)}${s.descricao ? ` — ${s.descricao}` : ''}`}
                    style={{ ...ESTILO_DIA[s.tom], borderWidth: escolhido ? '2px' : '1px', borderStyle: 'solid', borderColor: escolhido ? '#0369a1' : ESTILO_DIA[s.tom].borderColor,
                      backgroundColor: escolhido ? '#e0f2fe' : ESTILO_DIA[s.tom].backgroundColor,
                      borderRadius: '6px', padding: '3px 1px', minHeight: '44px', cursor: 'pointer', opacity: foraDoMes ? 0.45 : 1, lineHeight: 1.15 }}>
                    <div style={{ fontWeight: s.tom === 'inativo' ? 'normal' : 'bold', fontSize: '15px', textDecoration: dia === hoje ? 'underline' : 'none',
                      color: dia === hoje ? '#0369a1' : (s.tom === 'inativo' ? '#9ca3af' : '#111827') }}>{Number(dia.slice(8, 10))}</div>
                    <div style={{ fontSize: '10.5px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.texto}</div>
                  </button>
                );
              })}
            </div>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', fontSize: '12px', color: '#6b7280', marginTop: '6px' }}>
              <span><span style={{ color: '#166534' }}>■</span> com vagas</span>
              <span><span style={{ color: '#dc2626' }}>■</span> lotado</span>
              <span><span style={{ color: '#d1d5db' }}>■</span> não atende / passou</span>
              <span><u style={{ color: '#0369a1' }}>hoje</u></span>
            </div>
          </div>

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
                {estado === 'carregando' ? (
                  <p style={{ margin: 0, color: '#6b7280' }}>Carregando a agenda...</p>
                ) : !atendeNo(data) ? (
                  <p style={{ margin: 0, color: '#991b1b' }}>{nomeProfissional} não atende neste dia da semana.</p>
                ) : (
                  TURNOS.map((turno, i) => {
                    const doTurno = horarios.filter(h => paraMinutos(h.hora) >= (i ? TURNOS[i - 1].ate : 0) && paraMinutos(h.hora) < turno.ate);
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
