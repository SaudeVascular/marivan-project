# Roteiro de homologação acompanhada

Para fazer com a equipe antes de ampliar o uso do PEP, de preferência num
link de teste da Vercel (banco de homologação, só contas e pacientes
fictícios). Anote em cada item: data, quem fez, resultado (OK/falhou) e
o que apareceu na tela.

Para "tirar a rede": desligar o Wi-Fi do computador, ou, no Chrome,
Ferramentas do desenvolvedor → Rede → "Off-line".

## 1. Sessão

| # | Passo | Esperado |
|---|---|---|
| 1.1 | Entrar, abrir um paciente, clicar em **Sair** | Tela de login na hora |
| 1.2 | Entrar, tirar a rede, clicar em **Sair** | Tela de login na hora, com o aviso amarelo "Você saiu deste computador…" |
| 1.3 | Continuando 1.2: voltar a rede, sem recarregar a aba | O aviso amarelo some em alguns segundos |
| 1.4 | Continuando: tentar voltar para `/pacientes` pelo endereço | Volta para o login |
| 1.5 | Entrar e não mexer por 30 minutos | Sai sozinho; o login avisa "encerrada após 30 minutos de inatividade" |
| 1.6 | Repetir 1.5 com a rede tirada aos 10 minutos | Sai sozinho mesmo assim |
| 1.7 | Entrar como Médico, sair, entrar como Recepção no mesmo computador | Nenhum dado do Médico aparece (pacientes, histórico, rascunho) |
| 1.8 | Desativar uma conta (Administrador) com ela logada em outro computador | Ela não lê nem grava mais nada (o banco recusa); ao recarregar a página, vai para o login |

## 2. Senha e convite

| # | Passo | Esperado |
|---|---|---|
| 2.1 | "Esqueci minha senha" com um e-mail de teste | E-mail chega; o link abre "Redefinir senha" |
| 2.2 | Definir senha nova | Login com a senha nova funciona; a antiga não |
| 2.3 | Administrador cria um usuário novo | Convite chega; "Ativar conta" define a senha |
| 2.4 | Trocar a senha em **Minha conta** | Outras sessões abertas do mesmo usuário são encerradas |

## 3. Prontuário e rede interrompida

| # | Passo | Esperado |
|---|---|---|
| 3.1 | Digitar num atendimento e esperar 10 s | "Salvo no prontuário às…" |
| 3.2 | Tirar a rede, digitar mais, esperar | Aviso de falha; o texto continua na tela |
| 3.3 | Voltar a rede | Salva sozinho em até 30 s |
| 3.4 | Abrir o mesmo paciente em duas abas, editar o cadastro nas duas | A segunda gravação avisa do conflito, não sobrescreve |
| 3.5 | Tirar a rede e abrir um paciente pelo endereço | "Não foi possível carregar o paciente…" com **Tentar novamente** — não "Paciente não encontrado" |
| 3.6 | Finalizar e assinar | Registro fica assinado; não dá para editar, só retificar |

## 4. Documentos e impressão

| # | Passo | Esperado |
|---|---|---|
| 4.1 | Abrir Atestado com a rede tirada antes da tela carregar | Aviso de dados profissionais; Salvar e Imprimir bloqueados |
| 4.2 | Voltar a rede, **Tentar novamente** | Botões liberados; nome e registro no rodapé |
| 4.3 | Conta sem número do conselho abre um documento | Aviso pedindo para completar o cadastro; bloqueado |
| 4.4 | Imprimir receita, atestado, pedido de exames e guia SP/SADT | PDF com paciente, profissional, registro e assinatura certos |

## 5. Financeiro

