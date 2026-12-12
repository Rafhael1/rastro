import { app, type HttpRequest, type HttpResponseInit } from '@azure/functions';
import { clientAddress, limits, type Reply, Vaults } from './vault.js';

const connection = process.env.TABLES_CONNECTION;
if (!connection) throw new Error('Defina TABLES_CONNECTION nas configurações do aplicativo.');
const vaults = Vaults.fromConnection(connection);

async function json(request: HttpRequest): Promise<unknown> {
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > limits.bodyBytes) throw new RangeError();
  const text = await request.text();
  if (text.length > limits.bodyBytes) throw new RangeError();
  return JSON.parse(text);
}

function handle(action: (request: HttpRequest) => Promise<Reply>) {
  return async (request: HttpRequest): Promise<HttpResponseInit> => {
    try {
      await vaults.ready();
      const { status, body } = await action(request);
      return body === undefined ? { status } : { status, jsonBody: body };
    } catch (error) {
      if (error instanceof RangeError) return { status: 413, jsonBody: { error: 'Requisição grande demais.' } };
      if (error instanceof SyntaxError) return { status: 400, jsonBody: { error: 'JSON inválido.' } };
      throw error;
    }
  };
}

const auth = (request: HttpRequest) => request.headers.get('authorization');
const vault = (request: HttpRequest) => request.params.vaultId ?? '';

app.http('createVault', {
  route: 'v1/vaults', methods: ['POST'], authLevel: 'anonymous',
  handler: handle(async (request) => vaults.create(await json(request), clientAddress(request.headers.get('x-forwarded-for')))),
});
app.http('vault', {
  route: 'v1/vaults/{vaultId}', methods: ['GET', 'DELETE'], authLevel: 'anonymous',
  handler: handle(async (request) =>
    request.method === 'DELETE' ? vaults.remove(vault(request), auth(request)) : vaults.check(vault(request), auth(request))),
});
app.http('changes', {
  route: 'v1/vaults/{vaultId}/changes', methods: ['GET'], authLevel: 'anonymous',
  handler: handle(async (request) => vaults.changes(vault(request), auth(request), request.query.get('since'))),
});
app.http('push', {
  route: 'v1/vaults/{vaultId}/push', methods: ['POST'], authLevel: 'anonymous',
  handler: handle(async (request) => vaults.push(vault(request), auth(request), await json(request))),
});
