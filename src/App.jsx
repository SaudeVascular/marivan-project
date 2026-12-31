import React from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation
} from 'react-router-dom';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { ClinicaProvider } from './hooks/useClinica';
import { ToastProvider } from './components/common/Toast';
import Login from './components/Login';
import { PacientesCacheContext } from './hooks/usePacientesCache';
import {
  ProtectedLayout,
  SomenteAdmin,
  SomenteClinico,
  SomenteMedico,
  SomenteQuemEmite,
  SomenteFinanceiro,
  SemFinanceiro,
  SomenteFinanceiroOuMedico,
  SomenteProducao,
  SomenteEnfermagem,
} from './components/guards';
// Cada página carrega só quando é aberta: o primeiro acesso baixa o
// login e a moldura, não o sistema inteiro (aviso de tamanho no build).
const pagina = (importar, nome) => React.lazy(() => importar().then(m => ({ default: m[nome] })));
const PacientesPage = pagina(() => import('./pages/pacientes/PacientesPage'), 'PacientesPage');
const ProntuarioPage = pagina(() => import('./pages/pacientes/ProntuarioPage'), 'ProntuarioPage');
const SinaisVitaisPage = pagina(() => import('./pages/enfermagem/EnfermagemPages'), 'SinaisVitaisPage');
const EnfermagemPage = pagina(() => import('./pages/enfermagem/EnfermagemPages'), 'EnfermagemPage');
const documentos = () => import('./pages/documentos/DocumentosPages');
const AtestadoPage = pagina(documentos, 'AtestadoPage');
const ReceituarioPage = pagina(documentos, 'ReceituarioPage');
const RelatorioPage = pagina(documentos, 'RelatorioPage');
const ImprimirAtendimentoPage = pagina(documentos, 'ImprimirAtendimentoPage');
const LaudoPage = pagina(documentos, 'LaudoPage');
const PedidoExamesPage = pagina(documentos, 'PedidoExamesPage');
const DocumentoPage = pagina(documentos, 'DocumentoPage');
const AgendaPage = pagina(() => import('./pages/agenda/AgendaPages'), 'AgendaPage');
const FinanceiroPage = pagina(() => import('./pages/financeiro/FinanceiroPages'), 'FinanceiroPage');
const ImprimirReciboPage = pagina(() => import('./pages/financeiro/FinanceiroPages'), 'ImprimirReciboPage');
const ConveniosTabelasPage = pagina(() => import('./pages/financeiro/ConveniosPage'), 'ConveniosTabelasPage');
const ProducaoPage = pagina(() => import('./pages/financeiro/ProducaoPage'), 'ProducaoPage');
const GuiasPage = pagina(() => import('./pages/financeiro/GuiasPage'), 'GuiasPage');
const administracao = () => import('./pages/administracao/AdministracaoPages');
const PainelAdministrativoPage = pagina(administracao, 'PainelAdministrativoPage');
const UsuariosPage = pagina(administracao, 'UsuariosPage');
const AuditoriaPage = pagina(administracao, 'AuditoriaPage');
const ConfiguracoesClinicaPage = pagina(administracao, 'ConfiguracoesClinicaPage');
const FiliaisPage = pagina(administracao, 'FiliaisPage');
const CatalogoExamesPage = pagina(administracao, 'CatalogoExamesPage');
const RedefinirSenhaPage = pagina(() => import('./pages/auth/RedefinirSenhaPage'), 'RedefinirSenhaPage');
const AtivarContaPage = pagina(() => import('./pages/auth/AtivarContaPage'), 'AtivarContaPage');
const MinhaContaPage = pagina(() => import('./pages/auth/MinhaContaPage'), 'MinhaContaPage');

// Ao entrar: Recepção e Médico começam pela Agenda; Financeiro, pelo
// Financeiro; os demais, por Pacientes.
const FUNCOES_QUE_COMECAM_NA_AGENDA = ['Médico', 'Recepcionista'];
function PaginaInicial() {
  const { funcao } = useAuth();
  if (funcao === 'Financeiro') return <Navigate to="/financeiro" replace />;
  return <Navigate to={FUNCOES_QUE_COMECAM_NA_AGENDA.includes(funcao) ? '/agenda' : '/pacientes'} replace />;
}