| # | Passo | Esperado |
|---|---|---|
| 5.1 | Período com cobranças | Totais conferem com a soma da lista |
| 5.2 | Tirar a rede e trocar o período | "Indisponível" e o aviso, nunca R$ 0,00 |
| 5.3 | Voltar a rede, **Recarregar totais** | Totais aparecem |
| 5.4 | Financeiro → Convênios e tabelas: preencher os dados de uma operadora com CNPJ errado | Aviso "CNPJ inválido"; nada salvo |
| 5.5 | Importar a planilha da tabela do convênio (.xls ou .xlsx) com uma linha de valor errado | Prévia aponta a linha; só importa marcando "só as linhas certas" |
| 5.6 | Importar de novo com "Substituir a tabela inteira" | Pede confirmação; o que não estava no arquivo sai da tabela |
| 5.7 | Administração → Usuários: definir o repasse de dois profissionais com percentuais diferentes | Cada um mostra as próprias regras |
| 5.8 | Agendar e atender um paciente de cada profissional | A cobrança pendente traz o repasse do profissional e do tipo do procedimento |
| 5.9 | Como profissional, Relatório de produção do mês; trocar para intervalo de dias; imprimir | Só a própria produção; o papel traz o cabeçalho da clínica e o período |
| 5.10 | Como Administrador, relatório de todos e depois de um profissional e de um procedimento | Totais por profissional e por procedimento conferem com a lista; "Fica para a clínica" = produção − repasse |
| 5.11 | Recepção, na Agenda: paciente particular que chegou → **💵 Receber**, desconto de 10% e PIX | Mostra "Recebido R$ …"; no Financeiro, desconto R$ e %, valor pago e as partes da clínica e do profissional |
| 5.12 | Financeiro: cobrança de convênio → **Receber** com glosa parcial | Recebido = valor − glosa; repasse calculado sobre o recebido |
| 5.13 | Relatório de produção: trocar a visão (completo, só clínica, só profissional, por profissional, por especialidade, por tipo) | Cada visão traz as colunas certas e a soma no fim |
| 5.14 | Entrar como Recepção e depois como Médico | Os dois abrem na Agenda; o médico já filtrado na própria agenda |
| 5.15 | Agenda do dia: escolher um médico no filtro **Profissional** | Lista e calendário só com os pacientes dele; colunas Horário, Paciente, Procedimento, Profissional, Status |
| 5.16 | Paciente marcado há mais de 10 minutos sem chegar | Status "Atrasado"; **Chegou** muda para "Aguardando" |
| 5.17 | **Remarcar** um paciente para outro dia | No dia original fica "Remarcou"; no novo dia aparece como Agendado |
| 5.18 | Como Recepção, na Agenda | Botões Confirmar, Chegou, Cancelou, Faltou, Remarcar, Ajustar procedimento e (particular que chegou) Receber — nada de iniciar ou concluir atendimento |
| 5.19 | Como Médico: **Iniciar atendimento**, escrever e **Finalizar e Assinar** | Abre o prontuário; ao assinar volta para a Agenda e o paciente passa para a lista **Atendidos** |
| 5.20 | Como Médico, em **Atendidos**, **Abrir prontuário** | Abre o prontuário do paciente de novo |
| 5.21 | Como Médico, procurar o filtro de profissional | Não existe: a tela é "Minha agenda", só com os pacientes dele |
| 5.22 | Como Médico, assinar a consulta (aberta pela Agenda ou pela lista de pacientes) | Volta para a Agenda; o paciente vai para "Atendidos" com status Atendido, e a Recepção vê em até 10 s |
| 5.23 | Como Administrador com papel clínico, ver na Agenda o paciente de outro médico | Sem "Iniciar atendimento"; assinar um registro desse paciente não conclui o agendamento do outro médico |
| 5.24 | Como Recepção, abrir o endereço antigo /recepcao | Abre a Agenda; o menu não tem mais "Recepção" |
| 5.25 | Novo agendamento: clicar em Agendar sem preencher nada | Alerta "Para agendar, falta: …" com paciente, profissional e horário; os campos ficam em vermelho e saem da lista ao serem preenchidos |
| 5.26 | Novo agendamento: digitar o nome de alguém sem cadastro → "+ Cadastrar … como paciente novo" (ou "+ Paciente novo") | Cadastro rápido (nome, telefone e CPF/nascimento/mãe); ao cadastrar, o paciente já fica escolhido no agendamento e aparece em Pacientes |
| 5.27 | Recepção: particular que chegou → Receber → "+ Outra forma de pagamento", ex.: Dinheiro R$ 120 + PIX R$ 100 numa consulta de R$ 300 | Mostra "Faltam R$ 80,00" e não confirma; acertando a soma, "✓ Soma confere" e "Recebido … · Dinheiro R$ … + PIX R$ …"; no Financeiro, o detalhe da cobrança mostra as duas formas |
| 5.28 | Paciente de convênio sem carteirinha agendado hoje; como Recepção, ver a Agenda e clicar em Chegou | Linha com "⚠ Sem nº da carteirinha" e aviso ao marcar a chegada; pelo nome, o cadastro tem "Nº da carteirinha" e "Validade"; depois de salvar, a Agenda mostra "💳 número · válida até mm/aaaa" |
| 5.29 | Como Financeiro, em Convênios e tabelas, preencher "Versão TISS aceita" e "Dia do fechamento do lote"; como Administrador, preencher o CNES da clínica | Versão só no formato 0.00.00 (ex.: 4.01.00), dia de 1 a 31, CNES com 7 dígitos |
| 5.30 | Financeiro: em Convênios e tabelas, editar um exame e marcar "Exige autorização do convênio"; agendar esse exame para paciente de convênio | Na Agenda (Recepção): "⚠ Falta a senha de autorização" e o botão "🔒 Autorização"; ao salvar senha e validade, aparece "🔒 Senha … · válida até …" |
| 5.31 | Concluir o atendimento (médico assina) e, como Financeiro, abrir Financeiro → "📋 Guias de convênio" | A guia aparece (Consulta para consulta, SP/SADT para exame), com a senha; a coluna Situação lista o que falta, com link para corrigir; completando os cadastros, vira "✓ Pronta" |
| 5.32 | Financeiro → Guias de convênio, filtro num convênio com guia "✓ Pronta" → "Gerar lote de Consultas" | Confirma e baixa o arquivo `NNNNNN_hash.xml`; a guia sai das abertas e aparece em "Em lote / enviadas"; o lote aparece em "Lotes" como "Gerado — falta enviar" |
| 5.33 | No lote gerado: "Registrar envio" com o protocolo; em outro lote, "Cancelar lote" | Enviado mostra protocolo e data, guias "Enviada"; cancelado devolve as guias para abertas |
| 5.34 | (Opcional) enviar o XML no validador/portal de uma operadora de teste | Aceito sem erro de estrutura ou de hash |
| 5.35 | Num lote enviado: "Retorno e glosas" → "Registrar retorno" com valor menor que o da guia | Pede código ou motivo da glosa; salvo, a guia fica "Paga com glosa" e, no Financeiro, a cobrança aparece paga com a glosa (o repasse cai junto); com todas as guias respondidas, o lote fica "Concluído" |
| 5.36 | Na guia glosada: "Recorrer da glosa" (justificativa) e depois "Resultado do recurso" | Recurso "Em recurso"; o resultado (aceito, em parte ou negado) devolve o valor recuperado à cobrança |
| 5.37 | Entrar como Financeiro | Abre o Financeiro; o menu não tem Pacientes nem Agenda |
| 5.38 | Como Financeiro, numa guia com "Nº da carteirinha do paciente" pendente → "corrigir" | Painel com número e validade; ao salvar, a pendência some e a guia mostra 💳 com o número |
| 5.39 | Como Recepção, na Agenda: "🚫 Bloquear horários" → médico, amanhã, das 14:00 às 18:00, motivo "Congresso" (com um paciente já marcado às 15:00) | Avisa o paciente já marcado antes de bloquear; o dia mostra "Bloqueado 14:00–18:00" e o paciente com "horário bloqueado — remarcar"; no Novo agendamento, 14:00–17:30 aparecem bloqueados e não se escolhem |
| 5.40 | Bloquear vários dias (férias, dia inteiro) e depois "Desbloquear" | Os dias ficam "bloq." no calendário do médico e "bloqueado" na grade; desbloqueado, as vagas voltam |

## 6. Backup e restauração (com quem administra a Supabase)

| # | Passo | Esperado |
|---|---|---|
| 6.1 | Conferir no painel da Supabase (produção) os backups automáticos e a retenção | Backups diários listados |
| 6.2 | Restaurar um backup num projeto de teste separado (nunca sobre a produção) | Projeto sobe; contagens de pacientes e registros conferem |
| 6.3 | Registrar data, duração da restauração e quem fez | Vira a evidência de RPO/RTO do Documento Mestre |
