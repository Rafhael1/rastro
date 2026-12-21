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
| 2 | Aprende com o retorno | automática | armazenamento local `rastro.sinais` | Planejada |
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

- Registrar automaticamente o aceite, a edição e a dispensa de cada sugestão. A assinatura combina o tipo, `titleKey`, o hash da evidência e o ID da tarefa.
- Antes de exibir sugestões, descartar as idênticas a uma dispensada.
- Enviar até dez dispensas ou edições recentes como `feedback` aos modos `resolve` e `remember`, como exemplos do que evitar e de como o usuário prefere escrever os títulos.
- Em **Configurações**, mostrar quantos sinais estão guardados e oferecer **Limpar aprendizado**. Decidir nesta fase se os sinais sincronizam ou ficam só no dispositivo.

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
