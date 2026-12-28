# Rastro

Rastro é um diário pessoal de trabalho com IA. Ele ajuda a registrar acontecimentos, decisões e tarefas ao longo do dia, recuperar o contexto das pendências no próximo dia de trabalho e preparar atualizações a partir do próprio diário.

A experiência central é simples. Você escreve no diário, revisa o que vale guardar no fechamento e retoma cada pendência com a pergunta e a anotação que explicam sua origem. A interface é em português brasileiro e foi implementada em HTML, CSS e JavaScript puro. A POC web, a versão web publicada e o aplicativo desktop compartilham essa interface.

## Fluxo de uso

1. **Hoje** reúne a fila de atenção, as anotações e as tarefas. Escreva no diário e clique em **Analisar anotações**, no rodapé do editor, para a IA sugerir tanto tarefas novas (incluindo esperas, bloqueios e datas) quanto atualizações em tarefas existentes. Confirme em um clique, edite antes de salvar ou dispense cada sugestão diretamente abaixo das anotações.
2. **Fechar o dia** é opcional e é a ação principal ao fim da página. Revise em conjunto as propostas locais e as sugestões já analisadas com IA. Edite os títulos, a pessoa, o status e as datas ou use **Fechar sem sugestões**. Uma decisão pode incluir motivo e data para revisão.
3. **Precisa da sua atenção** reúne revisões vencidas, agendadas para a data aberta, tarefas em aberto anteriores e, hoje, decisões a revisar. Selecione a pendência para ver a origem e decidir como seguir.
4. **Em Buscar → Pessoas e decisões**, escolha uma pessoa para ver o que você deve a ela, o que aguarda dela, o que foi concluído com ela nos últimos 30 dias e as decisões que a citam. **Anotar conversa** abre a nota da pessoa na conversa de hoje. **Preparar 1:1** abre o rascunho da semana em Resumo e atualização só com registros que citam a pessoa. A lista de decisões tem busca, e as decisões com data de revisão vencida pedem **Mantida** ou **Revisar**, que cria uma tarefa de revisão para hoje.
5. **Buscar** pesquisa localmente anotações, tarefas, pessoas e decisões, sem diferenciar acentos nem maiúsculas. Todas as palavras digitadas precisam aparecer no mesmo registro, em qualquer ordem, e os trechos encontrados ficam destacados. Abrir um resultado das anotações leva ao dia, seleciona a linha e rola até ela. Sem texto, a busca lista todas as pendências. Abra **Projetos e assuntos** para combinar filtros ou **Resumo e atualização** para conversar com o diário, navegar entre semanas, gerar a revisão de um período e preparar textos. **Histórico** reúne as datas dos registros, a exportação do diário e, enquanto o Rastro está vazio, a importação de um backup.
6. **Em Configurações**, escolha a paleta de cores em **Aparência**. No desktop, use **Gerenciar OpenAI** para abrir os campos de modelo e chave da API e **Barra de menus** para manter o Rastro em execução ao fechar a janela. Em **Sincronização**, ative a sincronização ou conecte este computador com uma chave existente.

## Funcionalidades planejadas e implementadas

