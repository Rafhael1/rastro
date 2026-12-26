// Armazenamento web e rodadas de sincronização sobre um IndexedDB mínimo em memória.
import assert from 'node:assert/strict';
import test, { after, beforeEach } from 'node:test';
import { createWebStorage } from '../../web-storage.js';
import { decrypt, deriveKeys, encrypt, newKey, NOTES_SEPARATOR } from './sync-core.ts';

const clone = (value) => structuredClone(value);
const later = () => new Promise((resolve) => { setTimeout(resolve); });

/** Transações atômicas: nada muda no disco antes de `oncomplete`; `fail` aborta com esse erro. */
function fakeIndexedDB() {
  const disk = {};
  const fake = { disk, fail: null, quota: Infinity, writes: [], pause: null };
  const connection = {
    createObjectStore: (name) => { disk[name] = new Map(); },
    transaction(_, mode) {
      const operations = [];
      const tx = {
        objectStore: (name) => ({
          put: (value, key) => operations.push([name, key, clone(value)]),
          delete: (key) => operations.push([name, key]),
          getAllKeys: () => ({ result: [...disk[name].keys()] }),
          getAll: () => ({ result: [...disk[name].values()].map(clone) }),
        }),
      };
      void (async () => {
        await later();
        if (mode === 'readwrite') await fake.pause;
        const size = operations.reduce((total, [, , value]) => total + (JSON.stringify(value)?.length ?? 0), 0);
        const fail = fake.fail ?? (size > fake.quota ? 'QuotaExceededError' : null);
        if (mode === 'readwrite' && fail) {
          tx.error = new DOMException('falha', fail);
          tx.onabort();
          return;
        }
        for (const [name, key, value] of operations) {
          if (value === undefined) disk[name].delete(key);
          else disk[name].set(key, value);
        }
        if (operations.length) fake.writes.push(operations.map(([name, key]) => name + '/' + key));
        tx.oncomplete();
      })();
      return tx;
    },
  };
  fake.connection = connection;
  fake.open = () => {
    const request = { result: connection };
    queueMicrotask(() => {
      if (!disk.days) request.onupgradeneeded();
      request.onsuccess();
    });
    return request;
  };
  return fake;
}

let idb, local;
beforeEach(() => {
  idb = globalThis.indexedDB = fakeIndexedDB();
  local = new Map();
  globalThis.localStorage = {
    getItem: (key) => local.get(key) ?? null,
    removeItem: (key) => local.delete(key),
  };
  globalThis.window = new EventTarget();
  globalThis.document = new EventTarget();
});

const day = (notes, extra = {}) => ({ notes, tasks: [], attachments: [], ...extra });
const report = { id: 'c'.repeat(32), kind: 'week', periodStart: '2026-12-07', periodEnd: '2026-12-13', createdOn: '2026-12-11', data: { items: [] } };
const leaves = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

function open() {
  const diary = {}, statuses = [];
  const storage = createWebStorage(diary, (status) => statuses.push(status));
  return { diary, statuses, storage };
}

async function start(storage, diary, days) {
  await storage.load();
  Object.assign(diary, days);
  await storage.flush();
}

function seedLegacy() {
  local.set('rastro.diario.v1', JSON.stringify({ '2026-12-11': day('Reunião'), '2026-12-12': { notes: '', tasks: [] } }));
  local.set('rastro.relatorios.v1', JSON.stringify([report]));
  local.set('rastro.sync.conta.v1', JSON.stringify({ key: 'RSTR-X', cursor: 4, syncedAt: 9 }));
  local.set('rastro.sync.estado.v1', JSON.stringify({ 'day:2026-12-11': { rev: 4, base: '{}' } }));
  local.set('rastro.assuntos.v1', '[]');
}

