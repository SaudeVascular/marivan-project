import { supabase } from './supabase';

// Guias de convênio (migração 65): nascem com a cobrança de convênio e
// listam o que falta para entrar num lote TISS.
const fromDb = (g) => ({
  id: g.id,
  cobrancaId: g.cobranca_id,
  numero: g.numero_guia_prestador,
  numeroOperadora: g.numero_guia_operadora || '',
  tipo: g.tipo,
  status: g.status,
  data: g.data_atendimento,
  valor: Number(g.valor) || 0,
  senhaAutorizacao: g.senha_autorizacao || '',
  autorizacaoValidade: g.autorizacao_validade || '',
  exigeAutorizacao: !!g.exige_autorizacao,
  pacienteId: g.paciente_id,
  paciente: g.paciente_nome || '',
  carteirinha: g.carteirinha_numero || '',
  convenioId: g.convenio_id,
  convenio: g.convenio_nome || '',
  profissional: g.profissional_nome || '',
  procedimento: g.procedimento_nome || '',
  codigo: g.procedimento_codigo || '',
  pendencias: g.pendencias || [],
  loteId: g.lote_id || null,
  loteNumero: g.lote_numero || '',
});

const loteFromDb = (l) => ({
  id: l.id,
  numero: l.numero,
  convenioId: l.convenio_id,
  convenio: l.convenios?.nome || '',
  tipo: l.tipo,
  status: l.status,
  quantidade: l.quantidade,
  valorTotal: Number(l.valor_total) || 0,
  protocolo: l.protocolo || '',
  dataEnvio: l.data_envio || '',
  criadoEm: l.created_at,
});

const limpo = (v) => String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '') || null;

export const guiasService = {
  async listar({ de, ate, convenioId }) {
    const { data, error } = await supabase.rpc('guias_do_periodo', { p_de: de, p_ate: ate, p_convenio_id: convenioId || null });
    if (error) throw error;
    return (data || []).map(fromDb);
  },

  // Só a autorização se ajusta à mão; o resto acompanha a cobrança.
  async atualizarAutorizacao(id, { senhaAutorizacao, autorizacaoValidade, numeroOperadora }) {
    const { error } = await supabase.from('guias').update({
      senha_autorizacao: limpo(senhaAutorizacao),
      autorizacao_validade: autorizacaoValidade || null,
      numero_guia_operadora: limpo(numeroOperadora),
    }).eq('id', id);
    if (error) throw error;
  },

  // Lotes (migração 66): só guias prontas, de um convênio e um tipo.
  async criarLote(convenioId, tipo, guiaIds) {
    const { data, error } = await supabase.rpc('criar_lote', { p_convenio_id: convenioId, p_tipo: tipo, p_guia_ids: guiaIds });
    if (error) throw error;
    return loteFromDb(data);
  },

  async listarLotes() {
    const { data, error } = await supabase.from('lotes').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    return (data || []).map(loteFromDb);
  },

  async dadosLote(id) {
    const { data, error } = await supabase.rpc('dados_lote_tiss', { p_lote_id: id });
    if (error) throw error;
    return data;
  },

  async cancelarLote(id) {
    const { error } = await supabase.rpc('cancelar_lote', { p_lote_id: id });
    if (error) throw error;
  },

  async marcarEnviado(id, { protocolo, dataEnvio }) {
    const { error } = await supabase.rpc('marcar_lote_enviado', { p_lote_id: id, p_protocolo: protocolo, p_data_envio: dataEnvio });
    if (error) throw error;
  },
};
