import { dataLocalISO, formatarMoeda } from '../../utils/formatters';
import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { FUNCOES_CLINICAS, FUNCOES_RECEPCAO } from '../../constants/roles';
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
import { bloqueioNoHorario, bloqueiosDoDia, conflito, diaDaSemana } from '../../utils/horariosAgenda';
import { bloqueiosService, textoHorasBloqueio } from '../../services/bloqueios.service';
import { BloquearHorarios } from './BloquearHorarios';
import { ACAO_PARA_STATUS, ATUALIZAR_AGENDA_MS, PODE_INICIAR, PODE_REMARCAR, PROXIMOS_STATUS, STATUS_CORES, proximosDaRecepcao, rotuloStatus, statusExibido } from './statusAgenda';
import { RemarcarAgendamento } from './RemarcarAgendamento';
import { CadastroRapidoPaciente } from './CadastroRapidoPaciente';
import { AjustarProcedimento, ReceberPagamento, RegistrarAutorizacao, textoRecebido } from './PaineisRecepcao';
import { cobrancasService } from '../../services/cobrancas.service';

export { STATUS_CORES, PROXIMOS_STATUS };

// Campo obrigatório em falta: borda vermelha.
const campoFaltando = { borderColor: '#dc2626', boxShadow: '0 0 0 2px #fecaca' };
const DESCRICAO_FALTA = {
  Paciente: 'escolher o paciente (ou cadastrar um paciente novo)',
  Profissional: 'escolher o profissional',
  Data: 'a data',
  Horário: 'o horário',
};

