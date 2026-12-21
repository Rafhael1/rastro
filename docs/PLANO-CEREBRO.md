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
| 3 | Memória de pessoas | confirmada | `Subject.kind: 'subject' \| 'person'` e `role` | Planejada |
| 4 | Consolidação periódica | confirmada | modo `consolidate` | Planejada |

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

- Reutilizar o contrato `Subject` com `kind: 'person'` e um campo `role` opcional. Assim a sincronização, a mesclagem, a tela de linhas do tempo e `hasOrigin` servem às pessoas sem um armazenamento paralelo.
- O modo `remember` passa a propor entradas para as pessoas citadas nos trechos do dia, como papel, compromissos e preferências de trabalho, sempre com confirmação.
- **Pessoas e decisões** (`people.js`) mostra o resumo e a linha do tempo da pessoa. `relevantMemory` passa a incluir as fichas de pessoas.
- Atualizar `subjects.rs`, os tipos em `src/desktop.ts`, a mesclagem em `src/subjects-sync.ts` e os testes.

### Fase 4: consolidação periódica

- Botão **Revisar memória** em **Buscar → Linhas do tempo**, por interação explícita.
- O novo modo `consolidate` recebe as linhas do tempo ativas e o `history` das tarefas das últimas semanas. Ele propõe resumos atualizados, junção de assuntos duplicados (com `joinSubjects`), arquivamento de assuntos sem entradas há mais de 30 dias e bloqueios recorrentes (mesmo motivo ou pessoa três vezes ou mais).
- Cada proposta é confirmada individualmente, com os trechos de origem visíveis.

## Verificação por fase

Cada fase segue as verificações do `AGENTS.md`. Os fluxos de IA são testados com dados fictícios, incluindo um caso sem contexto suficiente, e os campos de entrada novos são revisados em `src-tauri/src/intelligence-modes.json`, que `server.mjs` importa.