test('migra as chaves antigas em uma transação e preserva as demais', async () => {
  seedLegacy();
  const { diary, statuses, storage } = open();
  await storage.load();
  assert.equal(diary['2026-12-11'].notes, 'Reunião');
  assert.equal(idb.writes.length, 1);
  assert.deepEqual([...local.keys()], ['rastro.assuntos.v1']);
  assert.equal(statuses.at(-1), 'saved');
  assert.deepEqual(await storage.loadReports(), [report]);

  const again = open();
  await again.storage.load();
  assert.deepEqual(again.diary, diary);
  assert.equal(again.storage.saved.account.get('account').cursor, 4);
  assert.equal(again.storage.saved.states.get('day:2026-12-11').rev, 4);
  assert.equal(idb.writes.length, 1);
});

test('sem espaço, abre o diário, mantém as cópias antigas e migra ao tentar de novo', async () => {
  seedLegacy();
  idb.fail = 'QuotaExceededError';
  const { diary, statuses, storage } = open();
  await storage.load();
  assert.equal(diary['2026-12-11'].notes, 'Reunião');
  assert.equal(statuses.at(-1), 'full');
  assert.equal(leaves(), false);
  assert.equal(local.size, 5);
  diary['2026-12-11'].notes = 'Reunião editada';
  await assert.rejects(storage.flush());
  assert.equal(local.size, 5);

  idb.fail = null;
  await storage.flush();
  assert.equal(statuses.at(-1), 'saved');
  assert.equal(leaves(), true);
  assert.equal(JSON.parse(idb.disk.days.get('2026-12-11')).notes, 'Reunião editada');
  assert.equal(idb.disk.reports.size, 1);
  assert.deepEqual([...local.keys()], ['rastro.assuntos.v1']);
});

test('remover o anexo que não coube libera a migração', async () => {
  seedLegacy();
  const large = [{ name: 'a', type: '', data: 'A'.repeat(4000) }];
  local.set('rastro.diario.v1', JSON.stringify({ '2026-12-10': day('Outro dia'), '2026-12-11': day('Reunião', { attachments: large }) }));
  idb.quota = 2000;
  const { diary, statuses, storage } = open();
  await storage.load();
  assert.equal(statuses.at(-1), 'full');
  assert.equal(local.size, 5);
  diary['2026-12-11'].attachments = [];
  // A cópia antiga continua até a transação com a versão nova terminar.
  let release;
  idb.pause = new Promise((resolve) => { release = resolve; });
  const retry = storage.flush();
  await later(); await later();
  assert.equal(local.size, 5);
  release();
  await retry;
  assert.equal(statuses.at(-1), 'saved');
  assert.deepEqual([...local.keys()], ['rastro.assuntos.v1']);
  assert.equal(new Set(idb.writes[0]).size, idb.writes[0].length);

  const again = open();
  await again.storage.load();
  assert.deepEqual(again.diary, { '2026-12-10': day('Outro dia'), '2026-12-11': day('Reunião') });
  assert.deepEqual(await again.storage.loadReports(), [report]);
  assert.equal(again.storage.saved.account.get('account').cursor, 4);
  assert.deepEqual(again.storage.saved.states.get('day:2026-12-11'), { rev: 4, base: '{}' });
});

test('uma queda com as duas cópias remove só as que o banco já tem', async () => {
  seedLegacy();
  const copies = new Map(local);
  await open().storage.load();
  for (const [key, value] of copies) local.set(key, value);
  local.set('rastro.diario.v1', JSON.stringify({ '2026-12-11': day('Escrito por uma aba antiga') }));
  const { diary, storage } = open();
  await storage.load();
  assert.equal(diary['2026-12-11'].notes, 'Reunião');
  assert.deepEqual([...local.keys()].sort(), ['rastro.assuntos.v1', 'rastro.diario.v1']);
});

