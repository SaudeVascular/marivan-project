import React from 'react';
import { useToast } from '../../components/common/Toast';
import { guiasService } from '../../services/guias.service';
import { comTimeout } from '../../utils/comTimeout';
import { dataLocalISO, formatarMoeda } from '../../utils/formatters';
import { montarLoteTiss, paraBytesLatin1 } from '../../utils/tiss/loteTiss';
import { RetornoLote } from './RetornoLote';

// Lotes de guias (migração 66): baixar o XML TISS para enviar no portal da
// operadora, registrar o protocolo do envio ou cancelar (as guias voltam).
const dataBr = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');
// created_at vem em UTC: a data é a do relógio da clínica.
const dataHoraBr = (ts) => (ts ? new Date(ts).toLocaleDateString('pt-BR') : '');
const th = { padding: '6px 8px', textAlign: 'left', borderBottom: '2px solid #d1d5db', fontSize: '12.5px', whiteSpace: 'nowrap' };
const td = { padding: '6px 8px', borderBottom: '1px solid #f3f4f6', verticalAlign: 'top' };
const botao = { padding: '3px 8px', fontSize: '12.5px', backgroundColor: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px', cursor: 'pointer' };

export async function baixarXmlDoLote(lote) {
  const dados = await comTimeout(guiasService.dadosLote(lote.id));
  const { xml, nomeArquivo, avisos } = montarLoteTiss(dados);
  const url = URL.createObjectURL(new Blob([paraBytesLatin1(xml)], { type: 'application/xml' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { nomeArquivo, avisos };
}

export function LotesTiss({ lotes, nomeConvenio, onMudou }) {
  const toast = useToast();
  const [enviando, setEnviando] = React.useState(null); // { id, protocolo, dataEnvio }
  const [ocupado, setOcupado] = React.useState(null);
  const [retornoAberto, setRetornoAberto] = React.useState(null);

  const baixar = async (lote) => {
    setOcupado(lote.id);
    try {
      const { nomeArquivo, avisos } = await baixarXmlDoLote(lote);
      if (avisos.length) toast.warning(avisos.join(' '));
      else toast.success(`Arquivo ${nomeArquivo} baixado. Envie no portal da operadora e registre o protocolo.`);
    } catch (err) {
      toast.error('Não foi possível gerar o arquivo: ' + err.message);
    } finally {
      setOcupado(null);
    }
  };

  const cancelar = async (lote) => {
    if (!window.confirm(`Cancelar o lote ${lote.numero}? As ${lote.quantidade} guias voltam a ficar abertas.`)) return;
    setOcupado(lote.id);
    try {
      await comTimeout(guiasService.cancelarLote(lote.id));
      toast.success(`Lote ${lote.numero} cancelado.`);
      onMudou();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setOcupado(null);
    }
  };

  const confirmarEnvio = async () => {
    if (!enviando.protocolo.trim()) { toast.warning('Informe o número do protocolo que a operadora devolveu.'); return; }
    setOcupado(enviando.id);
    try {
      await comTimeout(guiasService.marcarEnviado(enviando.id, enviando));
      toast.success('Envio registrado.');
      setEnviando(null);
      onMudou();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setOcupado(null);
    }
  };

  if (lotes.length === 0) return <p style={{ margin: 0, color: '#666' }}>Nenhum lote gerado ainda.</p>;
  return (
    <div style={{ overflowX: 'auto' }}>
      <table aria-label="Lotes de guias" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13.5px' }}>
        <thead>
          <tr>{['Nº lote', 'Convênio', 'Tipo', 'Guias', 'Valor', 'Gerado em', 'Situação', 'Ações'].map(c => <th key={c} style={c === 'Valor' ? { ...th, textAlign: 'right' } : th}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {lotes.map(l => (
            <React.Fragment key={l.id}>
              <tr style={{ opacity: l.status === 'Cancelado' ? 0.55 : 1 }}>
                <td style={{ ...td, fontWeight: 'bold' }}>{l.numero}</td>
                <td style={td}>{l.convenio || nomeConvenio(l.convenioId)}</td>
                <td style={td}>{l.tipo}</td>
                <td style={td}>{l.quantidade}</td>
                <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{formatarMoeda(l.valorTotal)}</td>
                <td style={{ ...td, whiteSpace: 'nowrap' }}>{dataHoraBr(l.criadoEm)}</td>
                <td style={td}>
                  {['Enviado', 'Concluído'].includes(l.status)
                    ? <><strong style={{ color: '#166534' }}>{l.status === 'Concluído' ? '✓ Concluído (retorno completo)' : '✓ Enviado — aguardando retorno'}</strong><div style={{ fontSize: '12px', color: '#6b7280' }}>protocolo {l.protocolo} · {dataBr(l.dataEnvio)}</div></>
                    : l.status === 'Gerado' ? <strong style={{ color: '#1d4ed8' }}>Gerado — falta enviar</strong> : 'Cancelado'}
                </td>
                <td style={td}>
                  <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                    {l.status !== 'Cancelado' && (
                      <button type="button" style={{ ...botao, backgroundColor: '#eff6ff', borderColor: '#93c5fd', color: '#1d4ed8', fontWeight: 'bold' }}
                        disabled={ocupado === l.id} onClick={() => baixar(l)} aria-label={`Baixar XML do lote ${l.numero}`}>
                        ⬇ Baixar XML
                      </button>
                    )}
                    {['Enviado', 'Concluído'].includes(l.status) && (
                      <button type="button" style={{ ...botao, backgroundColor: '#f0fdf4', borderColor: '#86efac', color: '#166534', fontWeight: 'bold' }}
                        aria-expanded={retornoAberto === l.id} aria-label={`Retorno do lote ${l.numero}`}
                        onClick={() => setRetornoAberto(r => (r === l.id ? null : l.id))}>
                        {retornoAberto === l.id ? 'Fechar retorno' : 'Retorno e glosas'}
                      </button>
                    )}
                    {l.status === 'Gerado' && (
                      <>
                        <button type="button" style={botao} disabled={ocupado === l.id} aria-label={`Registrar envio do lote ${l.numero}`}
                          onClick={() => setEnviando({ id: l.id, protocolo: '', dataEnvio: dataLocalISO() })}>
                          Registrar envio
                        </button>
                        <button type="button" style={{ ...botao, color: '#991b1b' }} disabled={ocupado === l.id} aria-label={`Cancelar lote ${l.numero}`} onClick={() => cancelar(l)}>
                          Cancelar lote
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
              {retornoAberto === l.id && (
                <tr>
                  <td colSpan={8} style={{ ...td, backgroundColor: '#f9fafb' }}>
                    <RetornoLote lote={l} onMudou={onMudou} />
                  </td>
                </tr>
              )}
              {enviando?.id === l.id && (
                <tr>
                  <td colSpan={8} style={{ ...td, backgroundColor: '#f0fdf4' }}>
                    <div role="region" aria-label={`Envio do lote ${l.numero}`} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                      <label style={{ fontSize: '14px' }}>Nº do protocolo da operadora<br />
                        <input value={enviando.protocolo} maxLength={40} onChange={e => setEnviando(x => ({ ...x, protocolo: e.target.value }))} style={{ padding: '6px', width: '220px' }} />
                      </label>
                      <label style={{ fontSize: '14px' }}>Data do envio<br />
                        <input type="date" value={enviando.dataEnvio} max={dataLocalISO()} onChange={e => setEnviando(x => ({ ...x, dataEnvio: e.target.value }))} style={{ padding: '6px' }} />
                      </label>
                      <button type="button" onClick={confirmarEnvio} disabled={ocupado === l.id}
                        style={{ padding: '7px 14px', backgroundColor: '#166534', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: 'pointer' }}>
                        Confirmar envio
                      </button>
                      <button type="button" onClick={() => setEnviando(null)} style={{ padding: '7px 14px', backgroundColor: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px', cursor: 'pointer' }}>Fechar</button>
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
