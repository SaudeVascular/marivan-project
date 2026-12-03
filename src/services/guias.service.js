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
};
