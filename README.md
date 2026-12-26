# Rastro

O Rastro é um diário de trabalho para Linux, macOS e Windows. Registre decisões, acompanhe tarefas e retome pendências com o contexto de onde surgiram. O diário funciona offline e salva automaticamente no seu computador. A IA é opcional.

[Baixar o Rastro](https://github.com/Rafhael1/rastro/releases/latest) · [Usar no navegador](https://rastro.rafhaelfreitas.com.br) · [Documentação do projeto](docs/PROJETO.md)

## Instalação

Abra a página de [releases](https://github.com/Rafhael1/rastro/releases) e escolha o instalador do seu sistema. Se a release distribuir o instalador em um ZIP, como na `v0.1.0`, extraia o arquivo antes de instalar.

| Sistema | Instalador | Como instalar |
| --- | --- | --- |
| Ubuntu 24.04 x64 | `.deb` · `amd64` | Abra o terminal na pasta do pacote. Substitua `ARQUIVO.deb` pelo nome do pacote baixado em `sudo apt install ./ARQUIVO.deb`. |
| macOS 14 ou posterior, Apple Silicon | `.dmg` · `aarch64` | Abra o DMG, arraste o Rastro para **Aplicativos** e abra o app por lá. |
| Windows x64 | `.exe` · `x64-setup` | Abra o instalador e siga as instruções da tela. |

Para usar sem instalar, abra [rastro.rafhaelfreitas.com.br](https://rastro.rafhaelfreitas.com.br). A versão web funciona offline depois do primeiro acesso e pode ser instalada como aplicativo pelo navegador (**Instalar app** no Chrome e no Edge, **Adicionar à Tela de Início** no iPhone). O diário fica no armazenamento daquele navegador e pode ser sincronizado com o desktop e outros navegadores pela mesma chave de sincronização. [Detalhes da versão web](docs/PROJETO.md#versão-web-publicada)

As versões para macOS usam assinatura ad hoc e são distribuídas sem notarização. As versões para Windows são distribuídas sem assinatura de publicador.

## Como usar

- **Durante o dia**, escreva nas anotações, acompanhe as tarefas e registre os impedimentos como bloqueios.
- **Em Fechar o dia**, revise as decisões, tarefas e bloqueios encontrados nas anotações. Escolha o que guardar e defina quando revisar cada pendência.
- **Em Precisa da sua atenção**, recupere o trecho que deu origem a uma pendência e decida se é hora de concluí-la, destravá-la ou reagendar a revisão.
- **Em Buscar**, encontre anotações, tarefas e decisões sem se preocupar com acentos ou com a ordem das palavras.
- **Em Buscar → Resumo e atualização**, acompanhe a linha do tempo da semana. Com a IA configurada, você também pode fazer perguntas ao diário, gerar um resumo, uma revisão do mês ou do trimestre com as fontes, ou preparar um rascunho de atualização.
- **Em Histórico → Exportar diário**, baixe um backup (JSON) ou um período em Markdown. O backup pode ser importado em um Rastro vazio, no desktop ou no navegador. Ele não é cifrado e não inclui as Notas.

## IA e privacidade

No aplicativo desktop, abra **Configurações → Gerenciar OpenAI**, escolha um modelo e informe uma chave de API de projeto. Clique em **Testar conexão** e depois em **Salvar**. Os recursos de IA exigem conexão com a internet. [Criar uma chave de API](https://platform.openai.com/api-keys)

O diário e o perfil da OpenAI ficam no arquivo `rastro.sqlite3` no diretório de dados do aplicativo. No macOS, ele fica em `~/Library/Application Support/com.rafhael.rastro/`. A chave da OpenAI fica em texto simples no banco. Se você usava uma versão com o cofre do sistema, salve a chave novamente em **Configurações → Gerenciar OpenAI**. Ao acionar um recurso de IA, o app envia à OpenAI o contexto selecionado para aquela ação. Você revisa as sugestões antes de aplicá-las ao diário.

Para usar o Rastro em mais de um computador ou navegador, abra **Configurações → Sincronização** e clique em **Ativar sincronização**. Copie a chave exibida e informe-a em **Usar uma chave existente** nos outros computadores. O diário é cifrado antes de sair do dispositivo, e o serviço não consegue lê-lo. Guarde a chave: sem ela, os dados da nuvem não podem ser recuperados. [Como funciona a sincronização](docs/PROJETO.md#sincronização)

Para levar o diário de um ambiente a outro sem sincronização, consulte [como funcionam o backup e a importação](docs/PROJETO.md#backup-e-exportação).

## Desenvolvimento

Instale o Node.js 24, o Rust estável e os [pré-requisitos do Tauri para seu sistema](https://v2.tauri.app/start/prerequisites/). Na raiz do repositório, execute:

```sh
npm ci
npm run dev
```

Use `npm run build` para empacotar o app localmente. Para verificar as alterações:

```sh
npm run check
npm run build:web
npm run build:pwa
npm run test:web
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

O serviço de sincronização fica em [`cloud/`](cloud/README.md). Defina `RASTRO_SYNC_URL` ao compilar o app para apontá-lo para o serviço.

A [documentação do projeto](docs/PROJETO.md) descreve a [POC web com Ollama](docs/PROJETO.md#poc-web), seus dados separados do desktop e [como publicar uma release no GitHub Actions](docs/PROJETO.md#builds-e-releases). Consulte [AGENTS.md](AGENTS.md) para as orientações de contribuição.

## Licença e segurança

O Rastro é disponibilizado para uso não comercial sob a [PolyForm Strict License 1.0.0](LICENSE). A licença reserva ao titular dos direitos a autorização para revenda, redistribuição e modificações.

Para reportar uma vulnerabilidade, use o [canal privado do GitHub](https://github.com/Rafhael1/rastro/security/advisories/new).
