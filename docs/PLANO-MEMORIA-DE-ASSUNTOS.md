# Plano: memória de assuntos do Bico

Objetivo: o Rastro reconhecer um assunto mesmo quando ele não é citado com as mesmas palavras e manter a linha do tempo desse assunto entre semanas, com fontes verificáveis.

Hoje nenhuma conclusão da IA persiste. Cada pedido monta o contexto por palavras em comum: `relatedHistory` em `diary-search.js` olha só 7 dias e exige palavras-chave repetidas, e `buildDiarySearch` (modo `ask`) é um índice lexical. O mapa de Notas (`notas/vetores.js`) usa TF-IDF e já marca `vectorize` como o ponto de troca por embeddings.

O plano tem duas etapas. A Etapa 1 não altera o contrato do diário e pode ser revertida. A Etapa 2 cria um registro persistido e sincronizado.

---

## Etapa 1 — Ligações por significado

### 1.1 Trechos e índice vetorial

- **Unidade indexada (trecho):** parágrafos das anotações em pedaços de até 600 caracteres, o mesmo corte das fontes do chat *(no PR 2; o PR 1 usava frases)*, decisões do fechamento e tarefas (`título · motivo · trecho de origem`). Identificador = hash do texto normalizado. Editar um trecho gera um hash novo; os hashes que deixam de existir saem do índice na próxima leitura.
- **Novo módulo `semantic.js`** (compartilhado): `excerptsOf(days)`, `cosine`, `nearest(queryVectors, candidates, { before, limit, threshold })`. Busca por força bruta: alguns milhares de trechos com 512 dimensões cabem em memória.
- **Cache derivado, sem sincronização** (pode ser recalculado): IndexedDB `rastro.vetores` em todos os ambientes, inclusive no WebView do desktop, que já guarda os hashes de Notas no IndexedDB. A chave é `modelo|hash`, então trocar de modelo não reaproveita vetores incompatíveis. Sem migração SQLite. *(Implementado no PR 1; o plano original previa uma tabela SQLite.)*

### 1.2 Provedor de embeddings por ambiente (um caminho por ambiente)

| Ambiente | Chamada | Modelo |
| --- | --- | --- |
| POC web | Nova rota `POST /api/embeddings` em `server.mjs` → Ollama `/api/embed` | `RASTRO_EMBED_MODEL` (modelo de embeddings local instalado no Ollama) |
| Desktop | Comando Rust `embed_texts` → `https://api.openai.com/v1/embeddings` | Constante fixa (por exemplo `text-embedding-3-small` com 512 dimensões), separada do seletor de chat. `validate_model` continua recusando modelos de embedding no perfil de chat. |
| Web publicada | `requestEmbeddings` em `src/web/runtime.ts`, reutilizando chave e tratamento de erro de `requestOpenAI`. A CSP já permite `api.openai.com`. | Mesma constante do desktop |

Os lotes são limitados (por exemplo, 128 trechos por requisição) e a interface avisa quando falta a chave ou o modelo.

### 1.3 Política de envio

- **Desktop e web publicada:** os vetores só são calculados dentro de ações explícitas (**Analisar anotações**, **Fechar o dia**, **Perguntar ao diário**). Cada ação vetoriza apenas os trechos sem vetor de que precisa, com um teto por ação.
- **Indexação retroativa:** um botão **Indexar diário** em **Configurações** mostra quantos trechos serão enviados antes de enviar e exibe o progresso. É a única ação que envia o diário inteiro à OpenAI, por isso fica separada e explícita.
- **POC:** pode indexar automaticamente com o Ollama local, como já acontece com a análise.

### 1.4 Uso do índice

1. **`relatedHistory` → `relatedBySimilarity`:** as consultas são os parágrafos de hoje e as pendências enviadas. Os candidatos são trechos de **qualquer data anterior** (sem a janela de 7 dias), com um limiar de similaridade e, no empate, o mais recente. Mantém o teto de 8 trechos de 260 caracteres. Substitui a seleção lexical em vez de conviver com ela.
2. **`ask`:** `buildDiarySearch` passa a ordenar as fontes pela similaridade com a pergunta (mais 0,2 × a pergunta anterior, como hoje). O catálogo de fontes e a validação de IDs não mudam.
3. **Notas:** `vectorize` em `notas/vetores.js` passa a usar o mesmo índice, e `similar` e `subjects` do mapa herdam a melhora.

