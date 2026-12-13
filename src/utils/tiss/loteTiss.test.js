import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { md5 } from './md5';
import { montarLoteTiss, paraBytesLatin1 } from './loteTiss';

const XSD = path.resolve(__dirname, '../../../tiss/xsd/4.03.00/tissV4_03_00.xsd');
const temXmllint = (() => { try { execFileSync('xmllint', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const base = (tipo, guias) => ({
  numero: '000007', tipo, status: 'Gerado', data: '2026-12-03', hora: '10:15:00',
  convenio: { nome: 'Convênio Teste', registroAns: '123456', codigoPrestador: 'PREST9', versaoTiss: '4.03.00', tabelaReferencia: 'TUSS' },
  clinica: { nome: 'Clínica CardioVida — Cardiologia & Medicina', cnes: '1234567' },
  guias,
});
const profissional = { nome: 'Dra. Ana Lúcia Souza', funcao: 'Médico', numeroConselho: '12345', uf: 'BA', cbo: '225120' };
const consulta = {
  numeroGuiaPrestador: '00000015', numeroGuiaOperadora: null, senha: null, dataAutorizacao: null, validadeSenha: null,
  dataAtendimento: '2026-12-02', valor: 150, carteirinha: 'CART123',
  procedimento: { codigo: '10101012', nome: 'Consulta em consultório', tipo: 'Consulta' }, profissional,
};
const eco = {
  numeroGuiaPrestador: '00000016', numeroGuiaOperadora: 'OP555', senha: 'S998877', dataAutorizacao: '2026-11-28', validadeSenha: '2026-12-28',
  dataAtendimento: '2026-12-02', valor: 400, carteirinha: 'CART123',
  procedimento: { codigo: '40901114', nome: 'Ecodopplercardiograma transtorácico – adulto', tipo: 'Exame' }, profissional,
};

// Regra do hash TISS: conteúdo das tags, sem as tags, sem o epílogo.
const hashEsperado = (xml) => {
  const corpo = xml.replace(/<\?xml[^>]*\?>/, '').replace(/<ans:epilogo>.*<\/ans:epilogo>/, '');
  const texto = corpo.replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  return createHash('md5').update(Buffer.from(paraBytesLatin1(texto))).digest('hex');
};

const validarNoXsd = (xml) => {
  const pasta = mkdtempSync(path.join(tmpdir(), 'tiss-'));
  const arquivo = path.join(pasta, 'lote.xml');
  writeFileSync(arquivo, Buffer.from(paraBytesLatin1(xml)));
  return execFileSync('xmllint', ['--noout', '--nonet', '--schema', XSD, arquivo], { encoding: 'utf8', stdio: 'pipe' });
};

test('MD5 confere com o do Node', () => {
  for (const texto of ['', 'a', 'abc', 'Clínica São José', 'x'.repeat(1000)]) {
    expect(md5(paraBytesLatin1(texto))).toBe(createHash('md5').update(Buffer.from(paraBytesLatin1(texto))).digest('hex'));
  }
});

test('lote de consultas: hash pela regra TISS, nome do arquivo e sem espaços entre as tags', () => {
  const { xml, hash, nomeArquivo, avisos } = montarLoteTiss(base('Consulta', [consulta]));
  expect(avisos).toEqual([]);
  expect(hash).toBe(hashEsperado(xml));
  expect(nomeArquivo).toBe(`000007_${hash}.xml`);
  expect(xml).not.toMatch(/>\s+</);
  expect(xml).toContain('<ans:guiaConsulta>');
  expect(xml).toContain('<ans:conselhoProfissional>06</ans:conselhoProfissional><ans:numeroConselhoProfissional>12345</ans:numeroConselhoProfissional><ans:UF>29</ans:UF>');
  expect(xml).toContain('<ans:codigoTabela>22</ans:codigoTabela><ans:codigoProcedimento>10101012</ans:codigoProcedimento><ans:valorProcedimento>150.00</ans:valorProcedimento>');
});

test('lote SP/SADT: autorização, tipo de atendimento Exame (23) e caracteres fora do ISO-8859-1', () => {
  const { xml, hash } = montarLoteTiss(base('SP/SADT', [eco]));
  expect(hash).toBe(hashEsperado(xml));
  expect(xml).toContain('<ans:dadosAutorizacao><ans:numeroGuiaOperadora>OP555</ans:numeroGuiaOperadora><ans:dataAutorizacao>2026-11-28</ans:dataAutorizacao><ans:senha>S998877</ans:senha>');
  expect(xml).toContain('<ans:tipoAtendimento>23</ans:tipoAtendimento>');
  expect(xml).toContain('transtorácico - adulto'); // travessão vira hífen
  expect(xml).toContain('Clínica CardioVida - Cardiologia &amp; Medicina');
});

test('os dois tipos de lote passam no XSD oficial da ANS (TISS 4.03.00)', () => {
  // Sem xmllint na máquina (alguns ambientes de CI), a validação fica de fora.
  if (!temXmllint) return;
  expect(() => validarNoXsd(montarLoteTiss(base('Consulta', [consulta, { ...consulta, numeroGuiaPrestador: '00000017' }])).xml)).not.toThrow();
  expect(() => validarNoXsd(montarLoteTiss(base('SP/SADT', [eco, { ...eco, numeroGuiaPrestador: '00000018', senha: null, procedimento: { ...eco.procedimento, tipo: 'Procedimento' } }])).xml)).not.toThrow();
});