| Funcionalidade | Comportamento na versão atual |
| --- | --- |
| Diário por data | Anotações livres com salvamento automático, contagem de palavras e, na barra do editor, **+ Item**, **+ Hora agora**, **Anexar arquivos** e **Ampliar**. O campo cresce com o texto até 60% da altura da janela e só então rola; **Ampliar** remove esse limite. Em uma lista, Enter continua os marcadores no mesmo recuo, Tab logo após o marcador recua o item (Shift+Tab desfaz) e Enter em um item vazio desfaz o recuo ou, sem recuo, encerra a lista. |
| Anexos | Use **Anexar arquivos** nas anotações ou ao criar e editar uma tarefa. Cada arquivo pode ter até 2 MB. Clique no nome para visualizar imagens, PDFs e textos, ou use **Baixar arquivo** para qualquer formato. Os anexos das anotações são salvos com o dia. Nas tarefas, as alterações são aplicadas ao salvar a edição, e os anexos acompanham a tarefa quando ela é trazida para outro dia. |
| Histórico e calendário | Lista de datas com conteúdo, seletor de data (aberto ao clicar no título com a data) e navegação entre dias. Junto ao título, uma faixa mostra a semana de segunda a domingo do dia aberto. Cada dia indica se tem anotações e quantas tarefas tem, com as concluídas em verde e o resumo ao passar o ponteiro, e abre o registro ao clicar. A referência de hoje é atualizada pela data do dispositivo. |
| Tarefas do dia | Criar, editar, excluir e concluir tarefas. Uma tarefa tem título, status e campos opcionais de projeto e assunto. O seletor na própria lista é o único controle de status; o símbolo ao lado do título apenas o ilustra. O projeto aparece como texto, fica oculto com o filtro do projeto ativo e muda na edição da tarefa (lápis). Um `#projeto` no título de uma tarefa nova preenche o projeto quando o campo está vazio. O motivo do bloqueio e a data de revisão aparecem junto ao título quando disponíveis. |
| Desfazer exclusão | Depois de excluir uma tarefa, o aviso **Tarefa excluída** traz **Desfazer**, que recebe o foco e devolve a tarefa com todos os campos e anexos ao mesmo dia e à mesma posição, mesmo depois de navegar para outra data. O aviso dura 10 segundos, pausa enquanto tem foco ou ponteiro e fecha com Esc. Outro aviso ocupa o lugar dele e encerra a opção; só a última exclusão pode ser desfeita. |
| Busca | Ignora acentos e caixa (`validacao` encontra “validação”) e aceita as palavras em qualquer ordem, inclusive parte de uma palavra, desde que todas estejam no mesmo registro: uma linha das anotações, uma tarefa, um item do fechamento ou uma nota. Os trechos ficam destacados. Um resultado das anotações abre o dia com a linha selecionada; um resultado de tarefa abre o dia sem o filtro de projeto. |
| Projetos e assuntos | Um projeto reúne tarefas de vários assuntos. Uma tarefa também pode ter apenas um projeto ou apenas um assunto. O formulário sugere nomes a partir das tarefas do diário, com assuntos do projeto preenchido. A tela reúne tarefas classificadas de diferentes datas e permite combinar os filtros de projeto e assunto. As antigas etiquetas aparecem como assuntos. Nas anotações, `#projeto` marca a linha; os sub-itens recuados herdam o projeto do item acima, e uma linha só com o `#projeto` vale para as linhas seguintes no mesmo recuo até uma linha em branco. Ao digitar `#`, o editor sugere os projetos já usados (nomes das tarefas e marcações), dos mais usados aos menos usados, ou cria um novo; ⌥1–⌥9 (Alt fora do macOS) aplica, troca ou remove na linha do cursor o projeto na posição correspondente da lista, e as marcações do dia aberto não mudam essa ordem. `#novo-onboarding` corresponde ao projeto “Novo onboarding”, sem diferenciar caixa. Acima do editor, os projetos do dia filtram as anotações (em leitura; clique numa linha para voltar a editar nela) e as tarefas. Tarefas criadas pelo fechamento ou pela análise de anotações recebem o projeto da linha em que começa o trecho de origem. |
| Tarefas bloqueadas | Uma tarefa pode ser marcada como **Bloqueada** ao criar ou editar. O motivo é opcional. Desbloquear coloca a tarefa **Em aberto**. Concluir marca o trabalho como realizado. |
| Aguardando alguém | Informe a pessoa e, se houver, quando cobrar. **Recebi e concluí** encerra a tarefa. **Recebi, agora depende de mim** mantém o trabalho em aberto no dia da resposta e registra a mudança de dia na origem. |
| Histórico da tarefa | Cada mudança de status, retomada agendada e reprogramação para outro dia gera um evento com a data do diário. A tarefa guarda os 50 eventos mais recentes. Tarefas anteriores a esse registro não têm eventos retroativos. |
| Fechamento do dia | Regras locais identificam ações, esperas, bloqueios e decisões. Uma espera como “Pedro ficou de validar até quinta” sugere a quinta-feira a partir da data aberta. Sem data explícita, a revisão fica vazia. A espera é uma tarefa com status `waiting`. O fechamento registra o tipo `task`. |
| Pessoas e decisões | A pessoa vem do campo **Pessoa relacionada** da tarefa, agrupada sem diferenciar maiúsculas, e das fichas de pessoas confirmadas no fechamento (linhas do tempo com `kind: 'person'`), comparadas pelo nome e por outros nomes sem acentos nem caixa. A ficha mostra o papel, o resumo, as entradas recentes e **Ver linha do tempo**. Decisões vêm dos fechamentos. A busca de menções ignora acentos e exige a palavra inteira. |
| Notificações (desktop) | A partir das 8h, uma única notificação por dia informa quantas retomadas vencem hoje ou já venceram, sem texto do diário. Se a janela estiver em foco, a fila de atenção faz esse papel e nenhuma notificação é enviada. A permissão é pedida na primeira vez que houver algo a notificar. |
| Barra de menus e captura rápida (desktop) | O ícone na barra de menus (no macOS, o rastro pontilhado monocromático, que segue a cor do sistema) abre o Rastro, a captura rápida ou encerra o aplicativo. Em **Configurações → Barra de menus**, a opção desligada por padrão mantém o Rastro em execução ao fechar a janela, para que notificações e atalho continuem ativos. O atalho ⌘⇧Espaço (Ctrl+Shift+Espaço fora do macOS) abre a captura rápida. Ela envia o relato ao modo `record` e mostra a anotação e a tarefa para revisão. A janela principal valida e grava o registro confirmado. Esc fecha a captura. |
| Prioridades | A fila ordena revisões da mais antiga à mais recente, depois tarefas abertas anteriores. Esperas e bloqueios sem data ficam disponíveis na busca. Ao editar a tarefa, é possível marcar ou remover a data. A fila fica oculta quando vazia. |
| Reagendar retomada | Define uma nova data de revisão e retira a pendência da fila até essa data. A agenda funciona dentro do Rastro. |
| Trazer para este dia | Cria uma tarefa no dia aberto e marca a original como **Reprogramada**. O histórico mantém a referência ao novo dia. Projeto, assunto, bloqueio, pessoa relacionada e fonte acompanham a tarefa quando aplicável. |
| Análise de anotações com IA | Analisa a anotação do dia mesmo quando não há pendências prévias. Sugere novas tarefas (incluindo status **Aguardando**, **Bloqueada**, pessoa relacionada, data e lembrete) quando a anotação cita ações que ainda não existem na lista, além de conclusão, desbloqueio e acompanhamento para tarefas pendentes. Cada sugestão aparece logo abaixo das anotações com botões rápidos para confirmar em um clique, editar antes de salvar ou dispensar. Na POC web a análise roda após uma pausa na digitação ou pelo botão **Analisar anotações**. No desktop e na versão web publicada usa-se o botão. |
| Perguntas para destravar | Após três adiamentos, a retomada pergunta o que impede o avanço. A ação **Pensar no próximo passo** também aparece em tarefas bloqueadas. A IA usa a resposta para propor uma tarefa curta para a data aberta, com confirmação antes de criar. |
| Perguntar ao diário | Em **Resumo e atualização** (ou pelo campo de pergunta no painel do Bico), o chat mantém a conversa durante a sessão; Enter pergunta, Shift+Enter quebra a linha e **Nova conversa** recomeça. Enquanto responde, o Bico mostra a etapa: procurando no diário e lendo os registros encontrados. A pergunta é comparada pelo significado com o índice do diário (e, com peso menor, a pergunta anterior), e os 16 registros mais próximos vão para a IA. Edições e exclusões valem na consulta seguinte. Cada pergunta indexa até 128 registros sem vetor; se sobrarem, a resposta avisa quantos ficaram de fora e sugere **Indexar diário**. A IA recebe os trechos e até quatro trocas anteriores para responder perguntas de acompanhamento sobre acontecimentos, decisões, entregas e bloqueios. As respostas têm links para registros usados como fonte e abrem o trecho original quando ele ainda existe na anotação. Se faltam fontes, a interface informa que o diário é insuficiente para responder. |
| Captura em linguagem natural | Uma frase como “Na sexta, cobrar o parecer do Bruno” vira uma proposta com título, pessoa relacionada e data. Os três campos podem ser revisados antes de salvar. |
| Resumo e atualização | Exibe semanas de segunda a domingo, indicadores de dias com atividade, entregas, decisões registradas e bloqueios, além da linha do tempo por data. Os indicadores e a linha do tempo são calculados a partir dos registros. |
| Resumo semanal com IA | **Resumir com IA** destaca até quatro acontecimentos da semana em tópicos curtos, por ordem de relevância. Cada item aponta para pelo menos um registro do diário. |
| Rascunhos de atualização | Gera rascunho para reunião 1:1 ou atualização ao time, com fontes e seleção de itens. O texto final pode ser editado e copiado. O usuário decide onde compartilhar. |
| Resumos salvos | **Salvar resumo** e **Salvar rascunho** guardam o resultado da semana visível. Os itens guardam uma cópia da data e do trecho de cada fonte, e o rascunho guarda os itens selecionados e o texto final. Salvar de novo o mesmo rascunho atualiza o registro. Em **Salvos nesta semana** é possível abrir, copiar e excluir, com confirmação em dois cliques. |
| Revisão do período | Em **Resumo e atualização → Revisão do período**, escolha **Este mês**, **Mês anterior**, **Este trimestre**, **Trimestre anterior** ou **Escolher datas** (o fim nunca passa de hoje) e clique em **Gerar revisão**. O resultado tem as seções Entregas, Impacto, Decisões, Aprendizados e Próximos passos, e cada item mostra as fontes. Desmarcar um item tira a linha do texto em Markdown, que pode ser editado, copiado e salvo; uma linha editada à mão precisa ser apagada no próprio texto. **Revisões salvas** lista todas, de qualquer período, para reabrir, copiar o Markdown ou excluir. Um período sem registros não chama a IA. Quando os registros não sustentam item algum, a tela explica o que anotar. Veja [Revisão do período](#revisão-do-período). |
| Exportar e importar | Em **Histórico → Exportar diário**, **Backup (JSON)** leva os dias com anexos, os resumos, rascunhos e revisões salvos e as linhas do tempo, e **Leitura (Markdown)** leva as anotações, as tarefas com status e as decisões com motivo de um período, com os anexos só pelo nome. As Notas não entram, e a tela avisa. A importação aparece em **Histórico** apenas com o Rastro vazio. Veja [Backup e exportação](#backup-e-exportação). |
| Interface responsiva | A navegação lateral vira uma gaveta em telas estreitas. Em telas de toque, botões e controles têm pelo menos 44 px de altura. |
| Sincronização entre dispositivos | No desktop e na versão web publicada, com a mesma chave. **Ativar sincronização** gera uma chave `RSTR-XXXX-…` e envia o diário cifrado. Em outro computador, **Usar uma chave existente** recebe os dados e mescla com o diário local. A sincronização roda ao abrir o Rastro, ao focar a janela, 30 segundos após um salvamento e em **Sincronizar agora**. Não há conta nem login: quem tem a chave acessa os dados. **Trocar chave** move o diário para um cofre novo e apaga o anterior, desconectando os computadores que ainda usam a chave antiga. |
| Bico | Indica atualizações de tarefas com evidência nas anotações e dá acesso ao chat. Em **Hoje**, ele aparece grande ao lado da data, animado pelo Rive, com uma frase sobre o que encontrou; nessa tela, o botão da barra superior e o painel ficam só com o texto. Nas demais, os avatares pequenos são SVG. Em repouso, o botão na barra superior se chama **Perguntar**; o primeiro achado passa a ser o título dele. O painel abre com ⌘K (Ctrl+K fora do macOS) em qualquer tela, exceto em Notas, onde o atalho abre a busca das notas; o campo do painel leva a pergunta ao chat e a envia. A comemoração aparece no máximo uma vez a cada 20 segundos. As asas acompanham o humor: sobem quando ele acha algo e se fecham quando falta contexto para responder. Só o estado de IA trabalhando se repete; as outras reações acontecem uma vez e o repouso se aquieta. Quando o app falha, o aviso traz um ícone neutro, sem o Bico. **Mostrar o Bico**, em **Configurações → Aparência**, oculta o personagem e mantém perguntas, achados e avisos. Com o Bico oculto ou com movimento reduzido no sistema, o motor de animação não é carregado; com movimento reduzido, a pose é o SVG parado. No fechamento, aponta uma decisão anterior quando a declaração atual inverte explicitamente a mesma frase com “não”. Depois de **Analisar anotações**, avisa “Esse assunto voltou” quando as anotações do dia se aproximam, pelo significado, de uma linha do tempo ativa sem entradas há mais de 14 dias; o aviso abre essa linha do tempo. |
| Notas em `.md` integradas ao diário (desktop e web) | **Notas** abre na área principal com árvore de arquivos, editor Markdown e mapa de assuntos sobre uma pasta escolhida no desktop ou no IndexedDB na versão web, com sincronização opcional entre dispositivos. Os dias do diário aparecem projetados como `Diário/AAAA-MM-DD` na árvore, no mapa e na busca; **Hoje** autocompleta `[[notas]]` e exibe chips de **Ligações**; e notas conectam-se aos dias, tarefas, pessoas e projetos. Veja [Notas](NOTAS.md). |
| Blocos vivos em Notas (desktop e web) | Em uma nota, `/` insere um bloco que mostra tarefas do diário por projeto, pessoa ou assunto, ou decisões que citam um termo. No modo Ler, o bloco muda o status e cria tarefas no diário de hoje; a nota guarda só o filtro. Nada é enviado à IA. Veja [Notas](NOTAS.md#blocos-vivos). |
| Conversas e combinados (desktop e web) | Em **Pessoas e decisões**, **Anotar conversa** abre a nota da pessoa, com as tarefas e decisões dela no alto e uma seção para a conversa de hoje. Em qualquer nota, **Levar para Hoje** transforma um `- [ ]` em tarefa do diário e deixa no lugar a ligação para o dia. Nada é enviado à IA nessas ações. Veja [Notas](NOTAS.md#conversas-e-combinados). |
| Reescrever notas com IA (desktop e web) | No modo Escrever de **Notas**, **Reescrever** melhora, encurta ou organiza em tópicos a seleção ou a nota inteira. Mostra o original e a proposta lado a lado e só muda a nota em **Substituir**. Veja [Notas](NOTAS.md#reescrever-com-ia). |
| Linhas do tempo (memória de assuntos) | No **Fechamento do dia**, **Sugerir atualizações** envia os trechos do dia e até oito linhas do tempo conhecidas (as mais próximas pelo significado, quando há mais) ao modo `remember`. A IA propõe uma entrada por assunto afetado, apenas com mudanças de estado (decisão, avanço, entrega, bloqueio, retomada), e cria uma linha do tempo nova só quando nenhuma serve. Cada proposta aparece marcada, com o nome (para uma nova) e o registro editáveis e os trechos citados. Antes de salvar, a interface descarta propostas que citam trechos ou linhas do tempo não enviados e confere de novo se os trechos ainda existem no dia; um nome novo igual ao nome ou a outro nome de uma linha do tempo existente vira entrada dela. Os itens marcados são salvos ao confirmar o fechamento; **Fechar sem sugestões** e fechar o diálogo os ignoram. A IA também propõe entradas para as pessoas citadas, só com fatos de trabalho e um papel opcional; elas aparecem como **Pessoa** ou **Nova pessoa** e viram fichas em **Pessoas e decisões**. Em **Buscar → Linhas do tempo**, as pessoas ficam no grupo **Pessoas**, com o campo **Papel**, e cada linha do tempo mostra o resumo e as entradas, do mais recente ao mais antigo, com o trecho citado e **Ver anotação** para abrir o dia de origem. Dá para renomear, registrar outros nomes, juntar com outra (os nomes viram outros nomes e as entradas se unem), mover ou excluir uma entrada e arquivar. Uma entrada cujos trechos saíram do diário aparece como “origem removida” e deixa de ir à IA. **Perguntar ao diário** recebe entradas e resumos como registros da seção **Linhas do tempo**, ranqueados pelo significado como os demais. A análise de anotações, **Pensar no próximo passo**, o resumo semanal e o rascunho recebem como contexto, no campo `memory`, até cinco linhas do tempo próximas do que está sendo analisado (veja [Como a IA funciona](#como-a-ia-funciona)). O nome “assunto” das tarefas (o campo de categoria) continua separado. |
| Índice do diário | Em **Configurações → Índice do diário**, o Rastro mostra quantos trechos (parágrafos das anotações em pedaços de até 600 caracteres, decisões e tarefas) ainda não têm vetor e informa para onde o texto será enviado. **Indexar diário** calcula os que faltam em lotes de 64, dos mais recentes para os mais antigos, e guarda cada vetor no IndexedDB `rastro.vetores` deste dispositivo, com o modelo e o hash SHA-256 do trecho na chave. Editar um trecho gera um hash novo. Uma falha no meio mantém o que já foi indexado. O índice não é sincronizado. A análise de anotações e **Perguntar ao diário** usam o índice e completam até um ou dois lotes por ação; sem o modelo de embeddings, essas ações informam o erro. |
| Aprendizado da IA | O Rastro lembra, só neste dispositivo, as sugestões que você dispensou ou corrigiu na análise de anotações e nas linhas do tempo do fechamento. Uma sugestão dispensada não volta a aparecer, e as dispensas e correções recentes orientam as próximas sugestões. **Dispensar todas** e **Fechar sem sugestões** não contam. Em **Configurações → Aprendizado da IA**, veja quantas foram guardadas e use **Limpar aprendizado**. Veja [o plano do cérebro](PLANO-CEREBRO.md). |
| Revisão da memória | Em **Buscar → Linhas do tempo**, **Revisar memória** propõe resumos novos, a junção de linhas do tempo ou pessoas duplicadas e uma tarefa para cada causa que bloqueou três tarefas ou mais nas últimas oito semanas. Também sugere arquivar assuntos sem entradas há mais de 30 dias, por uma regra local que não envia nada à IA. Cada proposta é aplicada ou dispensada individualmente. O Bico lembra a revisão uma semana depois da última feita neste dispositivo. Veja [o plano do cérebro](PLANO-CEREBRO.md). |
| Paletas de cores | Em **Configurações → Aparência**, escolha Nanquim (padrão), Terracota, Oceano, Floresta, Lavanda, Âmbar, Cereja, Petróleo ou Grafite. A troca é imediata e a escolha é restaurada ao reabrir o Rastro. No desktop, o ícone do aplicativo acompanha a paleta enquanto o Rastro está aberto (no Dock do macOS e na barra de tarefas nos outros sistemas). Com o Rastro fechado, o Dock e o Finder mostram o ícone Nanquim do pacote. As paletas alternativas seguem a estrutura da Nanquim: superfícies quase neutras com um leve tom, o mesmo texto claro e a cor própria só no destaque. Em **Hoje**, o preenchimento com essa cor fica reservado ao dia selecionado e a **Fechar o dia**; botões secundários são neutros, no máximo com o ícone colorido. |

### Exemplo ponta a ponta

Você escreve “A validação depende da lista que a Ana vai enviar” e confirma o bloqueio no fechamento para o dia seguinte. A retomada pergunta “A Ana enviou a lista?” e mostra a frase original. Depois, você registra “A Ana mandou a lista, mas preciso confirmar os nomes faltantes”. A análise pode propor concluir a espera pela lista e criar a tarefa de confirmar os nomes faltantes. Você revisa cada ação, edita o status ou a nova tarefa e decide o que aplicar.

## Como a IA funciona

| Modo | Uso | Resultado utilizado pela interface |
| --- | --- | --- |
| `resolve` | Analisar anotações e tarefas | Atualizações (`matches`) com ID da tarefa, status proposto, ação liberada (`remainingAction`), trecho literal e eventual acompanhamento, além de novas tarefas (`newTasks`) com título, status, pessoa, motivo, data, evidência de data, lembrete e trecho literal. |
| `unblock` | Pensar em um próximo passo | Ação e motivo. O formulário começa na data aberta para revisão. |
| `ask` | Perguntar ao diário | Resposta com identificadores de fontes da consulta. |
| `record` | Preparar um registro de trabalho | Anotação, eventual tarefa ou lembrete com pessoa e data, ou pergunta de esclarecimento. |
| `plan` | Sugerir próximos passos para o dia | Ações curtas com justificativa e identificadores de fonte. |
| `week` | Resumir a semana | Até quatro fatos em ordem de relevância, com identificadores de fonte. |
| `draft` | Preparar uma atualização | Itens para a audiência escolhida com identificadores de fonte. |
| `remember` | Sugerir atualizações das linhas do tempo no fechamento | Uma entrada por assunto ou pessoa afetado, com tipo, nome, papel, registro, trechos citados e resumo opcional. |
| `consolidate` | Revisar a memória | Resumos novos com as entradas citadas, junções de registros do mesmo tipo e causas de bloqueio recorrentes com as tarefas e o título de uma tarefa nova. |
| `rewrite` | Reescrever uma nota ou um trecho | O texto reescrito em `text`. Recebe `action` (`melhorar`, `encurtar` ou `organizar`), `title` e `text`, com os blocos trocados por marcadores. |

A busca no diário seleciona até 24 registros por relevância textual. O resumo e o rascunho usam até 28 registros distribuídos entre os dias da semana. A análise de anotações envia os últimos 3.500 caracteres da anotação, o calendário dos próximos dias, até 24 pendências (priorizando palavras em comum com título, projeto, assunto, pessoa e motivo do bloqueio) e até 10 tarefas concluídas do dia para evitar duplicatas. Pode propor até 12 atualizações (`matches`) e até 6 novas tarefas (`newTasks`) por análise. Uma entrega parcial mantém a espera. Para reabrir uma tarefa, a resposta deve identificar no título a ação liberada em `remainingAction`. O trecho de evidência precisa existir literalmente na anotação do dia aberto.

A análise pode incluir até oito trechos de anotações, decisões e tarefas de qualquer dia anterior, limitados a 400 caracteres cada. Eles são escolhidos pela semelhança de significado com os parágrafos do dia e as pendências enviadas, acima de um limiar que depende do modelo (0,4 na OpenAI e `RASTRO_EMBED_THRESHOLD`, padrão 0,6, na POC). Assim, “O Postgres travou” pode trazer “Começamos a migração do banco” de semanas atrás. Cada análise indexa no máximo 64 trechos antigos ainda sem vetor, dos mais recentes para os mais antigos. A captura rápida do desktop envia apenas o relato digitado e a referência de calendário.

Os modos `resolve`, `unblock`, `week` e `draft` também recebem a memória das linhas do tempo no campo `memory`: até cinco linhas do tempo ativas (de assuntos ou pessoas) próximas, pelo significado, dos textos da ação, mais até três pessoas citadas pelo nome (a anotação e as pendências, a tarefa bloqueada e a resposta, ou os registros da semana), acima do mesmo limiar do histórico. Cada uma leva nome, apelidos, resumo e as três entradas mais recentes, até 300 caracteres cada, apenas quando o trecho de origem ainda existe no diário. Sem linha do tempo próxima, o campo não é enviado. A memória serve de contexto e nunca de fonte: as respostas continuam citando apenas trechos, tarefas e registros enviados. Por isso o resumo semanal e o rascunho também usam o índice do diário e informam o erro sem o modelo de embeddings. Os modos `resolve` e `remember` também recebem, no campo `feedback`, até dez sugestões recentes que o usuário dispensou ou corrigiu, guardadas por [`feedback.js`](../feedback.js) na chave `rastro.sinais` do `localStorage`. As sugestões dispensadas são filtradas antes de aparecer. O roteiro das próximas etapas está em [o plano do cérebro](PLANO-CEREBRO.md).

### Revisão do período

O modo `review` recebe `start`, `end` e `records`, cada um com `id`, `date`, `section` e `text`. [`period-review.js`](../period-review.js) escolhe os registros a partir das decisões, entregas, anotações e pendências do período, sem repetições, distribuídos pelas semanas e priorizando os citados em resumos semanais salvos. Cada texto vai com até 600 caracteres, e o conjunto com até 40.000 bytes, abaixo do limite de 50.000 do pedido; a tela informa quantos registros ficaram fora. O modo não usa o índice do diário nem a memória das linhas do tempo.

Da resposta, a interface descarta identificadores não enviados, itens sem fonte e itens com um número que não está nos registros citados, e mostra até cinco itens por seção. A regra de só registrar Impacto quando um registro o afirma está na instrução do modo, e o usuário a confere pelas fontes. A resposta pode ter até 5.000 tokens (`maxOutputTokens` no esquema, valor também usado por `rewrite`; os demais modos usam 2.400 na OpenAI e 1.600 no Ollama). Na POC, o `review` também pede uma janela maior ao Ollama (`num_ctx` 24.576).

A revisão salva é um relatório `kind: 'draft'` com `audience: 'Revisão do período'`. Um `kind` novo pararia a sincronização das versões do desktop já instaladas (0.18.0 e anteriores), que os recusam.

A interface valida IDs de fontes, datas e evidências antes de usar uma resposta. Na aplicação de uma sugestão, ela confere se a tarefa e o trecho de origem ainda correspondem ao que foi analisado. O modelo propõe mudanças. A confirmação do usuário aplica as mudanças ao diário.

## Ambientes e dados

| | POC web | Aplicativo desktop |
| --- | --- | --- |
| Entrada | `node server.mjs` em `127.0.0.1:8765` por padrão. | Tauri 2 e Vite. O servidor de desenvolvimento do frontend usa a porta `1420`. |
| Persistência | IndexedDB `rastro.diario`, vinculado à origem e ao perfil do navegador (veja [Armazenamento nas versões web](#armazenamento-nas-versões-web)). Em um perfil novo, mostra dias de exemplo, que só são gravados quando algum deles muda. | SQLite local no diretório de dados do aplicativo, arquivo `rastro.sqlite3`. Um banco novo começa vazio. |
| IA | Node encaminha `POST /api/intelligence` ao Ollama local em `127.0.0.1:11434`. Modelo padrão `qwen3.5:9b`. | O comando Rust `run_intelligence` usa a API Responses da OpenAI. O usuário escolhe o modelo em **Configurações**. O padrão é `gpt-6-luna`. O seletor também oferece `gpt-5.4-mini` e `gpt-5.4-nano`. Perfis com um modelo retirado da lista passam a usar Luna. O comando `embed_texts` indexa trechos com `text-embedding-3-small` em 512 dimensões. |
| Privacidade | O diário e as solicitações enviadas ao modelo local ficam no dispositivo. | O diário fica no SQLite local. Ações de IA enviam o contexto selecionado à OpenAI, com `store: false` na solicitação. |
| Configuração | `RASTRO_PORT`, `RASTRO_MODEL`, `RASTRO_EMBED_MODEL` (modelo de embeddings do Ollama para o índice do diário, padrão `nomic-embed-text`, servido por `POST /api/embeddings`) e `RASTRO_EMBED_THRESHOLD` (semelhança mínima do histórico da análise, padrão 0,6). | Perfil da OpenAI em **Configurações**, com chave de projeto e modelo guardados na tabela `openai_profile` de `rastro.sqlite3`. A chave fica em texto simples no banco. |

### Versão web publicada

A versão web fica em [rastro.rafhaelfreitas.com.br](https://rastro.rafhaelfreitas.com.br). É um build estático da mesma interface, gerado por `npm run build:pwa` (Vite com `--mode web`) em `dist-web/`. Nesse modo, o `vite.config.js` troca `/src/main.ts` por [`src/web/main.ts`](../src/web/main.ts) no `index.html` e resolve `./src/desktop` para [`src/web/runtime.ts`](../src/web/runtime.ts), sem código do Tauri.

| | Versão web publicada |
| --- | --- |
| Persistência | O mesmo IndexedDB `rastro.diario` da POC, mas em outra origem. Um navegador novo começa vazio. Só uma aba por navegador abre o diário: [`src/web/main.ts`](../src/web/main.ts) segura a trava `rastro.aba` (Web Locks) enquanto a aba está aberta. As outras mostram um aviso e abrem o diário quando a aba ativa é fechada. |
| IA | O índice do diário usa `POST /v1/embeddings` com o mesmo modelo e as mesmas dimensões do desktop. O navegador chama a API Responses da OpenAI diretamente, com as instruções e os esquemas de `src-tauri/src/intelligence-modes.json`, `store: false` e os mesmos modelos do desktop. Como no desktop, a IA só é acionada por uma interação explícita: não há análise automática ao digitar. |
| Chave da OpenAI | **Configurações → Gerenciar OpenAI** guarda modelo e chave em `rastro.openai.v1`, no `localStorage` daquele navegador. A chave vai apenas para `api.openai.com`, permitido no `connect-src` da CSP. |
| PWA | `manifest.webmanifest`, ícones em `src/web/public/icons` e um service worker gerado no build com a lista dos arquivos do bundle. Ele guarda os arquivos na instalação, serve os assets do cache e busca a página na rede, usando o cache quando não há conexão. Uma versão nova troca o cache na ativação. |
| Sincronização | A mesma do desktop, com a mesma chave `RSTR-…`: um navegador e um computador compartilham o cofre. [`src/web/sync-core.ts`](../src/web/sync-core.ts) reproduz a derivação, a cifra (XChaCha20-Poly1305 de `@noble/ciphers`) e a mesclagem de `sync.rs`, e [`src/web/sync-engine.ts`](../src/web/sync-engine.ts) as rodadas. A tela é a mesma [`src/sync.ts`](../src/sync.ts) do desktop. Veja abaixo as diferenças de estado. |
| Ausente | Notificações, barra de menus e captura rápida. |

A hospedagem é o Azure Static Web App `rastro-web` (grupo `rastro-web`, plano Free), com o domínio ligado por um CNAME `rastro` na zona DNS `rafhaelfreitas.com.br` (grupo `projetos-igreja`) e certificado gerenciado pela Azure. [`src/web/public/staticwebapp.config.json`](../src/web/public/staticwebapp.config.json) define a CSP, o cache imutável de `/assets/*` e o fallback para `index.html`.

O workflow `.github/workflows/web.yml` publica a cada push na `main` e pode ser iniciado manualmente. Ele usa o segredo `AZURE_STATIC_WEB_APPS_API_TOKEN` do repositório, que vem de `az staticwebapp secrets list -n rastro-web -g rastro-web --query properties.apiKey -o tsv`. Para publicar da máquina local, rode `npm run build:pwa` e envie `dist-web` com `npx @azure/static-web-apps-cli deploy dist-web --env production --deployment-token <token>`. Em Macs com Apple Silicon sem Rosetta, o CLI baixa um binário x86, então rode o comando em um contêiner `node:22` com `--platform linux/amd64`.

Para testar localmente, `npm run build:pwa` e `npx vite preview --mode web` servem o build em `http://localhost:4173`.

Os ambientes têm armazenamento independente. No macOS, o caminho de dados padrão é `~/Library/Application Support/com.rafhael.rastro/rastro.sqlite3`. Para levar o diário de um ambiente a outro, exporte um backup e importe-o no destino vazio, ou use a sincronização (a POC não sincroniza). O banco aplica a importação e os lotes de edição em transações. O botão **Tentar salvar** aparece quando o salvamento falha.

No macOS, o banco tem permissões de leitura e escrita para o proprietário. Se existir um `openai-profile.json` na pasta de dados, o Rastro migra o perfil ao abrir e remove o JSON após gravar no SQLite. Um perfil já salvo no banco tem prioridade. Se você usava uma versão com o cofre do sistema, salve a chave novamente em **Configurações → Gerenciar OpenAI**.

### Armazenamento nas versões web

A versão publicada e a POC usam [`web-storage.js`](../web-storage.js). O IndexedDB `rastro.diario` (versão 1) tem estes armazenamentos:

| Armazenamento | Chave | Valor |
| --- | --- | --- |
| `days` | data `AAAA-MM-DD` | o dia em texto JSON, com anotações, tarefas, fechamento e anexos |
| `reports` | ID do relatório | resumo, rascunho ou revisão salvos |
| `states` | `day:<data>` ou `report:<id>` | revisão e última versão sincronizada |
| `account` | `account` | chave de sincronização, cursor e horário |

No `localStorage` continuam as linhas do tempo (`rastro.assuntos.v1` e a base `rastro.assuntos.base`), o perfil da OpenAI (`rastro.openai.v1`) e as preferências. Durante uma importação, `rastro.importando` marca a operação: se a página cair antes da gravação, a próxima abertura apaga as linhas do tempo importadas e o backup pode ser importado de novo.

**Migração.** Quem já tinha o diário no `localStorage` (`rastro.diario.v1`, `rastro.relatorios.v1`, `rastro.sync.estado.v1` e `rastro.sync.conta.v1`) passa para o IndexedDB na primeira abertura, em uma única transação. Uma chave antiga só é removida quando o banco guarda exatamente o conteúdo dela. Se a gravação falhar, o diário abre com o aviso, as chaves antigas ficam e **Tentar salvar** repete a migração. Depois que o banco tem dados, ele prevalece: uma cópia antiga diferente não é lida nem apagada.

Sair da página com uma gravação pendente ou que falhou aciona o aviso de saída do navegador.

### Backup e exportação

O backup é um arquivo `rastro-backup-AAAA-MM-DD.json`:

```json
{ "format": "rastro-backup", "version": 1, "exportedOn": "AAAA-MM-DD", "days": {}, "reports": [], "subjects": [] }
```

`days`, `reports` e `subjects` seguem o [contrato do diário](#contrato-do-diário) e o das linhas do tempo. Dias sem registro algum ficam de fora. O arquivo não é cifrado e não leva Notas, preferências, chaves da OpenAI ou de sincronização, índice do diário nem o aprendizado da IA.

A importação aceita esse arquivo e o formato antigo, só com os dias (`{ "AAAA-MM-DD": dia }`). Ela exige um Rastro sem dias com registro, resumos salvos e linhas do tempo; na POC, os exemplos intactos não contam e são substituídos. O arquivo inteiro é validado antes: qualquer erro recusa tudo e nada muda. As regras são as mesmas em [`backup.js`](../backup.js), nas versões web, e em [`diary.rs`](../src-tauri/src/diary.rs), no desktop. Com a sincronização ativa, o que foi importado entra no próximo envio.

A exportação em Markdown (`rastro-<início>-a-<fim>.md`) é só para leitura e não pode ser importada. Na web, os arquivos são baixados pelo navegador; no desktop, o diálogo do sistema pergunta onde salvar.

### Sincronização

A chave de sincronização tem 160 bits aleatórios. O app deriva dela, com HKDF-SHA256, o identificador público do cofre, o token enviado ao serviço e a chave de cifra, que nunca sai do dispositivo. Cada dia e cada resumo salvo viajam como um registro cifrado com XChaCha20-Poly1305, autenticado com o cofre, o tipo e o identificador do registro. O serviço guarda só o hash do token, a revisão e o conteúdo cifrado. Sem a chave, os dados da nuvem não podem ser abertos.

No SQLite, `sync_account` guarda a chave, o cursor de recebimento e o horário da última sincronização. `sync_state` marca o que falta enviar e guarda a última versão sincronizada de cada registro, base da mesclagem em três vias (migração 007). Os salvamentos do diário e dos resumos marcam os registros na mesma transação, apenas com a sincronização ativa.

Cada rodada recebe as revisões novas, mescla e envia o que ficou marcado, com a revisão de base. Se outro dispositivo enviou antes, o serviço devolve conflito e a rodada recomeça. Na mesclagem de um dia, prevalece o lado que mudou em relação à base. Quando os dois mudaram, as anotações são unidas com o separador “— Anotações mescladas de dois dispositivos —”. As tarefas são mescladas pelo ID, com a versão remota prevalecendo na mesma tarefa, e uma exclusão só vale se o outro lado não editou a tarefa. Anexos são unidos e o fechamento remoto prevalece. Em resumos salvos, a versão remota prevalece. Ao conectar um computador que já tem dados, tudo é mesclado sem base, o que preserva os dois lados. Durante a sincronização, os salvamentos aguardam. Os dias alterados são recarregados na interface, exceto os que têm edições ainda não salvas: o editor mantém essas edições e o próximo salvamento envia também a versão de onde elas partiram, para que o Rust as mescle com o dia sincronizado pelas mesmas regras. Um registro acima de 16 MB, em geral por anexos, impede a sincronização até ser reduzido.

**Trocar chave** sincroniza com o cofre atual, cria um cofre com uma chave nova, apaga o cofre antigo e envia o diário de novo. Um computador com a chave antiga recebe a mensagem de que a chave foi trocada e precisa ser conectado com a nova; suas alterações não enviadas são mescladas ao conectar. O serviço limita a criação de cofres a cinco por hora por endereço de origem.

O endereço do serviço é definido na compilação por `RASTRO_SYNC_URL`. O serviço publicado responde em `https://rastro-sync-c95539.azurewebsites.net/api`, e o workflow de releases lê esse valor da variável `RASTRO_SYNC_URL` do repositório, interrompendo a release se ela faltar. Sem o endereço, **Configurações** informa que a sincronização não está disponível. O serviço fica em [`cloud/`](../cloud/README.md): Azure Functions com Azure Table Storage para revisões e Blob Storage para o conteúdo cifrado. A POC web não sincroniza.

Na versão web publicada, a sincronização usa o mesmo serviço, a mesma chave e o mesmo formato de registro. O endereço vem de `RASTRO_SYNC_URL` no build (`npm run build:pwa`), lido da variável do repositório pelo workflow `web.yml`, e a Function App aceita requisições da origem `https://rastro.rafhaelfreitas.com.br` no CORS. O estado fica no IndexedDB: `account` guarda a chave, o cursor e o horário da última sincronização, e `states`, a revisão e a última versão sincronizada de cada registro. Os dias, os relatórios, o estado e o cursor de uma página recebida entram na mesma transação, e o que foi digitado durante a gravação é mesclado em seguida. Em vez de marcar registros, a web considera pendente todo registro que difere da versão sincronizada. Antes de enviar, ela completa `attachments` com uma lista vazia nos dias que não a têm, como exige o contrato Rust. As rodadas, a mesclagem, a troca de chave e as mensagens de erro seguem o desktop. Os gatilhos são abrir o Rastro, voltar à aba, recuperar a conexão, 30 segundos após um salvamento e **Sincronizar agora**. A versão sincronizada de cada registro ocupa espaço no armazenamento do navegador: dias com muitos anexos ocupam o dobro.

Com **Sincronizar Notas neste dispositivo** marcado, a mesma chave `RSTR-…` também deriva um cofre separado (sal `rastro-notas-v1`) que guarda o acervo de Notas em um único registro cifrado de até 16 MiB. Os hashes da última base sincronizada ficam no IndexedDB (`rastro.notas`), a mesclagem em três vias gera cópias `Nome (conflito N).md` em edições simultâneas, e **Trocar chave** ou **Apagar dados da nuvem** também migram ou apagam esse cofre de Notas.

A memória de assuntos, chamada **Linhas do tempo** na interface (`Subject`: nome, apelidos, situação, tipo opcional `kind: 'person'` com papel `role`, resumo e linha do tempo com fontes no diário, definida em [`subjects.js`](../subjects.js)) sincroniza sempre que o diário sincroniza, em outro cofre separado (sal `rastro-assuntos-v1`) com um único registro para o acervo inteiro. Assim, clientes antigos e o serviço continuam vendo só dias e resumos. A mesclagem em três vias roda em TypeScript nos dois ambientes ([`src/subjects-sync.ts`](../src/subjects-sync.ts)): em cada campo prevalece o lado que mudou e, se os dois mudaram, o remoto; a linha do tempo une as entradas pelo `id`; uma exclusão só vale se o outro lado não editou o assunto ou a entrada. A última versão compartilhada fica em `rastro.assuntos.base`, no `localStorage`, ligada à chave que a gerou. Sem base, os dois lados são unidos. No desktop os assuntos ficam na tabela `subjects` (migração 009), validados por [`subjects.rs`](../src-tauri/src/subjects.rs); na web e na POC, em `rastro.assuntos.v1`.

`npm run test:web` roda os testes de paridade da cifra e da mesclagem, e o teste Rust `opens_records_sealed_by_the_web_version` abre um registro cifrado pela versão web.

Os anexos ficam no armazenamento local do diário, dentro do registro do dia, e entram no backup. Nas versões web, eles usam a cota do IndexedDB do navegador, maior que a do antigo `localStorage`. As ações de IA usam apenas os campos textuais selecionados pelo fluxo, sem incluir os anexos.

A paleta de cores usa a preferência `rastro.paleta` e a exibição do Bico, `rastro.bico`, no `localStorage` do navegador ou do WebView do aplicativo desktop. O aprendizado da IA fica em `rastro.sinais` e a data da última revisão da memória em `rastro.memoria.revisao`, no mesmo armazenamento, sem sincronização. No desktop, esse armazenamento também guarda `rastro.barraDeMenus` e `rastro.notificacao.data`.

### Contrato do diário

- O diário é um objeto indexado por data local em `AAAA-MM-DD`. Cada dia contém `notes` e `tasks`. A confirmação do fechamento inclui `closing`, com uma lista vazia quando nenhuma sugestão foi aceita.
- Uma tarefa tem ID hexadecimal de 32 caracteres, título, assunto no campo `category`, projeto opcional no campo `project` e um dos estados `open`, `waiting`, `blocked`, `done` ou `moved`. `person` é opcional e indica a pessoa relacionada; em `waiting`, é obrigatório e indica quem é aguardado, e `reviewOn` é a data de cobrança. O assunto usa o mesmo campo que guardava a etiqueta e o projeto é gravado no JSON existente da tarefa.
- Cada dia e cada tarefa podem ter `attachments`, uma lista de arquivos com nome, tipo MIME e conteúdo em Base64. A migração do SQLite inicializa os anexos das anotações como lista vazia.
- Metadados incluem a data de conclusão ou bloqueio, motivo, data de revisão, número de adiamentos, data de destino, pessoa relacionada e fonte com data e trecho. A interface também registra a data de desbloqueio em `unblockedOn`.
- `history` é opcional e lista eventos `{ on, kind, from?, to? }`. `kind` é `status` (de um estado para outro), `review` (`to` com a data agendada) ou `moved` (`from` com o estado anterior e `to` com o dia de destino). O struct `Task` em Rust lista os campos aceitos, por isso um campo novo da tarefa precisa ser incluído nele para sobreviver ao salvamento no desktop.
- Relatórios salvos ficam fora do diário: `{ id, kind: 'week' | 'draft', periodStart, periodEnd, createdOn, data: { audience?, items: [{ text, section?, sources: [{ date, text, quote, taskId? }] }], finalText? } }`. No SQLite ficam na tabela `reports` (migração 005). Nas versões web, no armazenamento `reports` do IndexedDB. Uma revisão do período é um `draft` com `audience: 'Revisão do período'`.
- Os itens de fechamento têm tipo `decision`, `task` ou `blocker` e o texto revisado. Decisões podem ter `context` (o motivo) e `revisitOn` (data para revisar); no SQLite, colunas `context` e `revisit_on` de `closing_items` (migração 006). No SQLite, `days` guarda a confirmação do fechamento, enquanto `closing_items` guarda os itens escolhidos em ordem. A migração preserva como confirmados os fechamentos que já tinham itens gravados.

## Mapa do código

| Arquivo | Responsabilidade |
| --- | --- |
| [`index.html`](../index.html) e [`styles.css`](../styles.css) | Interface compartilhada, navegação, diálogos, responsividade e estilos. |
| [`app.js`](../app.js) | Datas, notas, operações de tarefas, fechamento, fila de retomada e navegação entre vistas. |
| [`intelligence.js`](../intelligence.js) | Catálogo de fontes, seleção de contexto, interface da Central e revisão e aplicação das propostas. |
| [`browser-entry.js`](../browser-entry.js) e [`browser-runtime.js`](../browser-runtime.js) | Inicialização da POC, agendamento da análise local, dias de exemplo e cliente de IA. |
| [`web-storage.js`](../web-storage.js) | Armazenamento das versões web no IndexedDB, migração do `localStorage`, importação e aviso de saída. |
| [`backup.js`](../backup.js) e [`diary-export.js`](../diary-export.js) | Validação do backup e download nas versões web; conteúdo do backup e do Markdown. |
| [`diary-search.js`](../diary-search.js) | Palavras da busca, correspondência, destaque e termos usados nas comparações da análise. |
| [`period-review.js`](../period-review.js) | Datas, seleção de registros, conferência da resposta e Markdown da revisão do período. O painel fica em `intelligence.js`. |
| [`server.mjs`](../server.mjs) | Servidor web local, rotas de assets, envio ao Ollama e validação com os mesmos esquemas de IA usados no macOS. |
| [`src/main.ts`](../src/main.ts) e [`src/desktop.ts`](../src/desktop.ts) | Inicialização Tauri, ponte IPC, salvamento e invocação da IA. |
| [`src/web/`](../src/web/main.ts) | Versão web publicada: inicialização, armazenamento no navegador, cliente da OpenAI, configurações, service worker e arquivos do PWA. |
| [`src-tauri/src/diary.rs`](../src-tauri/src/diary.rs) e [migração inicial](../src-tauri/migrations/001_initial.sql) | Contrato Rust, persistência SQLite, migração e importação do backup. |
| [`src-tauri/src/reports.rs`](../src-tauri/src/reports.rs) | Comandos e validação dos relatórios salvos. |
| [`subjects.js`](../subjects.js), [`src/subjects-sync.ts`](../src/subjects-sync.ts) e [`src-tauri/src/subjects.rs`](../src-tauri/src/subjects.rs) | Contrato, mesclagem e validação das propostas da memória de assuntos, sincronização do cofre de assuntos e validação e persistência no desktop. |
| [`subjects-closing.js`](../subjects-closing.js) e [`timelines.js`](../timelines.js) | Seção **Linhas do tempo** do fechamento (modo `remember`) e tela **Linhas do tempo**. |
| [`src-tauri/src/sync.rs`](../src-tauri/src/sync.rs) e [`src/sync.ts`](../src/sync.ts) | Chave, cifra, mesclagem e rodadas de sincronização. Seção **Sincronização** em Configurações e gatilhos automáticos. |
| [`cloud/`](../cloud/README.md) | Serviço de sincronização em Azure Functions. Guarda registros cifrados por cofre. |
| [`src-tauri/src/intelligence.rs`](../src-tauri/src/intelligence.rs) e [esquemas](../src-tauri/src/intelligence-modes.json) | Cliente da OpenAI, instruções e respostas estruturadas do macOS. |
| [`semantic.js`](../semantic.js) e [`vector-index.js`](../vector-index.js) | Trechos do diário, semelhança entre vetores, cache no IndexedDB e a seção **Índice do diário** em Configurações. |
| [`memory-review.js`](../memory-review.js) | Assuntos parados, aviso da revisão, contexto e validação do modo `consolidate`. O painel **Revisão da memória** fica em `timelines.js`. |
| [`feedback.js`](../feedback.js) | Sinais de sugestões dispensadas e corrigidas, filtro de dispensadas, campo `feedback` da IA e a seção **Aprendizado da IA** em Configurações. |
| [`briefing.js`](../briefing.js) | Regras de prioridade, comparação de títulos e decisões opostas. |
| [`mascot-art.js`](../mascot-art.js) e [`mascot.js`](../mascot.js) | Desenho em SVG e interações do Bico. |
| [`mascot-stage.js`](../mascot-stage.js), [`bico.riv`](../bico.riv) e [`prototipos/bico-rive`](../prototipos/bico-rive/LEIA-ME.md) | Bico grande de **Hoje**: carga do motor `@rive-app/canvas-lite`, cena exportada e fonte da cena. Veja [Animação do Bico](#animação-do-bico). |
| [`people.js`](../people.js) | Tela **Pessoas e decisões**, revisão de decisões e início da preparação de 1:1 e da nota de conversa. |
| [`src-tauri/src/app_icon.rs`](../src-tauri/src/app_icon.rs) e [`src-tauri/icons/palettes`](../src-tauri/icons/palettes) | Ícone do aplicativo de cada paleta, aplicado pelo comando `set_app_icon`. |
| [`src/notifications.ts`](../src/notifications.ts), [`src/capture.ts`](../src/capture.ts), [`capture.html`](../capture.html) e [`src-tauri/src/shell.rs`](../src-tauri/src/shell.rs) | Notificação diária, janela de captura rápida, ícone da barra de menus, atalho global e encerramento após salvar. |
| [`src/settings.ts`](../src/settings.ts) e [`src-tauri/src/openai_profile.rs`](../src-tauri/src/openai_profile.rs) | Tela de configurações, seleção de modelo e armazenamento local do perfil da OpenAI. |
| [`src-tauri/tauri.conf.json`](../src-tauri/tauri.conf.json) | Janela, CSP e empacotamento macOS em `.app` e `.dmg`, com macOS 14 como mínimo configurado. |

## Executar e validar

### POC web

Com Node.js 22 ou mais recente e Ollama instalado, inicie o Ollama em um terminal caso ele esteja desligado. Em outro terminal, execute os comandos abaixo e abra [o Rastro local](http://127.0.0.1:8765).

```sh
ollama pull qwen3.5:9b
ollama pull nomic-embed-text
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

### Animação do Bico

O motor do Rive (JavaScript e WebAssembly, cerca de 510 KB compactados) e a cena `bico.riv` são servidos pelo próprio app, sem CDN. Na POC web, `server.mjs` lê o motor de `node_modules`, então rode `npm ci` antes; sem ele, o Bico aparece em SVG. O WebAssembly exige `'wasm-unsafe-eval'` no `script-src` da CSP, definido em `server.mjs`, em `src-tauri/tauri.conf.json` (`csp` e `devCsp`) e em `staticwebapp.config.json`.

A fonte da cena é `prototipos/bico-rive/scene.rml`. Depois de editá-la, exporte com `rive . --publish=local` nessa pasta e copie `build/bico-rive.riv` para `bico.riv` na raiz. A exportação conta na cota mensal da conta Rive. No plano atual, o arquivo sai com a tela de abertura do Rive: 2 a 3 segundos de fundo preto no início da cena. O app cobre essa vinheta com o SVG do Bico e só troca para o canvas quando o canto está transparente e o personagem foi desenhado. Um plano pago e uma nova exportação tornam o contorno desnecessário.

### Atualizações no desktop

Em **Configurações → Atualizações**, use **Verificar atualizações** para consultar o `latest.json` da última release estável no GitHub. A consulta é manual. Encerre a captura rápida e confirme em **Atualizar e reiniciar**. O Tauri baixa o pacote da plataforma e verifica a assinatura e a versão assinada. O Rastro aguarda a gravação do diário antes de instalar. Se a gravação falhar, corrija o problema e repita a atualização. O sistema pode pedir autorização para instalar. No Windows, o instalador NSIS reinicia o app. No macOS e Debian, o Rastro solicita o reinício ao Tauri.

A primeira versão com o atualizador precisa ser instalada pelo instalador convencional. A PWA segue usando o service worker.

### Builds e releases

Antes da primeira publicação, gere um par de chaves com `npm run tauri -- signer generate -w "$HOME/.tauri/rastro.key"` em uma máquina confiável e defina uma senha. Guarde a chave privada e a senha com segurança. Em **Settings → Secrets and variables → Actions** do repositório, configure a variável `TAURI_SIGNING_PUBLIC_KEY` com o conteúdo do arquivo `.pub` e os secrets `TAURI_SIGNING_PRIVATE_KEY` e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` com o conteúdo da chave privada e sua senha. Use o mesmo par nas próximas releases. Só os builds do workflow incorporam a chave pública e podem validar atualizações.

O workflow assina o pacote Debian, o executável NSIS e o arquivo `.app.tar.gz` do macOS. O script `.github/scripts/manifest.py` reúne os links e as assinaturas em `latest.json`. A release inclui esse manifesto, o arquivo de atualização do macOS e os três instaladores. Para testar de ponta a ponta, instale a primeira release assinada e publique outra com versão superior. Verifique o reinício, a versão instalada e a permanência de uma anotação fictícia.


O workflow `.github/workflows/desktop.yml` testa e empacota a aplicação em runners nativos ao publicar uma release ou iniciar a publicação pelo GitHub Actions.

1. Atualize a versão em `package.json`, `src-tauri/Cargo.toml` e `src-tauri/tauri.conf.json`, atualize os lockfiles e faça merge do PR na `main`.
2. No GitHub, abra **Actions → Build e release do Rastro → Run workflow**, selecione a branch `main` e informe a versão sem o prefixo `v` (por exemplo, `0.1.1`).
3. Acompanhe a execução. Após validar a versão e gerar os três instaladores, o workflow cria a tag `v0.1.1` no commit compilado e publica a release com os pacotes Debian x64, macOS Apple Silicon e Windows x64.

A tag é enviada com a chave de deploy armazenada no ambiente `release`, que aceita apenas a branch `main`. A publicação usa o token temporário do GitHub Actions. As chaves pessoais de IA ficam no computador de cada usuário.

Se a release for criada pela tela **Releases** do GitHub, o workflow valida a versão da tag publicada e anexa os três instaladores à release existente.

### Verificações úteis

- `npm run check` verifica a tipagem, `npm run build:web` compila o frontend Tauri e `npm run build:pwa`, o da versão publicada. `npm run test:web` testa as prioridades, a cifra, a mesclagem da sincronização web, o armazenamento, o backup e a exportação, a busca, a revisão do período e a mesclagem e fila de gravação de Notas.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml` cobre o contrato da API de IA, a integridade dos lotes de gravação e a cifra e a mesclagem da sincronização. O teste de dois dispositivos contra o serviço local está descrito em [`cloud/README.md`](../cloud/README.md).
- Teste a jornada web com dados de exemplo. Crie um bloqueio, defina quando retomar, avance a data, registre a resolução, revise as ações, consulte uma fonte e recarregue para conferir o estado persistido.
- Para armazenamento e backup, use dados fictícios: migre um `localStorage` da versão anterior, anexe vários arquivos, provoque uma falha de gravação, e leve um backup da POC para a versão publicada e de volta.
- Nas anotações, registre um fato junto com um lembrete para amanhã. Confira a anotação no dia de origem, a tarefa e o lembrete na data prevista após recarregar, e o link de uma sugestão para o registro usado. Teste também um relato sem detalhes ou uma data sem registros.
- Para mudanças na Central, confira uma semana sem dados, uma semana com registros e a navegação por fonte em tela estreita. Para mudanças de armazenamento, teste também um registro criado antes da alteração.

A checagem de tipos, o build do frontend e os testes Rust passaram. O WebView nativo foi testado com uma anotação e uma tarefa fictícias, abertura da Central, tratamento de chave ausente e recarga dos dados após reabrir. O teste autenticado com a OpenAI depende de uma chave válida. O botão **Testar conexão** usa a mesma API das ações de IA com um texto fixo, sem acessar o diário. Os fluxos de IA web foram exercitados com o Ollama local na implementação da POC.

## Limites atuais e pontos em aberto

- **Histórico de mudanças.** A Central deriva resultados do estado salvo e das datas registradas na tarefa. Ela ainda não mantém uma trilha completa de todas as transições nem uma análise de bloqueios recorrentes entre semanas.
- **Consulta ao diário.** Cada pergunta é independente. A busca é por significado e limitada aos registros selecionados para a resposta. O limiar de 0,4 da OpenAI veio de um diário fictício de 20 trechos em português: deixa entrar cerca de 12% dos pares sem relação e alcança perto de metade dos relacionados. Na POC, o `nomic-embed-text` quase não separa assuntos em português; troque `RASTRO_EMBED_MODEL` por um modelo multilíngue para resultados úteis.
- **Saídas geradas.** Resumos semanais, rascunhos e revisões do período podem ser salvos. Respostas do chat continuam apenas na sessão e os relatórios salvos não têm versões.
- **Retomada na data combinada.** No desktop, a notificação diária só chega com o Rastro em execução, inclusive na barra de menus. A POC web não envia notificações.
- **Atalho de captura.** O atalho é fixo. Se outro aplicativo já usa ⌘⇧Espaço, **Configurações** avisa e a captura continua disponível pelo ícone da barra de menus.
- **Dia em um único registro.** Cada gravação reescreve o dia inteiro, com os anexos. Com cerca de 10 MB de anexos em um dia, fechar ou recarregar a página logo depois de digitar (nos testes, até uns 60 ms; no Firefox, um pouco mais) pode perder as últimas teclas; a versão anterior do dia continua intacta. O navegador mostra o aviso de saída, mas o Safari do iOS pode não exibi-lo (não verificado).
- **Duas abas na POC.** A POC não tem a trava de aba da versão publicada: duas abas abertas podem sobrescrever uma à outra quando editam o mesmo dia.
- **Cópia antiga após queda na migração.** Se a página cair logo depois de gravar uma migração que tinha falhado e em que o dia foi editado, a chave antiga do `localStorage` permanece. Ela não é lida; só ocupa espaço.
- **Backup.** Não é cifrado, não inclui Notas e só entra em um Rastro vazio; não há mesclagem de arquivos.
- **Desktop e IA real.** Na janela nativa do macOS, foram verificados a recusa de arquivo inválido, a importação de um backup e o salvamento do backup pelo diálogo do sistema, inclusive ao cancelar. Faltam a exportação em Markdown, um backup com anexos, resumos e linhas do tempo, e o Windows e o Linux. A revisão do período foi exercitada com respostas simuladas: a qualidade com a OpenAI e com o Ollama ainda precisa ser avaliada.
- **Adoção.** Não há contas. Sem a sincronização ativada, a versão web guarda o diário só no navegador em que foi usada.
- **Sincronização.** Trocar a chave desconecta todos os outros computadores, sem revogar um só. O perfil da OpenAI não é sincronizado. Quando a mesclagem de um dia coincide com uma digitação no mesmo dia, o próximo salvamento mescla de novo, e as anotações podem aparecer duplicadas com o separador.
