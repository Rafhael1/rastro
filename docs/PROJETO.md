# Rastro

Rastro é um diário pessoal de trabalho com IA. Ele ajuda a registrar acontecimentos, decisões e tarefas ao longo do dia, recuperar o contexto das pendências no próximo dia de trabalho e preparar atualizações a partir do próprio diário.

A experiência central é simples. Você escreve no diário, revisa o que vale guardar no fechamento e retoma cada pendência com a pergunta e a anotação que explicam sua origem. A interface é em português brasileiro e foi implementada em HTML, CSS e JavaScript puro. A POC web, a versão web publicada e o aplicativo desktop compartilham essa interface.

## Fluxo de uso

1. **Durante o dia**, escreva nas anotações e acompanhe as tarefas na tela principal. Ao criar ou editar uma tarefa, preencha **Projeto** para indicar a frente de trabalho e **Assunto** para indicar o tema específico. Em **Projetos e assuntos**, use os filtros para consultar tarefas de vários dias e abrir o registro de origem. Abra **Assistente de trabalho** para transformar um relato em anotação e, quando houver uma ação explícita, em tarefa ou lembrete. Revise o texto, a data e os itens antes de salvar. Use **Bloqueada** para registrar um impedimento e, se houver, seu motivo.
2. **Em Fechar o dia**, revise as sugestões de decisões, tarefas e bloqueios. Selecione o que vai guardar e defina quando revisar cada bloqueio. Em cada decisão, registre opcionalmente o motivo em **Por quê** e uma data em **Revisar em**. Você também pode confirmar o fechamento sem selecionar sugestões.
3. **Abra Retomadas e lembretes** para ver os acompanhamentos agendados e retomar pendências anteriores. Você pode concluir, desbloquear, trazer uma tarefa de outro dia ou reagendar a revisão. Na **Assistente de trabalho**, use **Sugerir próximos passos** para pedir até três ações baseadas nas pendências e anotações recentes.
4. **Em Pessoas e decisões**, escolha uma pessoa para ver o que você deve a ela, o que aguarda dela, o que foi concluído com ela nos últimos 30 dias e as decisões que a citam. **Preparar 1:1** abre o rascunho da semana na Inteligência só com registros que citam a pessoa. A lista de decisões tem busca, e as decisões com data de revisão vencida pedem **Mantida** ou **Revisar**, que cria uma tarefa de revisão para hoje.
5. **Em Inteligência**, consulte o histórico, gere um resumo semanal, capture tarefas em linguagem natural ou prepare um texto para compartilhar.
6. **Em Configurações**, escolha a paleta de cores em **Aparência**. No desktop, use **Gerenciar OpenAI** para abrir os campos de modelo e chave da API e **Barra de menus** para manter o Rastro em execução ao fechar a janela. Em **Sincronização**, ative a sincronização ou conecte este computador com uma chave existente.

## Funcionalidades planejadas e implementadas

