// Cofres de sincronização do Rastro. O serviço guarda registros cifrados no cliente:
// nunca recebe a chave de cifra e não interpreta o conteúdo.
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { RestError, TableClient, type TableEntity, type TransactionAction } from '@azure/data-tables';
import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob';

export type Reply = { status: number; body?: unknown };

type Kind = 'day' | 'report';
type Change = { kind: Kind; id: string; baseRev: number; deleted: boolean; nonce: string | null; payload: string | null };
type Meta = { authHash: string; seq: number; count: number; createdAt: string };
type Row = { rev: number; deleted: boolean; nonce?: string; blob?: string };

export const limits = {
  /** Uma transação de tabela aceita 100 operações, e uma delas atualiza o cofre. */
  changesPerPush: 99,
  recordsPerVault: 20_000,
  /** Registros de até 16 MB em texto chegam cifrados e em base64. */
  payloadBytes: 17 * 1024 * 1024,
  pageRecords: 200,
  pageBytes: 16 * 1024 * 1024,
  bodyBytes: 32 * 1024 * 1024,
  /** Cofres criados por endereço de origem a cada hora. */
  vaultsPerHour: 5,
};

const META = '_meta';
/** Partição dos contadores de criação. Não colide com cofres, que usam 32 dígitos hexadecimais. */
const LIMITS = '_limits';
const hex = (length: number) => new RegExp(`^[0-9a-f]{${length}}$`);
const vaultPattern = hex(32);
const tokenPattern = hex(64);
const ids: Record<Kind, RegExp> = { day: /^\d{4}-\d{2}-\d{2}$/, report: /^[0-9a-fA-F]{32}$/ };
const base64 = /^[A-Za-z0-9+/]*={0,2}$/;

const fail = (status: number, message: string): Reply => ({ status, body: { error: message } });
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const rowKey = (kind: Kind, id: string) => `${kind}:${id}`;

function decodedLength(value: string) {
  return Math.floor((value.length * 3) / 4) - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);
}

function parseChanges(body: unknown): Change[] | string {
  const changes = (body as { changes?: unknown })?.changes;
  if (!Array.isArray(changes) || !changes.length) return 'Envie ao menos uma alteração.';
  if (changes.length > limits.changesPerPush) return `Envie até ${limits.changesPerPush} alterações por vez.`;
  const seen = new Set<string>();
  for (const change of changes) {
    const { kind, id, baseRev, deleted, nonce, payload } = change ?? {};
    if (kind !== 'day' && kind !== 'report') return 'Tipo de registro inválido.';
    if (typeof id !== 'string' || !ids[kind as Kind].test(id)) return 'Identificador de registro inválido.';
    if (!Number.isSafeInteger(baseRev) || baseRev < 0) return 'Revisão de base inválida.';
    if (typeof deleted !== 'boolean' || (deleted && kind === 'day')) return 'Exclusão inválida.';
    if (deleted ? nonce != null || payload != null : typeof nonce !== 'string' || typeof payload !== 'string') {
      return 'Conteúdo cifrado ausente ou inesperado.';
    }
    if (!deleted) {
      if (!base64.test(nonce) || decodedLength(nonce) !== 24) return 'Nonce inválido.';
      if (!base64.test(payload) || payload.length % 4) return 'Conteúdo cifrado inválido.';
      if (decodedLength(payload) > limits.payloadBytes) return 'Registro grande demais.';
    }
    const key = rowKey(kind, id);
    if (seen.has(key)) return 'Registro repetido no mesmo envio.';
    seen.add(key);
  }
  return changes as Change[];
}

/**
 * Endereço do cliente a partir do X-Forwarded-For da Azure. A Azure acrescenta o endereço
 * que vê ao final, então o último item é o confiável; a porta é descartada.
 */
export function clientAddress(forwardedFor: string | null) {
  const last = forwardedFor?.split(',').at(-1)?.trim() ?? '';
  const bracketed = last.match(/^\[([^\]]+)\]/)?.[1];
  if (bracketed) return bracketed;
  return last.split(':').length === 2 ? last.split(':')[0] : last;
}

function bearer(header: string | null) {
  const token = header?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
  return token ?? null;
}

export class Vaults {
  #ready: Promise<unknown> | undefined;

  constructor(
    private readonly table: TableClient,
    private readonly blobs: ContainerClient,
  ) {}

