# Plano: o cérebro do Rastro

Objetivo: a IA do Rastro construir e **usar** uma memória persistente do trabalho (assuntos, pessoas e o que o usuário aceita ou recusa) em todas as ações, com consolidação periódica e fontes verificáveis.

## Ponto de partida

- **Lembrança por significado:** o índice do diário (`semantic.js`, `vector-index.js`) alimenta a análise de anotações (`relatedHistory`) e **Perguntar ao diário**.
- **Memória de assuntos:** as **Linhas do tempo** (`subjects.js`, `subjects-closing.js`, modo `remember`) são gravadas no fechamento, com confirmação. Antes deste plano, só o modo `ask` as lia.
- **Pessoas:** existem apenas como o texto `person` das tarefas (`people.js`).
- **Sem aprendizado:** sugestões dispensadas ou editadas são esquecidas, e a IA pode repeti-las.
- **Sem consolidação:** resumos envelhecem e nada aponta bloqueios recorrentes ou assuntos duplicados.

## Política de escrita

A memória textual (resumos, entradas, fichas de pessoas) só é gravada depois da confirmação do usuário, como as Linhas do tempo. Sinais de baixo risco, como aceitar, editar ou dispensar uma sugestão e contadores, são guardados automaticamente. No desktop e na web publicada, todo envio à OpenAI continua partindo de uma interação explícita.

## Fases

| Fase | Entrega | Escrita | Mudança de contrato | Situação |
| --- | --- | --- | --- | --- |
| 1 | Memória em todas as ações | só leitura | nenhuma | Implementada |
| 2 | Aprende com o retorno | automática | armazenamento local `rastro.sinais` | Implementada |
| 3 | Memória de pessoas | confirmada | `Subject.kind?: 'person'` e `role` | Implementada |
| 4 | Consolidação periódica | confirmada | modo `consolidate` | Implementada |

### Fase 1: memória em todas as ações

`relevantMemory(texts, date, signal)` em `vector-index.js` escolhe até cinco linhas do tempo ativas próximas, pelo significado, dos textos da ação, acima do limiar do modelo. `memoryContext` em `subjects.js` envia nome, apelidos, resumo e as três entradas mais recentes, até 300 caracteres cada, apenas quando o trecho de origem ainda existe no diário.

| Modo | Textos usados para escolher a memória |
| --- | --- |
| `resolve` | Parágrafos da anotação e pendências enviadas (os mesmos de `relatedHistory`) |
| `unblock` | Título e motivo do bloqueio e a resposta do usuário |
| `week` e `draft` | Registros da semana enviados (no 1:1, só os que citam a pessoa) |

A memória entra no campo `memory`, que só vai à IA quando há linha do tempo próxima. É contexto e não pode ser citada: os esquemas de saída não mudam, e os IDs citados continuam precisando existir nas fontes enviadas. A captura rápida (`record`) continua enviando apenas o relato digitado.

### Fase 2: aprende com o retorno

[`feedback.js`](../feedback.js) guarda sinais no `localStorage`, chave `rastro.sinais`, só neste dispositivo e sem sincronização. São gravados sem confirmação, por serem de baixo risco, e o arquivo guarda os 200 mais recentes.

| Fluxo | Dispensada | Corrigida |
| --- | --- | --- |
| Análise de anotações (`resolve`) | **Dispensar** em uma sugestão. **Dispensar todas** não conta. | **Editar** aplicado com status, título, pessoa ou data diferentes do sugerido. |
| Linhas do tempo no fechamento (`remember`) | Proposta desmarcada ao confirmar o fechamento. **Fechar sem sugestões** não conta. | Proposta marcada com o nome ou o registro alterados. |

- Cada sugestão tem uma chave: na análise, a tarefa, o status proposto e o trecho, ou o título e o trecho de uma tarefa nova; nas linhas do tempo, o assunto e o registro, sem acentos nem caixa. Uma sugestão com a chave de uma dispensada não volta a aparecer.
- Os dez sinais mais recentes de cada modo vão à IA no campo `feedback` (`action`, `suggested` e, nas correções, `final`), só quando existem. A instrução pede que a IA não repita o que foi dispensado e siga o estilo das correções, sem usar o retorno como evidência.
- Aceitar sem mudanças não gera sinal: o retorno útil é o que o usuário recusou ou corrigiu.
- **Configurações → Aprendizado da IA** mostra quantas sugestões foram dispensadas e corrigidas e oferece **Limpar aprendizado**, com confirmação em dois cliques.

### Fase 3: memória de pessoas