// Financeiro do médico é o relatório de produção: a lista de cobranças
// (só leitura) não lhe acrescentava nada. Financeiro e Administrador
// continuam na tela de gestão das cobranças.
function PaginaFinanceiro({ pacientes }) {
  const { funcao } = useAuth();
  return funcao === 'Médico' ? <Navigate to="/financeiro/producao" replace /> : <FinanceiroPage pacientes={pacientes} />;
}

function AppContent() {
  const [pacientes, setPacientes] = React.useState([]);

  // Pacientes não são mais carregados todos ao abrir (o banco limita cada
  // resposta a 1000 linhas e a lista crescia sem paginação): cada tela
  // busca no servidor o que precisa e guarda aqui — ver usePacientesCache.
  // Trocar de usuário/função recria este componente (key em
  // ConteudoDaSessao), descartando o que a sessão anterior leu.
  const cachePacientes = React.useMemo(() => ({ pacientes, setPacientes }), [pacientes]);

  return (
    <PacientesCacheContext.Provider value={cachePacientes}>
    <React.Suspense fallback={<p style={{ padding: '20px', color: '#666' }}>Carregando...</p>}>
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/ativar-conta" element={<AtivarContaPage />} />
      {/* A sessão de recuperação é criada a partir do token presente no
          link do e-mail. Esta rota não pode usar o guard das páginas comuns:
          ele pode redirecionar antes de o Supabase terminar de consumir o
          token. A chamada updateUser continua protegida pelo próprio Auth. */}
      <Route
        path="/redefinir-senha"
        element={<RedefinirSenhaPage />}
      />
      <Route path="/" element={<ProtectedLayout><PaginaInicial /></ProtectedLayout>} />
      <Route
        path="/minha-conta"
        element={
          <ProtectedLayout>
            <MinhaContaPage />
          </ProtectedLayout>
        }
      />
      <Route
        path="/laudos/:id"
        element={
          <ProtectedLayout>
            <SomenteQuemEmite tipo="Laudo">
              <LaudoPage pacientes={pacientes} setPacientes={setPacientes} />
            </SomenteQuemEmite>
          </ProtectedLayout>
        }
      />
      <Route
        path="/pedido-exames/:id"
        element={
          <ProtectedLayout>
            <SomenteQuemEmite tipo="Pedido de Exames">
              <PedidoExamesPage pacientes={pacientes} setPacientes={setPacientes} />
            </SomenteQuemEmite>
          </ProtectedLayout>
        }
      />
      <Route
        path="/imprimir/:pacienteId/:registroId"
        element={
          <ProtectedLayout>
            <SomenteClinico>
              <ImprimirAtendimentoPage />
            </SomenteClinico>
          </ProtectedLayout>
        }
      />
      <Route
        path="/painel"
        element={
          <ProtectedLayout>
            <SomenteAdmin>
              <PainelAdministrativoPage />
            </SomenteAdmin>
          </ProtectedLayout>
        }
      />
      <Route
        path="/usuarios"
        element={
          <ProtectedLayout>
            <SomenteAdmin>
              <UsuariosPage />
            </SomenteAdmin>
          </ProtectedLayout>
        }
      />
      <Route
        path="/auditoria"
        element={
          <ProtectedLayout>
            <SomenteAdmin>
              <AuditoriaPage />
            </SomenteAdmin>
          </ProtectedLayout>
        }
      />
      <Route
        path="/configuracoes"
        element={
          <ProtectedLayout>
            <SomenteAdmin>
              <ConfiguracoesClinicaPage />
            </SomenteAdmin>
          </ProtectedLayout>
        }
      />
      <Route
        path="/filiais"
        element={
          <ProtectedLayout>
            <SomenteAdmin>
              <FiliaisPage />
            </SomenteAdmin>
          </ProtectedLayout>
        }
      />
      <Route
        path="/catalogo-exames"
        element={
          <ProtectedLayout>
            <SomenteAdmin>
              <CatalogoExamesPage />
            </SomenteAdmin>
          </ProtectedLayout>
        }
      />
      <Route
        path="/pacientes"
        element={
          <ProtectedLayout>
            <SemFinanceiro>
              <PacientesPage pacientes={pacientes} setPacientes={setPacientes} />
            </SemFinanceiro>
          </ProtectedLayout>
        }
      />
      <Route
        path="/agenda"
        element={
          <ProtectedLayout>
            <SemFinanceiro>
              <AgendaPage pacientes={pacientes} />
            </SemFinanceiro>
          </ProtectedLayout>
        }
      />
      <Route
        path="/recepcao"
        // A página Recepção foi unida à Agenda: favoritos antigos vão para ela.
        element={<Navigate to="/agenda" replace />}
      />
      <Route
        path="/enfermagem"
        element={
          <ProtectedLayout>
            <SomenteEnfermagem>
              <EnfermagemPage pacientes={pacientes} />
            </SomenteEnfermagem>
          </ProtectedLayout>
        }
      />
      <Route
        path="/financeiro"
        element={
          <ProtectedLayout>
            <SomenteFinanceiroOuMedico>
              <PaginaFinanceiro pacientes={pacientes} />
            </SomenteFinanceiroOuMedico>
          </ProtectedLayout>
        }
      />
      <Route
        path="/financeiro/config"
        element={
          <ProtectedLayout>
            <SomenteFinanceiro>
              <ConveniosTabelasPage />
            </SomenteFinanceiro>
          </ProtectedLayout>
        }
      />
      <Route
        path="/financeiro/guias"
        element={
          <ProtectedLayout>
            <SomenteFinanceiro>
              <GuiasPage />
            </SomenteFinanceiro>
          </ProtectedLayout>
        }
      />
      <Route
        path="/financeiro/producao"
        element={
          <ProtectedLayout>
            <SomenteProducao>
              <ProducaoPage />
            </SomenteProducao>
          </ProtectedLayout>
        }
      />
      <Route
        path="/financeiro/recibo/:id"
        element={
          <ProtectedLayout>
            <SomenteFinanceiro>
              <ImprimirReciboPage />
            </SomenteFinanceiro>
          </ProtectedLayout>
        }
      />
      <Route
        path="/prontuario/:id"
        element={
          <ProtectedLayout>
            <SomenteClinico>
              <ProntuarioPage pacientes={pacientes} setPacientes={setPacientes} />
            </SomenteClinico>
          </ProtectedLayout>
        }
      />
      <Route
        path="/receituario/:id"
        element={
          <ProtectedLayout>
            <SomenteMedico>
              <ReceituarioPage pacientes={pacientes} setPacientes={setPacientes} />
            </SomenteMedico>
          </ProtectedLayout>
        }
      />
      <Route
        path="/prescricao/:id"
        element={
          <ProtectedLayout>
            <SomenteMedico>
              <DocumentoPage titulo="Prescrição Médica" pacientes={pacientes} />
            </SomenteMedico>
          </ProtectedLayout>
        }
      />
      <Route
        path="/atestados/:id"
        element={
          <ProtectedLayout>
            <SomenteQuemEmite tipo="Atestado">
              <AtestadoPage pacientes={pacientes} setPacientes={setPacientes} />
            </SomenteQuemEmite>
          </ProtectedLayout>
        }
      />
      <Route
        path="/sinais-vitais/:id"
        element={
          <ProtectedLayout>
            <SomenteQuemEmite tipo="Sinais Vitais">
              <SinaisVitaisPage pacientes={pacientes} setPacientes={setPacientes} />
            </SomenteQuemEmite>
          </ProtectedLayout>
        }
      />
      <Route
        path="/relatorios/:id"
        element={
          <ProtectedLayout>
            <SomenteQuemEmite tipo="Relatório">
              <RelatorioPage pacientes={pacientes} setPacientes={setPacientes} />
            </SomenteQuemEmite>
          </ProtectedLayout>
        }
      />
    </Routes>
    </React.Suspense>
    </PacientesCacheContext.Provider>
  );
}

// Remontar também ao mudar de função elimina todo o cache da sessão
// anterior, inclusive respostas tardias e conteúdo clínico já carregado.
//
// Exceto nas telas abertas pelo link do e-mail (convite e recuperação):
// elas próprias entram com a sessão do link e, ao gravar a senha,
// encerram essa sessão. Remontar nesse momento apagava a confirmação de
// sucesso e a tela, recriada, procurava de novo a sessão já encerrada —
// mostrava "convite inválido" com a senha já gravada. Não há cache de
// pacientes nessas telas.
const ROTAS_DO_LINK_DE_EMAIL = ['/ativar-conta', '/redefinir-senha'];

export function ConteudoDaSessao() {
  const { user, funcao } = useAuth();
  const { pathname } = useLocation();
  const chave = ROTAS_DO_LINK_DE_EMAIL.includes(pathname)
    ? `link:${pathname}`
    : `${user?.id || 'anonimo'}:${funcao || ''}`;
  return <AppContent key={chave} />;
}

function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <ClinicaProvider>
            <ConteudoDaSessao />
          </ClinicaProvider>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;
