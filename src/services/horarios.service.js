import { supabase } from './supabase';

// Horário de atendimento por profissional (migração 58): períodos por dia
// da semana (0 = domingo … 6 = sábado). Todos leem; só o Administrador define.
const fromDb = (h) => ({ profissionalId: h.profissional_id, diaSemana: h.dia_semana, inicio: h.inicio, fim: h.fim });

export const horariosService = {
  async listar(profissionalId) {
    let q = supabase.from('horarios_atendimento').select('profissional_id, dia_semana, inicio, fim').order('dia_semana').order('inicio');
    if (profissionalId) q = q.eq('profissional_id', profissionalId);
    const { data, error } = await q;
    if (error) throw error;
    return (data || []).map(fromDb);
  },

  // Troca todos os períodos do profissional de uma vez (tudo ou nada).
  async definir(profissionalId, periodos) {
    const { error } = await supabase.rpc('definir_horarios_atendimento', {
      p_profissional_id: profissionalId,
      p_periodos: periodos.map(p => ({ dia_semana: p.diaSemana, inicio: p.inicio, fim: p.fim })),
    });
    if (error) throw error;
  },
};

export const NOMES_DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

// "Seg, Qua 08:00–12:00, 14:00–18:00 · Sex 08:00–12:00": dias com os mesmos
// períodos ficam juntos.
export function resumoHorarios(periodos) {
  if (!periodos?.length) return '';
  const porDia = {};
  for (const p of periodos) (porDia[p.diaSemana] ||= []).push(`${p.inicio}–${p.fim}`);
  const grupos = [];
  for (const dia of [1, 2, 3, 4, 5, 6, 0]) {
    if (!porDia[dia]) continue;
    const texto = porDia[dia].sort().join(', ');
    const grupo = grupos.find(g => g.texto === texto);
    if (grupo) grupo.dias.push(CURTOS[dia]); else grupos.push({ texto, dias: [CURTOS[dia]] });
  }
  return grupos.map(g => `${g.dias.join(', ')} ${g.texto}`).join(' · ');
}
