import React from 'react';
import { Link } from 'react-router-dom';
import { Header } from '../../components/common/Layout';
import { useToast } from '../../components/common/Toast';
import { guiasService } from '../../services/guias.service';
import { conveniosService } from '../../services/convenios.service';
import { comTimeout } from '../../utils/comTimeout';
import { dataLocalISO, formatarMoeda } from '../../utils/formatters';

// Faturamento TISS, etapa 2: as guias de convênio do período e o que falta
// em cada uma para entrar num lote (etapa 3).

// Onde se corrige cada pendência.
const ONDE_CORRIGIR = {
  'Nº da carteirinha do paciente': 'paciente',
  'Carteirinha vencida na data do atendimento': 'paciente',
  'Código do procedimento (TUSS)': 'convenios',
  'Valor do procedimento na tabela do convênio': 'convenios',
  'Registro ANS do convênio': 'convenios',
  'Código da clínica no convênio': 'convenios',
  'Versão TISS do convênio': 'convenios',
  'Senha de autorização': 'autorizacao',
  'Senha de autorização vencida': 'autorizacao',
  'Conselho e UF do profissional': 'administracao',
  'CBO do profissional': 'administracao',
  'CNES da clínica': 'administracao',
};

const dataBr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const primeiroDoMes = () => dataLocalISO().slice(0, 8) + '01';
const th = { padding: '6px 8px', textAlign: 'left', borderBottom: '2px solid #d1d5db', fontSize: '12.5px', whiteSpace: 'nowrap' };
const td = { padding: '6px 8px', borderBottom: '1px solid #f3f4f6', verticalAlign: 'top' };
const cartao = { backgroundColor: 'white', padding: '16px 20px', borderRadius: '8px', boxShadow: '0 1px 4px rgba(0,0,0,0.08)', marginBottom: '16px' };
const botaoClaro = { padding: '3px 8px', fontSize: '12.5px', backgroundColor: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px', cursor: 'pointer' };

export function GuiasPage() {
  const toast = useToast();
  const [de, setDe] = React.useState(primeiroDoMes);
  const [ate, setAte] = React.useState(dataLocalISO);
  const [convenioId, setConvenioId] = React.useState('');
  const [situacao, setSituacao] = React.useState('');
  const [convenios, setConvenios] = React.useState([]);
  const [guias, setGuias] = React.useState([]);
  const [carregando, setCarregando] = React.useState(true);
  const [erro, setErro] = React.useState('');
  const [editando, setEditando] = React.useState(null); // { id, senhaAutorizacao, autorizacaoValidade, numeroOperadora }
  const [salvando, setSalvando] = React.useState(false);

  React.useEffect(() => {
    conveniosService.listar().then(l => setConvenios(l.filter(c => !c.particular))).catch(() => {});
  }, []);

  const carregar = React.useCallback(() => {
    if (!de || !ate || de > ate) { setErro('Escolha um período válido.'); setCarregando(false); return; }
    setCarregando(true);
    setErro('');
    guiasService.listar({ de, ate, convenioId })
      .then(setGuias)
      .catch(err => setErro(err.message || 'Erro ao carregar as guias.'))
      .finally(() => setCarregando(false));
  }, [de, ate, convenioId]);
  React.useEffect(() => { carregar(); }, [carregar]);

  const abertas = guias.filter(g => g.status === 'Aberta');
  const prontas = abertas.filter(g => g.pendencias.length === 0);
  const comPendencias = abertas.filter(g => g.pendencias.length > 0);
  const visiveis = situacao === 'prontas' ? prontas
    : situacao === 'pendentes' ? comPendencias
      : situacao === 'canceladas' ? guias.filter(g => g.status === 'Cancelada') : abertas;

  const salvarAutorizacao = async () => {
    if (!editando.senhaAutorizacao) { toast.warning('Informe a senha de autorização.'); return; }
    setSalvando(true);
    try {
      await comTimeout(guiasService.atualizarAutorizacao(editando.id, editando));
      setEditando(null);
      toast.success('Autorização da guia atualizada.');
      carregar();
    } catch (err) {
      toast.error('Erro ao salvar: ' + err.message);
    } finally {
      setSalvando(false);
    }
  };

  const pendencia = (g, texto) => {
    const onde = ONDE_CORRIGIR[texto];
    let acao = null;
    if (onde === 'paciente') acao = <Link to={`/pacientes?editar=${g.pacienteId}`}>corrigir no cadastro</Link>;
    else if (onde === 'convenios') acao = <Link to="/financeiro/config">Convênios e tabelas</Link>;
    else if (onde === 'administracao') acao = <span style={{ color: '#6b7280' }}>em Administração</span>;
    else if (onde === 'autorizacao') {
      acao = (
        <button type="button" style={{ ...botaoClaro, padding: '0 6px' }}
          onClick={() => setEditando({ id: g.id, senhaAutorizacao: g.senhaAutorizacao, autorizacaoValidade: g.autorizacaoValidade, numeroOperadora: g.numeroOperadora })}>
          informar
        </button>
      );
    }
    return <li key={texto}>{texto}{acao && <> — {acao}</>}</li>;
  };

  return (
    <div>
      <Header />
      <Link to="/financeiro">← Voltar</Link>
      <h2 style={{ marginTop: '20px', marginBottom: '4px' }}>Guias de convênio</h2>
      <p style={{ color: '#6b7280', marginTop: 0 }}>
        Cada atendimento de convênio concluído gera uma guia (Consulta ou SP/SADT). Guias sem pendências estão prontas para o lote de faturamento.
      </p>

      <div style={{ ...cartao, display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <label style={{ fontSize: '15px' }}>De<br /><input type="date" value={de} onChange={e => setDe(e.target.value)} style={{ padding: '6px' }} /></label>
        <label style={{ fontSize: '15px' }}>Até<br /><input type="date" value={ate} onChange={e => setAte(e.target.value)} style={{ padding: '6px' }} /></label>
        <label style={{ fontSize: '15px' }}>Convênio<br />
          <select aria-label="Convênio" value={convenioId} onChange={e => setConvenioId(e.target.value)} style={{ minWidth: '220px' }}>
            <option value="">Todos</option>
            {convenios.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </label>
        <label style={{ fontSize: '15px' }}>Situação<br />
          <select aria-label="Situação" value={situacao} onChange={e => setSituacao(e.target.value)} style={{ minWidth: '200px' }}>
            <option value="">Abertas (todas)</option>
            <option value="prontas">Prontas</option>
            <option value="pendentes">Com pendências</option>
            <option value="canceladas">Canceladas</option>
          </select>
        </label>
      </div>

      {erro && <p role="alert" style={{ color: '#dc2626' }}>{erro}</p>}
      {carregando ? <p>Carregando guias...</p> : !erro && (
        <>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '16px' }}>
            {[
              ['Guias abertas', String(abertas.length)],
              ['✓ Prontas', `${prontas.length} · ${formatarMoeda(prontas.reduce((t, g) => t + g.valor, 0))}`],
              ['⚠ Com pendências', String(comPendencias.length)],
            ].map(([nome, v]) => (
              <div key={nome} role="group" aria-label={nome} style={{ backgroundColor: 'white', padding: '10px 16px', borderRadius: '8px', boxShadow: '0 1px 4px rgba(0,0,0,0.08)', minWidth: '150px' }}>
                <div style={{ fontSize: '14px', color: '#666' }}>{nome}</div>
                <div style={{ fontSize: '19px', fontWeight: 'bold' }}>{v}</div>
              </div>
            ))}
          </div>

          <div style={cartao}>
            {visiveis.length === 0 ? (
              <p style={{ margin: 0, color: '#666' }}>Nenhuma guia neste período{convenioId || situacao ? ' com estes filtros' : ''}.</p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table aria-label="Guias de convênio" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5px' }}>
                  <thead>
                    <tr>
                      {['Nº guia', 'Data', 'Paciente', 'Tipo', 'Procedimento', 'Convênio', 'Valor', 'Autorização', 'Situação'].map(c => <th key={c} style={c === 'Valor' ? { ...th, textAlign: 'right' } : th}>{c}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {visiveis.map(g => (
                      <React.Fragment key={g.id}>
                        <tr style={{ opacity: g.status === 'Cancelada' ? 0.6 : 1 }}>
                          <td style={{ ...td, fontWeight: 'bold', whiteSpace: 'nowrap' }}>{g.numero}</td>
                          <td style={{ ...td, whiteSpace: 'nowrap' }}>{dataBr(g.data)}</td>
                          <td style={td}>{g.paciente}{g.carteirinha && <div style={{ fontSize: '12px', color: '#6b7280' }}>💳 {g.carteirinha}</div>}</td>
                          <td style={{ ...td, whiteSpace: 'nowrap' }}>{g.tipo}</td>
                          <td style={td}>{g.procedimento || 'A definir'}{g.codigo && <div style={{ fontSize: '12px', color: '#6b7280' }}>{g.codigo}</div>}</td>
                          <td style={td}>{g.convenio}</td>
                          <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{formatarMoeda(g.valor)}</td>
                          <td style={td}>
                            {g.senhaAutorizacao
                              ? <>🔒 {g.senhaAutorizacao}{g.autorizacaoValidade && <div style={{ fontSize: '12px', color: '#6b7280' }}>até {dataBr(g.autorizacaoValidade)}</div>}</>
                              : (g.exigeAutorizacao ? <span style={{ color: '#b45309' }}>falta</span> : <span style={{ color: '#9ca3af' }}>não exige</span>)}
                            {g.status === 'Aberta' && (
                              <div><button type="button" style={{ ...botaoClaro, marginTop: '3px' }} aria-label={`Editar autorização da guia ${g.numero}`}
                                onClick={() => setEditando({ id: g.id, senhaAutorizacao: g.senhaAutorizacao, autorizacaoValidade: g.autorizacaoValidade, numeroOperadora: g.numeroOperadora })}>
                                editar
                              </button></div>
                            )}
                          </td>
                          <td style={td}>
                            {g.status === 'Cancelada' ? <span style={{ color: '#6b7280' }}>Cancelada</span>
                              : g.pendencias.length === 0 ? <strong style={{ color: '#166534' }}>✓ Pronta</strong>
                                : (
                                  <div style={{ color: '#92400e' }}>
                                    <strong>⚠ Falta:</strong>
                                    <ul style={{ margin: '2px 0 0', paddingLeft: '18px', fontSize: '12.5px' }}>{g.pendencias.map(t => pendencia(g, t))}</ul>
                                  </div>
                                )}
                          </td>
                        </tr>
                        {editando?.id === g.id && (
                          <tr>
                            <td colSpan={9} style={{ ...td, backgroundColor: '#fffbeb' }}>
                              <div role="region" aria-label={`Autorização da guia ${g.numero}`} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                                <label style={{ fontSize: '14px' }}>Senha de autorização<br />
                                  <input value={editando.senhaAutorizacao} onChange={e => setEditando(x => ({ ...x, senhaAutorizacao: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 20) }))} style={{ padding: '6px', width: '170px' }} />
                                </label>
                                <label style={{ fontSize: '14px' }}>Válida até<br />
                                  <input type="date" value={editando.autorizacaoValidade} onChange={e => setEditando(x => ({ ...x, autorizacaoValidade: e.target.value }))} style={{ padding: '6px' }} />
                                </label>
                                <label style={{ fontSize: '14px' }}>Nº da guia na operadora<br />
                                  <input value={editando.numeroOperadora} onChange={e => setEditando(x => ({ ...x, numeroOperadora: e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 20) }))} style={{ padding: '6px', width: '190px' }} />
                                </label>
                                <button type="button" onClick={salvarAutorizacao} disabled={salvando}
                                  style={{ padding: '7px 14px', backgroundColor: '#92400e', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: 'pointer' }}>
                                  {salvando ? 'Salvando...' : 'Salvar'}
                                </button>
                                <button type="button" onClick={() => setEditando(null)} style={{ padding: '7px 14px', backgroundColor: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px', cursor: 'pointer' }}>Fechar</button>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
