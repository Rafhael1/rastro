# Notas: arquivos .md e mapa de assuntos

No desktop, **Notas**, na barra lateral, abre na área principal do Rastro e lê e grava arquivos `.md` em uma pasta escolhida por você. Pode ser uma pasta vazia ou um vault do Obsidian. Os arquivos são a fonte primária: o SQLite guarda só o caminho da pasta (tabela `vault`, migração 008). Na versão web publicada, **Notas** usa o mesmo editor, árvore e mapa com armazenamento local no IndexedDB (`rastro.notas`, em [`banco.js`](../notas/banco.js) e [`navegador.js`](../notas/navegador.js)), importação de arquivos ou pastas `.md` e opção **Baixar .md**.

Os dias permanecem guardados apenas no armazenamento do diário (SQLite no desktop, IndexedDB `rastro.diario` na versão web) e entram em **Notas** como uma projeção somente leitura (`Diário/AAAA-MM-DD`), sem gravar arquivos `.md` duplicados. Arquivos `AAAA-MM-DD.md` que já existirem na pasta continuam como notas normais editáveis; quando coincidem com a data de um dia do diário, a leitura do dia mostra um atalho para abrir a nota do acervo.

## Ideia

Tudo o que você escreve vira um arquivo `.md`, inclusive os dias do diário. O mapa mostra esses arquivos como uma rede neural:

| No mapa | Significado |
| --- | --- |
| Distância entre neurônios | Semelhança do texto e ligações entre as notas |
| Brilho em volta das notas (Concentração de notas) | Onde as notas se acumulam: quanto mais notas e ligações, mais intenso |
| Nome em versalete | Assunto (região), vindo da primeira `#etiqueta` da nota |
| Neurônio com dendritos | Nota do acervo; cresce com o número de ligações |
| Sinapse azul curva | Ligação escrita, `[[nota]]`; sinais percorrem as sinapses e, na nota em foco, saem dela continuamente |
| Linha azul pontilhada | Assunto parecido, ainda sem ligação |
| Traçado na cor de destaque | Percurso dos dias em ordem; o dia mais recente tem anel duplo pulsante |

Com **Reduzir movimento** ativo no sistema, ou acima de 400 notas visíveis, os sinais e o pulso ficam parados. As fontes continuam as do Rastro (Literata e Atkinson Hyperlegible Next).

## O que dá para fazer

