// Rodadas de sincronização da versão web, com as mesmas regras de src-tauri/src/sync.rs.
// O estado fica no localStorage: a conta (chave, cursor, horário) e, por registro, a revisão e a
// última versão sincronizada (base). Um registro aguarda envio quando difere da sua base.
import { canonical, decrypt, deriveKeys, encrypt, mergeDay, newKey, parseKey, formatKey, same, type Json, type Keys } from './sync-core';

const SERVICE_URL: string | undefined = import.meta.env.RASTRO_SYNC_URL;
const accountKey = 'rastro.sync.conta.v1';
const stateKey = 'rastro.sync.estado.v1';
const MAX_RECORD_BYTES = 16 * 1024 * 1024;
const MAX_BATCH_BYTES = 8 * 1024 * 1024;
const MAX_BATCH_RECORDS = 99;
const ROUNDS = 4;

const OFFLINE = 'Não foi possível falar com o serviço de sincronização. Confira a conexão e use Sincronizar agora.';
const REJECTED = 'O serviço não aceitou esta chave. Ela pode ter sido trocada em outro dispositivo ou os dados da nuvem foram apagados. Desconecte este dispositivo e conecte-o com a chave atual.';
const UNAVAILABLE = 'A sincronização não está disponível nesta versão do Rastro.';
const STORAGE = 'Não foi possível gravar a sincronização neste navegador. Libere espaço removendo anexos.';

type Kind = 'day' | 'report';
type Account = { key: string; cursor: number; syncedAt: number | null };
type RecordState = { rev: number; base: string | null };
type RemoteRecord = { kind: Kind; id: string; rev: number; deleted: boolean; nonce: string | null; payload: string | null };
type Outgoing = { kind: Kind; id: string; baseRev: number; plaintext: string | null };
export type Changes = { dates: string[]; reports: boolean };
export type SyncStatus = { available: boolean; key: string | null; syncedAt: number | null; pending: number };

/** O diário e os resumos como a interface os guarda; `save` grava os dois no navegador. */
export type LocalStore = {
  days: Record<string, Json>;
  reports(): { id: string }[];
  setReports(reports: { id: string }[]): void;
  save(): void;
};

const read = <T>(key: string, empty: T): T => JSON.parse(localStorage.getItem(key) ?? 'null') ?? empty;

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new Error(STORAGE);
  }
}

const account = () => read<Account | null>(accountKey, null);
const states = () => read<Record<string, RecordState>>(stateKey, {});
const stateId = (kind: Kind, id: string) => `${kind}:${id}`;

function isEmptyDay(day: Json) {
  return !!day && typeof day === 'object' && !Array.isArray(day)
    && !day.notes && !(day.tasks as Json[] | undefined)?.length && !day.closing && !(day.attachments as Json[] | undefined)?.length;
}

/** O desktop exige `attachments` como lista em todo dia; a interface web pode omiti-la. */
function normalizeDays(store: LocalStore) {
  for (const day of Object.values(store.days)) {
    if (day && typeof day === 'object' && !Array.isArray(day) && !Array.isArray(day.attachments)) day.attachments = [];
  }
}

function localValue(store: LocalStore, kind: Kind, id: string): Json | undefined {
  return kind === 'day' ? store.days[id] : store.reports().find((report) => report.id === id) as Json | undefined;
}

/** Registros que diferem da última versão sincronizada, em ordem de tipo e identificador. */
function outgoing(store: LocalStore): Outgoing[] {
  const known = states();
  const ids = new Set([
    ...Object.keys(store.days).map((id) => stateId('day', id)),
    ...store.reports().map(({ id }) => stateId('report', id)),
    ...Object.keys(known),
  ]);
  const pending: Outgoing[] = [];
  for (const key of [...ids].sort()) {
    const [kind, id] = key.split(/:(.*)/) as [Kind, string];
    const local = localValue(store, kind, id);
    const state = known[key];
    const changed = state
      ? !same(local ?? null, state.base === null ? null : JSON.parse(state.base))
      : local !== undefined && !(kind === 'day' && isEmptyDay(local));
    if (!changed) continue;
    const plaintext = local === undefined ? null : canonical(local);
    if (plaintext && plaintext.length > MAX_RECORD_BYTES) {
      throw new Error(`O registro de ${id} passa de 16 MB e não pode ser sincronizado. Remova anexos desse dia.`);
    }
    pending.push({ kind, id, baseRev: state?.rev ?? 0, plaintext });
  }
  return pending;
}

