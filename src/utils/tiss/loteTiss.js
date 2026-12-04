import { md5 } from './md5';

// Arquivo XML do lote de guias no Padrão TISS 4.03.00 (Componente de
// Comunicação da ANS; XSD oficial em tiss/xsd/4.03.00). Recebe o JSON de
// dados_lote_tiss (migração 66).
//
// Hash do epílogo (Componente Organizacional, "HASH MD-5"): MD5, em
// hexadecimal, da concatenação literal do conteúdo de todas as tags da
// mensagem (sem as tags), em ISO-8859-1. Por isso o XML sai sem espaços
// nem quebras entre as tags: elas entrariam no hash.

export const VERSAO_TISS = '4.03.00';

// Tabela 26 (conselho profissional).
const CONSELHO = { 'Médico': '06', 'Enfermeiro(a)': '02', 'Psicólogo(a)': '09', 'Fisioterapeuta': '05' };
// UF do conselho: código IBGE (dm_UF).
const UF_IBGE = {
  RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17', MA: '21', PI: '22', CE: '23', RN: '24',
  PB: '25', PE: '26', AL: '27', SE: '28', BA: '29', MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41', SC: '42',
  RS: '43', MS: '50', MT: '51', GO: '52', DF: '53',
};
// Tabela 50 (tipo de atendimento): Exame = 23; demais procedimentos,
// Outras Terapias = 03.
const TIPO_ATENDIMENTO = { Exame: '23', Procedimento: '03' };

// Caracteres fora do ISO-8859-1 (travessão, aspas curvas...) viram o
// equivalente simples; o resto que não couber, "?".
const PARA_LATIN1 = { '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...' };
const latin1 = (texto) => Array.from(String(texto), c => (c.charCodeAt(0) <= 0xff ? c : PARA_LATIN1[c] ?? '?')).join('');
const escapar = (texto) => texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const corta = (texto, max) => latin1(String(texto || '').trim()).slice(0, max);
const valor = (v) => Number(v).toFixed(2);

// Nó: [nome, filhos[] | texto]. Filho nulo/indefinido = elemento opcional ausente.
const el = (nome, conteudo) => [nome, conteudo];

function serializar(no, textos) {
  const [nome, conteudo] = no;
  if (Array.isArray(conteudo)) {
    return `<ans:${nome}>${conteudo.filter(Boolean).map(f => serializar(f, textos)).join('')}</ans:${nome}>`;
  }
  const texto = latin1(conteudo);
  textos.push(texto);
  return `<ans:${nome}>${escapar(texto)}</ans:${nome}>`;
}

function profissional(p, avisos) {
  const conselho = CONSELHO[p.funcao] || '10';
  const uf = UF_IBGE[String(p.uf || '').toUpperCase()];
  if (!uf) avisos.push(`UF do conselho de ${p.nome} inválida.`);
  return [
    el('nomeProfissional', corta(p.nome, 70)),
    el('conselhoProfissional', conselho),
    el('numeroConselhoProfissional', corta(p.numeroConselho, 15)),
    el('UF', uf || ''),
    el('CBOS', p.cbo || ''),
  ];
}

function guiaConsulta(g, ctx, avisos) {
  return el('guiaConsulta', [
    el('cabecalhoConsulta', [el('registroANS', ctx.registroAns), el('numeroGuiaPrestador', g.numeroGuiaPrestador)]),
    g.numeroGuiaOperadora && el('numeroGuiaOperadora', g.numeroGuiaOperadora),
    el('dadosBeneficiario', [el('numeroCarteira', g.carteirinha), el('atendimentoRN', 'N')]),
    el('contratadoExecutante', [el('codigoPrestadorNaOperadora', ctx.codigoPrestador), el('CNES', ctx.cnes)]),
    el('profissionalExecutante', profissional(g.profissional, avisos)),
    el('indicacaoAcidente', '9'),
    el('dadosAtendimento', [
      el('regimeAtendimento', '01'),
      el('dataAtendimento', g.dataAtendimento),
      el('tipoConsulta', '1'),
      el('procedimento', [
        el('codigoTabela', ctx.codigoTabela),
        el('codigoProcedimento', g.procedimento.codigo),
        el('valorProcedimento', valor(g.valor)),
      ]),
    ]),
  ]);
}

