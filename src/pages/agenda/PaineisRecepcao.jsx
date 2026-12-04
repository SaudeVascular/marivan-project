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

// Pagamento do particular (migração 54): valor da tabela, desconto e uma
// ou mais formas (migração 63) — cartão e PIX, dinheiro e PIX... As partes
// precisam somar o valor a pagar.
const MAX_FORMAS = 4;
const centavos = (v) => Math.round((Number(String(v).replace(',', '.')) || 0) * 100);

export function ReceberPagamento({ ag, nomePaciente, valor, onRecebido, onErro, onAjustar, onFechar }) {
  const [desconto, setDesconto] = React.useState('');
  const [tipoDesconto, setTipoDesconto] = React.useState('R$');
  // Uma forma: o valor é o total. Mais de uma: cada parte com o seu valor.
  const [partes, setPartes] = React.useState([{ forma: '', valor: '' }]);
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
  const aPagar = Math.round((valor - emReais) * 100);
  const dividido = partes.length > 1;
  const somaPartes = dividido ? partes.reduce((t, p) => t + centavos(p.valor), 0) : aPagar;
  const diferenca = aPagar - somaPartes;
  const mudarParte = (i, campo, v) => { setAviso(''); setPartes(ps => ps.map((p, j) => (j === i ? { ...p, [campo]: v } : p))); };
  const adicionarForma = () => {
    setAviso('');
    setPartes(ps => {
      // Ao dividir, a primeira fica com o total e a nova com o que faltar.
      const base = ps.length === 1 ? [{ ...ps[0], valor: (aPagar / 100).toFixed(2) }] : ps;
      const resto = aPagar - base.reduce((t, p) => t + centavos(p.valor), 0);
      return [...base, { forma: '', valor: resto > 0 ? (resto / 100).toFixed(2) : '' }];
    });
  };
  const removerForma = (i) => { setAviso(''); setPartes(ps => ps.filter((_, j) => j !== i)); };

  const confirmar = async () => {
    // Diz exatamente o que falta.
    const semForma = partes.findIndex(p => !p.forma);
    if (semForma >= 0) { setAviso(dividido ? `Escolha a forma de pagamento da ${semForma + 1}ª parte.` : 'Escolha a forma de pagamento.'); return; }
    if (dividido) {
      const semValor = partes.find(p => centavos(p.valor) <= 0);
      if (semValor) { setAviso(`Informe o valor pago em ${semValor.forma}.`); return; }
      if (diferenca !== 0) {
        setAviso(diferenca > 0
          ? `As formas somam ${formatarMoeda(somaPartes / 100)}: faltam ${formatarMoeda(diferenca / 100)} para ${formatarMoeda(aPagar / 100)}.`
          : `As formas somam ${formatarMoeda(somaPartes / 100)}: passaram ${formatarMoeda(-diferenca / 100)} de ${formatarMoeda(aPagar / 100)}.`);
        return;
      }
    }
    setAviso('');
    setSalvando(true);
    try {
      const pagamentos = partes.map(p => ({ forma: p.forma, valor: dividido ? centavos(p.valor) / 100 : aPagar / 100 }));
      onRecebido(await comTimeout(cobrancasService.receber(ag.id, { desconto: emReais, pagamentos })));
    } catch (err) {
      onErro(err);
      setSalvando(false);
    }
  };

  return (
    <div role="region" aria-label={`Receber de ${nomePaciente}`}>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '8px' }}>
        <strong>💵 Receber de {nomePaciente}</strong>
        <span>Valor da tabela: <strong>{formatarMoeda(valor)}</strong></span>
        <label>Desconto <input aria-label="Desconto" type="number" min="0" step="0.01" value={desconto}
          onChange={e => setDesconto(e.target.value)} style={{ width: '90px', padding: '5px' }} /></label>
        <select aria-label="Tipo do desconto" value={tipoDesconto} onChange={e => setTipoDesconto(e.target.value)} style={{ width: '80px' }}>
          <option>R$</option><option>%</option>
        </select>
        <strong>A pagar: {formatarMoeda(aPagar / 100)}</strong>
      </div>
      {partes.map((p, i) => (
        <div key={i} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '6px' }}>
          <select aria-label={dividido ? `Forma de pagamento ${i + 1}` : 'Forma de pagamento'} value={p.forma}
            onChange={e => mudarParte(i, 'forma', e.target.value)} style={{ width: '220px' }}>
            <option value="">Forma de pagamento...</option>
            {FORMAS_PAGAMENTO.filter(f => f === p.forma || !partes.some(o => o.forma === f)).map(f => <option key={f}>{f}</option>)}
          </select>
          {dividido && (
            <>
              <label>R$ <input aria-label={`Valor da forma ${i + 1}`} type="number" min="0" step="0.01" value={p.valor}
                onChange={e => mudarParte(i, 'valor', e.target.value)} style={{ width: '110px', padding: '5px' }} /></label>
              <button type="button" onClick={() => removerForma(i)} aria-label={`Tirar a forma ${i + 1}`} style={{ padding: '4px 8px', cursor: 'pointer' }}>✕</button>
            </>
          )}
        </div>
      ))}
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
        {partes.length < MAX_FORMAS && (
          <button type="button" onClick={adicionarForma} style={{ ...botao, backgroundColor: 'white', border: '1px dashed #16a34a', color: '#166534', fontWeight: 'bold' }}>
            + Outra forma de pagamento
          </button>
        )}
        {dividido && (
          <span style={{ fontWeight: 'bold', color: diferenca === 0 ? '#166534' : '#b45309' }}>
            {diferenca === 0 ? '✓ Soma confere' : diferenca > 0 ? `Faltam ${formatarMoeda(diferenca / 100)}` : `Passou ${formatarMoeda(-diferenca / 100)}`}
          </span>
        )}
        <button type="button" onClick={confirmar} disabled={salvando} style={{ ...botao, backgroundColor: '#28a745', color: 'white', border: 'none', fontWeight: 'bold' }}>
          {salvando ? 'Registrando...' : 'Confirmar recebimento'}
        </button>
        <button type="button" onClick={onFechar} disabled={salvando} style={{ ...botao, backgroundColor: '#f3f4f6', border: '1px solid #d1d5db' }}>Fechar</button>
      </div>
      {aviso && <p role="alert" style={{ color: '#b91c1c', fontWeight: 'bold', margin: '8px 0 0' }}>⚠ {aviso}</p>}
    </div>
  );
}