test('grava só os dias alterados e junta gravações simultâneas', async () => {
  const { diary, storage } = open();
  await start(storage, diary, { '2026-12-10': day('A'), '2026-12-11': day('B') });
  idb.writes.length = 0;
  diary['2026-12-12'] = { notes: '', tasks: [] };
  diary['2026-12-11'].notes = 'B1';
  const first = storage.flush();
  await later();
  assert.equal(leaves(), false);
  diary['2026-12-11'].notes = 'B12';
  await Promise.all([first, storage.flush(), storage.flush()]);
  assert.deepEqual(idb.writes, [['days/2026-12-11'], ['days/2026-12-11']]);
  assert.equal(JSON.parse(idb.disk.days.get('2026-12-11')).notes, 'B12');
  assert.equal(leaves(), true);
});

test('só grava os dias de exemplo quando um deles muda', async () => {
  const { diary, storage } = open();
  const sample = () => ({ '2026-12-10': day('A'), '2026-12-11': day('B') });
  await storage.load(sample);
  diary['2026-12-12'] = { notes: '', tasks: [] };
  await storage.flush();
  assert.equal(idb.writes.length, 0);
  assert.equal(leaves(), true);
  diary['2026-12-11'].notes = '';
  await storage.flush();
  assert.deepEqual(idb.writes, [['days/2026-12-10', 'days/2026-12-11']]);
  const again = open();
  await again.storage.load(sample);
  assert.equal(again.diary['2026-12-11'].notes, '');
});

test('regrava tudo quando o navegador fecha e limpa o banco', async () => {
  const { diary, storage } = open();
  await start(storage, diary, { '2026-12-10': day('A'), '2026-12-11': day('B') });
  await storage.saveReport(report);
  delete idb.disk.days;
  idb.connection.onclose();
  diary['2026-12-11'].notes = 'B1';
  await storage.flush();
  assert.deepEqual([...idb.disk.days.keys()], ['2026-12-10', '2026-12-11']);
  assert.equal(idb.disk.reports.size, 1);
});

test('importa um backup no lugar dos exemplos, ou nada', async () => {
  globalThis.localStorage.setItem = (key, value) => local.set(key, value);
  const { diary, storage } = open();
  await storage.load(() => ({ '2026-12-10': day('Exemplo') }));
  const item = { id: 'd'.repeat(32), name: 'Migração', aliases: [], status: 'active', createdOn: '2026-12-11', updatedOn: '2026-12-11', timeline: [] };
  const saved = { ...report, data: { items: [{ text: 'Fluxo', sources: [] }] } };
  const content = { format: 'rastro-backup', version: 1, exportedOn: '2026-12-26', days: { '2026-12-11': day('Importado') }, reports: [saved], subjects: [item] };
  const file = (value) => ({ text: async () => JSON.stringify(value) });
  await assert.rejects(storage.importFile(file({ ...content, version: 2 })), /não é um backup válido/);
  idb.fail = 'QuotaExceededError';
  await assert.rejects(storage.importFile(file(content)), /cheio/);
  idb.fail = null;
  assert.deepEqual(diary, { '2026-12-10': day('Exemplo') });
  assert.deepEqual(JSON.parse(local.get('rastro.assuntos.v1')), []);
  assert.equal(await storage.canImport(), true);

  // Uma queda entre as linhas do tempo e o banco é desfeita na abertura seguinte.
  local.set('rastro.importando', 'sim');
  local.set('rastro.assuntos.v1', JSON.stringify([item]));
  const reopened = open();
  await reopened.storage.load();
  assert.equal(await reopened.storage.canImport(), true);

  await storage.importFile(file(content));
  assert.ok(!local.has('rastro.importando'));
  assert.deepEqual(diary, content.days);
  assert.equal(await storage.canImport(), false);
  await assert.rejects(storage.importFile(file(content)), /Rastro vazio/);
  // Uma queda depois do banco e antes de retirar a marca não desfaz a importação.
  local.set('rastro.importando', 'sim');
  const again = open();
  await again.storage.load(() => ({ '2026-12-10': day('Exemplo') }));
  assert.deepEqual(again.diary, content.days);
  assert.ok(!local.has('rastro.importando'));
  assert.deepEqual(await again.storage.loadReports(), [saved]);
  assert.deepEqual(JSON.parse(local.get('rastro.assuntos.v1')), [item]);

  const edited = open();
  idb = globalThis.indexedDB = fakeIndexedDB();
  local.clear();
  await edited.storage.load(() => ({ '2026-12-10': day('Exemplo') }));
  edited.diary['2026-12-10'].notes = 'Exemplo editado';
  assert.equal(await edited.storage.canImport(), false);
});

