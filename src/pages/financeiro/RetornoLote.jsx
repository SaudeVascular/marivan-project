import React from 'react';
import { useToast } from '../../components/common/Toast';
import { guiasService } from '../../services/guias.service';
import { comTimeout } from '../../utils/comTimeout';
import { dataLocalISO, formatarMoeda } from '../../utils/formatters';

// Retorno da operadora por guia (migração 67): o que pagou, o que glosou
// (código da Tabela 38 da TUSS e motivo) e o recurso de glosa.
const dataBr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const th = { padding: '5px 8px', textAlign: 'left', borderBottom: '1px solid #d1d5db', fontSize: '12px', whiteSpace: 'nowrap' };
const td = { padding: '5px 8px', borderBottom: '1px solid #f3f4f6', verticalAlign: 'top', fontSize: '13px' };
const botao = { padding: '3px 8px', fontSize: '12.5px', backgroundColor: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px', cursor: 'pointer' };
const rotulo = { fontSize: '13px' };
const campo = { padding: '5px' };
const COR_STATUS = { Enviada: '#1d4ed8', Paga: '#166534', 'Paga com glosa': '#b45309', Glosada: '#b91c1c' };

export function RetornoLote({ lote, onMudou }) {
  const toast = useToast();
  const [guias, setGuias] = React.useState(null);
  const [form, setForm] = React.useState(null); // { id, tipo: 'retorno'|'recurso'|'resultado', ... }
  const [salvando, setSalvando] = React.useState(false);

  const carregar = React.useCallback(() => {
    guiasService.guiasDoLote(lote.id).then(setGuias).catch(err => toast.error('Erro ao carregar as guias do lote: ' + err.message));
  }, [lote.id, toast]);
  React.useEffect(() => { carregar(); }, [carregar]);

  const salvar = async () => {
    setSalvando(true);
    try {
      if (form.tipo === 'retorno') await comTimeout(guiasService.registrarRetorno(form.id, form));
      else if (form.tipo === 'recurso') await comTimeout(guiasService.registrarRecurso(form.id, form));
      else await comTimeout(guiasService.resultadoRecurso(form.id, form.valorRecuperado, form.dataPagamento));
      toast.success({ retorno: 'Retorno registrado.', recurso: 'Recurso registrado.', resultado: 'Resultado do recurso registrado.' }[form.tipo]);
      setForm(null);
      carregar();
      onMudou();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSalvando(false);
    }
  };

  if (!guias) return <p style={{ margin: 0 }}>Carregando guias do lote...</p>;
  const soma = (f) => guias.reduce((t, g) => t + (Number(f(g)) || 0), 0);
  const respondidas = guias.filter(g => g.status !== 'Enviada').length;
  const glosaPendente = form?.tipo === 'retorno' ? guias.find(g => g.id === form.id).valor - Number(form.valorPago || 0) : 0;

  return (
    <div role="region" aria-label={`Retorno do lote ${lote.numero}`}>
      <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '8px', fontSize: '14px' }}>
        <span><strong>{respondidas}</strong> de {guias.length} guias com retorno</span>
        <span>Recebido: <strong style={{ color: '#166534' }}>{formatarMoeda(soma(g => g.valorPago))}</strong></span>
        <span>Glosado: <strong style={{ color: '#b91c1c' }}>{formatarMoeda(soma(g => (g.valorGlosa ?? 0) - (g.valorRecuperado ?? 0)))}</strong></span>
        <span>Em recurso: <strong>{guias.filter(g => g.recursoStatus === 'Em recurso').length}</strong></span>
      </div>
      <table aria-label={`Guias do lote ${lote.numero}`} style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>{['Nº guia', 'Paciente', 'Procedimento', 'Valor', 'Retorno', 'Recurso', 'Ações'].map(c => <th key={c} style={c === 'Valor' ? { ...th, textAlign: 'right' } : th}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {guias.map(g => (
            <React.Fragment key={g.id}>
              <tr>
                <td style={{ ...td, fontWeight: 'bold' }}>{g.numero}</td>
                <td style={td}>{g.paciente}<div style={{ fontSize: '12px', color: '#6b7280' }}>{dataBr(g.data)}</div></td>
                <td style={td}>{g.procedimento}{g.codigo && <div style={{ fontSize: '12px', color: '#6b7280' }}>{g.codigo}</div>}</td>
                <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{formatarMoeda(g.valor)}</td>
                <td style={td}>
                  <strong style={{ color: COR_STATUS[g.status] || '#374151' }}>{g.status === 'Enviada' ? 'Aguardando retorno' : g.status}</strong>
                  {g.valorPago != null && <div style={{ fontSize: '12px' }}>pago {formatarMoeda(g.valorPago)} em {dataBr(g.dataPagamento)}</div>}
                  {g.valorGlosa > 0 && (
                    <div style={{ fontSize: '12px', color: '#b91c1c' }}>
                      glosa {formatarMoeda(g.valorGlosa)}{g.codigoGlosa && ` · cód. ${g.codigoGlosa}`}{g.motivoGlosa && ` · ${g.motivoGlosa}`}
                    </div>
                  )}
                </td>
                <td style={td}>
                  {g.recursoStatus ? (
                    <>
                      <strong>{g.recursoStatus}</strong>
                      <div style={{ fontSize: '12px', color: '#6b7280' }}>
                        {dataBr(g.recursoData)}{g.recursoProtocolo && ` · protocolo ${g.recursoProtocolo}`}
                        {g.valorRecuperado != null && ` · recuperado ${formatarMoeda(g.valorRecuperado)}`}
                        {g.recursoDataPagamento && ` em ${dataBr(g.recursoDataPagamento)}`}
                      </div>
                    </>
                  ) : <span style={{ color: '#9ca3af' }}>—</span>}
                </td>
                <td style={td}>
                  {g.status === 'Enviada' && (
                    <button type="button" style={{ ...botao, backgroundColor: '#eff6ff', borderColor: '#93c5fd', color: '#1d4ed8', fontWeight: 'bold' }}
                      aria-label={`Registrar retorno da guia ${g.numero}`}
                      onClick={() => setForm({ id: g.id, tipo: 'retorno', valorPago: g.valor.toFixed(2), dataPagamento: dataLocalISO(), codigoGlosa: '', motivoGlosa: '' })}>
                      Registrar retorno
                    </button>
                  )}
                  {['Paga com glosa', 'Glosada'].includes(g.status) && !g.recursoStatus && (
                    <button type="button" style={{ ...botao, backgroundColor: '#fffbeb', borderColor: '#fcd34d', color: '#92400e', fontWeight: 'bold' }}
                      aria-label={`Recorrer da glosa da guia ${g.numero}`}
                      onClick={() => setForm({ id: g.id, tipo: 'recurso', data: dataLocalISO(), protocolo: '', justificativa: '' })}>
                      Recorrer da glosa
                    </button>
                  )}
                  {g.recursoStatus === 'Em recurso' && (
                    <button type="button" style={botao} aria-label={`Resultado do recurso da guia ${g.numero}`}
                      onClick={() => setForm({ id: g.id, tipo: 'resultado', valorRecuperado: g.valorGlosa.toFixed(2), glosa: g.valorGlosa, dataPagamento: dataLocalISO() })}>
                      Resultado do recurso
                    </button>
                  )}
                </td>
              </tr>
              {form?.id === g.id && (
                <tr>
                  <td colSpan={7} style={{ ...td, backgroundColor: '#f8fafc' }}>
                    <div role="region" aria-label={`Formulário da guia ${g.numero}`} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                      {form.tipo === 'retorno' && (
                        <>
                          <label style={rotulo}>Valor pago pela operadora<br />
                            <input type="number" min="0" step="0.01" max={g.valor} value={form.valorPago} onChange={e => setForm(f => ({ ...f, valorPago: e.target.value }))} style={{ ...campo, width: '120px' }} />
                          </label>
                          <label style={rotulo}>Data do pagamento<br />
                            <input type="date" value={form.dataPagamento} max={dataLocalISO()} onChange={e => setForm(f => ({ ...f, dataPagamento: e.target.value }))} style={campo} />
                          </label>
                          {glosaPendente > 0 && (
                            <>
                              <span style={{ alignSelf: 'center', color: '#b91c1c', fontWeight: 'bold' }}>Glosa: {formatarMoeda(glosaPendente)}</span>
                              <label style={rotulo}>Código da glosa<br />
                                <input value={form.codigoGlosa} inputMode="numeric" maxLength={4} placeholder="4 dígitos" onChange={e => setForm(f => ({ ...f, codigoGlosa: e.target.value.replace(/\D/g, '').slice(0, 4) }))} style={{ ...campo, width: '90px' }} />
                              </label>
                              <label style={rotulo}>Motivo da glosa<br />
                                <input value={form.motivoGlosa} maxLength={500} placeholder="Como está no demonstrativo" onChange={e => setForm(f => ({ ...f, motivoGlosa: e.target.value }))} style={{ ...campo, width: '280px' }} />
                              </label>
                            </>
                          )}
                        </>
                      )}
                      {form.tipo === 'recurso' && (
                        <>
                          <label style={rotulo}>Data do recurso<br />
                            <input type="date" value={form.data} max={dataLocalISO()} onChange={e => setForm(f => ({ ...f, data: e.target.value }))} style={campo} />
                          </label>
                          <label style={rotulo}>Protocolo do recurso<br />
                            <input value={form.protocolo} maxLength={40} onChange={e => setForm(f => ({ ...f, protocolo: e.target.value }))} style={{ ...campo, width: '160px' }} />
                          </label>
                          <label style={rotulo}>Justificativa *<br />
                            <input value={form.justificativa} maxLength={500} placeholder="Por que a glosa é indevida" onChange={e => setForm(f => ({ ...f, justificativa: e.target.value }))} style={{ ...campo, width: '360px' }} />
                          </label>
                        </>
                      )}
                      {form.tipo === 'resultado' && (
                        <>
                          <label style={rotulo}>Valor recuperado (0 = recurso negado; até {formatarMoeda(form.glosa)})<br />
                            <input type="number" min="0" step="0.01" max={form.glosa} value={form.valorRecuperado} onChange={e => setForm(f => ({ ...f, valorRecuperado: e.target.value }))} style={{ ...campo, width: '120px' }} />
                          </label>
                          {Number(form.valorRecuperado) > 0 && (
                            <label style={rotulo}>Data em que a operadora pagou<br />
                              <input type="date" value={form.dataPagamento} max={dataLocalISO()} onChange={e => setForm(f => ({ ...f, dataPagamento: e.target.value }))} style={campo} />
                            </label>
                          )}
                        </>
                      )}
                      <button type="button" onClick={salvar} disabled={salvando}
                        style={{ padding: '6px 14px', backgroundColor: '#1d4ed8', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: 'pointer' }}>
                        {salvando ? 'Salvando...' : 'Salvar'}
                      </button>
                      <button type="button" onClick={() => setForm(null)} style={{ padding: '6px 14px', backgroundColor: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px', cursor: 'pointer' }}>Fechar</button>
                    </div>
                  </td>
                </tr>
              )}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
