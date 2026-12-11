# AGENTS.md

## Onde começar

- Este repositório contém o Rastro, um diário de trabalho com IA. Consulte [a documentação do projeto](docs/PROJETO.md) para entender os fluxos, contratos e limites.
- Confira a branch, o diff e o ambiente antes de editar. Preserve alterações do usuário e de trabalhos paralelos. Se houver mudanças simultâneas no mesmo arquivo, leia a versão atual antes de aplicar o próximo patch.
- Identifique o ambiente afetado. A POC web usa Node, navegador e Ollama. O aplicativo macOS usa Tauri, SQLite e OpenAI. A interface em HTML, CSS e JavaScript puro é compartilhada.

## Princípios de implementação

1. Prefira a solução mais simples que cumpra o pedido. Faça mudanças cirúrgicas e resolva a causa raiz.
2. Use um único caminho de execução por ambiente. Confie na fonte primária e no mecanismo de persistência existente. Evite fallbacks, caminhos paralelos, backups automáticos e camadas de compatibilidade introduzidos por precaução.
3. Prefira código claro e responsabilidades bem separadas. Reuse as funções e os contratos existentes quando isso preservar o comportamento esperado.
4. Falhe cedo quando uma pré-condição não for satisfeita. Prefira tipos e validação nas fronteiras a checagens defensivas repetidas. Informe falhas de modo que o usuário saiba como retomar.
5. Investigue com evidências. Use logs mínimos e dirigidos ao erro em análise, sem imprimir anotações, payloads de IA ou credenciais.
6. Trabalhe de forma colaborativa. Use o contexto disponível para resolver decisões reversíveis e alinhe com o usuário mudanças significativas de escopo ou ações destrutivas.

## Invariantes do produto

- Mantenha datas no formato local `AAAA-MM-DD` e a interface em português brasileiro. Use os auxiliares de data existentes e teste virada de dia, navegação histórica e limites de semana quando o fluxo depender deles.
- Diferencie concluir, desbloquear, reagendar e trazer uma tarefa para outro dia. Preserve o registro de origem, a ordem da lista, a fonte e a data de revisão nas transições correspondentes.
- Mantenha explícita a confirmação antes de aplicar propostas de IA ao diário. Valide a tarefa, a data e a evidência atuais antes de salvar. Identificadores citados em respostas, resumos e rascunhos devem existir no conjunto de fontes enviado.
- Preserve a política de envio de cada ambiente. Na POC web, a análise pode ser automática com o Ollama local. No Tauri, ações que enviam contexto à OpenAI partem de uma interação explícita. Guarde a chave da OpenAI na pasta de dados do aplicativo via backend Rust e mantenha a credencial fora de arquivos versionados.
- Ao mudar o contrato persistido, confira a interface, o serializador Rust, as migrações e dados já existentes. Ao mudar um modo de IA, revise os esquemas em `server.mjs` e `src-tauri/src/intelligence-modes.json`.
- Use os componentes e tokens de `styles.css`. Preserve rótulos acessíveis, navegação por teclado e o fluxo em telas estreitas.

## Verificação antes de concluir

- Na POC web, use `node server.mjs` e valide no navegador o fluxo afetado com salvamento e recarga. Use dados fictícios para validar IA e inclua um caso com contexto insuficiente quando pertinente.
- Para mudanças que afetem Tauri, execute `npm run check` e `npm run build:web`. Para persistência, migrações ou IA nativa, execute também `cargo test --locked --manifest-path src-tauri/Cargo.toml`.
- Adicione testes quando solicitados, exigidos pelo projeto ou quando os existentes deixarem uma regressão específica sem cobertura. Mantenha o diff ligado à tarefa.
- Atualize [a documentação do projeto](docs/PROJETO.md) quando a alteração mudar um fluxo, um contrato ou o modo de executar o Rastro. Informe o que foi verificado e o que ficou pendente.