// ---------------------------------------------------------------- sincronização

process.env.RASTRO_SYNC_URL = 'https://sync.test/api';
// O Vite resolve os módulos e o import.meta.env do cliente. O nome em variável evita que o `tsc` leia os tipos dele.
const bundler = 'vite';
const { createServer } = await import(bundler);
const vite = await createServer({
  configFile: false, envPrefix: 'RASTRO_SYNC_URL', logLevel: 'error', appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, watch: null },
});
const { runCommand, status, leave } = await vite.ssrLoadModule('/src/web/sync-engine.ts');
after(() => vite.close());

/** Serviço de sincronização em memória. `onRequest` roda antes de cada resposta. */
function fakeService() {
  const service = { vaults: new Map(), onRequest: () => {}, pushes: 0 };
  globalThis.fetch = async (url, { method, body }) => {
    const [, id, action] = new URL(url).pathname.match(/\/vaults(?:\/([^/]+))?(?:\/(changes|push))?$/);
    const input = body && JSON.parse(body);
    await service.onRequest(method, action);
    if (!id) {
      service.vaults.set(input.vaultId, { rev: 0, records: new Map() });
      return new Response(null, { status: 201 });
    }
    const vault = service.vaults.get(id);
    if (!vault) return new Response(null, { status: 401 });
    if (method === 'DELETE') service.vaults.delete(id);
    if (!action) return new Response(null, { status: 204 });
    if (action === 'changes') {
      const since = Number(new URL(url).searchParams.get('since'));
      return Response.json({ records: [...vault.records.values()].filter(({ rev }) => rev > since), cursor: vault.rev, more: false });
    }
    service.pushes++;
    const accepted = [], conflicts = [];
    for (const { baseRev, ...change } of input.changes) {
      const key = change.kind + ':' + change.id;
      if ((vault.records.get(key)?.rev ?? 0) !== baseRev) { conflicts.push(change); continue; }
      const record = { ...change, rev: ++vault.rev };
      vault.records.set(key, record);
      accepted.push({ kind: change.kind, id: change.id, rev: record.rev });
    }
    return Response.json({ accepted, conflicts });
  };
  return service;
}

/** Outro dispositivo grava um registro direto no cofre. */
async function remoteWrite(service, key, kind, id, value) {
  const keys = await deriveKeys(key);
  const vault = service.vaults.get(keys.vaultId);
  vault.records.set(kind + ':' + id, { kind, id, rev: ++vault.rev, deleted: false, ...encrypt(keys, kind, id, JSON.stringify(value)) });
}

async function connected() {
  const service = fakeService();
  const { diary, storage, statuses } = open();
  await start(storage, diary, { '2026-12-11': day('Início') });
  await storage.saveReport(report);
  const synced = [];
  const store = { days: diary, storage, synced: (changes) => synced.push(changes) };
  await runCommand(store, 'enable_sync');
  return { service, diary, storage, store, synced, statuses, key: status(store).key };
}

test('grava dia, revisão e cursor recebidos na mesma transação', async () => {
  const { service, diary, store, synced, key } = await connected();
  assert.equal(status(store).pending, 0);
  await remoteWrite(service, key, 'day', '2026-12-11', day('Remoto'));
  await remoteWrite(service, key, 'day', '2026-12-10', day('Novo'));
  idb.writes.length = 0;
  await runCommand(store, 'sync_now');
  assert.deepEqual(idb.writes[0].sort(),
    ['account/account', 'days/2026-12-10', 'days/2026-12-11', 'states/day:2026-12-10', 'states/day:2026-12-11']);
  assert.equal(diary['2026-12-11'].notes, 'Remoto');
  assert.deepEqual(synced, [{ dates: ['2026-12-11', '2026-12-10'], reports: false }]);
  assert.equal(status(store).pending, 0);
});