export const textoRecebido = (pag) => {
  const forma = pag.pagamentoDetalhe || pag.formaPagamento;
  return `✓ Recebido ${formatarMoeda(pag.valor - pag.desconto)}${pag.desconto > 0 ? ` (desconto ${textoDesconto(pag.desconto, pag.valor)})` : ''}${forma ? ` · ${forma}` : ''}`;
};

// Senha de autorização prévia do convênio (migração 65): a Recepção pede à
// operadora antes do exame/procedimento e registra aqui; ao concluir o
// atendimento, ela vai para a guia.
export function RegistrarAutorizacao({ ag, nomePaciente, onSalvo, onConflito, onErro, onFechar }) {
  const [dados, setDados] = React.useState({
    senhaAutorizacao: ag.senhaAutorizacao || '', autorizacaoValidade: ag.autorizacaoValidade || '', numeroGuiaOperadora: ag.numeroGuiaOperadora || '',
  });
  const [aviso, setAviso] = React.useState('');
  const [salvando, setSalvando] = React.useState(false);
  const limpar = (v) => v.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 20);

  const salvar = async () => {
    const falta = [!dados.senhaAutorizacao && 'a senha', !dados.autorizacaoValidade && 'a validade da senha'].filter(Boolean);
    if (falta.length) { setAviso(`Falta ${falta.join(' e ')}.`); return; }
    if (dados.autorizacaoValidade < ag.data) { setAviso('A senha vence antes da data do atendimento: peça uma nova à operadora.'); return; }
    setAviso('');
    setSalvando(true);
    try {
      onSalvo(await comTimeout(agendamentosService.registrarAutorizacao(ag.id, dados, ag.versao)));
    } catch (err) {
      if (err.code === 'P4090') onConflito(err); else onErro(err);
      setSalvando(false);
    }
  };

  const rotulo = { fontSize: '14px', fontWeight: 'bold', display: 'block', marginBottom: '3px' };
  return (
    <div role="region" aria-label={`Autorização de ${nomePaciente}`}>
      <strong style={{ display: 'block', marginBottom: '8px' }}>🔒 Autorização do convênio — {nomePaciente}</strong>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div>
          <label htmlFor={`senha-${ag.id}`} style={rotulo}>Senha de autorização *</label>
          <input id={`senha-${ag.id}`} value={dados.senhaAutorizacao} onChange={e => setDados(d => ({ ...d, senhaAutorizacao: limpar(e.target.value) }))} style={{ padding: '6px', width: '170px' }} />
        </div>
        <div>
          <label htmlFor={`validade-senha-${ag.id}`} style={rotulo}>Válida até *</label>
          <input id={`validade-senha-${ag.id}`} type="date" value={dados.autorizacaoValidade} onChange={e => setDados(d => ({ ...d, autorizacaoValidade: e.target.value }))} style={{ padding: '6px' }} />
        </div>
        <div>
          <label htmlFor={`guia-op-${ag.id}`} style={rotulo}>Nº da guia na operadora</label>
          <input id={`guia-op-${ag.id}`} value={dados.numeroGuiaOperadora} placeholder="Se a operadora informar" onChange={e => setDados(d => ({ ...d, numeroGuiaOperadora: limpar(e.target.value) }))} style={{ padding: '6px', width: '190px' }} />
        </div>
        <button type="button" onClick={salvar} disabled={salvando} style={{ ...botao, backgroundColor: '#92400e', color: 'white', border: 'none', fontWeight: 'bold' }}>
          {salvando ? 'Salvando...' : 'Salvar autorização'}
        </button>
        <button type="button" onClick={onFechar} disabled={salvando} style={{ ...botao, backgroundColor: '#f3f4f6', border: '1px solid #d1d5db' }}>Fechar</button>
      </div>
      {aviso && <p role="alert" style={{ color: '#b91c1c', fontWeight: 'bold', margin: '8px 0 0' }}>⚠ {aviso}</p>}
    </div>
  );
}