function guiaSpSadt(g, ctx, avisos) {
  return el('guiaSP-SADT', [
    el('cabecalhoGuia', [el('registroANS', ctx.registroAns), el('numeroGuiaPrestador', g.numeroGuiaPrestador)]),
    g.senha && el('dadosAutorizacao', [
      g.numeroGuiaOperadora && el('numeroGuiaOperadora', g.numeroGuiaOperadora),
      el('dataAutorizacao', g.dataAutorizacao || g.dataAtendimento),
      el('senha', g.senha),
      g.validadeSenha && el('dataValidadeSenha', g.validadeSenha),
    ]),
    el('dadosBeneficiario', [el('numeroCarteira', g.carteirinha), el('atendimentoRN', 'N')]),
    el('dadosSolicitante', [
      el('contratadoSolicitante', [el('codigoPrestadorNaOperadora', ctx.codigoPrestador)]),
      el('nomeContratadoSolicitante', corta(ctx.nomeClinica, 70)),
      el('profissionalSolicitante', profissional(g.profissional, avisos)),
    ]),
    el('dadosSolicitacao', [el('caraterAtendimento', '1')]),
    el('dadosExecutante', [el('contratadoExecutante', [el('codigoPrestadorNaOperadora', ctx.codigoPrestador)]), el('CNES', ctx.cnes)]),
    el('dadosAtendimento', [
      el('tipoAtendimento', TIPO_ATENDIMENTO[g.procedimento.tipo] || '03'),
      el('indicacaoAcidente', '9'),
      el('regimeAtendimento', '01'),
    ]),
    el('procedimentosExecutados', [
      el('procedimentoExecutado', [
        el('sequencialItem', '1'),
        el('dataExecucao', g.dataAtendimento),
        el('procedimento', [
          el('codigoTabela', ctx.codigoTabela),
          el('codigoProcedimento', g.procedimento.codigo),
          el('descricaoProcedimento', corta(g.procedimento.nome, 150)),
        ]),
        el('quantidadeExecutada', '1'),
        el('reducaoAcrescimo', '1.00'),
        el('valorUnitario', valor(g.valor)),
        el('valorTotal', valor(g.valor)),
      ]),
    ]),
    el('valorTotal', [el('valorProcedimentos', valor(g.valor)), el('valorTotalGeral', valor(g.valor))]),
  ]);
}

export function montarLoteTiss(dados) {
  const avisos = [];
  const ctx = {
    registroAns: dados.convenio.registroAns,
    codigoPrestador: dados.convenio.codigoPrestador,
    cnes: dados.clinica?.cnes || '',
    nomeClinica: dados.clinica?.nome || '',
    // Tabela própria da operadora = 00; TUSS (procedimentos) = 22.
    codigoTabela: /pr[óo]pria/i.test(dados.convenio.tabelaReferencia || '') ? '00' : '22',
  };
  const montarGuia = dados.tipo === 'Consulta' ? guiaConsulta : guiaSpSadt;

  const corpo = [
    el('cabecalho', [
      el('identificacaoTransacao', [
        el('tipoTransacao', 'ENVIO_LOTE_GUIAS'),
        el('sequencialTransacao', dados.numero),
        el('dataRegistroTransacao', dados.data),
        el('horaRegistroTransacao', dados.hora),
      ]),
      el('origem', [el('identificacaoPrestador', [el('codigoPrestadorNaOperadora', ctx.codigoPrestador)])]),
      el('destino', [el('registroANS', ctx.registroAns)]),
      el('Padrao', VERSAO_TISS),
    ]),
    el('prestadorParaOperadora', [
      el('loteGuias', [
        el('numeroLote', dados.numero),
        el('guiasTISS', dados.guias.map(g => montarGuia(g, ctx, avisos))),
      ]),
    ]),
  ];

  const textos = [];
  const xmlCorpo = corpo.map(no => serializar(no, textos)).join('');
  const hash = md5(paraBytesLatin1(textos.join('')));
  const xml = '<?xml version="1.0" encoding="ISO-8859-1"?>'
    + '<ans:mensagemTISS xmlns:ans="http://www.ans.gov.br/padroes/tiss/schemas" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"'
    + ' xsi:schemaLocation="http://www.ans.gov.br/padroes/tiss/schemas tissV4_03_00.xsd">'
    + xmlCorpo
    + `<ans:epilogo><ans:hash>${hash}</ans:hash></ans:epilogo></ans:mensagemTISS>`;
  // Nome usual nas operadoras: número do lote (sequencial) + "_" + hash.
  return { xml, hash, nomeArquivo: `${dados.numero}_${hash}.xml`, avisos };
}

export const paraBytesLatin1 = (texto) => Uint8Array.from(latin1(texto), c => c.charCodeAt(0));