export function NovoAgendamentoForm({ pacientes, profissionais, dataPadrao, medicoPadrao = '', userId, onCriado, onCancelar }) {
  const [busca, setBusca] = React.useState('');
  const [pacienteId, setPacienteId] = React.useState('');
  // Aberto com um profissional no filtro da Agenda: já vem escolhido.
  const [medicoId, setMedicoId] = React.useState(medicoPadrao);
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
  // Campos obrigatórios que faltaram no último "Agendar".
  const [faltando, setFaltando] = React.useState([]);
  const falta = (campo) => faltando.includes(campo);
  const faltaPaciente = falta('Paciente');
  const campoBusca = React.useRef(null);
  const [cadastrando, setCadastrando] = React.useState(false);

  // Busca no servidor (8 primeiros); o escolhido já fica no cache.
  const { itens: pacientesFiltrados, carregando: buscandoPaciente } = useBuscaPacientes(busca, { limite: 8 });
  const escolherPaciente = (p) => {
    setPacienteId(p.id);
    setBusca('');
    setCadastrando(false);
    setFaltando(f => f.filter(c => c !== 'Paciente'));
    setCobranca(c => ({ ...c, convenioId: p.convenioId || null }));
  };
  // Ao preencher, o campo sai da lista do que falta.
  React.useEffect(() => {
    setFaltando(f => f.filter(c => !(c === 'Profissional' && medicoId) && !(c === 'Data' && data) && !(c === 'Horário' && hora)));
  }, [medicoId, data, hora]);

  const pacienteSelecionado = pacientes.find(p => p.id === pacienteId);

  // Agendamentos do profissional no dia, para avisar de horário em conflito
  // quando a hora é digitada à mão (a grade de vagas já evita isso).
  const [doDia, setDoDia] = React.useState([]);
  const [bloqueiosDia, setBloqueiosDia] = React.useState([]);
  React.useEffect(() => {
    if (!medicoId || !data) { setDoDia([]); setBloqueiosDia([]); return undefined; }
    let ativo = true;
    agendamentosService.listarDoProfissional(medicoId, data, data).then(l => { if (ativo) setDoDia(l); }).catch(() => {});
    bloqueiosService.listar({ profissionalId: medicoId, de: data, ate: data }).then(l => { if (ativo) setBloqueiosDia(l); }).catch(() => {});
    return () => { ativo = false; };
  }, [medicoId, data]);
  const conflitoHorario = conflito(doDia, hora, duracaoMin);
  // Horário bloqueado (migração 71): o banco também recusa.
  const bloqueioHorario = bloqueioNoHorario(bloqueiosDia, data, hora, duracaoMin);

  const salvar = async (e) => {
    e.preventDefault();
    setErro('');
    // Diz exatamente o que faltou; o cursor vai para o paciente, se for ele.
    const faltou = [
      !pacienteId && 'Paciente',
      !medicoId && 'Profissional',
      !data && 'Data',
      !hora && 'Horário',
    ].filter(Boolean);
    setFaltando(faltou);
    if (faltou.length) {
      if (!pacienteId && !cadastrando) campoBusca.current?.focus();
      return;
    }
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

  const rotulo = { fontSize: '15px', fontWeight: 'bold', display: 'block', marginBottom: '3px' };
  return (
    // noValidate: os avisos são os da tela (o do navegador sobre o horário
    // aparecia antes do aviso de paciente não escolhido).
    <form onSubmit={salvar} noValidate aria-label="Novo agendamento">
        {erro && <p style={{ color: '#dc2626', fontSize: '16px', margin: '0 0 8px' }}>{erro}</p>}

        {/* Formulário compacto (3 linhas), para a agenda e o calendário
            continuarem à vista. */}
        <div className="agendamento-linha agendamento-linha-1">
          <div style={{ position: 'relative' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px' }}>
              <label style={rotulo}>Paciente *</label>
              {!pacienteSelecionado && !cadastrando && (
                <button type="button" onClick={() => setCadastrando(true)} style={{ background: 'none', border: 'none', color: '#1d4ed8', fontWeight: 'bold', fontSize: '14px', cursor: 'pointer', padding: 0 }}>
                  + Paciente novo
                </button>
              )}
            </div>
            {pacienteSelecionado ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '40px' }}>
                <strong>{pacienteSelecionado.nome}</strong>{pacienteSelecionado.cpf ? <span style={{ color: '#6b7280' }}>{pacienteSelecionado.cpf}</span> : null}
                <button type="button" onClick={() => { setPacienteId(''); setBusca(''); }} style={{ padding: '2px 8px', cursor: 'pointer' }}>trocar</button>
              </div>
            ) : (
              <>
                {/* Acima do campo: a lista de resultados abre embaixo e o cobriria. */}
                {faltaPaciente && !cadastrando && (
                  <div role="alert" style={{ color: '#b91c1c', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', padding: '6px 10px', marginBottom: '4px', fontSize: '14px', fontWeight: 'bold' }}>
                    ⚠ Escolha o paciente ou digite o nome do paciente{busca.trim() ? ' e clique nele na lista' : ''}. Se ele não tem cadastro, use "+ Paciente novo".
                  </div>
                )}
                <input
                  ref={campoBusca}
                  aria-label="Buscar paciente"
                  aria-invalid={faltaPaciente}
                  value={busca}
                  onChange={e => setBusca(e.target.value)}
                  placeholder="Buscar paciente por nome ou CPF..."
                  style={{ width: '100%', padding: '8px', minHeight: '40px', ...(faltaPaciente ? campoFaltando : {}) }}
                />

                {busca.trim().length >= 2 && !buscandoPaciente && pacientesFiltrados.length === 0 && !cadastrando && (
                  <div style={{ position: 'absolute', zIndex: 5, left: 0, right: 0, backgroundColor: 'white', border: '1px solid #e5e7eb', borderRadius: '4px', marginTop: '2px', padding: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.12)', fontSize: '15px' }}>
                    Nenhum paciente encontrado.{' '}
                    <button type="button" onClick={() => setCadastrando(true)} style={{ color: '#1d4ed8', fontWeight: 'bold', cursor: 'pointer' }}>
                      + Cadastrar "{busca.trim()}" como paciente novo
                    </button>
                  </div>
                )}
                {pacientesFiltrados.length > 0 && !cadastrando && (
                  <div style={{ position: 'absolute', zIndex: 5, left: 0, right: 0, backgroundColor: 'white', border: '1px solid #e5e7eb', borderRadius: '4px', marginTop: '2px', maxHeight: '220px', overflow: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,0.12)' }}>
                    {pacientesFiltrados.map(p => (
                      <div
                        key={p.id}
                        onClick={() => escolherPaciente(p)}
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
          <div>
            <label htmlFor="agendamento-profissional" style={rotulo}>Profissional *</label>
            <select id="agendamento-profissional" value={medicoId} onChange={e => setMedicoId(e.target.value)} aria-invalid={falta('Profissional')} style={{ width: '100%', ...(falta('Profissional') ? campoFaltando : {}) }}>
              <option value="">Escolha o profissional...</option>
              {profissionais.map(p => (
                <option key={p.id} value={p.id}>{p.nome} ({p.funcao})</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="agendamento-duracao" style={rotulo}>Duração</label>
            <select id="agendamento-duracao" value={duracaoMin} onChange={e => setDuracaoMin(e.target.value)} style={{ width: '100%' }}>
              <option value={15}>15 min</option>
              <option value={30}>30 min</option>
              <option value={45}>45 min</option>
              <option value={60}>60 min</option>
            </select>
          </div>
        </div>
        {cadastrando && (
          <CadastroRapidoPaciente nomeInicial={/^[\d.\-/\s]+$/.test(busca) ? '' : busca.trim()} convenios={convenios}
            onCancelar={() => setCadastrando(false)}
            onCadastrado={(novo) => escolherPaciente(novo)} />
        )}
        {!medicoId && <div style={{ fontSize: '14px', color: '#6b7280', margin: '-4px 0 8px' }}>Escolha o profissional para ver os horários livres na agenda dele.</div>}

        {medicoId && (
          <VagasProfissional medicoId={medicoId} nomeProfissional={profissionais.find(p => p.id === medicoId)?.nome || 'profissional'}
            data={data} duracao={Number(duracaoMin)} hora={hora} pacientes={pacientes}
            onEscolherData={setData} onEscolherHora={setHora} />
        )}

        {/* Data e horário vêm da agenda acima; digitar serve para encaixe. */}
        <div className="agendamento-linha agendamento-linha-2">
          <div>
            <label htmlFor="agendamento-data" style={rotulo}>Data *</label>
            <input id="agendamento-data" type="date" required value={data} onChange={e => setData(e.target.value)} aria-invalid={falta('Data')} style={{ width: '100%', padding: '8px', ...(falta('Data') ? campoFaltando : {}) }} />
          </div>
          <div>
            <label htmlFor="agendamento-hora" style={rotulo}>Horário *</label>
            <input id="agendamento-hora" type="time" required value={hora} onChange={e => setHora(e.target.value)} aria-invalid={falta('Horário')} style={{ width: '100%', padding: '8px', ...(falta('Horário') ? campoFaltando : {}) }} />
          </div>
          <SeletorProcedimento compacto convenios={convenios} convenioId={cobranca.convenioId} procedimentoId={cobranca.procedimentoId} onChange={setCobranca} />
        </div>
        {bloqueioHorario && (
          <p role="alert" style={{ color: '#991b1b', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', padding: '6px 10px', margin: '0 0 8px' }}>
            🚫 Este horário está bloqueado na agenda do profissional ({bloqueioHorario.motivo}). Escolha outro horário livre.
          </p>
        )}
        {conflitoHorario && (
          <p role="alert" style={{ color: '#92400e', backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '6px', padding: '6px 10px', margin: '0 0 8px' }}>
            ⚠ Este horário coincide com outro agendamento do profissional ({conflitoHorario.hora.slice(0, 5)}). Escolha um horário livre na agenda acima, ou confirme se é um encaixe.
          </p>
        )}

        {faltando.length > 0 && (
          <div role="alert" aria-label="O que falta para agendar" style={{ color: '#b91c1c', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', padding: '8px 12px', margin: '0 0 10px', fontSize: '15px' }}>
            <strong>⚠ Para agendar, falta:</strong> {faltando.map(c => DESCRICAO_FALTA[c]).join(' · ')}.
          </div>
        )}
        <div className="agendamento-linha agendamento-linha-3">
          <div>
            <label htmlFor="agendamento-obs" style={rotulo}>Observações</label>
            <input id="agendamento-obs" value={observacoes} onChange={e => setObservacoes(e.target.value)} style={{ width: '100%', padding: '8px' }} />
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-end' }}>
            <button type="submit" disabled={salvando || cadastrando} title={cadastrando ? 'Termine ou cancele o cadastro do paciente novo' : undefined} style={{ padding: '9px 20px', backgroundColor: salvando ? '#9ca3af' : '#28a745', color: 'white', border: 'none', borderRadius: '4px', cursor: salvando ? 'not-allowed' : 'pointer', fontWeight: 'bold' }}>
              {salvando ? 'Salvando...' : '✓ Agendar'}
            </button>
            <button type="button" onClick={onCancelar} style={{ padding: '9px 20px', backgroundColor: '#f3f4f6', color: '#374151', border: '1px solid #d1d5db', borderRadius: '4px', cursor: 'pointer' }}>
              Cancelar
            </button>
          </div>
        </div>
    </form>
  );
}

const agoraEmMinutos = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
// Lista do dia em letra menor: cabe mais na tela sem embaralhar as colunas.
const celula = { padding: '7px 10px', verticalAlign: 'top', borderBottom: '1px solid #eee', overflowWrap: 'anywhere' };
const cabecalho = { ...celula, whiteSpace: 'nowrap', textAlign: 'left', fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.03em', color: '#4b5563', backgroundColor: '#f8fafc', borderBottom: '1px solid #e5e7eb' };
const botaoAcao = { padding: '3px 8px', fontSize: '12.5px', backgroundColor: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px' };
const etiquetaStatus = { display: 'inline-block', color: 'white', padding: '2px 9px', borderRadius: '10px', fontSize: '12px', fontWeight: 'bold', whiteSpace: 'nowrap' };
const textoMenor = { fontSize: '12px', color: '#6b7280' };
// Os dois quadros da página: "Novo agendamento" e "Agenda vigente".
const quadro = (cor) => ({ backgroundColor: 'white', borderRadius: '8px', boxShadow: '0 1px 4px rgba(0,0,0,0.08)', borderTop: `4px solid ${cor}`, padding: '14px 16px', marginBottom: '18px' });
const tituloQuadro = { margin: 0, fontSize: '18px' };

export function AgendaPage({ pacientes }) {
  const toast = useToast();
  const navigate = useNavigate();
  const { user, funcao, temAcessoClinico } = useAuth();
  // Profissional de saúde inicia e continua atendimentos; a Recepção (e o
  // Administrador) confirma, registra a chegada, cancela, falta e remarca
  // (migração 60). Financeiro só lê a agenda (migração 30).
  const atende = temAcessoClinico;
  // E só o paciente agendado para ele (ou sem profissional): um médico não
  // atende o paciente de outro (migração 61).
  const atendeEste = (ag) => atende && (!ag.medicoId || ag.medicoId === user?.id);
  const fazRecepcao = FUNCOES_RECEPCAO.includes(funcao);
  // A agenda de todos os profissionais é da Recepção e da Administração
  // (e do Financeiro, só leitura); o profissional vê só a dele.
  const veTodos = fazRecepcao || funcao === 'Financeiro';
  const [filtroEscolhido, setFiltroProfissional] = React.useState('');
  const filtroProfissional = veTodos ? filtroEscolhido : user?.id || '';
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
  // Painel aberto embaixo da linha: { id, tipo: 'remarcar' | 'ajustar' | 'receber' | 'autorizacao' }.
  const [painel, setPainel] = React.useState(null);
  const alternarPainel = (ag, tipo) => setPainel(p => (p?.id === ag.id && p.tipo === tipo ? null : { id: ag.id, tipo }));
  // O que já foi recebido em cada agendamento do dia (migração 54).
  const [pagamentos, setPagamentos] = React.useState({});
  const [erroPagamentos, setErroPagamentos] = React.useState(false);
  // "Atrasado" depende da hora: o relógio anda junto com a atualização automática.
  const [agoraMin, setAgoraMin] = React.useState(agoraEmMinutos);
  // Calendário do mês: agendamentos ativos das 6 semanas visíveis.
  const { mes, setMes, de: inicioGrade, ate: fimGrade } = useMesDoCalendario(dataSelecionada);
  const [doMes, setDoMes] = React.useState([]);
  // Bloqueios da agenda nas 6 semanas visíveis, de todos (migração 71).
  const [bloqueios, setBloqueios] = React.useState([]);
  const [bloqueando, setBloqueando] = React.useState(false);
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
    if (fazRecepcao) {
      cobrancasService.pagamentosDoDia(dia)
        .then(lista => { if (diaAtual.current === dia) { setPagamentos(Object.fromEntries(lista.map(p => [p.agendamentoId, p]))); setErroPagamentos(false); } })
        .catch(() => { if (!silencioso) { setPagamentos({}); setErroPagamentos(true); } });
    }
  }, [dataSelecionada, fazRecepcao]);

  const carregarMes = React.useCallback(() => {
    agendamentosService.listarPeriodo(inicioGrade, fimGrade).then(setDoMes).catch(() => {});
    bloqueiosService.listar({ de: inicioGrade, ate: fimGrade }).then(setBloqueios).catch(() => {});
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
  useAtualizacaoAutomatica(React.useCallback(() => carregar({ silencioso: true }), [carregar]), { intervaloMs: ATUALIZAR_AGENDA_MS });

  React.useEffect(() => {
    usuariosService.listar().then(setUsuarios).catch(() => toast.error('Não foi possível carregar os profissionais. Recarregue a página para tentar novamente.'));
  }, [toast]);

  const profissionais = usuarios.filter(u => u.ativo && FUNCOES_CLINICAS.includes(u.funcao));

  const buscandoNomes = usePacientesPorIds(React.useMemo(() => agendamentos.map(a => a.pacienteId), [agendamentos]));
  const nomePaciente = (id) => pacientes.find(p => p.id === id)?.nome || (buscandoNomes ? '…' : '(paciente não encontrado)');
  const nomeProfissional = (id) => usuarios.find(u => u.id === id)?.nome || '—';

  const tratarErroStatus = (err) => {
    if (err.code === 'P4090') {
      toast.warning(err.message);
      carregar();
    } else {
      toast.error('Erro ao atualizar status: ' + err.message);
    }
  };

  const mudarStatus = async (ag, novoStatus) => {
    // Chegada de paciente de convênio: lembrar de conferir a carteirinha.
    const cart = novoStatus === 'Aguardando' ? situacaoCarteirinha(ag) : null;
    if (cart?.alerta) toast.warning(`${nomePaciente(ag.pacienteId)}: ${cart.texto.toLowerCase()}. Confira o cartão do convênio e atualize o cadastro (clique no nome).`);
    setProcessandoId(ag.id);
    try {
      const atualizado = await comTimeout(agendamentosService.atualizarStatus(ag.id, novoStatus, ag.versao));
      setAgendamentos(prev => prev.map(a => a.id === ag.id ? atualizado : a));
    } catch (err) {
      tratarErroStatus(err);
    } finally {
      setProcessandoId(null);
    }
  };

  const abrirProntuario = (ag) => navigate(`/prontuario/${ag.pacienteId}`);

  // Particular: sem convênio, ou o convênio "Particular". Convênio quem
  // paga é a operadora — a Recepção não recebe.
  const ehParticular = (ag) => !ag.convenioId || !!convenios.find(c => c.id === ag.convenioId)?.particular;
  const valorTabela = (ag) => catalogo.find(p => p.id === ag.procedimentoId)?.valor ?? null;
  // Recebe depois que o paciente chegou (antes, ele nem está na clínica).
  const podeReceber = (ag) => fazRecepcao && ehParticular(ag) && ['Aguardando', 'Em atendimento', 'Realizado'].includes(ag.status)
    && pagamentos[ag.id]?.status !== 'Pago';
  // Carteirinha do convênio (migração 64): a Recepção confere na chegada.
  // Devolve o aviso (ou null) para agendamento de convênio de operadora.
  const situacaoCarteirinha = (ag) => {
    if (ehParticular(ag)) return null;
    const p = pacientes.find(x => x.id === ag.pacienteId);
    if (!p) return null;
    if (p.convenioId && p.convenioId !== ag.convenioId) return { alerta: true, texto: 'Cadastro do paciente é de outro convênio' };
    if (!p.carteirinhaNumero) return { alerta: true, texto: 'Sem nº da carteirinha' };
    if (p.carteirinhaValidade && p.carteirinhaValidade < ag.data) {
      return { alerta: true, texto: `Carteirinha vencida em ${p.carteirinhaValidade.split('-').reverse().join('/')}` };
    }
    return { alerta: false, texto: `${p.carteirinhaNumero}${p.carteirinhaValidade ? ` · válida até ${p.carteirinhaValidade.slice(5, 7)}/${p.carteirinhaValidade.slice(0, 4)}` : ''}` };
  };
  // Autorização prévia (migração 65): procedimento que exige senha, em
  // convênio de operadora, ou que já tem senha registrada.
  const precisaAutorizacao = (ag) => !ehParticular(ag)
    && (!!catalogo.find(p => p.id === ag.procedimentoId)?.exigeAutorizacao || !!ag.senhaAutorizacao);
  const situacaoAutorizacao = (ag) => {
    if (!precisaAutorizacao(ag)) return null;
    if (!ag.senhaAutorizacao) return { alerta: true, texto: 'Falta a senha de autorização' };
    if (ag.autorizacaoValidade && ag.autorizacaoValidade < ag.data) return { alerta: true, texto: `Senha ${ag.senhaAutorizacao} vencida` };
    return { alerta: false, texto: `Senha ${ag.senhaAutorizacao}${ag.autorizacaoValidade ? ` · válida até ${ag.autorizacaoValidade.split('-').reverse().join('/')}` : ''}` };
  };
  const podeAjustar = (ag) => fazRecepcao && ['Agendado', 'Confirmado', 'Aguardando', 'Em atendimento'].includes(ag.status);

  // Iniciar atendimento: Em atendimento (passando por Aguardando se a
  // chegada não foi registrada) e abre o prontuário. Ao assinar, o
  // prontuário volta para a Agenda.
  const iniciarAtendimento = async (ag) => {
    setProcessandoId(ag.id);
    try {
      let atual = ag;
      if (atual.status !== 'Aguardando') atual = await comTimeout(agendamentosService.atualizarStatus(atual.id, 'Aguardando', atual.versao));
      await comTimeout(agendamentosService.atualizarStatus(atual.id, 'Em atendimento', atual.versao));
      abrirProntuario(ag);
    } catch (err) {
      tratarErroStatus(err);
      setProcessandoId(null);
    }
  };

  const doFiltro = (a) => !filtroProfissional || a.medicoId === filtroProfissional;
  const visiveis = agendamentos.filter(doFiltro);
  const emAberto = visiveis.filter(a => a.status !== 'Realizado');
  const atendidos = visiveis.filter(a => a.status === 'Realizado');
  const souEuNoFiltro = filtroProfissional && filtroProfissional === user?.id;
  const bloqueiosVisiveis = bloqueios.filter(b => !filtroProfissional || b.profissionalId === filtroProfissional);
  const bloqueiosDoDiaEscolhido = bloqueiosVisiveis.filter(b => b.dataInicio <= dataSelecionada && dataSelecionada <= b.dataFim);
  // Paciente ainda marcado dentro de um bloqueio: precisa ser remarcado.
  const emHorarioBloqueado = (ag) => ['Agendado', 'Confirmado', 'Aguardando'].includes(ag.status)
    && bloqueioNoHorario(bloqueios.filter(b => b.profissionalId === ag.medicoId), ag.data, ag.hora, ag.duracaoMin);
  const desbloquear = async (b) => {
    if (!window.confirm(`Desbloquear ${textoHorasBloqueio(b)} de ${nomeProfissional(b.profissionalId)} (${b.motivo})?`)) return;
    try {
      await comTimeout(bloqueiosService.excluir(b.id));
      toast.success('Horário desbloqueado.');
      carregarMes();
    } catch (err) {
      toast.error('Não foi possível desbloquear: ' + err.message);
    }
  };
  const situacaoDia = (dia) => {
    const n = doMes.filter(a => a.data === dia && doFiltro(a)).length;
    if (n) {
      // Célula estreita: "3 pac."; o nome do botão diz "3 pacientes".
      return { texto: `${n} pac.`, descricao: `${n} paciente${n === 1 ? '' : 's'}`, tom: 'marcado' };
    }
    const diaBloqueado = filtroProfissional && bloqueiosDoDia(bloqueiosVisiveis, dia).find(b => b.diaInteiro);
    if (diaBloqueado) return { texto: 'bloq.', descricao: `bloqueado: ${diaBloqueado.motivo}`, tom: 'lotado' };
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

  const celulaPaciente = (ag) => (
    <td style={celula}>
      <Link to={`/pacientes?editar=${ag.pacienteId}`} title="Abrir o cadastro do paciente" style={{ color: '#1d4ed8', fontWeight: 'bold' }}>
        {nomePaciente(ag.pacienteId)}
      </Link>
      {fazRecepcao && (() => {
        const telefone = pacientes.find(p => p.id === ag.pacienteId)?.telefone;
        return telefone
          ? <div style={{ fontSize: '12px' }}><a href={`tel:${telefone.replace(/\D/g, '')}`} style={{ color: '#0369a1', textDecoration: 'none' }}>📞 {telefone}</a></div>
          : null;
      })()}
      {fazRecepcao && (() => {
        const cart = situacaoCarteirinha(ag);
        if (!cart) return null;
        return cart.alerta
          ? <div style={{ fontSize: '12px', color: '#b45309', fontWeight: 'bold' }}>⚠ {cart.texto}</div>
          : <div style={textoMenor}>💳 {cart.texto}</div>;
      })()}
      {ag.observacoes && <div style={textoMenor}>{ag.observacoes}</div>}
    </td>
  );
  const celulaProcedimento = (ag) => (
    <td style={celula}>
      {nomeProcedimento(ag)}
      <div style={textoMenor}>{nomeConvenio(ag)} · {ag.duracaoMin} min</div>
      {fazRecepcao && (() => {
        const aut = situacaoAutorizacao(ag);
        if (!aut) return null;
        return aut.alerta
          ? <div style={{ fontSize: '12px', color: '#b45309', fontWeight: 'bold' }}>⚠ {aut.texto}</div>
          : <div style={textoMenor}>🔒 {aut.texto}</div>;
      })()}
      {fazRecepcao && pagamentos[ag.id]?.status === 'Pago' && <div style={{ fontSize: '12px', color: '#065f46', fontWeight: 'bold' }}>{textoRecebido(pagamentos[ag.id])}</div>}
    </td>
  );
  // Botões da Recepção para ajustar o procedimento e receber.
  const botoesDoBalcao = (ag, ocupado) => (
    <>
      {podeAjustar(ag) && (
        <button onClick={() => alternarPainel(ag, 'ajustar')} disabled={ocupado} aria-expanded={painel?.id === ag.id && painel.tipo === 'ajustar'}
          aria-label={`Ajustar procedimento: ${nomePaciente(ag.pacienteId)}`} style={{ ...botaoAcao, cursor: 'pointer' }}>
          Ajustar procedimento
        </button>
      )}
      {fazRecepcao && precisaAutorizacao(ag) && ['Agendado', 'Confirmado', 'Aguardando', 'Em atendimento'].includes(ag.status) && (
        <button onClick={() => alternarPainel(ag, 'autorizacao')} disabled={ocupado} aria-expanded={painel?.id === ag.id && painel.tipo === 'autorizacao'}
          aria-label={`Autorização: ${nomePaciente(ag.pacienteId)}`}
          style={{ ...botaoAcao, backgroundColor: '#fffbeb', borderColor: '#fcd34d', color: '#92400e', fontWeight: 'bold', cursor: 'pointer' }}>
          🔒 Autorização
        </button>
      )}
      {podeReceber(ag) && (
        <button onClick={() => alternarPainel(ag, 'receber')} disabled={ocupado || erroPagamentos} aria-expanded={painel?.id === ag.id && painel.tipo === 'receber'}
          aria-label={`Receber: ${nomePaciente(ag.pacienteId)}`} title={erroPagamentos ? 'Não foi possível ver o que já foi recebido — recarregue a página' : undefined}
          style={{ ...botaoAcao, backgroundColor: '#ecfdf5', borderColor: '#6ee7b7', color: '#065f46', fontWeight: 'bold', cursor: 'pointer' }}>
          💵 Receber
        </button>
      )}
    </>
  );
  // Linha extra com o painel aberto (remarcar, ajustar ou receber).
  const linhaDoPainel = (ag, colunas) => {
    if (painel?.id !== ag.id) return null;
    const nome = nomePaciente(ag.pacienteId);
    const fundo = { remarcar: '#fefce8', ajustar: '#f8fafc', receber: '#f0fdf4', autorizacao: '#fffbeb' }[painel.tipo];
    return (
      <tr>
        <td colSpan={colunas} style={{ ...celula, backgroundColor: fundo }}>
          {painel.tipo === 'remarcar' && (
            <RemarcarAgendamento ag={ag} nomePaciente={nome} profissionais={profissionais} pacientes={pacientes}
              onCancelar={() => setPainel(null)}
              onRemarcado={(novo) => {
                setPainel(null);
                toast.success(`Remarcado para ${novo.data.slice(8, 10)}/${novo.data.slice(5, 7)} às ${novo.hora.slice(0, 5)}.`);
                carregar();
              }} />
          )}
          {painel.tipo === 'ajustar' && (
            <AjustarProcedimento ag={ag} nomePaciente={nome} convenios={convenios}
              onFechar={() => setPainel(null)}
              onSalvo={(atualizado) => { setAgendamentos(prev => prev.map(a => a.id === ag.id ? atualizado : a)); setPainel(null); }}
              onConflito={(err) => { toast.warning(err.message); setPainel(null); carregar(); }}
              onErro={(err) => toast.error('Erro ao ajustar o procedimento: ' + err.message)} />
          )}
          {painel.tipo === 'autorizacao' && (
            <RegistrarAutorizacao ag={ag} nomePaciente={nome}
              onFechar={() => setPainel(null)}
              onSalvo={(atualizado) => { setAgendamentos(prev => prev.map(a => a.id === ag.id ? atualizado : a)); setPainel(null); toast.success('Autorização registrada.'); }}
              onConflito={(err) => { toast.warning(err.message); setPainel(null); carregar(); }}
              onErro={(err) => toast.error('Erro ao salvar a autorização: ' + err.message)} />
          )}
          {painel.tipo === 'receber' && (
            <ReceberPagamento ag={ag} nomePaciente={nome} valor={valorTabela(ag)}
              onFechar={() => setPainel(null)}
              onAjustar={() => setPainel({ id: ag.id, tipo: 'ajustar' })}
              onRecebido={(r) => {
                setPagamentos(prev => ({ ...prev, [ag.id]: { agendamentoId: ag.id, cobrancaId: r.cobrancaId, status: 'Pago', valor: r.valor, desconto: r.desconto, formaPagamento: r.formaPagamento, pagamentoDetalhe: r.pagamentoDetalhe } }));
                setPainel(null);
                toast.success(`Recebido ${formatarMoeda(r.valorPago)} (${r.pagamentoDetalhe || r.formaPagamento}).`);
              }}
              onErro={(err) => toast.error('Não foi possível registrar o pagamento: ' + err.message)} />
          )}
        </td>
      </tr>
    );
  };

  return (
    <div>
      <Header />
      <Link to="/pacientes">← Voltar</Link>

      <h2 style={{ margin: '16px 0 12px' }}>{veTodos ? 'Agenda' : 'Minha agenda'}</h2>

      {/* Quadro 1: marcar um paciente. */}
      {podeEditarAgenda && (
        <section aria-label="Quadro novo agendamento" style={quadro('#16a34a')}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: mostrarForm ? '12px' : 0 }}>
            <h3 style={tituloQuadro}>➕ Novo agendamento</h3>
            {!mostrarForm && (
              <>
                <span style={{ color: '#6b7280', fontSize: '14px' }}>Escolha paciente, profissional e um horário livre na agenda dele.</span>
                <button onClick={() => setMostrarForm(true)} style={{ marginLeft: 'auto', padding: '8px 16px', backgroundColor: '#28a745', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>
                  + Novo agendamento
                </button>
              </>
            )}
          </div>
          {mostrarForm && (
            <NovoAgendamentoForm
              pacientes={pacientes}
              profissionais={profissionais}
              dataPadrao={dataSelecionada}
              medicoPadrao={filtroProfissional}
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
        </section>
      )}

      {/* Quadro 2: a agenda do dia, por profissional. */}
      <section aria-label="Quadro agenda vigente" style={quadro('#0369a1')}>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: '10px', marginBottom: '14px', flexWrap: 'wrap' }}>
        <h3 style={{ ...tituloQuadro, alignSelf: 'center', marginRight: '6px' }}>📅 {veTodos ? 'Agenda vigente' : 'Meus pacientes'}</h3>
        {veTodos && (
          <div>
            <label htmlFor="agenda-filtro-profissional" style={{ display: 'block', fontWeight: 'bold', fontSize: '13px', marginBottom: '3px' }}>Profissional</label>
            <select id="agenda-filtro-profissional" value={filtroProfissional} onChange={e => setFiltroProfissional(e.target.value)} style={{ fontSize: '16px', minWidth: '280px' }}>
              <option value="">Todos os profissionais</option>
              {profissionais.map(p => <option key={p.id} value={p.id}>{p.nome}{p.id === user?.id ? ' (eu)' : ''}</option>)}
            </select>
          </div>
        )}
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginLeft: 'auto' }}>
          <button onClick={() => mudarDia(-1)} style={{ padding: '7px 11px', cursor: 'pointer' }}>← Dia anterior</button>
          <input type="date" aria-label="Dia da agenda" value={dataSelecionada} onChange={e => setDataSelecionada(e.target.value)} style={{ padding: '7px' }} />
          <button onClick={() => mudarDia(1)} style={{ padding: '7px 11px', cursor: 'pointer' }}>Dia seguinte →</button>
          <button onClick={() => setDataSelecionada(hojeISO)} style={{ padding: '7px 11px', cursor: 'pointer' }}>Hoje</button>
          {fazRecepcao && !bloqueando && (
            <button onClick={() => setBloqueando(true)} style={{ padding: '7px 11px', cursor: 'pointer', backgroundColor: '#fef2f2', border: '1px solid #fca5a5', color: '#991b1b', fontWeight: 'bold', borderRadius: '4px' }}>
              🚫 Bloquear horários
            </button>
          )}
        </div>
      </div>

      {bloqueando && (
        <BloquearHorarios profissionais={profissionais} profissionalPadrao={filtroProfissional} dataPadrao={dataSelecionada}
          pacientes={pacientes} userId={user?.id}
          onCancelar={() => setBloqueando(false)}
          onBloqueado={(b, afetados) => {
            setBloqueando(false);
            carregarMes();
            if (afetados) toast.warning(`Horário bloqueado. ${afetados} paciente${afetados === 1 ? ' continua marcado' : 's continuam marcados'} nesse período: remarque.`);
            else toast.success(`Agenda de ${nomeProfissional(b.profissionalId)} bloqueada: ${textoHorasBloqueio(b)}.`);
          }} />
      )}

      {erro && <p style={{ color: '#dc2626' }}>{erro}</p>}

      <div className="agenda-vagas">
        <div role="region" aria-label="Calendário da agenda" style={{ backgroundColor: 'white', borderRadius: '8px', border: '1px solid #e5e7eb', padding: '12px' }}>
          <CalendarioMes mes={mes} onMudarMes={setMes} data={dataSelecionada} onEscolher={setDataSelecionada} situacao={situacaoDia}
            legenda={[{ cor: '#1d4ed8', texto: 'com pacientes' }, ...(filtroProfissional && bloqueiosVisiveis.length ? [{ cor: '#dc2626', texto: 'bloqueado' }] : []), ...(horariosDoFiltro.length ? [{ cor: '#d1d5db', texto: 'não atende' }] : [])]} />
        </div>

        <div style={{ minWidth: 0 }}>
          <div style={{ backgroundColor: 'white', borderRadius: '8px', border: '1px solid #e5e7eb', overflow: 'hidden' }}>
            <div style={{ padding: '12px 16px', borderBottom: '1px solid #e5e7eb' }}>
              <strong>{rotuloLongo(dataSelecionada)}</strong>
              <span style={{ marginLeft: '8px', color: '#6b7280', fontSize: '13px' }}>
                {carregando ? '' : `${emAberto.length} a atender${souEuNoFiltro ? ' na sua agenda' : (filtroProfissional ? ` de ${nomeProfissional(filtroProfissional)}` : '')}`}
              </span>
            </div>
            {bloqueiosDoDiaEscolhido.length > 0 && (
              <div aria-label="Bloqueios do dia" style={{ padding: '8px 16px', borderBottom: '1px solid #fecaca', backgroundColor: '#fef2f2' }}>
                {bloqueiosDoDiaEscolhido.map(b => (
                  <div key={b.id} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', fontSize: '13.5px', color: '#991b1b', padding: '2px 0' }}>
                    <span>🚫 <strong>Bloqueado {textoHorasBloqueio(b)}</strong>{!filtroProfissional || veTodos ? ` · ${nomeProfissional(b.profissionalId)}` : ''} · {b.motivo}
                      {b.dataInicio !== b.dataFim && ` (de ${b.dataInicio.split('-').reverse().join('/')} a ${b.dataFim.split('-').reverse().join('/')})`}</span>
                    {fazRecepcao && (
                      <button type="button" onClick={() => desbloquear(b)} aria-label={`Desbloquear ${textoHorasBloqueio(b)} de ${nomeProfissional(b.profissionalId)}`}
                        style={{ ...botaoAcao, cursor: 'pointer', color: '#991b1b' }}>
                        Desbloquear
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {carregando ? (
              <p style={{ padding: '20px', color: '#666' }}>Carregando...</p>
            ) : emAberto.length === 0 ? (
              <p style={{ padding: '20px', color: '#666' }}>{atendidos.length ? 'Nenhum paciente a atender neste dia.' : 'Nenhum agendamento para este dia.'}</p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                {/* Colunas de largura fixa: um procedimento de nome longo quebra
                    linha na própria coluna e o status fica sempre no lugar. */}
                <table aria-label="Agendamentos do dia" style={{ width: '100%', minWidth: '860px', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: '13.5px' }}>
                  <colgroup>
                    <col style={{ width: '78px' }} />
                    <col />
                    <col />
                    <col style={{ width: '17%' }} />
                    <col style={{ width: '112px' }} />
                    <col style={{ width: fazRecepcao ? '240px' : '200px' }} />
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
                    {emAberto.map(ag => {
                      const status = statusExibido(ag, { hoje: hojeISO, agoraMin });
                      const ocupado = processandoId === ag.id;
                      const encerrado = ['Cancelado', 'Faltou', 'Remarcado'].includes(ag.status);
                      return (
                        <React.Fragment key={ag.id}>
                          <tr style={{ opacity: encerrado ? 0.65 : 1 }}>
                            <td style={{ ...celula, fontWeight: 'bold' }}>{ag.hora.slice(0, 5)}</td>
                            {celulaPaciente(ag)}
                            {celulaProcedimento(ag)}
                            <td style={celula}>{nomeProfissional(ag.medicoId)}</td>
                            <td style={celula}>
                              <span data-status={ag.status} style={{ ...etiquetaStatus, backgroundColor: status.cor }}>
                                {status.rotulo}
                              </span>
                              {ag.status === 'Remarcado' && remarcadoPara(ag) && <div style={{ ...textoMenor, marginTop: '2px' }}>{remarcadoPara(ag)}</div>}
                              {emHorarioBloqueado(ag) && <div style={{ fontSize: '12px', color: '#b91c1c', fontWeight: 'bold', marginTop: '2px' }}>🚫 horário bloqueado — remarcar</div>}
                            </td>
                            <td style={celula}>
                              <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                                {atendeEste(ag) && PODE_INICIAR.includes(ag.status) && (
                                  <button onClick={() => iniciarAtendimento(ag)} disabled={ocupado} aria-label={`Iniciar atendimento: ${nomePaciente(ag.pacienteId)}`}
                                    style={{ ...botaoAcao, backgroundColor: '#007bff', borderColor: '#007bff', color: 'white', fontWeight: 'bold', cursor: ocupado ? 'wait' : 'pointer' }}>
                                    Iniciar atendimento
                                  </button>
                                )}
                                {atendeEste(ag) && ag.status === 'Em atendimento' && (
                                  <button onClick={() => abrirProntuario(ag)} aria-label={`Continuar atendimento: ${nomePaciente(ag.pacienteId)}`}
                                    style={{ ...botaoAcao, backgroundColor: '#7c3aed', borderColor: '#7c3aed', color: 'white', fontWeight: 'bold', cursor: 'pointer' }}>
                                    Continuar atendimento
                                  </button>
                                )}
                                {fazRecepcao && proximosDaRecepcao(ag.status).map(s => (
                                  <button key={s} onClick={() => mudarStatus(ag, s)} disabled={ocupado} aria-label={`${ACAO_PARA_STATUS[s] || s}: ${nomePaciente(ag.pacienteId)}`}
                                    style={{ ...botaoAcao, cursor: ocupado ? 'not-allowed' : 'pointer', opacity: ocupado ? 0.5 : 1 }}>
                                    {ACAO_PARA_STATUS[s] || s}
                                  </button>
                                ))}
                                {fazRecepcao && PODE_REMARCAR.includes(ag.status) && (
                                  <button onClick={() => alternarPainel(ag, 'remarcar')} disabled={ocupado} aria-expanded={painel?.id === ag.id && painel.tipo === 'remarcar'}
                                    aria-label={`Remarcar: ${nomePaciente(ag.pacienteId)}`}
                                    style={{ ...botaoAcao, borderColor: '#fcd34d', backgroundColor: '#fffbeb', cursor: 'pointer' }}>
                                    Remarcar
                                  </button>
                                )}
                                {botoesDoBalcao(ag, ocupado)}
                              </div>
                            </td>
                          </tr>
                          {linhaDoPainel(ag, 6)}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Atendidos do dia, à parte: o profissional reabre o prontuário daqui. */}
          {!carregando && atendidos.length > 0 && (
            <div style={{ backgroundColor: 'white', borderRadius: '8px', border: '1px solid #e5e7eb', overflow: 'hidden', marginTop: '16px' }}>
              <div style={{ padding: '12px 16px', borderBottom: '1px solid #e5e7eb', backgroundColor: '#f0fdf4' }}>
                <strong style={{ color: '#166534' }}>✓ Atendidos</strong>
                <span style={{ marginLeft: '8px', color: '#6b7280', fontSize: '13px' }}>{atendidos.length} paciente{atendidos.length === 1 ? '' : 's'}</span>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table aria-label="Pacientes atendidos" style={{ width: '100%', minWidth: '720px', borderCollapse: 'collapse', tableLayout: 'fixed', fontSize: '13.5px' }}>
                  <colgroup>
                    <col style={{ width: '78px' }} />
                    <col />
                    <col />
                    <col style={{ width: '17%' }} />
                    <col style={{ width: '112px' }} />
                    <col style={{ width: atende || fazRecepcao ? '200px' : '0' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th style={cabecalho}>Horário</th>
                      <th style={cabecalho}>Paciente</th>
                      <th style={cabecalho}>Procedimento</th>
                      <th style={cabecalho}>Profissional</th>
                      <th style={cabecalho}>Status</th>
                      <th style={cabecalho}>{atende || fazRecepcao ? 'Ações' : ''}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {atendidos.map(ag => (
                      <React.Fragment key={ag.id}>
                      <tr>
                        <td style={{ ...celula, fontWeight: 'bold' }}>{ag.hora.slice(0, 5)}</td>
                        {celulaPaciente(ag)}
                        {celulaProcedimento(ag)}
                        <td style={celula}>{nomeProfissional(ag.medicoId)}</td>
                        <td style={celula}>
                          <span data-status={ag.status} style={{ ...etiquetaStatus, backgroundColor: STATUS_CORES.Realizado }}>
                            {rotuloStatus(ag.status)}
                          </span>
                        </td>
                        <td style={celula}>
                          <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                          {atendeEste(ag) && (
                            <Link to={`/prontuario/${ag.pacienteId}`} aria-label={`Abrir prontuário: ${nomePaciente(ag.pacienteId)}`}
                              style={{ ...botaoAcao, display: 'inline-block', color: '#1d4ed8', textDecoration: 'none' }}>
                              Abrir prontuário
                            </Link>
                          )}
                          {botoesDoBalcao(ag, processandoId === ag.id)}
                          </div>
                        </td>
                      </tr>
                      {linhaDoPainel(ag, 6)}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
      </section>
    </div>
  );
}