- **Árvore:** grupo fixo **Diário** no topo (recolhido por padrão, do dia mais recente ao mais antigo) e pastas/notas do acervo com criar, renomear, mover (arrastando ou pelo menu), excluir com desfazer e importar arquivos `.md`. Renomear ou mover atualiza os `[[links]]`.
- **Hoje + Notas:** no editor de **Hoje**, `[[` autocompleta notas do acervo, a faixa **Ligações** lista chips para as notas citadas no dia, e tarefas cuja pessoa ou projeto tenham nota homônima exibem **Abrir nota** (também em **Pessoas e decisões** e **Projetos e assuntos**). Na análise de anotações em **Hoje**, com o acervo aberto, a IA também pode sugerir criar uma nota nova ou acrescentar uma seção datada em uma nota existente sem enviar o corpo das notas. Em **Notas**, abrir um dia mostra a leitura do registro e suas tarefas com o botão **Editar no Hoje**.
- **Notas:** modos Ler e Escrever, autocompletar em `[[`, continuação de listas, tarefas, tabelas, código, citações, etiquetas (`#etiqueta` e `##assunto`, sem colidir com cabeçalhos `## Título`) e propriedades do Obsidian (ocultas na leitura). No mapa de assuntos, as regiões continuam sendo definidas pelas `#etiquetas` simples.
- **Imagens:** no modo Escrever, cole, arraste para o texto ou use **Inserir imagem** (PNG, JPG, GIF, WebP, AVIF, BMP ou SVG, até 10 MB cada). A imagem é salva como arquivo na pasta da nota, com um nome único no acervo, e entra no texto como `![[nome.png]]`. O modo Ler mostra `![[nome.png]]`, `![[nome.png|300]]` (largura) e `![texto](pasta/nome.png)`, procurando ao lado da nota, pelo caminho completo e pelo nome em qualquer pasta, como o Obsidian. Uma imagem que não está no dispositivo aparece como aviso. Excluir a nota não apaga as imagens.
- **Reescrever:** no modo Escrever, melhora, encurta ou organiza em tópicos a seleção ou a nota inteira com IA. Veja [Reescrever com IA](#reescrever-com-ia).
- **Mapa:** abrir notas e dias, arrastar uma nota até outra para ligá-las, filtrar camadas e voltar no tempo com **Refazer percurso** sobre o traçado cronológico dos dias do diário.
- **Conexões:** **Citada no diário** (dias que ligam ou mencionam a nota), **Tarefas** (tarefas do diário ligadas à pessoa ou projeto da nota, com **Abrir dia**), quem cita a nota, quem a menciona sem ligar e quem fala de algo parecido, com as palavras em comum e o botão **Ligar**.
- **Busca unificada (⌘K e Buscar):** encontra dias do diário e notas do acervo na mesma lista, identificados por tipo, aceita busca por `#etiqueta` e `##assunto` (inclusive nos dias projetados `Diário/AAAA-MM-DD`) ou cria uma nota nova.
- **Pendências:** reúne os `- [ ]` de todo o acervo.
- **Levar para Hoje:** em Ler e em Pendências, cada `- [ ]` em aberto tem um botão que cria a tarefa no diário de hoje. Veja [Conversas e combinados](#conversas-e-combinados).

## Blocos vivos

Um bloco mostra, dentro de uma nota, registros que continuam no diário. A nota guarda só o filtro, e o diário segue como única fonte: o que você muda no bloco aparece em **Hoje**, e o que muda em **Hoje** aparece no bloco.

````md
```rastro
tarefas
projeto: Portal do cliente
```
````

| Primeira linha | Filtros | O que aparece |
| --- | --- | --- |
| `tarefas` | `projeto:`, `pessoa:` e `assunto:`, combináveis. Sem filtro, todas. | Pendências de qualquer dia, do mais recente ao mais antigo, e depois as concluídas nos últimos 7 dias. Tarefas reprogramadas aparecem só no dia de destino. |
| `decisões` | `citam:` com um projeto, uma pessoa ou um termo. Sem filtro, todas. | Decisões dos fechamentos que contêm o termo inteiro no texto ou no motivo, ou que vieram de uma linha com esse `#projeto` ou `##assunto`. Somente leitura. |

- **Inserir:** no modo Escrever, digite `/` no início de uma linha e escolha o bloco. Se a nota tem o nome de um projeto, pessoa ou assunto do diário, o filtro já vem preenchido. Na linha do filtro, o editor sugere os nomes usados no diário.
- **Usar:** no modo Ler, o seletor muda o status com a data de hoje, mesmo em tarefas de outros dias (mudar para **Concluída** conclui imediatamente, sem modal, e tarefas concluídas exibem a anotação de conclusão nos metadados quando existir). Escolher **Aguardando** em uma tarefa sem pessoa abre o formulário dela em **Hoje**. **Nova tarefa para hoje** cria a tarefa no diário de hoje com o projeto, a pessoa e o assunto do filtro. Clicar no título abre o dia do registro.
- **Comparação:** projetos seguem a regra de `#projeto` (`novo-onboarding` corresponde a “Novo onboarding”) e assuntos seguem a regra de `##assunto` (`##novo-fluxo` corresponde a “Novo fluxo”, ignorando acentos, caixa e hífens). Pessoas ignoram acentos e caixa. Os outros nomes de uma ficha de pessoa não entram na comparação.
- **Erros:** um tipo ou filtro desconhecido, ou um filtro sem valor, mostra o que corrigir e o texto do bloco.

As tarefas de um bloco não se repetem em **Conexões → Tarefas** durante a leitura. O filtro e o desenho ficam em [`blocos.js`](../notas/blocos.js), e as mudanças passam pelas mesmas funções de [`app.js`](../app.js) que **Hoje** usa.

## Conversas e combinados

Cada pessoa tem uma nota só. Os blocos vivos ficam no alto, e cada conversa é uma seção com a data, da mais recente à mais antiga. Nada é enviado à IA, a não ser quando você usa [Reescrever](#reescrever-com-ia) na nota.

**Anotar conversa**, em **Buscar → Pessoas e decisões**, abre a nota da pessoa em Escrever, com o cursor na conversa de hoje:

| Situação | O que acontece |
| --- | --- |
| A pessoa não tem nota | Cria a nota na raiz do acervo, com os blocos de tarefas e decisões e o título `## 23 de dezembro de 2026`. |
| A nota já existe | Adiciona a conversa de hoje acima da mais recente ou, sem nenhuma, no fim. O resto do texto não muda, e o aviso permite desfazer. |
| A nota não tem bloco de tarefas | Adiciona também os dois blocos, logo acima da conversa. |
| A conversa de hoje já existe | Não muda a nota. O cursor vai para o fim da conversa. |

**Levar para Hoje** cria uma tarefa **Em aberto** no diário de hoje. O título é o texto do item, sem marcação, até 100 caracteres. O projeto, a pessoa e o assunto vêm do primeiro bloco `tarefas` da nota; sem esse bloco, a tarefa tem só o título. O item deixa de ser pendência da nota e passa a ligar ao dia:

```md
- [ ] Enviar a proposta
- Enviar a proposta · [[2026-12-23|23 dez]]
```

**Desfazer** repõe o item e retira a tarefa. Se a tarefa ou a nota mudou nesse meio-tempo, a tarefa continua em Hoje. Quando a outra pessoa é quem deve algo, mude a tarefa para **Aguardando** no bloco.

O bloco compara o nome exato da pessoa. Se a ficha dela tem outros nomes, as tarefas registradas com eles aparecem na ficha, mas não na nota.

O texto das conversas é tratado em [`conversas.js`](../notas/conversas.js), que também reconhece títulos com ligação para o dia (`## 23 de dezembro de 2026 · [[2026-12-23|23 dez]]`) ao abrir uma conversa existente.

## Reescrever com IA

No modo Escrever, **Reescrever** abre um menu com **Melhorar**, **Encurtar** e **Organizar em tópicos**. O menu informa se vale para a seleção ou para a nota inteira e que o texto vai para a OpenAI. Escolher uma opção já envia o pedido, também em notas de pessoas.

O diálogo mostra o original e a proposta lado a lado. **Substituir** troca só o texto enviado, **Tentar de novo** pede outra versão, e **Descartar** ou Esc fecha sem mudar a nota. Depois da troca, o aviso e ⌘Z desfazem. Se a nota mudou enquanto o diálogo estava aberto, nada é substituído.

| Conteúdo | O que acontece |
| --- | --- |
| Texto e título da nota | São enviados ao modo `rewrite`, até 12.000 caracteres de texto. Acima disso, o Rastro pede um trecho menor. O resto da nota, as notas ligadas e o diário não são enviados. |
| Propriedades do Obsidian | Não são enviadas nem alteradas. |
| Blocos vivos e código entre linhas de três crases | Vão como marcadores e voltam iguais. Um bloco selecionado pela metade entra inteiro. Se a IA perder, repetir ou criar um bloco, a proposta é recusada. |
| Ligações, imagens, etiquetas e tarefas | São enviadas. O diálogo lista as que saem ou entram e a mudança no número de tarefas, e você decide. |

Os dias do diário mostrados em Notas são somente leitura e não têm a opção. A separação do texto e as conferências ficam em [`reescrita.js`](../notas/reescrita.js).

## Sugestões de nota na análise do diário

Quando o acervo de **Notas** está aberto (no desktop e na versão web publicada; nunca na POC web nem quando o acervo está fechado), **Analisar anotações** em **Hoje** (modo `resolve`) também pode sugerir criar uma nota nova ou acrescentar uma seção datada em uma nota existente.

| O que vai para a IA | Como é montado |
| --- | --- |
| Pastas (`folders`) | Caminhos das pastas existentes no acervo (sem entradas vazias), ordenados. |
| Notas (`notes`) | Até 30 notas do acervo (excluindo dias projetados `Diário/AAAA-MM-DD`), priorizadas no dispositivo por TF-IDF contra a anotação do dia, com reforço para notas citadas em `[[nota]]` ou pelo nome. Cada item leva apenas `{ id, path, tags }` (até 8 etiquetas por nota) — **o corpo das notas (`note.text`) nunca é enviado**. |
| Etiquetas (`tags`) | Até 30 etiquetas mais frequentes no acervo (sem `#`). |

Se o pedido se aproximar do limite de 50.000 bytes, o catálogo é aparado progressivamente (notas menos relevantes, etiquetas e pastas). A IA pode propor até 3 sugestões para conteúdo durável de referência (reuniões, especificações, ideias, aprendizados, decisões com contexto) ou atualização relevante de uma nota existente, ignorando rotina e lembretes puros; o mesmo trecho do diário pode gerar tarefas e uma sugestão de nota ao mesmo tempo.

- **Confirmar e editar:** cada sugestão aparece abaixo das anotações em **Hoje** com o selo **Nova nota** ou **Acrescentar na nota**, prévia do Markdown, o trecho literal de evidência e ações para confirmar em um clique (**Criar nota** / **Acrescentar**), **Editar** (permite alternar entre criar e acrescentar em qualquer nota do acervo, escolher pasta ou nota de destino, título e conteúdo Markdown) ou **Dispensar**. A proteção contra clique duplo bloqueia reenvios enquanto a gravação roda.
- **Formato e ordem cronológica:** ao criar uma nota, o link `[[AAAA-MM-DD|DD mmm]]` é acrescentado ao fim quando ainda não estiver no texto. Ao acrescentar em uma nota existente, o conteúdo entra sob `## DD de mês de AAAA · [[AAAA-MM-DD|DD mmm]]` em ordem cronológica reversa (ignorando frontmatter YAML e blocos de código, ou no fim da seção da mesma data quando ela já existe).
- **Permanência em Hoje e histórico:** confirmar ou editar uma sugestão grava no acervo sem sair de **Hoje**, deixa o texto do diário intacto e mostra um aviso com **Abrir nota**. Sugestões de nota não entram em **Fechar o dia**, são filtradas em reanálises quando já constam na nota e têm dispensas e edições registradas em `rastro.sinais` para orientar análises futuras. A preparação do catálogo, a formatação das seções datadas e a deduplicação local ficam em [`sugestoes.js`](../notas/sugestoes.js), conectadas ao diário pela ponte em [`src/notes.ts`](../src/notes.ts).

## Gravação

- O Rust ([`vault.rs`](../src-tauri/src/vault.rs)) escolhe a pasta pelo seletor do sistema e aceita da interface só caminhos relativos, sem itens ocultos nem atalhos.
- A interface muda na hora, e uma fila ([`acervo-aberto.js`](../notas/acervo-aberto.js)) repete as mudanças no disco, em ordem. O texto é gravado meio segundo após a digitação, ao trocar de seção, ao sair da janela e ao fechar.
- Cada gravação confere se o arquivo ainda é o que o Rastro leu. Se outro editor o mudou, a versão da pasta fica no lugar e a sua é salva como `Nome (cópia do Rastro).md`.
- Ao voltar para Notas ou reativar a janela, o Rastro lê de novo a pasta.
- Itens excluídos vão para `.trash`, dentro da própria pasta. Pastas são movidas e excluídas inteiras, com imagens e outros arquivos. O Rastro não esvazia `.trash`.
- Arquivos que não são UTF-8 ficam fora do mapa e não são alterados.
- Imagens são criadas uma vez, sem sobrescrever arquivos, pela operação `image` de `change_vault`, e lidas como bytes por `read_vault_image`. A árvore não lista imagens; mover ou excluir uma pasta leva as imagens junto.

## Limites

- A semelhança é TF-IDF, calculada no dispositivo. Ela aproxima textos com as mesmas palavras, não com o mesmo sentido. Esse cálculo não envia nada à OpenAI.
- A sincronização de Notas é opcional e precisa ser ativada em cada dispositivo com **Configurações → Sincronizar Notas neste dispositivo**, usando a mesma chave `RSTR-…` do diário. O acervo inteiro viaja cifrado em um cofre próprio (sal `rastro-notas-v1`) e em um único registro de até 16 MiB ([`mesclar.js`](../notas/mesclar.js), [`notes-sync.ts`](../src/notes-sync.ts) e [`sync_notes.rs`](../src-tauri/src/sync_notes.rs)). Exclusões também são sincronizadas; edições simultâneas preservam a versão remota no caminho original e salvam a cópia local como `Nome (conflito N).md`. Trocar a pasta no desktop desativa a sincronização de Notas até ser reativada. As imagens ficam só no dispositivo em que foram adicionadas (arquivos na pasta no desktop, IndexedDB na versão web) e não entram na sincronização; nos outros dispositivos aparecem como aviso.
- No Linux, editar uma nota renova a data de criação do arquivo, usada na linha do tempo. Dias do diário usam a data do nome.
- O mapa compara todas as notas entre si. Acima de cerca de mil notas, o cálculo precisa sair da linha principal.
- Fora do Rastro (no Obsidian ou em **Baixar .md**), um bloco vivo aparece como código com o filtro, sem as tarefas. Nos dias projetados do diário e no editor de **Hoje**, ele também fica como texto.
- A POC web (`node server.mjs`) não inclui Notas.

## Desenvolvimento

`npm run dev:pwa` abre a interface no navegador usando o armazenamento local em `rastro.notas` (vazio em um perfil novo). `npm run test:web` cobre a fila de gravação ([`acervo-aberto.test.mjs`](../notas/acervo-aberto.test.mjs)), a mesclagem de Notas ([`mesclar.test.mjs`](../notas/mesclar.test.mjs)), os blocos vivos ([`blocos.test.mjs`](../notas/blocos.test.mjs)), as conversas ([`conversas.test.mjs`](../notas/conversas.test.mjs)), a reescrita ([`reescrita.test.mjs`](../notas/reescrita.test.mjs)), as sugestões de nota ([`sugestoes.test.mjs`](../notas/sugestoes.test.mjs)) e o índice entre dias e notas ([`vetores.test.mjs`](../notas/vetores.test.mjs)).

Para rodar o desktop sem tocar no seu diário, use outro identificador. A migração 008 impede versões anteriores do Rastro de abrir o banco:

```bash
npx tauri dev --config '{"identifier":"com.rafhael.rastro.teste"}'
```

## Próximos passos

1. **Embeddings.** Trocar `vectorize` em [`vetores.js`](../notas/vetores.js) por vetores guardados localmente, como na fase 5b do [plano do assistente](PLANO-ASSISTENTE.md). Indexar com a OpenAI envia o texto de todas as notas e precisa partir de uma ação explícita. Um modelo local evita esse envio.
