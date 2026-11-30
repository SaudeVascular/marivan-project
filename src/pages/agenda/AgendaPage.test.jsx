import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AgendaPage } from './AgendaPages';
import { agendamentosService } from '../../services/agendamentos.service';
import { cobrancasService } from '../../services/cobrancas.service';

jest.mock('../../services/supabase');
jest.mock('../../services/agendamentos.service', () => ({
  agendamentosService: { listarPorData: jest.fn(), listarPeriodo: () => Promise.resolve([]), ajustarProcedimento: jest.fn(), atualizarStatus: jest.fn(), criar: jest.fn() },
}));
jest.mock('../../services/procedimentos.service', () => ({
  procedimentosService: {
    catalogo: (convenio) => Promise.resolve(convenio === 'conv-1'
      ? [{ id: 'proc-1', nome: 'Consulta', valor: 180 }, { id: 'proc-2', nome: 'Retorno', valor: 90 }]
      : [{ id: 'proc-1', nome: 'Consulta', valor: 300 }, { id: 'proc-2', nome: 'Retorno', valor: 150 }]),
  },
}));
jest.mock('../../services/cobrancas.service', () => ({ cobrancasService: { pagamentosDoDia: jest.fn(), receber: jest.fn() } }));
jest.mock('../../services/convenios.service', () => ({ conveniosService: { listar: () => Promise.resolve([{ id: 'conv-1', nome: 'Convênio X', ativo: true }]) } }));
jest.mock('../../services/horarios.service', () => ({ horariosService: { listar: () => Promise.resolve([]) } }));
jest.mock('../../services/usuarios.service', () => ({ usuariosService: { listar: () => Promise.resolve([]) } }));
jest.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'rec' }, funcao: 'Recepcionista', temAcessoClinico: false }) }));
jest.mock('../../hooks/usePacientesCache', () => ({ usePacientesPorIds: () => false, useBuscaPacientes: () => ({ itens: [] }) }));
jest.mock('../../components/common/Toast', () => {
  const toast = { error: jest.fn(), warning: jest.fn(), success: jest.fn() };
  return { useToast: () => toast };
});
jest.mock('../../components/common/Layout', () => ({ Header: () => null }));

beforeEach(() => { cobrancasService.pagamentosDoDia.mockResolvedValue([]); });

const AG = { id: 'ag-1', pacienteId: 'p1', hora: '09:00', data: '2030-01-01', duracaoMin: 30, status: 'Aguardando', versao: 3, procedimentoId: 'proc-1', convenioId: 'conv-1' };

