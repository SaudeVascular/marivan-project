import { dataLocalISO } from '../../utils/formatters';
import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { FUNCOES_CLINICAS } from '../../constants/roles';
import { Header } from '../../components/common/Layout';
import { useToast } from '../../components/common/Toast';
import { useAtualizacaoAutomatica } from '../../hooks/useAtualizacaoAutomatica';
import { agendamentosService } from '../../services/agendamentos.service';
import { usuariosService } from '../../services/usuarios.service';
import { comTimeout } from '../../utils/comTimeout';
import { useBuscaPacientes, usePacientesPorIds } from '../../hooks/usePacientesCache';
import { SeletorProcedimento, useCatalogo, useConvenios } from './SeletorProcedimento';
import { VagasProfissional } from './VagasProfissional';
import { CalendarioMes, rotuloLongo, useMesDoCalendario } from './CalendarioMes';
import { horariosService } from '../../services/horarios.service';
import { conflito, diaDaSemana } from '../../utils/horariosAgenda';
import { ACAO_PARA_STATUS, PODE_REMARCAR, PROXIMOS_STATUS, STATUS_CORES, statusExibido } from './statusAgenda';
import { RemarcarAgendamento } from './RemarcarAgendamento';

// Reexportados: a Recepção importa daqui.
export { STATUS_CORES, PROXIMOS_STATUS };