| Funcionalidade | Comportamento na versão atual |
| --- | --- |
| Diário por data | Anotações livres com salvamento automático, contagem de palavras e controles para ampliar o editor, inserir lista e horário. Em uma lista, Enter continua os marcadores e Enter em um item vazio encerra a lista. |
| Anexos | Use **Anexar arquivos** nas anotações ou ao criar e editar uma tarefa. Cada arquivo pode ter até 2 MB. Clique no nome para visualizar imagens, PDFs e textos, ou use **Baixar arquivo** para qualquer formato. Os anexos das anotações são salvos com o dia. Nas tarefas, as alterações são aplicadas ao salvar a edição, e os anexos acompanham a tarefa quando ela é trazida para outro dia. |
| Histórico e calendário | Registros recentes, lista de datas com conteúdo, seletor de data e navegação entre dias. Abaixo da data, uma faixa mostra a semana de segunda a domingo do dia aberto. Cada dia indica se tem anotações e quantas tarefas tem, com as concluídas em verde, e abre o registro ao clicar. A referência de hoje é atualizada pela data do dispositivo. |
| Tarefas do dia | Criar, editar, excluir e concluir tarefas. Uma tarefa tem título, status e campos opcionais de projeto e assunto. O seletor na própria lista muda o status e a caixa de conclusão permite concluir ou reabrir em um clique. O motivo do bloqueio e a data de revisão aparecem junto ao título quando disponíveis. |
| Projetos e assuntos | Um projeto reúne tarefas de vários assuntos. Uma tarefa também pode ter apenas um projeto ou apenas um assunto. O formulário sugere nomes a partir das tarefas do diário, com assuntos do projeto preenchido. A tela reúne tarefas classificadas de diferentes datas e permite combinar os filtros de projeto e assunto. As antigas etiquetas aparecem como assuntos. |
| Tarefas bloqueadas | Uma tarefa pode ser marcada como **Bloqueada** ao criar ou editar. O motivo é opcional. Desbloquear coloca a tarefa **Em aberto**. Concluir marca o trabalho como realizado. |
| Aguardando alguém | **Aguardando** indica que a tarefa depende da resposta de uma pessoa, sem ser um bloqueio. A pessoa é obrigatória e **Cobrar em** é opcional. Escolher esse status na lista sem pessoa abre a edição da tarefa. A retomada pergunta se a pessoa já respondeu e **Sim, recebi** conclui a tarefa. A análise de anotações pode propor concluir ou reabrir a tarefa quando a pessoa responder. |
| Histórico da tarefa | Cada mudança de status, retomada agendada e reprogramação para outro dia gera um evento com a data do diário. A tarefa guarda os 50 eventos mais recentes. Tarefas anteriores a esse registro não têm eventos retroativos. |
| Fechamento do dia | Regras locais identificam decisões, tarefas e bloqueios nas anotações. O usuário pode fechar o dia com os registros que já tem e escolher quais sugestões salvar. Tarefas entram na lista do dia, decisões ficam no fechamento e bloqueios recebem data de retomada. Reabrir o fechamento mantém as sugestões já confirmadas fora da lista. |
| Pessoas e decisões | A pessoa vem do campo **Pessoa relacionada** da tarefa, agrupada sem diferenciar maiúsculas. Não há armazenamento novo para pessoas. Decisões vêm dos fechamentos. A busca de menções ignora acentos e exige a palavra inteira. |
| Seu dia | Ao abrir o dia atual antes do fechamento, um cartão resume retomadas marcadas para hoje, retomadas atrasadas, tarefas em aberto de dias anteriores, até três pessoas a cobrar, até três bloqueios mais antigos, até duas decisões com revisão vencida e as decisões do último dia com fechamento nos sete dias anteriores. Tudo é calculado localmente. **Sugerir foco do dia** abre a assistente e pede os próximos passos à IA. **Dispensar** oculta o cartão até o dia seguinte. |
| Notificações (desktop) | A partir das 8h, uma única notificação por dia informa quantas retomadas vencem hoje ou já venceram, sem texto do diário. Se a janela estiver em foco, o cartão **Seu dia** faz esse papel e nenhuma notificação é enviada. A permissão é pedida na primeira vez que houver algo a notificar. |
| Barra de menus e captura rápida (desktop) | O ícone na barra de menus abre o Rastro, a captura rápida ou encerra o aplicativo. Em **Configurações → Barra de menus**, a opção desligada por padrão mantém o Rastro em execução ao fechar a janela, para que notificações e atalho continuem ativos. O atalho ⌘⇧Espaço (Ctrl+Shift+Espaço fora do macOS) abre a captura rápida. Ela envia o relato ao modo `record` e mostra a anotação e a tarefa para revisão. A janela principal valida e grava o registro confirmado. Esc fecha a captura. |
| Retomadas e lembretes | Mostra um cartão ativo e até dois itens adicionais. Prioriza revisões marcadas para a data aberta, inclusive lembretes criados para o próprio dia, depois revisões vencidas. Mostra a data, o motivo e o trecho de origem quando disponível. |
| Reagendar retomada | Define uma nova data de revisão e retira a pendência da fila até essa data. A agenda funciona dentro do Rastro. |
| Assistente de trabalho | Transforma um relato em nota revisável e extrai até uma tarefa ou lembrete. A nota fica no dia aberto. A tarefa fica na data confirmada, com o dia aberto como padrão quando o relato não indica data. Se a opção de lembrar estiver marcada, a tarefa entra na fila de retomada na data confirmada. |
| Próximos passos do dia | Sugere até três ações, explica por que merecem atenção e oferece links para as anotações ou tarefas que serviram de base. |
| Trazer para este dia | Cria uma tarefa no dia aberto e marca a original como **Reprogramada**. O histórico mantém a referência ao novo dia. Projeto, assunto, bloqueio, pessoa relacionada e fonte acompanham a tarefa quando aplicável. |
| Detecção de resoluções com IA | Analisa a anotação do dia e procura evidência de conclusão ou desbloqueio em tarefas pendentes. Pode sugerir também uma tarefa de acompanhamento. Na POC web a análise roda após uma pausa na digitação ou pelo botão **Analisar anotações**. No desktop usa-se o botão. |
| Perguntas para destravar | Após três adiamentos, a retomada pergunta o que impede o avanço. A ação **Pensar no próximo passo** também aparece em tarefas bloqueadas. A IA usa a resposta para propor uma tarefa curta e uma data, com confirmação antes de criar. |
| Perguntar ao diário | No Assistente de trabalho, o chat mantém a conversa durante a sessão. Um índice local por palavras recupera até 16 trechos ao perguntar e incorpora edições e exclusões na consulta seguinte. A IA recebe os trechos e até quatro trocas anteriores para responder perguntas de acompanhamento sobre acontecimentos, decisões, entregas e bloqueios. As respostas têm links para registros usados como fonte e abrem o trecho original quando ele ainda existe na anotação. Se faltam fontes, a interface informa que o diário é insuficiente para responder. |
| Captura em linguagem natural | Uma frase como “Na sexta, cobrar o parecer do Bruno” vira uma proposta com título, pessoa relacionada e data. Os três campos podem ser revisados antes de salvar. |
| Inteligência | Exibe semanas de segunda a domingo, indicadores de dias com atividade, entregas, decisões registradas e bloqueios, além da linha do tempo por data. Os indicadores e a linha do tempo são calculados a partir dos registros. |
| Resumo semanal com IA | **Resumir com IA** destaca até quatro acontecimentos da semana em tópicos curtos, por ordem de relevância. Cada item aponta para pelo menos um registro do diário. |
| Rascunhos de atualização | Gera rascunho para reunião 1:1 ou atualização ao time, com fontes e seleção de itens. O texto final pode ser editado e copiado. O usuário decide onde compartilhar. |
| Resumos salvos | **Salvar resumo** e **Salvar rascunho** guardam o resultado da semana visível. Os itens guardam uma cópia da data e do trecho de cada fonte, e o rascunho guarda os itens selecionados e o texto final. Salvar de novo o mesmo rascunho atualiza o registro. Em **Salvos nesta semana** é possível abrir, copiar e excluir, com confirmação em dois cliques. |
| Interface responsiva | Na web, a navegação lateral vira uma gaveta em telas estreitas e a retomada ganha um atalho com a contagem de pendências. |
| Sincronização entre dispositivos | No desktop e na versão web publicada, com a mesma chave. **Ativar sincronização** gera uma chave `RSTR-XXXX-…` e envia o diário cifrado. Em outro computador, **Usar uma chave existente** recebe os dados e mescla com o diário local. A sincronização roda ao abrir o Rastro, ao focar a janela, 30 segundos após um salvamento e em **Sincronizar agora**. Não há conta nem login: quem tem a chave acessa os dados. **Trocar chave** move o diário para um cofre novo e apaga o anterior, desconectando os computadores que ainda usam a chave antiga. |
| Bico, o mascote | Um bico de pena que deixa um rastro pontilhado, com as cores da paleta ativa. No topo da tela, o Bico mostra um humor calculado localmente a partir de retomadas, bloqueios parados há cinco dias ou mais, cobranças, decisões a revisar e, depois das 17h, um dia com registros ainda sem fechamento. O painel **O que o Bico notou** lista esses avisos e leva direto à retomada, tarefa, pessoa ou fechamento. Durante uma ação de IA ele aparece pensando. Ele também fala nos avisos curtos, comemora o fechamento do dia e a conclusão de todas as tarefas do dia, cumprimenta no cartão **Seu dia** e sugere perguntas no chat vazio. Com movimento reduzido no sistema, fica parado. |
| Paletas de cores | Em **Configurações → Aparência**, escolha Nanquim (padrão), Terracota, Oceano, Floresta, Lavanda, Âmbar, Cereja, Petróleo ou Grafite. A troca é imediata e a escolha é restaurada ao reabrir o Rastro. |

