import React from 'react';
import { agendamentosService } from '../../services/agendamentos.service';
import { cobrancasService } from '../../services/cobrancas.service';
import { comTimeout } from '../../utils/comTimeout';
import { formatarMoeda } from '../../utils/formatters';
import { descontoEmReais, textoDesconto, FORMAS_PAGAMENTO } from '../financeiro/valores';
import { SeletorProcedimento } from './SeletorProcedimento';

// Painéis da Recepção abertos na própria linha da Agenda (antes, na página
// Recepção): ajustar convênio/procedimento na chegada e receber o particular.

const botao = { padding: '6px 14px', borderRadius: '4px', cursor: 'pointer' };

// Procedimento e convênio do agendamento viram a cobrança ao concluir.
export function AjustarProcedimento({ ag, nomePaciente, convenios, onSalvo, onConflito, onErro, onFechar }) {
  const [escolha, setEscolha] = React.useState({ convenioId: ag.convenioId, procedimentoId: ag.procedimentoId });
  const [salvando, setSalvando] = React.useState(false);

  const salvar = async () => {
    setSalvando(true);
    try {
      onSalvo(await comTimeout(agendamentosService.ajustarProcedimento(ag.id, escolha, ag.versao)));
    } catch (err) {
      if (err.code === 'P4090') onConflito(err); else onErro(err);
      setSalvando(false);
    }
  };

  return (
    <div role="region" aria-label={`Ajustar procedimento de ${nomePaciente}`} style={{ maxWidth: '760px' }}>
      <strong style={{ display: 'block', marginBottom: '8px' }}>Confirmar/ajustar procedimento — {nomePaciente}</strong>
      <SeletorProcedimento convenios={convenios} convenioId={escolha.convenioId} procedimentoId={escolha.procedimentoId}
        onChange={v => setEscolha(e => ({ ...e, ...v }))} />
      <button type="button" onClick={salvar} disabled={salvando} style={{ ...botao, marginRight: '8px', backgroundColor: '#0369a1', color: 'white', border: 'none', fontWeight: 'bold' }}>
        {salvando ? 'Salvando...' : 'Salvar'}
      </button>
      <button type="button" onClick={onFechar} disabled={salvando} style={{ ...botao, backgroundColor: '#f3f4f6', border: '1px solid #d1d5db' }}>Cancelar</button>
    </div>
  );
}

// Pagamento do particular (migração 54): valor da tabela, desconto e forma.
export function ReceberPagamento({ ag, nomePaciente, valor, onRecebido, onErro, onAjustar, onFechar }) {
  const [desconto, setDesconto] = React.useState('');
  const [tipoDesconto, setTipoDesconto] = React.useState('R$');
  const [forma, setForma] = React.useState('');
  const [aviso, setAviso] = React.useState('');
  const [salvando, setSalvando] = React.useState(false);

  if (!ag.procedimentoId || !(valor > 0)) {
    return (
      <div role="region" aria-label={`Receber de ${nomePaciente}`} style={{ fontSize: '15px' }}>
        Defina o procedimento (com valor particular na tabela) antes de receber.{' '}
        <button type="button" onClick={onAjustar} style={{ padding: '2px 8px', marginRight: '6px' }}>Ajustar procedimento</button>
        <button type="button" onClick={onFechar} style={{ padding: '2px 8px' }}>Fechar</button>
      </div>
    );
  }

  const emReais = descontoEmReais(valor, desconto, tipoDesconto);
  const confirmar = async () => {
    if (!forma) { setAviso('Escolha a forma de pagamento.'); return; }
    setAviso('');
    setSalvando(true);
    try {
      onRecebido(await comTimeout(cobrancasService.receber(ag.id, { desconto: emReais, formaPagamento: forma })));
    } catch (err) {
      onErro(err);
      setSalvando(false);
    }
  };

  return (
    <div role="region" aria-label={`Receber de ${nomePaciente}`} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
      <strong>💵 Receber de {nomePaciente}</strong>
      <span>Valor da tabela: <strong>{formatarMoeda(valor)}</strong></span>
      <label>Desconto <input aria-label="Desconto" type="number" min="0" step="0.01" value={desconto}
        onChange={e => setDesconto(e.target.value)} style={{ width: '90px', padding: '5px' }} /></label>
      <select aria-label="Tipo do desconto" value={tipoDesconto} onChange={e => setTipoDesconto(e.target.value)} style={{ width: '80px' }}>
        <option>R$</option><option>%</option>
      </select>
      <strong>A pagar: {formatarMoeda(valor - emReais)}</strong>
      <select aria-label="Forma de pagamento" value={forma} onChange={e => setForma(e.target.value)} style={{ width: 'auto' }}>
        <option value="">Forma de pagamento...</option>
        {FORMAS_PAGAMENTO.map(f => <option key={f}>{f}</option>)}
      </select>
      <button type="button" onClick={confirmar} disabled={salvando} style={{ ...botao, backgroundColor: '#28a745', color: 'white', border: 'none', fontWeight: 'bold' }}>
        {salvando ? 'Registrando...' : 'Confirmar recebimento'}
      </button>
      <button type="button" onClick={onFechar} disabled={salvando} style={{ ...botao, backgroundColor: '#f3f4f6', border: '1px solid #d1d5db' }}>Fechar</button>
      {aviso && <span role="alert" style={{ color: '#dc2626' }}>{aviso}</span>}
    </div>
  );
}

export const textoRecebido = (pag) =>
  `✓ Recebido ${formatarMoeda(pag.valor - pag.desconto)}${pag.desconto > 0 ? ` (desconto ${textoDesconto(pag.desconto, pag.valor)})` : ''}${pag.formaPagamento ? ` · ${pag.formaPagamento}` : ''}`;
