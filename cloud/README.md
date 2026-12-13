# Serviço de sincronização do Rastro

Azure Functions (Node 22+, TypeScript) que guarda os cofres de sincronização do aplicativo desktop. O serviço recebe apenas conteúdo cifrado no cliente: não conhece a chave de sincronização nem a chave de cifra.

## Armazenamento

- **Tabela `records`**: uma partição por cofre (`PartitionKey` = `vaultId`). A linha `_meta` guarda `authHash` (SHA-256 do token), `seq` (última revisão), `count` e `createdAt`. As linhas `day:AAAA-MM-DD` e `report:<id>` guardam `rev`, `deleted`, `nonce` e `blob`. A partição `_limits` conta as criações de cofre por hash do endereço de origem e hora.
- **Contêiner `payloads`**: o conteúdo cifrado de cada revisão, em `<vaultId>/<uuid>`. O conteúdo fica fora da tabela porque um dia com anexos passa do limite de 64 KB por propriedade.

Um envio grava todas as revisões e o novo `seq` em uma única transação da partição, com verificação de ETag. Se outro dispositivo gravou no meio, nada é aplicado e o cliente recebe `409`.

## API

Autenticação: `Authorization: Bearer <authToken>` (64 caracteres hexadecimais). Um token errado e um cofre inexistente respondem `401`.

| Método | Rota | Resposta |
| --- | --- | --- |
| `POST` | `/api/v1/vaults` | Corpo `{ vaultId, authToken }`. `201` ao criar, `409` se já existe, `429` após cinco criações na mesma hora a partir do mesmo endereço. |
| `GET` | `/api/v1/vaults/{vaultId}` | `204` se o token é aceito. |
| `GET` | `/api/v1/vaults/{vaultId}/changes?since=N` | `{ records: [{ kind, id, rev, deleted, nonce, payload }], cursor, more }`, em ordem de revisão, até 200 registros ou 16 MB por página. |
| `POST` | `/api/v1/vaults/{vaultId}/push` | Corpo `{ changes: [{ kind, id, baseRev, deleted, nonce, payload }] }`, até 99 alterações. Responde `{ accepted: [{ kind, id, rev }], conflicts: [{ kind, id }] }`. Uma alteração com `baseRev` diferente da revisão atual volta em `conflicts`. |
| `DELETE` | `/api/v1/vaults/{vaultId}` | Apaga o cofre e o conteúdo. `204`. |

`kind` é `day` (id `AAAA-MM-DD`, sem exclusão) ou `report` (id hexadecimal de 32 caracteres). `nonce` tem 24 bytes e `payload` até 17 MB, ambos em base64. Os limites ficam em `limits` de [`src/vault.ts`](src/vault.ts): 20 mil registros por cofre e corpo de até 32 MB.

## Desenvolvimento

```sh
npm ci
npm run azurite      # em outro terminal: emulador do Storage em memória
npm test             # compila e roda os testes contra o Azurite
```

Para rodar com o host do Functions, instale o [Azure Functions Core Tools](https://learn.microsoft.com/azure/azure-functions/functions-run-local), copie `local.settings.example.json` para `local.settings.json` e execute `npm start`. A API fica em `http://localhost:7071/api`.

Para o teste de dois dispositivos do cliente Rust sem o Core Tools, `npm run serve:test` sobe um servidor HTTP mínimo com as mesmas regras na porta 7071. Depois, na raiz do repositório:

```sh
RASTRO_SYNC_TEST_URL=http://localhost:7071/api cargo test --manifest-path src-tauri/Cargo.toml sync:: -- --include-ignored
```

Para testar o app com o serviço local, compile com `RASTRO_SYNC_URL=http://localhost:7071/api npm run dev`. O app usa a pasta de dados real: o banco é migrado para a versão 7, que versões anteriores do Rastro não abrem.

## Publicação

O serviço está publicado na Function App `rastro-sync-c95539` (grupo `rastro-sync`, Brazil South, plano Flex Consumption, Node 22, no máximo 10 instâncias). O endereço da API é `https://rastro-sync-c95539.azurewebsites.net/api`. A mesma conta de Storage (`rastrosyncc95539`, Standard LRS, sem acesso público a blobs) guarda os dados do host e os cofres.

Para publicar uma nova versão, com o [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) conectado por `az login`:

```sh
npm run build
rm -rf ../.cloud-package && mkdir ../.cloud-package
cp -R dist host.json package.json package-lock.json ../.cloud-package/ && rm -rf ../.cloud-package/dist/test
(cd ../.cloud-package && npm ci --omit=dev --ignore-scripts && zip -qr ../cloud.zip .)
az functionapp deployment source config-zip -g rastro-sync -n rastro-sync-c95539 --src ../cloud.zip
rm -rf ../.cloud-package ../cloud.zip
```

Para criar o serviço do zero em outra assinatura: crie o grupo, uma conta de Storage e a Function App com `az functionapp create --flexconsumption-location <região> --runtime node --runtime-version 22`, defina `TABLES_CONNECTION` com a cadeia de conexão da conta de Storage e publique o pacote como acima. A tabela e o contêiner são criados na primeira requisição.

O app desktop recebe o endereço na compilação: `RASTRO_SYNC_URL=https://rastro-sync-c95539.azurewebsites.net/api npm run build`. O workflow de releases lê a variável `RASTRO_SYNC_URL` do repositório e interrompe a release se ela faltar.

Para conferir o serviço publicado, rode o teste de dois dispositivos contra ele. O teste cria e apaga dois cofres:

```sh
RASTRO_SYNC_TEST_URL=https://rastro-sync-c95539.azurewebsites.net/api cargo test --manifest-path src-tauri/Cargo.toml sync:: -- --include-ignored
```

O CORS da Function App aceita a origem `https://rastro.rafhaelfreitas.com.br`, da versão web publicada (`az functionapp cors add -g rastro-sync -n rastro-sync-c95539 --allowed-origins <origem>`). O app desktop não depende de CORS.

As rotas usam `authLevel: anonymous`, porque o token do cofre é a autenticação. O endereço de origem vem do último item de `X-Forwarded-For`, que a Azure preenche; os contadores guardam só o hash do endereço. As linhas antigas de `_limits` não são removidas automaticamente e ocupam poucos bytes cada.
