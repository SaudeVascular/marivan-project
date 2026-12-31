import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { UsuariosPage } from './AdministracaoPages';
import { usuariosService } from '../../services/usuarios.service';
import { repasseService } from '../../services/repasse.service';
import { useToast } from '../../components/common/Toast';

jest.mock('../../services/supabase');
jest.mock('../../services/usuarios.service', () => ({ usuariosService: { listar: jest.fn(), atualizar: jest.fn(), convitesPendentes: jest.fn(), reenviarConvite: jest.fn() } }));
jest.mock('../../services/repasse.service', () => ({ repasseService: { listar: jest.fn(), salvar: jest.fn() } }));
jest.mock('../../services/horarios.service', () => ({
  ...jest.requireActual('../../services/horarios.service'),
  horariosService: { listar: jest.fn(), definir: jest.fn() },
}));
import { horariosService } from '../../services/horarios.service';
jest.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'adm' }, funcao: 'Administrador' }) }));
jest.mock('../../components/common/Layout', () => ({ Header: () => null }));
jest.mock('../../components/common/Toast', () => {
  const toast = { error: jest.fn(), warning: jest.fn(), success: jest.fn() };
  return { useToast: () => toast };
});

beforeEach(() => {
  usuariosService.listar.mockResolvedValue([
    { id: 'med-1', nome: 'Dra. Ana', email: 'ana@example.invalid', funcao: 'Médico', ativo: true, crm: '123', uf: 'BA' },
    { id: 'psi-1', nome: 'Psi. Caio', email: 'caio@example.invalid', funcao: 'Psicólogo(a)', ativo: true },
    { id: 'rec-1', nome: 'Rita', email: 'rita@example.invalid', funcao: 'Recepcionista', ativo: true },
  ]);
  repasseService.listar.mockResolvedValue([{ profissionalId: 'med-1', consulta: 60, exame: 10, procedimento: 30 }]);
  usuariosService.atualizar.mockResolvedValue();
  usuariosService.convitesPendentes.mockResolvedValue(['psi-1']);
  horariosService.listar.mockResolvedValue([{ profissionalId: 'med-1', diaSemana: 1, inicio: '08:00', fim: '12:00' }]);
  horariosService.definir.mockResolvedValue();
  repasseService.salvar.mockImplementation((id, r) => Promise.resolve({ profissionalId: id, consulta: Number(r.consulta), exame: Number(r.exame), procedimento: Number(r.procedimento) }));
});

const tela = () => render(<MemoryRouter><UsuariosPage /></MemoryRouter>);

test('cada profissional tem as próprias regras; quem não atende não tem repasse', async () => {
  tela();
  expect(await screen.findByText('Repasse: consultas 60% · exames 10% · procedimentos 30%')).toBeInTheDocument();
  expect(screen.getByText('Repasse: não definido (0%)')).toBeInTheDocument(); // psicólogo
  expect(screen.getAllByText(/^Repasse:/)).toHaveLength(2); // a recepcionista não aparece
});

test('editar o repasse grava só a regra daquele profissional, separada do perfil', async () => {
  tela();
  await screen.findByText(/consultas 60%/);
  fireEvent.click(screen.getAllByRole('button', { name: /Editar/ })[0]);
  fireEvent.change(screen.getByLabelText('Exames (%)'), { target: { value: '15' } });
  fireEvent.click(screen.getByRole('button', { name: /Salvar/ }));
  await waitFor(() => expect(repasseService.salvar).toHaveBeenCalledWith('med-1', { consulta: 60, exame: '15', procedimento: 30 }));
  expect(usuariosService.atualizar).toHaveBeenCalledWith('med-1', expect.not.objectContaining({ repasse: expect.anything() }));
  expect(await screen.findByText('Repasse: consultas 60% · exames 15% · procedimentos 30%')).toBeInTheDocument();
});

test('percentual fora de 0–100 não é enviado; sem mudança no repasse, só o perfil é salvo', async () => {
  tela();
  await screen.findByText(/consultas 60%/);
  fireEvent.click(screen.getAllByRole('button', { name: /Editar/ })[1]); // psicólogo
  fireEvent.change(screen.getByLabelText('Procedimentos (%)'), { target: { value: '120' } });
  fireEvent.click(screen.getByRole('button', { name: /Salvar/ }));
  expect(useToast().warning).toHaveBeenCalledWith('Os percentuais de repasse vão de 0 a 100.');
  expect(usuariosService.atualizar).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('Procedimentos (%)'), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: /Salvar/ }));
  await waitFor(() => expect(usuariosService.atualizar).toHaveBeenCalled());
  expect(repasseService.salvar).not.toHaveBeenCalled();
});

test('convite pendente: selo e "Reenviar convite" só para quem não ativou a conta', async () => {
  usuariosService.reenviarConvite.mockResolvedValue({ reenviado: true });
  tela();
  expect(await screen.findByText('Convite pendente')).toBeInTheDocument();
  const botoes = screen.getAllByRole('button', { name: /Reenviar convite/ });
  expect(botoes).toHaveLength(1);
  fireEvent.click(botoes[0]);
  await waitFor(() => expect(usuariosService.reenviarConvite).toHaveBeenCalledWith('psi-1'));
  expect(useToast().success).toHaveBeenCalledWith(expect.stringContaining('caio@example.invalid'));
});

test('horário de atendimento: resumo na lista; editar, copiar para a semana e salvar', async () => {
  tela();
  expect(await screen.findByText('Atende: Seg 08:00–12:00')).toBeInTheDocument();
  expect(screen.getByText('Atende: horário não cadastrado')).toBeInTheDocument(); // psicólogo
  fireEvent.click(screen.getAllByRole('button', { name: /Editar/ })[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Copiar o horário de segunda para terça a sexta' }));
  fireEvent.click(screen.getAllByRole('button', { name: '+ período' })[0]); // segunda à tarde
  fireEvent.click(screen.getByRole('button', { name: /Salvar/ }));
  await waitFor(() => expect(horariosService.definir).toHaveBeenCalled());
  const enviados = horariosService.definir.mock.calls[0][1];
  expect(enviados).toHaveLength(6);
  expect(enviados).toContainEqual({ diaSemana: 1, inicio: '14:00', fim: '18:00' });
  expect(enviados).toContainEqual({ diaSemana: 5, inicio: '08:00', fim: '12:00' });
  expect(await screen.findByText('Atende: Seg 08:00–12:00, 14:00–18:00 · Ter, Qua, Qui, Sex 08:00–12:00')).toBeInTheDocument();
});

test('horário com fim antes do início não é enviado', async () => {
  tela();
  await screen.findByText('Atende: Seg 08:00–12:00');
  fireEvent.click(screen.getAllByRole('button', { name: /Editar/ })[0]);
  fireEvent.change(screen.getByLabelText('Segunda fim 1'), { target: { value: '07:00' } });
  fireEvent.click(screen.getByRole('button', { name: /Salvar/ }));
  expect(useToast().warning).toHaveBeenCalledWith(expect.stringContaining('precisa ser depois do início'));
  expect(horariosService.definir).not.toHaveBeenCalled();
});