Uma pessoa é um `Subject` com `kind: 'person'` e, opcionalmente, `role` (o papel de trabalho, até 120 caracteres). Sem `kind`, o registro é um assunto, como todos os anteriores. Como os assuntos ficam em JSON na coluna `subjects.data`, não há migração SQLite. `subjects.rs` aceita `role` só em pessoas. A mesclagem em três vias trata `kind` e `role` como os outros campos. A sincronização, `hasOrigin` e a tela de linhas do tempo servem às pessoas sem um armazenamento paralelo.

- **Fechamento:** o modo `remember` recebe, além dos candidatos mais próximos, até seis pessoas citadas pelo nome ou por outro nome nos trechos do dia. Cada proposta tem `kind` e `role`. Uma pessoa recebe só fatos de trabalho (papel, responsabilidade, compromisso, entrega, decisão ou forma de trabalhar combinada). A instrução proíbe vida pessoal, saúde, opiniões e julgamentos. A proposta aparece como **Pessoa** ou **Nova pessoa**, com o campo **Papel** editável quando a IA propõe um papel novo ou quando a pessoa é nova. Um nome novo só vira entrada de um registro existente do mesmo tipo.
- **Pessoas e decisões:** a lista une as pessoas das tarefas às fichas, comparando nome e outros nomes sem acentos nem caixa. A ficha mostra o papel, o resumo, as três entradas recentes com origem e **Ver linha do tempo**. As tarefas de uma pessoa incluem as que usam outro nome da ficha.
- **Linhas do tempo:** as pessoas ativas ficam no grupo **Pessoas** do seletor, com o papel acima do resumo e o campo **Papel** em **Organizar**. Renomear, outros nomes, juntar, mover entradas e arquivar funcionam como nos assuntos.
- **Memória nas ações:** `relevantMemory` envia, além dos registros mais próximos, até três pessoas citadas pelo nome nos textos da ação, com `kind` e `role`. O aviso "Esse assunto voltou" ignora pessoas.
- **Compatibilidade:** uma versão anterior do desktop lê as pessoas como assuntos e, ao salvar, descarta `kind` e `role`. Pela sincronização, o campo removido prevalece. Atualize todos os dispositivos antes de confirmar pessoas.

### Fase 4: consolidação periódica

A lógica fica em [`memory-review.js`](../memory-review.js), sem dependência da interface e com testes em `src/web/memory-review.test.mjs`. A tela fica em `timelines.js`.

- **Início:** o painel **Revisão da memória**, no topo de **Buscar → Linhas do tempo**, tem o botão **Revisar memória**. Quando a última revisão deste dispositivo (`rastro.memoria.revisao` no `localStorage`) tem sete dias ou mais, o Bico mostra **Revisar a memória**. Sem revisão anterior, o aviso vale a partir de uma semana depois do registro ativo mais antigo. O aviso só abre o painel: nada vai à IA até o clique.
- **Assuntos parados (regra local):** assuntos ativos sem entradas há mais de 30 dias aparecem com **Arquivar**. Pessoas não entram nessa regra, e nada sobre os assuntos parados é enviado à IA.
- **Modo `consolidate`:** recebe até 24 registros ativos, dos mais recentes, com o resumo atual, `newSinceSummary` e as quatro últimas entradas com origem (até 200 caracteres). Também recebe até 40 tarefas bloqueadas desde 56 dias atrás ou aguardando em dias desse período, só quando são três ou mais. O contexto é cortado em 45.000 caracteres, removendo os registros mais antigos.
- **Propostas:** resumos novos citando entradas do próprio registro (as fontes do resumo são as das entradas citadas), junção de pares do mesmo tipo (com `joinSubjects`) e causas de bloqueio presentes em três tarefas ou mais. Respostas que citam ids não enviados, misturam tipos ou repetem um registro ou tarefa são descartadas.
- **Confirmação:** cada proposta tem seu botão. Antes de aplicar, o Rastro confere se o registro, as fontes ou as tarefas ainda existem. A causa recorrente cria uma tarefa para hoje; a origem (`source`) cita a causa e os títulos das tarefas bloqueadas, e a pessoa e o projeto são copiados quando todas as tarefas os compartilham.
- **Aprendizado:** **Dispensar** grava um sinal no modo `consolidate` (fase 2). Propostas com a mesma chave não voltam, e as dispensas recentes vão à IA em `feedback`. Resumos usam o texto na chave, então um texto novo pode aparecer.

## Verificação por fase

Cada fase segue as verificações do `AGENTS.md`. Os fluxos de IA são testados com dados fictícios, incluindo um caso sem contexto suficiente, e os campos de entrada novos são revisados em `src-tauri/src/intelligence-modes.json`, que `server.mjs` importa.
