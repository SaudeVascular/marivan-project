import { supabase } from './supabase';

// Bloqueios da agenda do profissional (migração 71): um ou vários dias,
// inteiros (horas vazias) ou num intervalo. Todos leem; Recepção e
// Administrador criam e desbloqueiam.
const fromDb = (b) => ({
  id: b.id,
  profissionalId: b.profissional_id,
  dataInicio: b.data_inicio,
  dataFim: b.data_fim,
  horaInicio: b.hora_inicio || '',
  horaFim: b.hora_fim || '',
  motivo: b.motivo,
});

export const bloqueiosService = {
  // Bloqueios que tocam o período [de, ate]; sem profissional, de todos.
  async listar({ profissionalId, de, ate }) {
    let q = supabase.from('agenda_bloqueios').select('*').lte('data_inicio', ate).gte('data_fim', de).order('data_inicio').order('hora_inicio', { nullsFirst: true });
    if (profissionalId) q = q.eq('profissional_id', profissionalId);
    const { data, error } = await q;
    if (error) throw error;
    return (data || []).map(fromDb);
  },

  async criar({ profissionalId, dataInicio, dataFim, horaInicio, horaFim, motivo }, userId) {
    const { data, error } = await supabase.from('agenda_bloqueios').insert([{
      profissional_id: profissionalId, data_inicio: dataInicio, data_fim: dataFim || dataInicio,
      hora_inicio: horaInicio || null, hora_fim: horaFim || null, motivo: motivo.trim(), created_by: userId,
    }]).select('*').single();
    if (error) throw error;
    return fromDb(data);
  },

  async excluir(id) {
    const { error } = await supabase.from('agenda_bloqueios').delete().eq('id', id);
    if (error) throw error;
  },
};

export const textoHorasBloqueio = (b) => (b.horaInicio ? `${b.horaInicio}–${b.horaFim}` : 'dia inteiro');