// Ajustar e receber vieram da antiga página Recepção, unida à Agenda.
test('Recepção confirma/ajusta o procedimento na chegada, com a versão da tela', async () => {
  agendamentosService.listarPorData.mockResolvedValue([AG]);
  agendamentosService.ajustarProcedimento.mockResolvedValue({ ...AG, procedimentoId: 'proc-2', versao: 4 });
  render(<MemoryRouter><AgendaPage pacientes={[{ id: 'p1', nome: 'Paciente X' }]} /></MemoryRouter>);
  await waitFor(() => expect(screen.getByRole('table', { name: 'Agendamentos do dia' })).toHaveTextContent('Consulta'));
  fireEvent.click(screen.getByRole('button', { name: 'Ajustar procedimento: Paciente X' }));
  await screen.findByRole('option', { name: 'Retorno' });
  fireEvent.change(screen.getByLabelText('Procedimento'), { target: { value: 'proc-2' } });
  expect(await screen.findByText(/R\$\s*90,00/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
  await waitFor(() => expect(agendamentosService.ajustarProcedimento).toHaveBeenCalledWith('ag-1', expect.objectContaining({ procedimentoId: 'proc-2', convenioId: 'conv-1' }), 3));
  await waitFor(() => expect(screen.queryByRole('region', { name: /Ajustar procedimento/ })).not.toBeInTheDocument());
  expect(screen.getByRole('table', { name: 'Agendamentos do dia' })).toHaveTextContent('Retorno');
});

test('Recepção recebe o particular que chegou, com desconto em %; convênio e quem não chegou não têm o botão', async () => {
  const particular = { ...AG, id: 'ag-2', convenioId: null, procedimentoId: 'proc-1', status: 'Aguardando' };
  const naoChegou = { ...particular, id: 'ag-3', status: 'Agendado' };
  agendamentosService.listarPorData.mockResolvedValue([AG, particular, naoChegou]);
  cobrancasService.pagamentosDoDia.mockResolvedValue([]);
  cobrancasService.receber.mockResolvedValue({ cobrancaId: 'c1', valor: 300, desconto: 30, valorPago: 270, formaPagamento: 'PIX' });
  render(<MemoryRouter><AgendaPage pacientes={[{ id: 'p1', nome: 'Paciente X' }]} /></MemoryRouter>);
  const botoes = await screen.findAllByRole('button', { name: /^Receber:/ });
  expect(botoes).toHaveLength(1); // nem o de convênio, nem o que não chegou
  fireEvent.click(botoes[0]);
  expect(await screen.findByText(/Valor da tabela/)).toHaveTextContent(/R\$\s*300,00/);
  fireEvent.change(screen.getByLabelText('Desconto'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('Tipo do desconto'), { target: { value: '%' } });
  expect(screen.getByText(/A pagar: R\$\s*270,00/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar recebimento' }));
  expect(cobrancasService.receber).not.toHaveBeenCalled(); // falta a forma de pagamento
  fireEvent.change(screen.getByLabelText('Forma de pagamento'), { target: { value: 'PIX' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar recebimento' }));
  await waitFor(() => expect(cobrancasService.receber).toHaveBeenCalledWith('ag-2', { desconto: 30, pagamentos: [{ forma: 'PIX', valor: 270 }] }));
  expect(await screen.findByText(/Recebido R\$\s*270,00/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Receber:/ })).not.toBeInTheDocument();
});

test('Recepção recebe em duas formas: o alerta diz quanto falta e a soma precisa conferir', async () => {
  const particular = { ...AG, id: 'ag-2', convenioId: null, procedimentoId: 'proc-1', status: 'Aguardando' };
  agendamentosService.listarPorData.mockResolvedValue([particular]);
  cobrancasService.receber.mockReset();
  cobrancasService.receber.mockResolvedValue({ cobrancaId: 'c1', valor: 300, desconto: 0, valorPago: 300, formaPagamento: 'Mais de uma forma', pagamentoDetalhe: 'Cartão de Crédito R$ 200,00 + PIX R$ 100,00' });
  render(<MemoryRouter><AgendaPage pacientes={[{ id: 'p1', nome: 'Paciente X' }]} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: /^Receber:/ }));
  await screen.findByText(/Valor da tabela/);
  fireEvent.click(screen.getByRole('button', { name: '+ Outra forma de pagamento' }));
  expect(screen.getByLabelText('Valor da forma 1')).toHaveValue(300);
  fireEvent.change(screen.getByLabelText('Forma de pagamento 1'), { target: { value: 'Cartão de Crédito' } });
  fireEvent.change(screen.getByLabelText('Valor da forma 1'), { target: { value: '200' } });
  fireEvent.change(screen.getByLabelText('Forma de pagamento 2'), { target: { value: 'PIX' } });
  fireEvent.change(screen.getByLabelText('Valor da forma 2'), { target: { value: '50' } });
  expect(screen.getByText(/Faltam R\$\s*50,00/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar recebimento' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/faltam R\$\s*50,00/);
  expect(cobrancasService.receber).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Valor da forma 2'), { target: { value: '100' } });
  expect(screen.getByText('✓ Soma confere')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar recebimento' }));
  await waitFor(() => expect(cobrancasService.receber).toHaveBeenCalledWith('ag-2', { desconto: 0, pagamentos: [{ forma: 'Cartão de Crédito', valor: 200 }, { forma: 'PIX', valor: 100 }] }));
  expect(await screen.findByText(/Cartão de Crédito R\$ 200,00 \+ PIX R\$ 100,00/)).toBeInTheDocument();
});
