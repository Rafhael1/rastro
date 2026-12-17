/** Acervo fictício do protótipo. As datas são relativas a hoje para o percurso sempre terminar no dia atual. */

export function localDate(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

/** Dia útil `count` dias úteis antes de hoje. */
function workday(count) {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  while (count > 0) {
    date.setDate(date.getDate() - 1);
    if (date.getDay() % 6) count -= 1;
  }
  return localDate(date);
}

const days = [
  [0, `#permissões #pesquisa

Ficou combinado validar o fluxo de convite com três pessoas antes de mexer no resto. O roteiro está em [[Roteiro de validação]].

Ainda precisamos simplificar as permissões. A validação depende da lista que a [[Ana Prado]] vai enviar.

- [ ] Cobrar a lista de participantes da Ana
- [ ] Reescrever a tela de [[Papéis e permissões]] com dois papéis
- [x] Enviar o resumo da reunião para o time`],
  [2, `#migração #desempenho

Segundo ensaio da migração: 41 minutos, contra 3 horas do primeiro. A mudança foi gravar em lotes, como está em [[Importação em lotes]].

[[Bruno Teles]] quer repetir com o banco completo antes de marcar a data.

- [ ] Reservar a janela de migração com a operação
- [x] Registrar os tempos do ensaio em [[Ensaios de migração]]`],
  [4, `#permissões

Conversa difícil sobre papéis. Cinco papéis parecem flexíveis, mas ninguém do suporte soube explicar a diferença entre editor e gestor.

Decidimos cortar: [[Dois papéis em vez de cinco]].`],
  [7, `#busca

Testei perguntas reais no diário. “O que ficou pendente com a Ana?” funciona. “Por que desistimos do convite por e-mail?” não encontra nada, porque a decisão usa outras palavras. É o caso clássico para [[Busca por significado]].

- [ ] Comparar a busca por palavras com a busca por significado em 20 perguntas`],
  [10, `#migração

Primeiro ensaio falhou depois de 3 horas. Cada registro abria a própria transação. Anotei em [[Ensaios de migração]] e mudei o plano em [[Plano de migração]].`],
  [14, `#onboarding #pesquisa

Assisti a duas entrevistas com a [[Ana Prado]]. As duas pessoas pararam no mesmo ponto: o convite chega, mas não diz quem convidou nem para quê. Guardei as frases em [[Entrevistas com clientes]].`],
  [19, `#desempenho

A lista de clientes demora 4 segundos com 10 mil linhas. [[Bruno Teles]] achou a consulta sem índice. Ver [[Consultas lentas]].`],
  [25, `#onboarding

Desenhei o novo convite em papel. Uma tela só, com o nome de quem convidou. Segue a ideia de [[Convite por link]].`],
  [31, `#migração

Reunião de início com [[Bruno Teles]] e [[Carla Nunes]]. O sistema antigo sai do ar no fim do trimestre. Começamos por [[Plano de migração]].`],
];

const notes = [
  ['Projetos/Portal do cliente/Portal do cliente', 33, `#onboarding

O portal onde clientes convidam o próprio time e acompanham pedidos.

## Em andamento

- Convite: [[Fluxo de convite]] e [[Primeiro acesso]]
- Acesso: [[Papéis e permissões]]
- Pesquisa: [[Entrevistas com clientes]] e [[Roteiro de validação]]

## Fora desta versão

- Login com a conta da empresa
- Aplicativo de celular`],
  ['Projetos/Portal do cliente/Fluxo de convite', 27, `#onboarding

Quem convida escolhe a pessoa e o papel. Quem recebe abre o link e já entra no portal.

1. A pessoa convidada abre o link.
2. O portal mostra quem convidou e para qual empresa.
3. Ela cria a senha e chega ao [[Primeiro acesso]].

> O convite precisa responder “quem me chamou?” antes de pedir qualquer dado.

- [x] Desenhar a tela em papel
- [ ] Definir em quantos dias o link do convite expira

A escolha pelo link está em [[Convite por link]].`],
  ['Projetos/Portal do cliente/Primeiro acesso', 22, `#onboarding

O que a pessoa vê no portal logo depois de aceitar o convite.

- Um pedido de exemplo já aberto
- Nenhum passeio guiado
- Um único botão: **Criar pedido**

- [ ] Escrever o texto da tela vazia de pedidos`],
  ['Projetos/Portal do cliente/Papéis e permissões', 21, `#permissões

| Papel | Vê pedidos | Cria pedidos | Convida pessoas |
| --- | --- | --- | --- |
| Membro | Sim | Sim | Não |
| Administrador | Sim | Sim | Sim |

Antes eram cinco papéis. O motivo do corte está em [[Dois papéis em vez de cinco]].

- [ ] Confirmar com o suporte o que acontece com quem era gestor
- [ ] Testar a permissão de convidar com [[Carla Nunes]]`],
  ['Projetos/Portal do cliente/Auditoria de acesso', 12, `#permissões

Registrar quem mudou a permissão de quem e quando. Com dois papéis, o registro de acesso fica curto: pessoa, papel anterior, papel novo, data.`],
  ['Projetos/Migração de dados/Plano de migração', 30, `#migração

Levar pedidos e clientes do sistema antigo para o portal sem parar a operação.

1. Copiar os clientes
2. Copiar os pedidos em lotes, como em [[Importação em lotes]]
3. Conferir totais
4. Virar a chave

Decisão sobre a janela: [[Migrar no domingo]]. Tempos em [[Ensaios de migração]].`],
  ['Projetos/Migração de dados/Ensaios de migração', 10, `#migração

| Ensaio | Registros | Tempo | Resultado |
| --- | --- | --- | --- |
| 1 | 80 mil | 3 h 05 | Falhou na conferência |
| 2 | 80 mil | 41 min | Totais iguais |

O ganho veio de [[Importação em lotes]]. O terceiro ensaio usa o banco completo.

- [ ] Rodar o terceiro ensaio de migração com o banco completo`],
  ['Projetos/Migração de dados/Importação em lotes', 9, `#migração

Cada lote de mil registros vira uma transação. Se um lote falha, só ele volta.

\`\`\`sql
BEGIN;
INSERT INTO pedidos SELECT * FROM lote WHERE faixa = 12;
COMMIT;
\`\`\`

A mesma ideia resolve parte das [[Consultas lentas]].`],
  ['Projetos/Migração de dados/Conferência de totais', 8, `#migração

Antes de virar a chave, comparar no sistema antigo e no novo: número de clientes, número de pedidos e soma dos valores por mês. Qualquer diferença interrompe a migração.`],
  ['Projetos/Desempenho/Consultas lentas', 19, `#desempenho

- Lista de clientes: 4,1 s sem índice, 90 ms com índice por empresa
- Busca de pedidos: ainda 1,2 s

- [x] Criar o índice por empresa
- [ ] Medir a busca de pedidos com 50 mil linhas

Quem acompanha é [[Bruno Teles]]. Contexto em [[Índices em banco de dados]].`],
  ['Projetos/Desempenho/Orçamento de tempo', 15, `#desempenho

Nenhuma tela do portal pode passar de 1 segundo para mostrar a primeira informação útil. Consultas têm 200 ms. Se passar disso, vira item em [[Consultas lentas]].`],
  ['Pesquisa/Entrevistas com clientes', 14, `#pesquisa

> “Recebi um e-mail estranho e apaguei.” — cliente 2

> “Não sabia se eu podia mexer ou se ia quebrar alguma coisa.” — cliente 4

Dois temas: confiança no convite e medo de errar. O primeiro afeta o [[Fluxo de convite]]. O segundo pede [[Papéis e permissões]] mais claros.`],
  ['Pesquisa/Roteiro de validação', 3, `#pesquisa

Três pessoas, vinte minutos cada.

1. Você recebeu este convite. O que acha que é?
2. Entre e crie um pedido.
3. O que você acha que *não* pode fazer aqui?

A [[Ana Prado]] recruta as pessoas participantes.

- [ ] Preparar as contas de teste para as entrevistas`],
  ['Pesquisa/Perguntas que funcionam', 16, `#pesquisa

Perguntar sobre a última vez, nunca sobre o futuro. “Como foi a última vez que você convidou alguém?” rende história. “Você usaria isso?” rende educação.`],
  ['Decisões/Dois papéis em vez de cinco', 4, `#permissões

**Decisão:** o portal tem membro e administrador.

**Motivo:** o suporte não conseguiu explicar os outros três papéis, e as [[Entrevistas com clientes]] mostraram medo de errar.

**Rever quando:** um cliente com mais de 50 pessoas pedir um papel intermediário.`],
  ['Decisões/Convite por link', 25, `#onboarding

**Decisão:** o convite é um link que a própria pessoa envia, não um e-mail automático do portal.

**Motivo:** e-mails automáticos foram apagados ou caíram no spam. Um link enviado por alguém conhecido carrega confiança.

Vale para o [[Fluxo de convite]].`],
  ['Decisões/Migrar no domingo', 6, `#migração

**Decisão:** a migração acontece num domingo, das 8h às 12h.

**Motivo:** é a janela com menos pedidos. Com 41 minutos no último ensaio, sobra tempo para repetir uma vez.

Combinado com [[Carla Nunes]].`],
  ['Pessoas/Ana Prado', 29, `#pesquisa

Pesquisa com clientes. Recruta participantes e conduz entrevistas.

- Prefere receber o roteiro dois dias antes
- Aguardo dela: lista de participantes do [[Roteiro de validação]]`],
  ['Pessoas/Bruno Teles', 31, `#desempenho

Banco de dados. Cuida da migração e das [[Consultas lentas]].

- Gosta de ver números antes da reunião
- Próxima conversa: data do terceiro ensaio em [[Ensaios de migração]]`],
  ['Pessoas/Carla Nunes', 31, `#permissões

Suporte e operação. Primeira pessoa a saber quando um papel ou permissão confunde clientes.

- Aprova a janela de [[Migrar no domingo]]`],
  ['Estudos/Busca por significado', 18, `#busca

Um modelo transforma cada texto em um vetor, uma lista de números. Textos com sentido próximo geram vetores próximos, mesmo sem palavras em comum.

Serve para duas coisas aqui: encontrar a anotação certa e desenhar o [[Mapa de assuntos]].

Explicação mais longa em [[Vetores e distância]].`],
  ['Estudos/Vetores e distância', 17, `#busca

A semelhança entre dois vetores é o cosseno do ângulo entre eles. Perto de 1, os textos tratam do mesmo assunto. Perto de 0, não têm relação.

\`\`\`js
const semelhanca = a.reduce((soma, x, i) => soma + x * b[i], 0);
\`\`\``],
  ['Estudos/Mapa de assuntos', 13, `#busca

Se cada anotação é um vetor, dá para achatar tudo em duas dimensões e olhar de cima. Assuntos parecidos ficam vizinhos. O que parece ilha é assunto que ainda não conversa com o resto.

Depende de [[Busca por significado]].`],
  ['Estudos/Índices em banco de dados', 18, `#desempenho

Um índice troca espaço e escrita mais lenta por leitura rápida. Vale quando a consulta filtra poucas linhas de uma tabela grande.

Aplicado em [[Consultas lentas]].`],
  ['Estudos/Notas que se ligam', 11, `#busca

Uma nota por ideia, com título que diz a ideia. As ligações importam mais do que as pastas: pasta é um lugar, ligação é um motivo.`],
];

export function sampleVault() {
  const files = [
    ...days.map(([ago, text]) => ({ path: `Diário/${workday(ago)}.md`, date: workday(ago), text })),
    ...notes.map(([path, ago, text]) => ({ path: path + '.md', date: workday(ago), text })),
  ];
  return files.map(({ path, date, text }, index) => ({ id: 'n' + index, path, text, created: date }));
}
