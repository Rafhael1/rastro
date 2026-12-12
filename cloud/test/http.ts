// Servidor HTTP mínimo sobre as mesmas regras do cofre, para o teste de integração do cliente Rust
// sem o Azure Functions Core Tools. Uso: npm run serve:test (Azurite em execução).
import { createServer } from 'node:http';
import { type Reply, Vaults } from '../src/vault.js';

const vaults = Vaults.fromConnection(process.env.TABLES_CONNECTION ?? 'UseDevelopmentStorage=true');
const port = Number(process.env.PORT ?? 7071);

createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const [, vaultId, action] = url.pathname.match(/^\/api\/v1\/vaults(?:\/([^/]+))?(?:\/(changes|push))?$/) ?? [];
  const auth = request.headers.authorization ?? null;
  let text = '';
  for await (const chunk of request) text += chunk;
  const body = () => JSON.parse(text);
  await vaults.ready();
  const route = `${request.method} ${vaultId ? ':vault' : ''}${action ? '/' + action : ''}`;
  const routes: Record<string, () => Promise<Reply>> = {
    'POST ': () => vaults.create(body(), request.socket.remoteAddress ?? ''),
    'GET :vault': () => vaults.check(vaultId, auth),
    'DELETE :vault': () => vaults.remove(vaultId, auth),
    'GET :vault/changes': () => vaults.changes(vaultId, auth, url.searchParams.get('since')),
    'POST :vault/push': () => vaults.push(vaultId, auth, body()),
  };
  const reply = await (routes[route]?.() ?? Promise.resolve({ status: 404 }));
  response.writeHead(reply.status, reply.body === undefined ? {} : { 'content-type': 'application/json' });
  response.end(reply.body === undefined ? undefined : JSON.stringify(reply.body));
}).listen(port, () => console.log(`Rastro sync de teste em http://localhost:${port}/api`));