export function NovoAgendamentoForm({ pacientes, profissionais, dataPadrao, userId, onCriado, onCancelar }) {
  const [busca, setBusca] = React.useState('');
  const [pacienteId, setPacienteId] = React.useState('');
  const [medicoId, setMedicoId] = React.useState('');
  const [data, setData] = React.useState(dataPadrao);
  const [hora, setHora] = React.useState('');
  const [duracaoMin, setDuracaoMin] = React.useState(30);
  const [observacoes, setObservacoes] = React.useState('');
  // Procedimento e convênio vão para a cobrança quando o atendimento for
  // concluído (migração 49); o convênio vem do cadastro do paciente.
  const [cobranca, setCobranca] = React.useState({ convenioId: null, procedimentoId: null });
  const convenios = useConvenios();
  const [salvando, setSalvando] = React.useState(false);
  const [erro, setErro] = React.useState('');

  // Busca no servidor (8 primeiros); o escolhido já fica no cache.
  const { itens: pacientesFiltrados } = useBuscaPacientes(busca, { limite: 8 });

  const pacienteSelecionado = pacientes.find(p => p.id === pacienteId);

  // Agendamentos do profissional no dia, para avisar de horário em conflito
  // quando a hora é digitada à mão (a grade de vagas já evita isso).
  const [doDia, setDoDia] = React.useState([]);
  React.useEffect(() => {
    if (!medicoId || !data) { setDoDia([]); return undefined; }
    let ativo = true;
    agendamentosService.listarDoProfissional(medicoId, data, data).then(l => { if (ativo) setDoDia(l); }).catch(() => {});
    return () => { ativo = false; };
  }, [medicoId, data]);
  const conflitoHorario = conflito(doDia, hora, duracaoMin);

  const salvar = async (e) => {
    e.preventDefault();
    setErro('');
    if (!pacienteId) { setErro('Selecione um paciente.'); return; }
    if (!data || !hora) { setErro('Preencha data e horário.'); return; }
    setSalvando(true);
    try {
      // Sem comTimeout por fora: o serviço repete com a mesma operação e
      // nunca duplica (utils/operacaoCriacao).
      const novo = await agendamentosService.criar(
        { pacienteId, medicoId: medicoId || null, data, hora, duracaoMin: Number(duracaoMin), observacoes, ...cobranca },
        userId
      );
      onCriado(novo);
    } catch (err) {
      setErro(err.message);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div style={{ backgroundColor: 'white', padding: '20px', borderRadius: '8px', marginBottom: '16px', boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}>
      <h3 style={{ marginTop: 0 }}>Novo agendamento</h3>
      <form onSubmit={salvar}>
        {erro && <p style={{ color: '#dc2626', fontSize: '16px' }}>{erro}</p>}

        <div style={{ marginBottom: '12px' }}>
          <label style={{ fontSize: '16px', fontWeight: 'bold', display: 'block', marginBottom: '4px' }}>Paciente *</label>
          {pacienteSelecionado ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>{pacienteSelecionado.nome}{pacienteSelecionado.cpf ? ` — ${pacienteSelecionado.cpf}` : ''}</span>
              <button type="button" onClick={() => { setPacienteId(''); setBusca(''); }} style={{ padding: '2px 8px', fontSize: '16px', cursor: 'pointer' }}>trocar</button>
            </div>
          ) : (
            <>
              <input
                value={busca}
                onChange={e => setBusca(e.target.value)}
                placeholder="Buscar paciente já cadastrado, por nome ou CPF..."
                style={{ width: '100%', padding: '8px' }}
              />
              {pacientesFiltrados.length > 0 && (
                <div style={{ border: '1px solid #e5e7eb', borderRadius: '4px', marginTop: '4px', maxHeight: '160px', overflow: 'auto' }}>
                  {pacientesFiltrados.map(p => (
                    <div
                      key={p.id}
                      onClick={() => { setPacienteId(p.id); setBusca(''); setCobranca(c => ({ ...c, convenioId: p.convenioId || null })); }}
                      style={{ padding: '8px', cursor: 'pointer', borderBottom: '1px solid #f3f4f6', fontSize: '16px' }}
                    >
                      {p.nome} {p.cpf ? `— ${p.cpf}` : ''}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <div className="form-grid-2col">
          <div>
            <label htmlFor="agendamento-profissional" style={{ fontSize: '16px', fontWeight: 'bold', display: 'block', marginBottom: '4px' }}>Profissional</label>
            <select id="agendamento-profissional" value={medicoId} onChange={e => setMedicoId(e.target.value)} style={{ width: '100%', padding: '8px' }}>
              <option value="">Não definido</option>
              {profissionais.map(p => (
                <option key={p.id} value={p.id}>{p.nome} ({p.funcao})</option>
              ))}
            </select>
            {!medicoId && <div style={{ fontSize: '14px', color: '#6b7280', marginTop: '2px' }}>Escolha o profissional para ver os horários livres na agenda dele.</div>}
          </div>
          <div>
            <label htmlFor="agendamento-duracao" style={{ fontSize: '16px', fontWeight: 'bold', display: 'block', marginBottom: '4px' }}>Duração</label>
            <select id="agendamento-duracao" value={duracaoMin} onChange={e => setDuracaoMin(e.target.value)} style={{ width: '100%', padding: '8px' }}>
              <option value={15}>15 min</option>
              <option value={30}>30 min</option>
              <option value={45}>45 min</option>
              <option value={60}>60 min</option>
            </select>
          </div>
        </div>

        {medicoId && (
          <VagasProfissional medicoId={medicoId} nomeProfissional={profissionais.find(p => p.id === medicoId)?.nome || 'profissional'}
            data={data} duracao={Number(duracaoMin)} hora={hora} pacientes={pacientes}
            onEscolherData={setData} onEscolherHora={setHora} />
        )}

        {/* Com profissional, data e hora vêm da agenda acima; os campos ficam para encaixe. */}
        {medicoId && <div style={{ fontSize: '14px', color: '#6b7280', marginBottom: '4px' }}>Ou digite a data e o horário (encaixe):</div>}
        <div className="form-grid-2col" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <div>
            <label htmlFor="agendamento-data" style={{ fontSize: '16px', fontWeight: 'bold', display: 'block', marginBottom: '4px' }}>Data *</label>
            <input id="agendamento-data" type="date" required value={data} onChange={e => setData(e.target.value)} style={{ width: '100%', padding: '8px' }} />
          </div>
          <div>
            <label htmlFor="agendamento-hora" style={{ fontSize: '16px', fontWeight: 'bold', display: 'block', marginBottom: '4px' }}>Horário *</label>
            <input id="agendamento-hora" type="time" required value={hora} onChange={e => setHora(e.target.value)} style={{ width: '100%', padding: '8px' }} />
          </div>
        </div>
        {conflitoHorario && (
          <p role="alert" style={{ color: '#92400e', backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '6px', padding: '6px 10px', marginTop: '-4px' }}>
            ⚠ Este horário coincide com outro agendamento do profissional ({conflitoHorario.hora.slice(0, 5)}). Escolha um horário livre na agenda acima, ou confirme se é um encaixe.
          </p>
        )}

        <SeletorProcedimento convenios={convenios} convenioId={cobranca.convenioId} procedimentoId={cobranca.procedimentoId} onChange={setCobranca} />

        <div style={{ marginBottom: '14px' }}>
          <label style={{ fontSize: '16px', fontWeight: 'bold', display: 'block', marginBottom: '4px' }}>Observações</label>
          <input value={observacoes} onChange={e => setObservacoes(e.target.value)} style={{ width: '100%', padding: '8px' }} />
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="submit" disabled={salvando} style={{ padding: '10px 20px', backgroundColor: salvando ? '#9ca3af' : '#28a745', color: 'white', border: 'none', borderRadius: '4px', cursor: salvando ? 'not-allowed' : 'pointer', fontWeight: 'bold' }}>
            {salvando ? 'Salvando...' : '✓ Agendar'}
          </button>
          <button type="button" onClick={onCancelar} style={{ padding: '10px 20px', backgroundColor: '#f3f4f6', color: '#374151', border: '1px solid #d1d5db', borderRadius: '4px', cursor: 'pointer' }}>
            Cancelar
          </button>
        </div>
      </form>
    </div>
  );
}

const agoraEmMinutos = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const celula = { padding: '10px 12px', verticalAlign: 'top', borderBottom: '1px solid #eee', overflowWrap: 'anywhere' };
const cabecalho = { ...celula, whiteSpace: 'nowrap', textAlign: 'left', fontSize: '14px', color: '#4b5563', backgroundColor: '#f8fafc', borderBottom: '1px solid #e5e7eb' };
const botaoAcao = { padding: '4px 9px', fontSize: '14px', backgroundColor: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px' };

export function AgendaPage({ pacientes }) {
  const toast = useToast();
  const { user, funcao, funcaoClinicaEfetiva, temAcessoClinico } = useAuth();
  const podeAtender = temAcessoClinico;
  // Profissional de saúde começa vendo a própria agenda; a Recepção, a de
  // todos. O filtro de profissional fica no topo da tela.
  const [filtroProfissional, setFiltroProfissional] = React.useState(funcaoClinicaEfetiva ? user?.id || '' : '');
  // Financeiro passa a só ler a agenda (migração 30) — sem criar, sem
  // mudar status. A tela evita mostrar um botão que a RLS vai recusar.
  const podeEditarAgenda = funcao !== 'Financeiro';
  const convenios = useConvenios();
  const { itens: catalogo } = useCatalogo(null);
  // Procedimento e convênio do agendamento — viram a cobrança ao concluir.
  const nomeProcedimento = (ag) => catalogo.find(p => p.id === ag.procedimentoId)?.nome || 'Procedimento a definir';
  const nomeConvenio = (ag) => convenios.find(c => c.id === ag.convenioId)?.nome || 'Particular';

  const hojeISO = dataLocalISO();
  const [dataSelecionada, setDataSelecionada] = React.useState(hojeISO);
  const [agendamentos, setAgendamentos] = React.useState([]);
  const [usuarios, setUsuarios] = React.useState([]);
  const [carregando, setCarregando] = React.useState(true);
  const [erro, setErro] = React.useState('');
  const [mostrarForm, setMostrarForm] = React.useState(false);
  const [processandoId, setProcessandoId] = React.useState(null);
  const [remarcandoId, setRemarcandoId] = React.useState(null);
  // "Atrasado" depende da hora: o relógio anda junto com a atualização automática.
  const [agoraMin, setAgoraMin] = React.useState(agoraEmMinutos);
  // Calendário do mês: agendamentos ativos das 6 semanas visíveis.
  const { mes, setMes, de: inicioGrade, ate: fimGrade } = useMesDoCalendario(dataSelecionada);
  const [doMes, setDoMes] = React.useState([]);
  const [horariosDoFiltro, setHorariosDoFiltro] = React.useState([]);

  // `silencioso`: atualização automática — sem "Carregando..." e sem
  // trocar a lista por uma resposta de outro dia que chegou atrasada.
  const diaAtual = React.useRef(dataSelecionada);
  diaAtual.current = dataSelecionada;
  const carregar = React.useCallback(({ silencioso = false } = {}) => {
    if (!silencioso) setCarregando(true);
    setAgoraMin(agoraEmMinutos());
    const dia = dataSelecionada;
    agendamentosService.listarPorData(dia)
      .then(lista => { if (diaAtual.current === dia) { setAgendamentos(lista); setErro(''); } })
      .catch(err => { if (!silencioso) setErro(err.message || 'Erro ao carregar agenda.'); })
      .finally(() => { if (!silencioso) setCarregando(false); });
  }, [dataSelecionada]);

  const carregarMes = React.useCallback(() => {
    agendamentosService.listarPeriodo(inicioGrade, fimGrade).then(setDoMes).catch(() => {});
  }, [inicioGrade, fimGrade]);
  // Ao abrir, ao trocar de mês e quando a lista do dia muda (novo
  // agendamento, status, atualização automática): o calendário acompanha.
  React.useEffect(() => { carregarMes(); }, [agendamentos, carregarMes]);
  // Dias em que o profissional filtrado não atende ficam apagados no calendário.
  React.useEffect(() => {
    if (!filtroProfissional) { setHorariosDoFiltro([]); return; }
    horariosService.listar(filtroProfissional).then(setHorariosDoFiltro).catch(() => setHorariosDoFiltro([]));
  }, [filtroProfissional]);

  React.useEffect(() => { carregar(); }, [carregar]);
  useAtualizacaoAutomatica(React.useCallback(() => carregar({ silencioso: true }), [carregar]));

  React.useEffect(() => {
    usuariosService.listar().then(setUsuarios).catch(() => toast.error('Não foi possível carregar os profissionais. Recarregue a página para tentar novamente.'));
  }, [toast]);

  const profissionais = usuarios.filter(u => u.ativo && FUNCOES_CLINICAS.includes(u.funcao));

  const buscandoNomes = usePacientesPorIds(React.useMemo(() => agendamentos.map(a => a.pacienteId), [agendamentos]));
  const nomePaciente = (id) => pacientes.find(p => p.id === id)?.nome || (buscandoNomes ? '…' : '(paciente não encontrado)');
  const nomeProfissional = (id) => usuarios.find(u => u.id === id)?.nome || '—';

  const mudarStatus = async (ag, novoStatus) => {
    setProcessandoId(ag.id);
    try {
      const atualizado = await comTimeout(agendamentosService.atualizarStatus(ag.id, novoStatus, ag.versao));
      setAgendamentos(prev => prev.map(a => a.id === ag.id ? atualizado : a));
    } catch (err) {
      if (err.code === 'P4090') {
        toast.warning(err.message);
        carregar();
      } else {
        toast.error('Erro ao atualizar status: ' + err.message);
      }
    } finally {
      setProcessandoId(null);
    }
  };

  const doFiltro = (a) => !filtroProfissional || a.medicoId === filtroProfissional;
  const visiveis = agendamentos.filter(doFiltro);
  const souEuNoFiltro = filtroProfissional && filtroProfissional === user?.id;
  const situacaoDia = (dia) => {
    const n = doMes.filter(a => a.data === dia && doFiltro(a)).length;
    if (n) {
      // Célula estreita: "3 pac."; o nome do botão diz "3 pacientes".
      return { texto: `${n} pac.`, descricao: `${n} paciente${n === 1 ? '' : 's'}`, tom: 'marcado' };
    }
    if (horariosDoFiltro.length && !horariosDoFiltro.some(p => p.diaSemana === diaDaSemana(dia))) return { texto: '', descricao: 'não atende', tom: 'inativo' };
    return { texto: '', descricao: 'sem agendamentos', tom: dia < hojeISO ? 'inativo' : 'vazio' };
  };
  // Para onde foi remarcado (se a nova data está no mês carregado).
  const remarcadoPara = (ag) => {
    const novo = ag.remarcadoPara && doMes.find(a => a.id === ag.remarcadoPara);
    return novo ? `para ${novo.data.slice(8, 10)}/${novo.data.slice(5, 7)} às ${novo.hora.slice(0, 5)}` : '';
  };

  const mudarDia = (delta) => {
    const d = new Date(dataSelecionada + 'T12:00:00');
    d.setDate(d.getDate() + delta);
    setDataSelecionada(dataLocalISO(d));
  };

  return (
    <div>
      <Header />
      <Link to="/pacientes">← Voltar</Link>

      <h2 style={{ marginTop: '20px' }}>Agenda</h2>

      <div style={{ display: 'flex', alignItems: 'flex-end', gap: '10px', marginBottom: '16px', flexWrap: 'wrap' }}>
        <div>
          <label htmlFor="agenda-filtro-profissional" style={{ display: 'block', fontWeight: 'bold', fontSize: '15px', marginBottom: '4px' }}>Profissional</label>
          <select id="agenda-filtro-profissional" value={filtroProfissional} onChange={e => setFiltroProfissional(e.target.value)} style={{ padding: '8px', minWidth: '260px' }}>
            <option value="">Todos os profissionais</option>
            {profissionais.map(p => <option key={p.id} value={p.id}>{p.nome}{p.id === user?.id ? ' (eu)' : ''}</option>)}
          </select>
        </div>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          <button onClick={() => mudarDia(-1)} style={{ padding: '8px 12px', cursor: 'pointer' }}>← Dia anterior</button>
          <input type="date" aria-label="Dia da agenda" value={dataSelecionada} onChange={e => setDataSelecionada(e.target.value)} style={{ padding: '8px' }} />
          <button onClick={() => mudarDia(1)} style={{ padding: '8px 12px', cursor: 'pointer' }}>Dia seguinte →</button>
          <button onClick={() => setDataSelecionada(hojeISO)} style={{ padding: '8px 12px', cursor: 'pointer' }}>Hoje</button>
        </div>
        {!mostrarForm && podeEditarAgenda && (
          <button onClick={() => setMostrarForm(true)} style={{ marginLeft: 'auto', padding: '8px 16px', backgroundColor: '#28a745', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>
            + Novo agendamento
          </button>
        )}
      </div>

      {mostrarForm && podeEditarAgenda && (
        <NovoAgendamentoForm
          pacientes={pacientes}
          profissionais={profissionais}
          dataPadrao={dataSelecionada}
          userId={user?.id}
          onCancelar={() => setMostrarForm(false)}
          onCriado={(novo) => {
            setMostrarForm(false);
            if (novo.recuperado) toast.warning('Um agendamento salvo antes, sem confirmação na hora, já estava gravado e foi recuperado. Confira-o; se precisar de outro, crie de novo.');
            if (novo.data === dataSelecionada) {
              setAgendamentos(prev => [...prev.filter(a => a.id !== novo.id), novo].sort((a, b) => a.hora.localeCompare(b.hora)));
            }
          }}
        />
      )}

      {erro && <p style={{ color: '#dc2626' }}>{erro}</p>}

      <div className="agenda-vagas">
        <div role="region" aria-label="Calendário da agenda" style={{ backgroundColor: 'white', borderRadius: '8px', boxShadow: '0 1px 4px rgba(0,0,0,0.08)', padding: '12px' }}>
          <CalendarioMes mes={mes} onMudarMes={setMes} data={dataSelecionada} onEscolher={setDataSelecionada} situacao={situacaoDia}
            legenda={[{ cor: '#1d4ed8', texto: 'com pacientes' }, ...(horariosDoFiltro.length ? [{ cor: '#d1d5db', texto: 'não atende' }] : [])]} />
        </div>

        <div style={{ backgroundColor: 'white', borderRadius: '8px', boxShadow: '0 1px 4px rgba(0,0,0,0.08)', overflow: 'hidden', minWidth: 0 }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid #e5e7eb' }}>
            <strong>{rotuloLongo(dataSelecionada)}</strong>
            <span style={{ marginLeft: '8px', color: '#6b7280', fontSize: '15px' }}>
              {carregando ? '' : `${visiveis.length} agendamento${visiveis.length === 1 ? '' : 's'}${souEuNoFiltro ? ' na sua agenda' : (filtroProfissional ? ` de ${nomeProfissional(filtroProfissional)}` : '')}`}
            </span>
          </div>
          {carregando ? (
            <p style={{ padding: '20px', color: '#666' }}>Carregando...</p>
          ) : visiveis.length === 0 ? (
            <p style={{ padding: '20px', color: '#666' }}>Nenhum agendamento para este dia.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              {/* Colunas de largura fixa: um procedimento de nome longo quebra
                  linha na própria coluna e o status fica sempre no lugar. */}
              <table aria-label="Agendamentos do dia" style={{ width: '100%', minWidth: '860px', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: '15px' }}>
                <colgroup>
                  <col style={{ width: '82px' }} />
                  <col />
                  <col />
                  <col style={{ width: '17%' }} />
                  <col style={{ width: '135px' }} />
                  <col style={{ width: '230px' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th style={cabecalho}>Horário</th>
                    <th style={cabecalho}>Paciente</th>
                    <th style={cabecalho}>Procedimento</th>
                    <th style={cabecalho}>Profissional</th>
                    <th style={cabecalho}>Status</th>
                    <th style={cabecalho}>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map(ag => {
                    const status = statusExibido(ag, { hoje: hojeISO, agoraMin });
                    const ocupado = processandoId === ag.id;
                    const encerrado = ['Cancelado', 'Faltou', 'Remarcado'].includes(ag.status);
                    return (
                      <React.Fragment key={ag.id}>
                        <tr style={{ opacity: encerrado ? 0.65 : 1 }}>
                          <td style={{ ...celula, fontWeight: 'bold' }}>{ag.hora.slice(0, 5)}</td>
                          <td style={celula}>
                            <Link to={`/pacientes?editar=${ag.pacienteId}`} title="Abrir o cadastro do paciente" style={{ color: '#1d4ed8', fontWeight: 'bold' }}>
                              {nomePaciente(ag.pacienteId)}
                            </Link>
                            {ag.observacoes && <div style={{ fontSize: '13px', color: '#6b7280' }}>{ag.observacoes}</div>}
                          </td>
                          <td style={celula}>
                            {nomeProcedimento(ag)}
                            <div style={{ fontSize: '13px', color: '#6b7280' }}>{nomeConvenio(ag)} · {ag.duracaoMin} min</div>
                          </td>
                          <td style={celula}>{nomeProfissional(ag.medicoId)}</td>
                          <td style={celula}>
                            <span data-status={ag.status} style={{ display: 'inline-block', backgroundColor: status.cor, color: 'white', padding: '3px 10px', borderRadius: '12px', fontSize: '14px', fontWeight: 'bold', whiteSpace: 'nowrap' }}>
                              {status.rotulo}
                            </span>
                            {ag.status === 'Remarcado' && remarcadoPara(ag) && <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>{remarcadoPara(ag)}</div>}
                          </td>
                          <td style={celula}>
                            <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                              {podeAtender && ['Agendado', 'Confirmado', 'Aguardando', 'Em atendimento'].includes(ag.status) && (
                                <Link to={`/prontuario/${ag.pacienteId}`} style={{ ...botaoAcao, backgroundColor: '#007bff', borderColor: '#007bff', color: 'white', textDecoration: 'none' }}>
                                  Atender
                                </Link>
                              )}
                              {podeEditarAgenda && (PROXIMOS_STATUS[ag.status] || []).map(s => (
                                <button key={s} onClick={() => mudarStatus(ag, s)} disabled={ocupado} aria-label={`${ACAO_PARA_STATUS[s] || s}: ${nomePaciente(ag.pacienteId)}`}
                                  style={{ ...botaoAcao, cursor: ocupado ? 'not-allowed' : 'pointer', opacity: ocupado ? 0.5 : 1 }}>
                                  {ACAO_PARA_STATUS[s] || s}
                                </button>
                              ))}
                              {podeEditarAgenda && PODE_REMARCAR.includes(ag.status) && (
                                <button onClick={() => setRemarcandoId(remarcandoId === ag.id ? null : ag.id)} disabled={ocupado} aria-expanded={remarcandoId === ag.id}
                                  aria-label={`Remarcar: ${nomePaciente(ag.pacienteId)}`}
                                  style={{ ...botaoAcao, borderColor: '#fcd34d', backgroundColor: '#fffbeb', cursor: 'pointer' }}>
                                  Remarcar
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {remarcandoId === ag.id && (
                          <tr>
                            <td colSpan={6} style={{ ...celula, backgroundColor: '#fefce8' }}>
                              <RemarcarAgendamento ag={ag} nomePaciente={nomePaciente(ag.pacienteId)} profissionais={profissionais} pacientes={pacientes}
                                onCancelar={() => setRemarcandoId(null)}
                                onRemarcado={(novo) => {
                                  setRemarcandoId(null);
                                  toast.success(`Remarcado para ${novo.data.slice(8, 10)}/${novo.data.slice(5, 7)} às ${novo.hora.slice(0, 5)}.`);
                                  carregar();
                                }} />
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