### Exemplo ponta a ponta

Você escreve “A validação depende da lista que a Ana vai enviar” e confirma o bloqueio no fechamento para o dia seguinte. A retomada pergunta “A Ana enviou a lista?” e mostra a frase original. Depois, você registra “A Ana mandou a lista, mas faltam dois nomes”. A análise pode propor concluir a espera pela lista e criar a tarefa de confirmar os nomes faltantes. Você revisa cada ação, edita o status ou a nova tarefa e decide o que aplicar.

## Como a IA funciona

| Modo | Uso | Resultado utilizado pela interface |
| --- | --- | --- |
| `resolve` | Analisar anotações e pendências | ID da tarefa, status proposto, trecho literal e eventual tarefa de acompanhamento. |
| `unblock` | Pensar em um próximo passo | Próxima ação, motivo resumido e data sugerida. |
| `ask` | Perguntar ao diário | Resposta com identificadores de fontes da consulta. |
| `capture` | Capturar uma tarefa | Título, pessoa, data ou uma pergunta de esclarecimento. |
| `record` | Preparar um registro de trabalho | Anotação, eventual tarefa ou lembrete com pessoa e data, ou pergunta de esclarecimento. |
| `plan` | Sugerir próximos passos para o dia | Ações curtas com justificativa e identificadores de fonte. |
| `week` | Resumir a semana | Até quatro fatos em ordem de relevância, com identificadores de fonte. |
| `draft` | Preparar uma atualização | Itens para a audiência escolhida com identificadores de fonte. |

