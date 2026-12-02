# Rastro

O Rastro é um diário de trabalho para Linux, macOS e Windows. Registre o que aconteceu durante o dia, acompanhe tarefas e retome pendências com a anotação que explica cada uma delas. O diário salva automaticamente no seu computador e funciona offline. A inteligência artificial é opcional.

## Baixar um instalador

Em [Releases](https://github.com/Rafhael1/rastro/releases), escolha o arquivo do seu sistema. Para Ubuntu 24.04 x64, use o pacote `.deb`. No Windows x64, execute o instalador `.exe`. No macOS 14 ou posterior com Apple Silicon, abra o `.dmg`. Os builds de macOS usam assinatura ad hoc, sem notarização, e o instalador Windows não tem assinatura de publicador.

## Instalar no macOS

Você precisa do **macOS 14 (Sonoma) ou posterior**. No menu Apple , abra **Sobre Este Mac** para conferir a versão do sistema e o chip.

### Se você recebeu o instalador (.dmg)

1. Confira se o arquivo corresponde ao seu Mac. A indicação `aarch64` no nome do instalador significa **Apple Silicon** (chips da série M).
2. Abra o arquivo `.dmg` e arraste **Rastro** para a pasta **Aplicativos** na janela que aparecer.
3. Ejete o disco **Rastro** no Finder e abra **Rastro** pela pasta **Aplicativos**.
4. Escreva sua primeira anotação no diário do dia. Você já pode fechar o app e voltar a ela depois.

### Se você tem o código-fonte

Para gerar o instalador no próprio Mac, baixe e descompacte o código do projeto. Abra o Terminal na pasta que contém `package.json`.

1. Instale as ferramentas de linha de comando do Xcode com `xcode-select --install` e aguarde a instalação terminar.
2. Instale o Node.js 22.12 ou superior, com npm, e o Rust estável pelo rustup. Reabra o Terminal na pasta do projeto após a instalação. [Download do Node.js](https://nodejs.org/pt-br/download) · [Instalação do Rust](https://rustup.rs/)
3. Execute os comandos abaixo, um por vez. O último abre no Finder a pasta do instalador gerado para o seu Mac.

```sh
npm ci
npm run build
open src-tauri/target/release/bundle/dmg
```

Abra o arquivo `.dmg` dessa pasta e siga as instruções de instalação acima.

## Ativar a IA (opcional)

Para fazer perguntas ao diário ou gerar um resumo semanal, você precisa de conexão com a internet e de uma chave de API de projeto da OpenAI. [Criar uma chave de API](https://platform.openai.com/api-keys)

1. No Rastro, abra **Configurações**.
2. Escolha o modelo e cole a chave em **Chave da API**.
3. Clique em **Testar conexão**. O teste usa um texto fixo. Quando a conexão funcionar, clique em **Salvar**.

A chave fica no cofre do sistema operacional (Chaves no macOS, Gerenciador de Credenciais no Windows e Secret Service no Linux). Quando você aciona um recurso de IA, o Rastro envia à OpenAI os trechos do diário usados naquela ação. Você revisa as sugestões antes de aplicá-las ao diário.

## Onde ficam meus registros?

O diário fica no armazenamento local de cada sistema. As chaves de IA ficam no cofre nativo do sistema operacional.

No macOS, o aplicativo guarda anotações, tarefas e fechamentos em um banco SQLite local. Para encontrar o arquivo, abra o Finder, pressione **⌘⇧G** e cole o caminho:

```text
~/Library/Application Support/com.rafhael.rastro/
```

O arquivo se chama `rastro.sqlite3`. No Windows e no Linux, o banco fica na pasta de dados local da aplicação. Se você usava o protótipo no navegador, exporte o valor de `rastro.diario.v1` do armazenamento local para um arquivo JSON. Com o diário do Mac ainda vazio, abra **Histórico → Importar diário da POC** e selecione esse arquivo.

## Desenvolvimento

Com as dependências instaladas por `npm ci`, execute `npm run dev` para abrir o app em modo de desenvolvimento. Para verificar a tipagem e rodar os testes nativos:

```sh
npm run check
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

Os fluxos do diário, a arquitetura e os contratos de IA estão na [documentação do projeto](docs/PROJETO.md). As orientações para contribuir estão em [AGENTS.md](AGENTS.md).

## Executar a POC no navegador

1. Inicie o Ollama com `ollama serve` se ele estiver desligado.
2. Instale o modelo padrão com `ollama pull qwen3.5:9b`.
3. Rode `node server.mjs` com Node.js 22 ou mais recente e abra [Rastro](http://127.0.0.1:8765).

O servidor local encaminha as solicitações de IA ao Ollama em `127.0.0.1:11434`. Use `RASTRO_MODEL` para indicar outro modelo local com suporte a respostas estruturadas. O [guia do Ollama](https://docs.ollama.com/capabilities/structured-outputs) descreve o formato usado.

O armazenamento é vinculado ao endereço do app. Use o mesmo endereço e navegador para continuar com os mesmos registros.

## Licença

O Rastro é disponibilizado para uso não comercial sob a [PolyForm Strict License 1.0.0](LICENSE). A licença reserva ao titular dos direitos a autorização para revenda, redistribuição e modificações.