export function status(store: LocalStore): SyncStatus {
  const current = account();
  return {
    available: !!SERVICE_URL,
    key: current?.key ?? null,
    syncedAt: current?.syncedAt ?? null,
    pending: current ? outgoing(store).length : 0,
  };
}

// ---------------------------------------------------------------- serviço

async function send(keys: Keys | null, method: string, path: string, body?: unknown, allowMissing = false) {
  if (!SERVICE_URL) throw new Error(UNAVAILABLE);
  let response: Response;
  try {
    response = await fetch(`${SERVICE_URL}/v1/vaults${keys ? '/' + keys.vaultId : ''}${path}`, {
      method,
      redirect: 'error',
      headers: {
        ...(keys ? { authorization: 'Bearer ' + keys.authToken } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new Error(OFFLINE);
  }
  if (!allowMissing && response.status === 401) throw new Error(REJECTED);
  if (response.status === 429) throw new Error('Muitas chaves criadas a partir desta rede. Tente de novo em uma hora.');
  if (response.status === 413) throw new Error('O serviço recusou um registro grande demais.');
  if (response.status >= 500) throw new Error(OFFLINE);
  return response;
}

async function createVault(keys: Keys) {
  const response = await send(null, 'POST', '', { vaultId: keys.vaultId, authToken: keys.authToken });
  if (response.status !== 201) throw new Error('O serviço não criou o cofre de sincronização. Tente novamente.');
}

async function checkVault(keys: Keys) {
  if ((await send(keys, 'GET', '')).status !== 204) throw new Error(REJECTED);
}

async function deleteVault(keys: Keys) {
  if ((await send(keys, 'DELETE', '')).status !== 204) throw new Error('O serviço não apagou os dados. Tente novamente.');
}

// ---------------------------------------------------------------- rodadas

/** Aplica uma página recebida. Registros alterados aqui são mesclados e seguem aguardando envio. */
function applyRemote(store: LocalStore, keys: Keys, records: RemoteRecord[], cursor: number, changes: Changes) {
  const known = states();
  const incoming = records.map((record) => {
    if (record.kind !== 'day' && record.kind !== 'report') throw new Error('O serviço enviou um registro desconhecido.');
    if (record.deleted) {
      if (record.kind === 'day') throw new Error('O serviço enviou a exclusão de um dia.');
      return { record, remote: undefined };
    }
    if (!record.nonce || !record.payload) throw new Error('O serviço enviou um registro incompleto.');
    return { record, remote: decrypt(keys, record.kind, record.id, record.nonce, record.payload) };
  });
  let reports = store.reports();
  for (const { record: { kind, id, rev }, remote } of incoming) {
    const key = stateId(kind, id);
    const state = known[key];
    const local = localValue(store, kind, id);
    const dirty = state
      ? !same(local ?? null, state.base === null ? null : JSON.parse(state.base))
      : local !== undefined;
    // Resumos não se mesclam: a versão do serviço prevalece.
    const result = kind === 'day' && dirty && local !== undefined
      ? mergeDay(state?.base ? JSON.parse(state.base) : undefined, local, remote!)
      : remote;
    if (!same(result ?? null, local ?? null)) {
      if (kind === 'day') {
        store.days[id] = result!;
        changes.dates.push(id);
      } else {
        reports = [...reports.filter((report) => report.id !== id), ...(result ? [result as { id: string }] : [])];
        changes.reports = true;
      }
    }
    known[key] = { rev, base: remote === undefined ? null : canonical(remote) };
  }
  normalizeDays(store);
  store.setReports(reports);
  store.save();
  write(stateKey, known);
  write(accountKey, { ...account()!, cursor });
}

/** Lotes que cabem em uma transação do serviço (99 registros e 8 MB). */
function batches(records: Outgoing[]) {
  const result: Outgoing[][] = [];
  let size = 0;
  for (const record of records) {
    const bytes = record.plaintext ? Math.ceil(record.plaintext.length * 4 / 3) + 64 : 0;
    const last = result.at(-1);
    if (last && last.length < MAX_BATCH_RECORDS && size + bytes <= MAX_BATCH_BYTES) {
      last.push(record);
      size += bytes;
    } else {
      result.push([record]);
      size = bytes;
    }
  }
  return result;
}

/** Recebe, mescla e envia até que não restem alterações ou se esgotem as tentativas. */
async function run(store: LocalStore, keys: Keys): Promise<Changes> {
  const changes: Changes = { dates: [], reports: false };
  normalizeDays(store);
  for (let round = 0; round < ROUNDS; round++) {
    let cursor = account()!.cursor;
    while (true) {
      const response = await send(keys, 'GET', `/changes?since=${cursor}`);
      if (response.status !== 200) throw new Error(OFFLINE);
      const page: { records: RemoteRecord[]; cursor: number; more: boolean } = await response.json();
      applyRemote(store, keys, page.records, page.cursor, changes);
      cursor = page.cursor;
      if (!page.more) break;
    }
    const pending = outgoing(store);
    if (!pending.length) {
      write(accountKey, { ...account()!, syncedAt: Math.floor(Date.now() / 1000) });
      changes.dates = [...new Set(changes.dates)].sort();
      return changes;
    }
    // Cada envio é confirmado pela rodada seguinte, que também recebe as edições feitas no meio.
    for (const batch of batches(pending)) {
      const response = await send(keys, 'POST', '/push', {
        changes: batch.map(({ kind, id, baseRev, plaintext }) => ({
          kind, id, baseRev, deleted: plaintext === null,
          ...(plaintext === null ? { nonce: null, payload: null } : encrypt(keys, kind, id, plaintext)),
        })),
      });
      if (response.status === 409) break;
      if (response.status !== 200) throw new Error(OFFLINE);
      const result: { accepted: { kind: Kind; id: string; rev: number }[]; conflicts: unknown[] } = await response.json();
      const known = states();
      for (const accepted of result.accepted) {
        const sent = batch.find((record) => record.kind === accepted.kind && record.id === accepted.id);
        if (sent) known[stateId(sent.kind, sent.id)] = { rev: accepted.rev, base: sent.plaintext };
      }
      write(stateKey, known);
      if (result.conflicts.length) break;
    }
  }
  throw new Error('Outro dispositivo está sincronizando ao mesmo tempo. Tente de novo em instantes.');
}

/** Ativa a conta sem base: todo o diário aguarda envio e o que vier da nuvem é mesclado. */
function startAccount(key: string) {
  write(stateKey, {});
  write(accountKey, { key, cursor: 0, syncedAt: null });
}

function clearAccount() {
  localStorage.removeItem(accountKey);
  localStorage.removeItem(stateKey);
}

function currentKeys() {
  const current = account();
  if (!current) throw new Error('Ative a sincronização em Configurações.');
  return deriveKeys(current.key);
}

export type SyncCommand = 'sync_now' | 'enable_sync' | 'join_sync' | 'rotate_sync_key';

export async function runCommand(store: LocalStore, command: SyncCommand, args?: Record<string, unknown>): Promise<Changes> {
  if (!SERVICE_URL) throw new Error(UNAVAILABLE);
  if (command === 'enable_sync') {
    const key = newKey();
    await createVault(await deriveKeys(key));
    startAccount(key);
  } else if (command === 'join_sync') {
    const typed = String(args?.key ?? '');
    await checkVault(await deriveKeys(typed));
    startAccount(formatKey(parseKey(typed)));
  } else if (command === 'rotate_sync_key') {
    // Tudo o que está no cofre antigo chega a este dispositivo antes de ele ser apagado.
    const changes = await run(store, await currentKeys());
    const key = newKey();
    const keys = await deriveKeys(key);
    await createVault(keys);
    await migrateVaults(key);
    await deleteVault(await currentKeys());
    startAccount(key);
    // Se este envio falhar, os registros continuam pendentes e Sincronizar agora o retoma.
    const sent = await run(store, keys);
    return { dates: [...new Set([...changes.dates, ...sent.dates])].sort(), reports: changes.reports || sent.reports };
  }
  return run(store, await currentKeys());
}

export async function leave(command: 'disconnect_sync' | 'delete_cloud_data') {
  if (command === 'delete_cloud_data') {
    await migrateVaults();
    await deleteVault(await currentKeys());
  }
  clearAccount();
}

// Notas e assuntos usam cofres próprios, cada um com um único registro e uma revisão para o acervo
// inteiro. Clientes antigos só conhecem dias e resumos e nunca recebem esses registros.
const vaultId = '00000000000000000000000000000001';
type Vault = { salt: string; retry: string; tooLarge: string };
const notesVault: Vault = { salt: 'rastro-notas-v1', retry: 'As notas mudaram em outro dispositivo. Sincronize novamente.', tooLarge: 'O acervo ultrapassa 16 MiB.' };
const subjectsVault: Vault = { salt: 'rastro-assuntos-v1', retry: 'As linhas do tempo mudaram em outro dispositivo. Sincronize novamente.', tooLarge: 'As linhas do tempo ultrapassam 16 MiB.' };
const vaultKeys = (vault: Vault, key = account()!.key) => deriveKeys(key, vault.salt);

async function hasVault(keys: Keys) {
  const result = await send(keys, 'GET', '', undefined, true);
  if (result.status === 401) return false;
  if (result.status !== 204) throw Error(OFFLINE);
  return true;
}

async function readVault(vault: Vault, keys?: Keys) {
  keys ??= await vaultKeys(vault);
  if (!await hasVault(keys)) return { rev: 0, value: null };
  const response = await send(keys, 'GET', '/changes?since=0');
  if (!response.ok) throw Error(OFFLINE);
  const { records }: { records: RemoteRecord[] } = await response.json();
  if (!records.length) return { rev: 0, value: null };
  const [item] = records;
  if (records.length !== 1 || item.id !== vaultId || item.kind !== 'report' || !item.nonce || !item.payload) throw Error(vault.retry);
  return { rev: item.rev, value: decrypt(keys, item.kind, item.id, item.nonce, item.payload) };
}

/** Envia o acervo sobre a revisão `rev` e devolve a revisão aceita. */
async function writeVault(vault: Vault, rev: number, value: Json, keys?: Keys): Promise<number> {
  keys ??= await vaultKeys(vault);
  const text = JSON.stringify(value);
  if (new TextEncoder().encode(text).length > MAX_RECORD_BYTES) throw Error(vault.tooLarge);
  if (!rev && !await hasVault(keys)) await createVault(keys);
  const response = await send(keys, 'POST', '/push', { changes: [{
    kind: 'report', id: vaultId, baseRev: rev, deleted: false, ...encrypt(keys, 'report', vaultId, text),
  }] });
  const accepted: { rev: number }[] | undefined = response.ok ? (await response.json()).accepted : undefined;
  if (accepted?.length !== 1) throw Error(vault.retry);
  return accepted[0].rev;
}

export const readCloudNotes = () => readVault(notesVault);
export const writeCloudNotes = (rev: number, value: Json) => writeVault(notesVault, rev, value);
export const readCloudSubjects = () => readVault(subjectsVault);
export const writeCloudSubjects = (rev: number, value: Json) => writeVault(subjectsVault, rev, value);

/** Copia cada cofre para a chave nova, quando há uma, e apaga o da chave antiga. */
async function migrateVaults(newKey?: string) {
  for (const vault of [notesVault, subjectsVault]) {
    const keys = await vaultKeys(vault);
    if (!await hasVault(keys)) continue;
    if (newKey) {
      const { rev, value } = await readVault(vault, keys);
      if (value) {
        await writeVault(vault, 0, value, await vaultKeys(vault, newKey));
        const check = await send(keys, 'GET', '/changes?since=' + rev);
        if (!check.ok || (await check.json()).cursor !== rev) throw Error(vault.retry);
      }
    }
    await deleteVault(keys);
  }
}
