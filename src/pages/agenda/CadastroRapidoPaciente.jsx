import React from 'react';
import { pacientesService } from '../../services/pacientes.service';
import { mesclarPacientes, usePacientesCache } from '../../hooks/usePacientesCache';
import { dataBrasileiraParaISO, formatarCPF, formatarDataDigitada, formatarTelefone } from '../../utils/mascaras';
import { cpfValido } from '../../utils/validacaoCadastro';

// Paciente novo, cadastrado sem sair do agendamento: os mesmos dados
// mínimos do cadastro de Pacientes (nome, telefone e um identificador:
// CPF, nascimento ou nome da mãe). O restante se completa depois, em
// Pacientes.
export function CadastroRapidoPaciente({ nomeInicial = '', convenios, onCadastrado, onCancelar }) {
  const cache = usePacientesCache();
  const [dados, setDados] = React.useState({ nome: nomeInicial, telefone: '', cpf: '', nascimento: '', nomeMae: '', convenioId: '', carteirinhaNumero: '', carteirinhaValidade: '' });
  const [faltando, setFaltando] = React.useState([]);
  const [erro, setErro] = React.useState('');
  const [salvando, setSalvando] = React.useState(false);
  const mudar = (campo, valor) => setDados(d => ({ ...d, [campo]: valor }));

  const salvar = async () => {
    setErro('');
    const nascimentoISO = dados.nascimento ? dataBrasileiraParaISO(dados.nascimento) : '';
    const falta = [];
    if (dados.nome.trim().length < 2) falta.push('Nome do paciente');
    if (dados.telefone.replace(/\D/g, '').length < 10) falta.push('Telefone com DDD');
    if (!dados.cpf && !dados.nascimento && !dados.nomeMae.trim()) falta.push('CPF, data de nascimento ou nome da mãe (um deles)');
    setFaltando(falta);
    if (falta.length) return;
    if (dados.nascimento && !nascimentoISO) { setErro('Data de nascimento inválida: use DD/MM/AAAA.'); return; }
    if (dados.cpf && !cpfValido(dados.cpf)) { setErro('CPF inválido: confira os 11 dígitos. O CPF é opcional — deixe em branco se o paciente não tiver.'); return; }

    setSalvando(true);
    try {
      // Sem comTimeout por fora: o serviço repete com a mesma operação e
      // nunca duplica o cadastro (utils/operacaoCriacao).
      const criado = await pacientesService.criar({ ...dados, nascimento: nascimentoISO });
      cache?.setPacientes(prev => mesclarPacientes(prev, [criado]));
      onCadastrado(criado);
    } catch (err) {
      setErro(err.code === '23505' ? 'Já existe um paciente com este CPF. Feche e busque pelo CPF.' : (err.message || 'Não foi possível cadastrar.'));
      setSalvando(false);
    }
  };

  const rotulo = { fontSize: '14px', fontWeight: 'bold', display: 'block', marginBottom: '3px' };
  const campo = { width: '100%', padding: '7px' };
  return (
    <div role="region" aria-label="Cadastrar paciente novo" style={{ border: '1px solid #bfdbfe', backgroundColor: '#eff6ff', borderRadius: '8px', padding: '12px', margin: '4px 0 12px' }}>
      <strong style={{ display: 'block', marginBottom: '8px' }}>Paciente novo — cadastro rápido</strong>
      <div className="cadastro-rapido">
        <div>
          <label htmlFor="rapido-nome" style={rotulo}>Nome completo *</label>
          <input id="rapido-nome" value={dados.nome} onChange={e => mudar('nome', e.target.value)} style={campo} />
        </div>
        <div>
          <label htmlFor="rapido-telefone" style={rotulo}>Telefone *</label>
          <input id="rapido-telefone" inputMode="tel" value={dados.telefone} onChange={e => mudar('telefone', formatarTelefone(e.target.value))} placeholder="(71) 90000-0000" style={campo} />
        </div>
        <div>
          <label htmlFor="rapido-convenio" style={rotulo}>Convênio</label>
          <select id="rapido-convenio" value={dados.convenioId} onChange={e => mudar('convenioId', e.target.value)} style={{ width: '100%' }}>
            <option value="">Particular</option>
            {convenios.filter(c => c.ativo !== false && !c.particular).map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </div>
        {dados.convenioId && (
          <>
            <div>
              <label htmlFor="rapido-carteirinha" style={rotulo}>Nº da carteirinha</label>
              <input id="rapido-carteirinha" value={dados.carteirinhaNumero} placeholder="Como está no cartão"
                onChange={e => mudar('carteirinhaNumero', e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 20))} style={campo} />
            </div>
            <div>
              <label htmlFor="rapido-validade" style={rotulo}>Validade da carteirinha</label>
              <input id="rapido-validade" type="date" value={dados.carteirinhaValidade} onChange={e => mudar('carteirinhaValidade', e.target.value)} style={campo} />
            </div>
            <div />
          </>
        )}
        <div>
          <label htmlFor="rapido-cpf" style={rotulo}>CPF</label>
          <input id="rapido-cpf" inputMode="numeric" value={dados.cpf} onChange={e => mudar('cpf', formatarCPF(e.target.value))} placeholder="000.000.000-00" style={campo} />
        </div>
        <div>
          <label htmlFor="rapido-nascimento" style={rotulo}>Nascimento</label>
          <input id="rapido-nascimento" inputMode="numeric" value={dados.nascimento}
            onChange={e => mudar('nascimento', formatarDataDigitada(e.target.value, e.target.value.length > dados.nascimento.length))} placeholder="DD/MM/AAAA" style={campo} />
        </div>
        <div>
          <label htmlFor="rapido-mae" style={rotulo}>Nome da mãe</label>
          <input id="rapido-mae" value={dados.nomeMae} onChange={e => mudar('nomeMae', e.target.value)} style={campo} />
        </div>
      </div>
      <div style={{ fontSize: '13px', color: '#4b5563', margin: '6px 0 8px' }}>
        Obrigatórios: nome, telefone e pelo menos um entre CPF, nascimento ou nome da mãe. Endereço e o restante se completam depois, em Pacientes.
      </div>
      {faltando.length > 0 && (
        <div role="alert" style={{ color: '#b91c1c', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '6px', padding: '6px 10px', marginBottom: '8px', fontSize: '14px' }}>
          <strong>⚠ Para cadastrar, falta:</strong> {faltando.join(' · ')}.
        </div>
      )}
      {erro && <p role="alert" style={{ color: '#b91c1c', margin: '0 0 8px', fontSize: '14px', fontWeight: 'bold' }}>⚠ {erro}</p>}
      <div style={{ display: 'flex', gap: '8px' }}>
        <button type="button" onClick={salvar} disabled={salvando}
          style={{ padding: '7px 16px', backgroundColor: salvando ? '#9ca3af' : '#1d4ed8', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: salvando ? 'not-allowed' : 'pointer' }}>
          {salvando ? 'Cadastrando...' : 'Cadastrar e usar no agendamento'}
        </button>
        <button type="button" onClick={onCancelar} disabled={salvando} style={{ padding: '7px 16px', backgroundColor: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px', cursor: 'pointer' }}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