### 1.5 Verificação

- `npm run test:web`: testes de `semantic.js` (corte, hash estável, ordenação, limiar, filtro de data) com vetores fixos.
- `cargo test`: montagem da requisição de embeddings e leitura da resposta sem rede.
- Navegador (POC): diário fictício de 6 semanas em que um assunto volta sem repetir palavras ("migração do banco" → "o Postgres travou"). Conferir o trecho antigo no contexto da análise, um caso sem contexto relacionado e a recarga.
- Desktop: `npm run check`, `npm run build:web` e o fluxo **Indexar diário** sem chave e com chave.
- Atualizar `docs/PROJETO.md` (Como a IA funciona, Ambientes e dados, privacidade).

---

## Etapa 2 — Memória de assuntos com linha do tempo

### 2.1 Contrato

```text
Subject {
  id: hex32, name, aliases: string[], status: 'active' | 'archived',
  createdOn, updatedOn,                      // AAAA-MM-DD
  summary?: { text, asOf, sources: Source[] },
  timeline: [{ id: hex32, on, text, sources: Source[] }]   // ordem cronológica
}
Source = { date, quote, taskId? }            // mesmo formato dos relatórios salvos
```

O centróide do assunto (média dos vetores das fontes) é derivado da Etapa 1. Não é persistido nem sincronizado.

### 2.2 Persistência e sincronização

- Desktop: migração `009_subjects.sql` *(a 009 do índice vetorial não foi necessária)* (`subjects (id TEXT PRIMARY KEY, data TEXT CHECK (json_valid(data))) STRICT`) e `src-tauri/src/subjects.rs` com struct, validação e comandos de carregar, salvar e excluir, como em `reports.rs`. Cada salvamento marca `sync_state` na mesma transação.
- Web publicada e POC: `rastro.assuntos.v1` no `localStorage`.
- Sincronização *(implementado no PR 4)*: o serviço e os clientes até a 0.11 recusam tipos de registro desconhecidos, então os assuntos usam um cofre próprio (sal `rastro-assuntos-v1`) com um único registro, como Notas. A mesclagem em três vias roda em TypeScript (`subjects.js`) nos dois ambientes e une a linha do tempo pelo `id` da entrada; em `name`, `aliases`, `status` e `summary`, prevalece o lado que mudou e, se os dois mudaram, o remoto (regra das tarefas). O Rust só valida, guarda e transporta.

### 2.3 Novo modo de IA `remember`

Fica em `intelligence-modes.json`, que o `server.mjs` já lê.

- **Entrada:** trechos do dia com IDs (`E1…`) e até 8 assuntos candidatos escolhidos pelo centróide, cada um com nome, resumo e as 3 últimas entradas.
- **Saída:**
  - `assignments: [{ excerptId, subjectId | null, newSubject?: { name } }]`
  - `entries: [{ subjectRef, text, sources: [excerptId] }]`
  - `summaries: [{ subjectRef, text, sources }]`
  - Com limites em `maxItems`.
- **Instrução:** registrar só mudanças de estado (decisão, avanço, bloqueio, retomada), não repetir o resumo e criar assunto novo só quando nenhum candidato servir.

### 2.4 Fluxo: proposta no **Fechar o dia**

- *(Implementado no PR 5)* Um botão **Sugerir assuntos** no fechamento chama `remember` nos três ambientes: abrir o fechamento não envia nada à IA. Os candidatos são todos os assuntos ativos, ou os oito mais próximos dos trechos do dia pelo índice, usando como texto do assunto o nome, os apelidos, o resumo e as últimas entradas. A saída tem uma proposta por assunto (`subject`, `name`, `entry`, `sources`, `summary`).
- Uma seção **Assuntos** no diálogo mostra cada proposta ("Adicionar a *Migração do banco*: …", "Novo assunto: …") com caixa de seleção e texto editável. Uma opção **Aceitar todas** evita o atrito diário.
- Ao confirmar, a interface valida tudo antes de gravar: IDs de trechos e assuntos pertencem ao conjunto enviado, cada citação ainda existe literalmente no dia de origem (reutilizando `findEvidence`) e as datas são ≤ a data aberta. O que falhar é descartado com aviso. **Fechar sem sugestões** ignora a seção.