A busca no diário seleciona até 24 registros por relevância textual. O resumo e o rascunho usam até 28 registros distribuídos entre os dias da semana. A análise de resoluções prioriza até 24 pendências e usa um trecho recente da anotação do dia. As sugestões do dia usam até 24 fontes, entre tarefas que já podem ser retomadas e registros dos últimos sete dias até a data aberta. A captura envia apenas o relato digitado e a referência de calendário.

A interface valida IDs de fontes, datas e evidências antes de usar uma resposta. Na aplicação de uma sugestão, ela confere se a tarefa e o trecho de origem ainda correspondem ao que foi analisado. O modelo propõe mudanças. A confirmação do usuário aplica as mudanças ao diário.

## Ambientes e dados

| | POC web | Aplicativo desktop |
| --- | --- | --- |
| Entrada | `node server.mjs` em `127.0.0.1:8765` por padrão. | Tauri 2 e Vite. O servidor de desenvolvimento do frontend usa a porta `1420`. |
| Persistência | `localStorage`, chave `rastro.diario.v1`, vinculada à origem e ao perfil do navegador. Em um perfil novo, carrega dados de exemplo. | SQLite local no diretório de dados do aplicativo, arquivo `rastro.sqlite3`. Um banco novo começa vazio. |
| IA | Node encaminha `POST /api/intelligence` ao Ollama local em `127.0.0.1:11434`. Modelo padrão `qwen3.5:9b`. | O comando Rust `run_intelligence` usa a API Responses da OpenAI. O usuário escolhe o modelo em **Configurações**. O padrão é `gpt-6-luna`. O seletor também oferece `gpt-5.4-mini` e `gpt-5.4-nano`. Perfis com um modelo retirado da lista passam a usar Luna. |
| Privacidade | O diário e as solicitações enviadas ao modelo local ficam no dispositivo. | O diário fica no SQLite local. Ações de IA enviam o contexto selecionado à OpenAI, com `store: false` na solicitação. |
| Configuração | `RASTRO_PORT` e `RASTRO_MODEL`. | Perfil da OpenAI em **Configurações**, com chave de projeto e modelo guardados na tabela `openai_profile` de `rastro.sqlite3`. A chave fica em texto simples no banco. |

### Versão web publicada