test('uma falha ao gravar a página não muda o diário nem o cursor', async () => {
  const { service, diary, storage, store, synced, key } = await connected();
  const cursor = storage.saved.account.get('account').cursor;
  await remoteWrite(service, key, 'day', '2026-12-11', day('Remoto'));
  idb.fail = 'QuotaExceededError';
  await assert.rejects(runCommand(store, 'sync_now'), /cheio/);
  assert.equal(diary['2026-12-11'].notes, 'Início');
  assert.equal(storage.saved.account.get('account').cursor, cursor);
  assert.deepEqual(synced, []);
  idb.fail = null;
  await runCommand(store, 'sync_now');
  assert.equal(diary['2026-12-11'].notes, 'Remoto');
});

test('preserva o que é digitado enquanto a página é gravada e durante o envio', async () => {
  const { service, diary, storage, store, key } = await connected();
  await remoteWrite(service, key, 'day', '2026-12-11', day('Início', { closing: [{ kind: 'decision', text: 'Remota' }] }));
  let release;
  idb.pause = new Promise((resolve) => { release = resolve; });
  const syncing = runCommand(store, 'sync_now');
  await later(); await later(); await later();
  diary['2026-12-11'].notes = 'Início digitado';
  const typed = storage.flush();
  idb.pause = null;
  release();
  let once = true;
  service.onRequest = (method, action) => {
    if (action !== 'push' || !once) return;
    once = false;
    diary['2026-12-11'].notes += ' e mais';
  };
  await Promise.all([syncing, typed]);
  await storage.flush();
  assert.equal(diary['2026-12-11'].notes, 'Início digitado e mais');
  assert.equal(diary['2026-12-11'].closing[0].text, 'Remota');
  assert.equal(JSON.parse(idb.disk.days.get('2026-12-11')).notes, 'Início digitado e mais');
  assert.equal(status(store).pending, 0);
  const keys = await deriveKeys(key);
  const record = service.vaults.get(keys.vaultId).records.get('day:2026-12-11');
  assert.equal(decrypt(keys, 'day', '2026-12-11', record.nonce, record.payload).notes, 'Início digitado e mais');
});

test('um dia grande demais para o envio não impede de ler a situação', async () => {
  const { service, diary, store } = await connected();
  const { pushes } = service;
  diary['2026-12-11'].notes = 'a'.repeat(16 * 1024 * 1024);
  await assert.rejects(runCommand(store, 'sync_now'), /passa de 16 MB/);
  assert.equal(status(store).pending, 1);
  assert.equal(service.pushes, pushes);
});

test('mescla edições dos dois lados, envia exclusões e troca a chave', async () => {
  const { service, diary, storage, store, key } = await connected();
  await remoteWrite(service, key, 'day', '2026-12-11', day('Remoto'));
  diary['2026-12-11'].notes = 'Local';
  await storage.deleteReport(report.id);
  await runCommand(store, 'sync_now');
  assert.equal(diary['2026-12-11'].notes, 'Remoto' + NOTES_SEPARATOR + 'Local');
  const keys = await deriveKeys(key);
  assert.equal(service.vaults.get(keys.vaultId).records.get('report:' + report.id).deleted, true);

  await runCommand(store, 'rotate_sync_key');
  const next = status(store);
  assert.notEqual(next.key, key);
  assert.equal(next.pending, 0);
  assert.equal(service.vaults.size, 1);

  await leave(store, 'disconnect_sync');
  assert.equal(status(store).key, null);
  assert.equal(idb.disk.states.size + idb.disk.account.size, 0);
  await runCommand(store, 'join_sync', { key: next.key.toLowerCase() });
  assert.equal(status(store).key, next.key);
  await assert.rejects(runCommand(store, 'join_sync', { key: newKey() }), /não aceitou/);
});