### 2.5 Consumo da memória

*(PR 6)* Na interface, a memória se chama **Linhas do tempo**, porque “assunto” já é a categoria das tarefas. Só **Perguntar ao diário** recebe as entradas, como registros da seção **Linhas do tempo** ranqueados com os demais; `resolve`, `plan`, `week` e `draft` ficaram de fora: a análise já recebe o histórico pelo significado e os demais modos trabalham sobre um período. A tela fica em **Buscar → Linhas do tempo**.


- `resolve`, `ask`, `plan`, `week` e `draft` recebem `subjects` com até 3 assuntos mais próximos das anotações ou da pergunta: nome, resumo e as 5 últimas entradas.
- As entradas entram no catálogo de fontes com a seção **Assunto**, apontando para a data e o trecho originais. Assim, citações continuam válidas e abrem o registro original.
- **Bico:** um sinal local, sem IA, quando a análise de hoje se aproxima de um assunto parado há mais de 14 dias: "Esse assunto voltou: *X* (última vez em dd/mm)". Abre a linha do tempo.

### 2.6 Tela **Buscar → Assuntos**

- Lista com a última atividade. A linha do tempo de cada assunto tem links para os originais.
- Ações: renomear, juntar (une linhas do tempo e apelidos), mover uma entrada para outro assunto, excluir uma entrada, arquivar.
- Uma entrada cujas fontes foram todas removidas aparece como "origem removida" e sai do contexto enviado à IA. O resumo é refeito no próximo fechamento.
- Rótulos acessíveis, teclado e tela estreita, seguindo os componentes de `styles.css`.

### 2.7 Verificação

- `cargo test`: migração 009, ida e volta e validação de `Subject`. A mesclagem é testada em `npm run test:web`.
- `npm run test:web`: paridade da mesclagem, validação da resposta de `remember` (ID inexistente, citação alterada, data futura).
- Navegador (POC, dados fictícios): três fechamentos em semanas diferentes do mesmo assunto sem palavras em comum. Conferir a linha do tempo, o sinal do Bico, a resposta do chat citando uma entrada antiga, o caso com contexto insuficiente (nenhum assunto proposto), a exclusão da origem e a recarga.
- Desktop: `npm run check`, `npm run build:web`, `cargo test --locked` e sincronização entre dois dispositivos com o serviço local (`cloud/README.md`).
- Atualizar `docs/PROJETO.md` (fluxo, contrato do diário, sincronização, limites).

---

## Sequência de PRs

| PR | Conteúdo | Depende de |
| --- | --- | --- |
| 1 | Provedores de embeddings, cache no IndexedDB, **Indexar diário** | — |
| 2 | `relatedBySimilarity` na análise e ordenação semântica no `ask` | 1 |
| 3 | `vectorize` de Notas sobre o índice *(adiado: o mapa passaria a exigir chave da OpenAI)* | 1 |
| 4 | Contrato `Subject`, migração 009, armazenamento web, cofre de assuntos na sincronização | — (pode correr em paralelo a 1–3) |
| 5 | Modo `remember` e seção **Assuntos** no fechamento | 2, 4 |
| 6 | Consumo nos modos de IA, tela **Assuntos**, sinal do Bico | 5 |

## Decisões em aberto

1. **Privacidade:** a indexação retroativa envia todos os trechos à OpenAI (endpoint de embeddings). Isso amplia a política atual, que envia só o contexto selecionado por ação. Alternativa: indexar só o que cada ação explícita precisa, e o histórico antigo entra aos poucos.
2. **Modelos:** qual modelo de embeddings usar na OpenAI e no Ollama, e quantas dimensões.
3. **Confirmação:** propor assuntos a cada fechamento com **Aceitar todas** ou só quando houver assunto novo ou mudança de resumo.
4. **Sincronizar assuntos:** sim por padrão, porque o diário já sincroniza. A outra opção é manter local por dispositivo.
5. **Sem caminho lexical paralelo:** a Etapa 1 substitui a seleção por palavras. Sem vetores (sem chave), as ações de IA já não funcionam, então não há fallback a manter.