  static fromConnection(connection: string) {
    const options = { allowInsecureConnection: connection.includes('UseDevelopmentStorage') || connection.includes('127.0.0.1') };
    return new Vaults(
      TableClient.fromConnectionString(connection, 'records', options),
      BlobServiceClient.fromConnectionString(connection).getContainerClient('payloads'),
    );
  }

  /** Cria a tabela e o contêiner na primeira requisição de cada instância. */
  ready() {
    this.#ready ??= Promise.all([
      this.table.createTable(),
      this.blobs.createIfNotExists(),
    ]).catch((error) => {
      this.#ready = undefined;
      throw error;
    });
    return this.#ready;
  }

  async #meta(vaultId: string, authorization: string | null) {
    const token = bearer(authorization);
    if (!vaultPattern.test(vaultId) || !token) return null;
    try {
      const meta = await this.table.getEntity<Meta>(vaultId, META);
      const expected = Buffer.from(meta.authHash, 'hex');
      const given = Buffer.from(hash(token), 'hex');
      return expected.length === given.length && timingSafeEqual(expected, given) ? meta : null;
    } catch (error) {
      if (error instanceof RestError && error.statusCode === 404) return null;
      throw error;
    }
  }

  /** Conta uma criação de cofre para o endereço, guardado apenas como hash. */
  async #allowCreation(client: string) {
    const rowKey = `${hash(client)}:${Math.floor(Date.now() / 3_600_000)}`;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const row = await this.table.getEntity<{ count: number }>(LIMITS, rowKey).catch((error) => {
          if (error instanceof RestError && error.statusCode === 404) return null;
          throw error;
        });
        if (row && row.count >= limits.vaultsPerHour) return false;
        if (row) await this.table.updateEntity({ partitionKey: LIMITS, rowKey, count: row.count + 1 }, 'Merge', { etag: row.etag });
        else await this.table.createEntity({ partitionKey: LIMITS, rowKey, count: 1 });
        return true;
      } catch (error) {
        // Outra criação do mesmo endereço contou ao mesmo tempo: lê de novo.
        if (error instanceof RestError && (error.statusCode === 409 || error.statusCode === 412)) continue;
        throw error;
      }
    }
    return false;
  }

  async create(body: unknown, client: string): Promise<Reply> {
    const { vaultId, authToken } = (body ?? {}) as { vaultId?: unknown; authToken?: unknown };
    if (typeof vaultId !== 'string' || !vaultPattern.test(vaultId) || typeof authToken !== 'string' || !tokenPattern.test(authToken)) {
      return fail(400, 'Cofre ou token inválido.');
    }
    if (!(await this.#allowCreation(client))) return fail(429, 'Muitos cofres criados a partir desta rede. Tente de novo em uma hora.');
    try {
      await this.table.createEntity<Meta>({
        partitionKey: vaultId, rowKey: META, authHash: hash(authToken), seq: 0, count: 0, createdAt: new Date().toISOString(),
      });
    } catch (error) {
      if (error instanceof RestError && error.statusCode === 409) return fail(409, 'O cofre já existe.');
      throw error;
    }
    return { status: 201 };
  }

  async check(vaultId: string, authorization: string | null): Promise<Reply> {
    return (await this.#meta(vaultId, authorization)) ? { status: 204 } : fail(401, 'Chave não aceita.');
  }

  async changes(vaultId: string, authorization: string | null, since: string | null): Promise<Reply> {
    if (!(await this.#meta(vaultId, authorization))) return fail(401, 'Chave não aceita.');
    const after = Number(since ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) return fail(400, 'Cursor inválido.');
    const rows: (TableEntity<Row> & { rowKey: string })[] = [];
    const filter = `PartitionKey eq '${vaultId}' and rev gt ${after}`;
    for await (const row of this.table.listEntities<Row>({ queryOptions: { filter } })) {
      if (row.rowKey !== META) rows.push(row as TableEntity<Row> & { rowKey: string });
    }
    rows.sort((first, second) => Number(first.rev) - Number(second.rev));

    const records = [];
    let bytes = 0;
    for (const row of rows) {
      if (records.length >= limits.pageRecords || (records.length && bytes >= limits.pageBytes)) break;
      const [kind, ...rest] = row.rowKey.split(':');
      const payload = row.blob ? (await this.blobs.getBlobClient(row.blob).downloadToBuffer()).toString('utf8') : null;
      bytes += payload?.length ?? 0;
      records.push({ kind, id: rest.join(':'), rev: Number(row.rev), deleted: row.deleted, nonce: row.nonce || null, payload });
    }
    const cursor = records.length ? records[records.length - 1].rev : after;
    return { status: 200, body: { records, cursor, more: records.length < rows.length } };
  }

  async push(vaultId: string, authorization: string | null, body: unknown): Promise<Reply> {
    const meta = await this.#meta(vaultId, authorization);
    if (!meta) return fail(401, 'Chave não aceita.');
    const changes = parseChanges(body);
    if (typeof changes === 'string') return fail(400, changes);

    const current = await Promise.all(changes.map(async (change) => {
      try {
        return await this.table.getEntity<Row>(vaultId, rowKey(change.kind, change.id));
      } catch (error) {
        if (error instanceof RestError && error.statusCode === 404) return null;
        throw error;
      }
    }));
    const conflicts: { kind: Kind; id: string }[] = [];
    const accepted: { change: Change; row: (typeof current)[number] }[] = [];
    changes.forEach((change, index) => {
      const row = current[index];
      if ((row ? Number(row.rev) : 0) === change.baseRev) accepted.push({ change, row });
      else conflicts.push({ kind: change.kind, id: change.id });
    });
    if (!accepted.length) return { status: 200, body: { accepted: [], conflicts } };

    const created = accepted.filter(({ row }) => !row).length;
    if (meta.count + created > limits.recordsPerVault) return fail(413, 'O cofre atingiu o limite de registros.');

    const uploaded = await Promise.all(accepted.map(async ({ change }) => {
      if (change.deleted) return undefined;
      const name = `${vaultId}/${randomUUID()}`;
      const content = Buffer.from(change.payload!, 'utf8');
      await this.blobs.getBlockBlobClient(name).uploadData(content);
      return name;
    }));

    const actions: TransactionAction[] = [[
      'update',
      { partitionKey: vaultId, rowKey: META, seq: meta.seq + accepted.length, count: meta.count + created },
      'Merge',
      { etag: meta.etag },
    ]];
    const result = accepted.map(({ change, row }, index) => {
      const rev = meta.seq + index + 1;
      const entity = {
        partitionKey: vaultId, rowKey: rowKey(change.kind, change.id), rev, deleted: change.deleted,
        nonce: change.nonce ?? '', blob: uploaded[index] ?? '',
      };
      actions.push(row ? ['update', entity, 'Replace', { etag: row.etag }] : ['create', entity]);
      return { kind: change.kind, id: change.id, rev };
    });

    try {
      await this.table.submitTransaction(actions);
    } catch (error) {
      await this.#removeBlobs(uploaded);
      // Outro dispositivo gravou entre a leitura e a transação.
      if (error instanceof RestError && (error.statusCode === 409 || error.statusCode === 412)) return fail(409, 'Receba as alterações e tente de novo.');
      throw error;
    }
    await this.#removeBlobs(accepted.map(({ row }) => row?.blob));
    return { status: 200, body: { accepted: result, conflicts } };
  }

  async remove(vaultId: string, authorization: string | null): Promise<Reply> {
    if (!(await this.#meta(vaultId, authorization))) return fail(401, 'Chave não aceita.');
    for await (const blob of this.blobs.listBlobsFlat({ prefix: `${vaultId}/` })) {
      await this.blobs.deleteBlob(blob.name);
    }
    const keys: string[] = [];
    for await (const row of this.table.listEntities({ queryOptions: { filter: `PartitionKey eq '${vaultId}'`, select: ['RowKey'] } })) {
      if (row.rowKey !== META) keys.push(row.rowKey!);
    }
    for (let start = 0; start < keys.length; start += 100) {
      await this.table.submitTransaction(keys.slice(start, start + 100).map((rowKey) => ['delete', { partitionKey: vaultId, rowKey }]));
    }
    // O cofre sai por último, para que uma exclusão interrompida possa ser repetida com a mesma chave.
    await this.table.deleteEntity(vaultId, META);
    return { status: 204 };
  }

  async #removeBlobs(names: (string | undefined)[]) {
    await Promise.all(names.filter((name): name is string => !!name).map((name) => this.blobs.deleteBlob(name, { deleteSnapshots: 'include' }).catch(() => {
      // Um blob que não pôde ser apagado agora não é referenciado por nenhum registro.
    })));
  }
}