A versão web fica em [rastro.rafhaelfreitas.com.br](https://rastro.rafhaelfreitas.com.br). É um build estático da mesma interface, gerado por `npm run build:pwa` (Vite com `--mode web`) em `dist-web/`. Nesse modo, o `vite.config.js` troca `/src/main.ts` por [`src/web/main.ts`](../src/web/main.ts) no `index.html` e resolve `./src/desktop` para [`src/web/runtime.ts`](../src/web/runtime.ts), sem código do Tauri.

| | Versão web publicada |
| --- | --- |
| Persistência | `localStorage` do navegador, com as mesmas chaves da POC (`rastro.diario.v1` e `rastro.relatorios.v1`), mas em outra origem. Um navegador novo começa vazio. **Histórico → Importar diário (JSON)** aceita o mesmo arquivo da POC. Só uma aba por navegador abre o diário: [`src/web/main.ts`](../src/web/main.ts) segura a trava `rastro.aba` (Web Locks) enquanto a aba está aberta. As outras mostram um aviso e abrem o diário quando a aba ativa é fechada. |
| IA | O navegador chama a API Responses da OpenAI diretamente, com as instruções e os esquemas de `src-tauri/src/intelligence-modes.json`, `store: false` e os mesmos modelos do desktop. Como no desktop, a IA só é acionada por uma interação explícita: não há análise automática ao digitar. |
| Chave da OpenAI | **Configurações → Gerenciar OpenAI** guarda modelo e chave em `rastro.openai.v1`, no `localStorage` daquele navegador. A chave vai apenas para `api.openai.com`, permitido no `connect-src` da CSP. |
| PWA | `manifest.webmanifest`, ícones em `src/web/public/icons` e um service worker gerado no build com a lista dos arquivos do bundle. Ele guarda os arquivos na instalação, serve os assets do cache e busca a página na rede, usando o cache quando não há conexão. Uma versão nova troca o cache na ativação. |
| Sincronização | A mesma do desktop, com a mesma chave `RSTR-…`: um navegador e um computador compartilham o cofre. [`src/web/sync-core.ts`](../src/web/sync-core.ts) reproduz a derivação, a cifra (XChaCha20-Poly1305 de `@noble/ciphers`) e a mesclagem de `sync.rs`, e [`src/web/sync-engine.ts`](../src/web/sync-engine.ts) as rodadas. A tela é a mesma [`src/sync.ts`](../src/sync.ts) do desktop. Veja abaixo as diferenças de estado. |
| Ausente | Notificações, barra de menus e captura rápida. |

A hospedagem é o Azure Static Web App `rastro-web` (grupo `rastro-web`, plano Free), com o domínio ligado por um CNAME `rastro` na zona DNS `rafhaelfreitas.com.br` (grupo `projetos-igreja`) e certificado gerenciado pela Azure. [`src/web/public/staticwebapp.config.json`](../src/web/public/staticwebapp.config.json) define a CSP, o cache imutável de `/assets/*` e o fallback para `index.html`.

O workflow `.github/workflows/web.yml` publica a cada push na `main` e pode ser iniciado manualmente. Ele usa o segredo `AZURE_STATIC_WEB_APPS_API_TOKEN` do repositório, que vem de `az staticwebapp secrets list -n rastro-web -g rastro-web --query properties.apiKey -o tsv`. Para publicar da máquina local, rode `npm run build:pwa` e envie `dist-web` com `npx @azure/static-web-apps-cli deploy dist-web --env production --deployment-token <token>`. Em Macs com Apple Silicon sem Rosetta, o CLI baixa um binário x86, então rode o comando em um contêiner `node:22` com `--platform linux/amd64`.

Para testar localmente, `npm run build:pwa` e `npx vite preview --mode web` servem o build em `http://localhost:4173`.

Os ambientes têm armazenamento independente. No macOS, o caminho de dados padrão é `~/Library/Application Support/com.rafhael.rastro/rastro.sqlite3`. Para migrar da POC, salve o valor de `rastro.diario.v1` em um arquivo JSON e use **Histórico → Importar diário da POC** enquanto o banco estiver vazio. O banco aplica a importação e os lotes de edição em transações. O botão **Tentar salvar** aparece quando o salvamento falha.

No macOS, o banco tem permissões de leitura e escrita para o proprietário. Se existir um `openai-profile.json` na pasta de dados, o Rastro migra o perfil ao abrir e remove o JSON após gravar no SQLite. Um perfil já salvo no banco tem prioridade. Se você usava uma versão com o cofre do sistema, salve a chave novamente em **Configurações → Gerenciar OpenAI**.

### Sincronização

A chave de sincronização tem 160 bits aleatórios. O app deriva dela, com HKDF-SHA256, o identificador público do cofre, o token enviado ao serviço e a chave de cifra, que nunca sai do dispositivo. Cada dia e cada resumo salvo viajam como um registro cifrado com XChaCha20-Poly1305, autenticado com o cofre, o tipo e o identificador do registro. O serviço guarda só o hash do token, a revisão e o conteúdo cifrado. Sem a chave, os dados da nuvem não podem ser abertos.

No SQLite, `sync_account` guarda a chave, o cursor de recebimento e o horário da última sincronização. `sync_state` marca o que falta enviar e guarda a última versão sincronizada de cada registro, base da mesclagem em três vias (migração 007). Os salvamentos do diário e dos resumos marcam os registros na mesma transação, apenas com a sincronização ativa.

Cada rodada recebe as revisões novas, mescla e envia o que ficou marcado, com a revisão de base. Se outro dispositivo enviou antes, o serviço devolve conflito e a rodada recomeça. Na mesclagem de um dia, prevalece o lado que mudou em relação à base. Quando os dois mudaram, as anotações são unidas com o separador “— Anotações mescladas de dois dispositivos —”. As tarefas são mescladas pelo ID, com a versão remota prevalecendo na mesma tarefa, e uma exclusão só vale se o outro lado não editou a tarefa. Anexos são unidos e o fechamento remoto prevalece. Em resumos salvos, a versão remota prevalece. Ao conectar um computador que já tem dados, tudo é mesclado sem base, o que preserva os dois lados. Durante a sincronização, os salvamentos aguardam. Os dias alterados são recarregados na interface, exceto os que têm edições ainda não salvas: o editor mantém essas edições e o próximo salvamento envia também a versão de onde elas partiram, para que o Rust as mescle com o dia sincronizado pelas mesmas regras. Um registro acima de 16 MB, em geral por anexos, impede a sincronização até ser reduzido.

**Trocar chave** sincroniza com o cofre atual, cria um cofre com uma chave nova, apaga o cofre antigo e envia o diário de novo. Um computador com a chave antiga recebe a mensagem de que a chave foi trocada e precisa ser conectado com a nova; suas alterações não enviadas são mescladas ao conectar. O serviço limita a criação de cofres a cinco por hora por endereço de origem.

O endereço do serviço é definido na compilação por `RASTRO_SYNC_URL`. O serviço publicado responde em `https://rastro-sync-c95539.azurewebsites.net/api`, e o workflow de releases lê esse valor da variável `RASTRO_SYNC_URL` do repositório, interrompendo a release se ela faltar. Sem o endereço, **Configurações** informa que a sincronização não está disponível. O serviço fica em [`cloud/`](../cloud/README.md): Azure Functions com Azure Table Storage para revisões e Blob Storage para o conteúdo cifrado. A POC web não sincroniza.

Na versão web publicada, a sincronização usa o mesmo serviço, a mesma chave e o mesmo formato de registro. O endereço vem de `RASTRO_SYNC_URL` no build (`npm run build:pwa`), lido da variável do repositório pelo workflow `web.yml`, e a Function App aceita requisições da origem `https://rastro.rafhaelfreitas.com.br` no CORS. O estado fica no `localStorage`: `rastro.sync.conta.v1` guarda a chave, o cursor e o horário da última sincronização, e `rastro.sync.estado.v1` guarda a revisão e a última versão sincronizada de cada registro. Em vez de marcar registros, a web considera pendente todo registro que difere dessa versão. Antes de enviar, ela completa `attachments` com uma lista vazia nos dias que não a têm, como exige o contrato Rust. As rodadas, a mesclagem, a troca de chave e as mensagens de erro seguem o desktop. Os gatilhos são abrir o Rastro, voltar à aba, recuperar a conexão, 30 segundos após um salvamento e **Sincronizar agora**. A versão sincronizada de cada registro ocupa espaço no armazenamento do navegador, que é limitado: dias com muitos anexos podem esgotá-lo.

`npm run test:web` roda os testes de paridade da cifra e da mesclagem, e o teste Rust `opens_records_sealed_by_the_web_version` abre um registro cifrado pela versão web.

Os anexos ficam no armazenamento local do diário e são incluídos na importação. Na POC, eles compartilham a cota de armazenamento do navegador com as anotações e tarefas. As ações de IA usam apenas os campos textuais selecionados pelo fluxo, sem incluir os anexos.

A paleta de cores usa a preferência `rastro.paleta` no `localStorage` do navegador ou do WebView do aplicativo desktop. O mesmo armazenamento guarda `rastro.briefing.dispensado` (data em que o cartão **Seu dia** foi dispensado) e, no desktop, `rastro.barraDeMenus` e `rastro.notificacao.data`.

### Contrato do diário

- O diário é um objeto indexado por data local em `AAAA-MM-DD`. Cada dia contém `notes` e `tasks`. A confirmação do fechamento inclui `closing`, com uma lista vazia quando nenhuma sugestão foi aceita.
- Uma tarefa tem ID hexadecimal de 32 caracteres, título, assunto no campo `category`, projeto opcional no campo `project` e um dos estados `open`, `waiting`, `blocked`, `done` ou `moved`. `person` é opcional e indica a pessoa relacionada; em `waiting`, é obrigatório e indica quem é aguardado, e `reviewOn` é a data de cobrança. O assunto usa o mesmo campo que guardava a etiqueta e o projeto é gravado no JSON existente da tarefa.
- Cada dia e cada tarefa podem ter `attachments`, uma lista de arquivos com nome, tipo MIME e conteúdo em Base64. A migração do SQLite inicializa os anexos das anotações como lista vazia.
- Metadados incluem a data de conclusão ou bloqueio, motivo, data de revisão, número de adiamentos, data de destino, pessoa relacionada e fonte com data e trecho. A interface também registra a data de desbloqueio em `unblockedOn`.
- `history` é opcional e lista eventos `{ on, kind, from?, to? }`. `kind` é `status` (de um estado para outro), `review` (`to` com a data agendada) ou `moved` (`from` com o estado anterior e `to` com o dia de destino). O struct `Task` em Rust lista os campos aceitos, por isso um campo novo da tarefa precisa ser incluído nele para sobreviver ao salvamento no desktop.
- Relatórios salvos ficam fora do diário: `{ id, kind: 'week' | 'draft', periodStart, periodEnd, createdOn, data: { audience?, items: [{ text, section?, sources: [{ date, text, quote, taskId? }] }], finalText? } }`. No SQLite ficam na tabela `reports` (migração 005). Na POC web, na chave `rastro.relatorios.v1` do `localStorage`.
- Os itens de fechamento têm tipo `decision`, `task` ou `blocker` e o texto revisado. Decisões podem ter `context` (o motivo) e `revisitOn` (data para revisar); no SQLite, colunas `context` e `revisit_on` de `closing_items` (migração 006). No SQLite, `days` guarda a confirmação do fechamento, enquanto `closing_items` guarda os itens escolhidos em ordem. A migração preserva como confirmados os fechamentos que já tinham itens gravados.

## Mapa do código

| Arquivo | Responsabilidade |
| --- | --- |
| [`index.html`](../index.html) e [`styles.css`](../styles.css) | Interface compartilhada, navegação, diálogos, responsividade e estilos. |
| [`app.js`](../app.js) | Datas, notas, operações de tarefas, fechamento, fila de retomada e navegação entre vistas. |
| [`intelligence.js`](../intelligence.js) | Catálogo de fontes, seleção de contexto, interface da Central e revisão e aplicação das propostas. |
| [`browser-entry.js`](../browser-entry.js) e [`browser-runtime.js`](../browser-runtime.js) | Inicialização web, agendamento da análise local, armazenamento do navegador e cliente de IA. |
| [`server.mjs`](../server.mjs) | Servidor web local, rotas de assets, envio ao Ollama e validação com os mesmos esquemas de IA usados no macOS. |
| [`src/main.ts`](../src/main.ts) e [`src/desktop.ts`](../src/desktop.ts) | Inicialização Tauri, ponte IPC, salvamento e invocação da IA. |
| [`src/web/`](../src/web/main.ts) | Versão web publicada: inicialização, armazenamento no navegador, cliente da OpenAI, configurações, service worker e arquivos do PWA. |
| [`src-tauri/src/diary.rs`](../src-tauri/src/diary.rs) e [migração inicial](../src-tauri/migrations/001_initial.sql) | Contrato Rust, persistência SQLite, migração e importação. |
| [`src-tauri/src/reports.rs`](../src-tauri/src/reports.rs) | Comandos e validação dos relatórios salvos. |
| [`src-tauri/src/sync.rs`](../src-tauri/src/sync.rs) e [`src/sync.ts`](../src/sync.ts) | Chave, cifra, mesclagem e rodadas de sincronização. Seção **Sincronização** em Configurações e gatilhos automáticos. |
| [`cloud/`](../cloud/README.md) | Serviço de sincronização em Azure Functions. Guarda registros cifrados por cofre. |
| [`src-tauri/src/intelligence.rs`](../src-tauri/src/intelligence.rs) e [esquemas](../src-tauri/src/intelligence-modes.json) | Cliente da OpenAI, instruções e respostas estruturadas do macOS. |
| [`briefing.js`](../briefing.js) | Cartão **Seu dia** e `dayOverview`, o resumo das retomadas, bloqueios e decisões usado também pelo Bico. |
| [`mascot-art.js`](../mascot-art.js) e [`mascot.js`](../mascot.js) | Desenho e humores do Bico; humor no topo, painel **O que o Bico notou** e reações aos eventos `rastro:thinking` e `rastro:moment`. |
| [`people.js`](../people.js) | Tela **Pessoas e decisões**, revisão de decisões e início da preparação de 1:1. |
| [`src/notifications.ts`](../src/notifications.ts), [`src/capture.ts`](../src/capture.ts), [`capture.html`](../capture.html) e [`src-tauri/src/shell.rs`](../src-tauri/src/shell.rs) | Notificação diária, janela de captura rápida, ícone da barra de menus, atalho global e encerramento após salvar. |
| [`src/settings.ts`](../src/settings.ts) e [`src-tauri/src/openai_profile.rs`](../src-tauri/src/openai_profile.rs) | Tela de configurações, seleção de modelo e armazenamento local do perfil da OpenAI. |
| [`src-tauri/tauri.conf.json`](../src-tauri/tauri.conf.json) | Janela, CSP e empacotamento macOS em `.app` e `.dmg`, com macOS 14 como mínimo configurado. |

## Executar e validar

### POC web

Com Node.js 22 ou mais recente e Ollama instalado, inicie o Ollama em um terminal caso ele esteja desligado. Em outro terminal, execute os comandos abaixo e abra [o Rastro local](http://127.0.0.1:8765).

```sh
ollama pull qwen3.5:9b
node server.mjs
```

O servidor aceita requisições para `127.0.0.1` ou `localhost` na porta configurada. Mantenha o mesmo endereço para acessar o diário salvo no navegador.

### Aplicativo macOS

Com as ferramentas Rust e macOS disponíveis, instale as dependências e inicie o aplicativo. Em **Configurações → Gerenciar OpenAI**, selecione o modelo e informe uma chave de API de projeto. A tela recebe o modelo e o estado da configuração.

O SQLite guarda a chave em texto simples. No macOS, o arquivo do banco tem permissão de leitura e escrita para o proprietário. Se houver um `openai-profile.json` na pasta de dados, o Rastro importa o perfil na primeira abertura e remove o JSON após gravar no banco. Um perfil já salvo no SQLite tem prioridade. Quem usava uma versão com o cofre do sistema precisa selecionar o modelo e salvar a chave novamente em **Configurações → Gerenciar OpenAI**.

```sh
npm ci
npm run dev
```

`npm run build` produz o pacote nativo. `npm run build:web` gera os assets Vite destinados ao Tauri. Para a POC de navegador com Ollama, use o servidor Node descrito acima.

### Builds e releases

O workflow `.github/workflows/desktop.yml` testa e empacota a aplicação em runners nativos ao publicar uma release ou iniciar a publicação pelo GitHub Actions.

1. Atualize a versão em `package.json`, `src-tauri/Cargo.toml` e `src-tauri/tauri.conf.json`, atualize os lockfiles e faça merge do PR na `main`.
2. No GitHub, abra **Actions → Build e release do Rastro → Run workflow**, selecione a branch `main` e informe a versão sem o prefixo `v` (por exemplo, `0.1.1`).
3. Acompanhe a execução. Após validar a versão e gerar os três instaladores, o workflow cria a tag `v0.1.1` no commit compilado e publica a release com os pacotes Debian x64, macOS Apple Silicon e Windows x64.

A tag é enviada com a chave de deploy armazenada no ambiente `release`, que aceita apenas a branch `main`. A publicação usa o token temporário do GitHub Actions. As chaves pessoais de IA ficam no computador de cada usuário.

Se a release for criada pela tela **Releases** do GitHub, o workflow valida a versão da tag publicada e anexa os três instaladores à release existente.

### Verificações úteis

- `npm run check` verifica a tipagem e `npm run build:web` compila o frontend Tauri. `npm run test:web` testa a cifra e a mesclagem da sincronização web.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml` cobre o contrato da API de IA, a integridade dos lotes de gravação e a cifra e a mesclagem da sincronização. O teste de dois dispositivos contra o serviço local está descrito em [`cloud/README.md`](../cloud/README.md).
- Teste a jornada web com dados de exemplo. Crie um bloqueio, defina quando retomar, avance a data, registre a resolução, revise as ações, consulte uma fonte e recarregue para conferir o estado persistido.
- Na assistente, registre um fato junto com um lembrete para amanhã. Confira a anotação no dia de origem, a tarefa e o lembrete na data prevista após recarregar, e o link de uma sugestão para o registro usado. Teste também um relato sem detalhes ou uma data sem registros.
- Para mudanças na Central, confira uma semana sem dados, uma semana com registros e a navegação por fonte em tela estreita. Para mudanças de armazenamento, teste também um registro criado antes da alteração.

A checagem de tipos, o build do frontend e os testes Rust passaram. O WebView nativo foi testado com uma anotação e uma tarefa fictícias, abertura da Central, tratamento de chave ausente e recarga dos dados após reabrir. O teste autenticado com a OpenAI depende de uma chave válida. O botão **Testar conexão** usa a mesma API das ações de IA com um texto fixo, sem acessar o diário. Os fluxos de IA web foram exercitados com o Ollama local na implementação da POC.

## Limites atuais e pontos em aberto

- **Histórico de mudanças.** A Central deriva resultados do estado salvo e das datas registradas na tarefa. Ela ainda não mantém uma trilha completa de todas as transições nem uma análise de bloqueios recorrentes entre semanas.
- **Consulta ao diário.** Cada pergunta é independente. A busca é textual e limitada aos registros selecionados para a resposta.
- **Saídas geradas.** Resumos semanais e rascunhos podem ser salvos. Respostas do chat continuam apenas na sessão e os relatórios salvos não têm versões.
- **Aguardando no fechamento.** As regras locais do fechamento ainda classificam “aguardando” como bloqueio, porque os itens de fechamento só aceitam decisão, tarefa e bloqueio.
- **Retomada na data combinada.** No desktop, a notificação diária só chega com o Rastro em execução, inclusive na barra de menus. A POC web não envia notificações.
- **Atalho de captura.** O atalho é fixo. Se outro aplicativo já usa ⌘⇧Espaço, **Configurações** avisa e a captura continua disponível pelo ícone da barra de menus.
- **Adoção.** Não há contas. Sem a sincronização ativada, a versão web guarda o diário só no navegador em que foi usada.
- **Sincronização.** Trocar a chave desconecta todos os outros computadores, sem revogar um só. O perfil da OpenAI não é sincronizado. Quando a mesclagem de um dia coincide com uma digitação no mesmo dia, o próximo salvamento mescla de novo, e as anotações podem aparecer duplicadas com o separador.
