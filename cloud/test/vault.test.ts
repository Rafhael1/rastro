// Requer o Azurite em execução: docker run --rm -p 10000-10002:10000-10002 mcr.microsoft.com/azure-storage/azurite
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { before, test } from 'node:test';
import { clientAddress, limits, Vaults } from '../src/vault.js';

const vaults = Vaults.fromConnection(process.env.TABLES_CONNECTION ?? 'UseDevelopmentStorage=true');
const nonce = randomBytes(24).toString('base64');
const payload = (text: string) => Buffer.from(text).toString('base64');

function newVault() {
  const vaultId = randomBytes(16).toString('hex');
  const authToken = randomBytes(32).toString('hex');
  return { vaultId, authToken, auth: `Bearer ${authToken}` };
}

/** Each test vault comes from its own address, so the creation limit doesn't interfere. */
async function created() {
  const vault = newVault();
  assert.equal((await vaults.create({ vaultId: vault.vaultId, authToken: vault.authToken }, vault.vaultId)).status, 201);
  return vault;
}

const day = (id: string, baseRev: number, text = id) => ({ kind: 'day', id, baseRev, deleted: false, nonce, payload: payload(text) });

before(() => vaults.ready());

test('creates a vault once and accepts only its token', async () => {
  const vault = await created();
  assert.equal((await vaults.create({ vaultId: vault.vaultId, authToken: vault.authToken }, 'outro')).status, 409);
  assert.equal((await vaults.create({ vaultId: 'x', authToken: vault.authToken }, 'outro')).status, 400);
  assert.equal((await vaults.check(vault.vaultId, vault.auth)).status, 204);
  assert.equal((await vaults.check(vault.vaultId, `Bearer ${'0'.repeat(64)}`)).status, 401);
  assert.equal((await vaults.check(vault.vaultId, null)).status, 401);
  assert.equal((await vaults.check(newVault().vaultId, vault.auth)).status, 401);
  assert.equal((await vaults.push(vault.vaultId, null, { changes: [day('2026-12-11', 0)] })).status, 401);
});

test('pushes, pulls with cursors and rejects stale revisions', async () => {
  const { vaultId, auth } = await created();
  const report = { kind: 'report', id: 'a'.repeat(32), baseRev: 0, deleted: false, nonce, payload: payload('r') };
  const first = await vaults.push(vaultId, auth, { changes: [day('2026-12-11', 0), report] });
  assert.deepEqual(first.body, { accepted: [{ kind: 'day', id: '2026-12-11', rev: 1 }, { kind: 'report', id: 'a'.repeat(32), rev: 2 }], conflicts: [] });

  const all = (await vaults.changes(vaultId, auth, '0')).body as any;
  assert.deepEqual(all.records.map((record: any) => [record.id, record.rev, record.payload]), [['2026-12-11', 1, payload('2026-12-11')], ['a'.repeat(32), 2, payload('r')]]);
  assert.equal(all.cursor, 2);
  assert.equal(all.more, false);
  assert.equal(((await vaults.changes(vaultId, auth, '1')).body as any).records.length, 1);
  assert.deepEqual((await vaults.changes(vaultId, auth, '2')).body, { records: [], cursor: 2, more: false });

  const stale = await vaults.push(vaultId, auth, { changes: [day('2026-12-11', 0, 'outro'), day('2026-12-12', 0)] });
  assert.deepEqual(stale.body, { accepted: [{ kind: 'day', id: '2026-12-12', rev: 3 }], conflicts: [{ kind: 'day', id: '2026-12-11' }] });
  const updated = await vaults.push(vaultId, auth, { changes: [day('2026-12-11', 1, 'novo')] });
  assert.deepEqual((updated.body as any).accepted, [{ kind: 'day', id: '2026-12-11', rev: 4 }]);

  const deleted = await vaults.push(vaultId, auth, { changes: [{ kind: 'report', id: 'a'.repeat(32), baseRev: 2, deleted: true, nonce: null, payload: null }] });
  assert.equal((deleted.body as any).accepted[0].rev, 5);
  const latest = (await vaults.changes(vaultId, auth, '3')).body as any;
  assert.deepEqual(latest.records.map((record: any) => [record.id, record.rev, record.deleted, record.payload]), [
    ['2026-12-11', 4, false, payload('novo')],
    ['a'.repeat(32), 5, true, null],
  ]);
});

test('pages large pulls in revision order', async () => {
  const { vaultId, auth } = await created();
  await vaults.push(vaultId, auth, { changes: ['2026-12-03', '2026-12-01', '2026-12-02'].map((id) => day(id, 0)) });
  const pageRecords = limits.pageRecords;
  limits.pageRecords = 2;
  try {
    const first = (await vaults.changes(vaultId, auth, '0')).body as any;
    assert.deepEqual([first.records.map((record: any) => record.rev), first.cursor, first.more], [[1, 2], 2, true]);
    const second = (await vaults.changes(vaultId, auth, String(first.cursor))).body as any;
    assert.deepEqual([second.records.map((record: any) => record.id), second.more], [['2026-12-02'], false]);
  } finally {
    limits.pageRecords = pageRecords;
  }
});

test('keeps a batch atomic when two devices push at once', async () => {
  const { vaultId, auth } = await created();
  const results = await Promise.all([
    vaults.push(vaultId, auth, { changes: [day('2026-12-11', 0, 'um'), day('2026-12-12', 0, 'um')] }),
    vaults.push(vaultId, auth, { changes: [day('2026-12-11', 0, 'dois'), day('2026-12-13', 0, 'dois')] }),
  ]);
  const applied = results.filter(({ status, body }) => status === 200 && (body as any).accepted.length === 2);
  assert.equal(applied.length, 1, JSON.stringify(results));
  const records = ((await vaults.changes(vaultId, auth, '0')).body as any).records;
  assert.equal(records.length, 2);
  assert.equal(new Set(records.map((record: any) => Buffer.from(record.payload, 'base64').toString())).size, 1);
});

test('validates sizes and shapes', async () => {
  const { vaultId, auth } = await created();
  const many = Array.from({ length: 100 }, (_, index) => day(`2026-01-${String(index).padStart(2, '0')}`, 0));
  assert.equal((await vaults.push(vaultId, auth, { changes: many })).status, 400);
  assert.equal((await vaults.push(vaultId, auth, { changes: [day('2026-12-11', 0), day('2026-12-11', 0)] })).status, 400);
  assert.equal((await vaults.push(vaultId, auth, { changes: [{ ...day('2026-12-11', 0), deleted: true, nonce: null, payload: null }] })).status, 400);
  assert.equal((await vaults.push(vaultId, auth, { changes: [{ ...day('11-12-2026', 0) }] })).status, 400);
  assert.equal((await vaults.push(vaultId, auth, { changes: [{ ...day('2026-12-11', 0), nonce: 'AAAA' }] })).status, 400);
  assert.equal((await vaults.changes(vaultId, auth, '-1')).status, 400);
  const payloadBytes = limits.payloadBytes;
  limits.payloadBytes = 8;
  try {
    assert.equal((await vaults.push(vaultId, auth, { changes: [day('2026-12-11', 0, 'mais de oito bytes')] })).status, 400);
  } finally {
    limits.payloadBytes = payloadBytes;
  }
});

test('deletes the vault and its payloads', async () => {
  const { vaultId, auth } = await created();
  await vaults.push(vaultId, auth, { changes: [day('2026-12-11', 0), day('2026-12-12', 0)] });
  assert.equal((await vaults.remove(vaultId, auth)).status, 204);
  assert.equal((await vaults.check(vaultId, auth)).status, 401);
  assert.equal((await vaults.remove(vaultId, auth)).status, 401);
});

test('limits vault creation per address and hour', async () => {
  const client = randomBytes(8).toString('hex');
  const attempt = () => {
    const { vaultId, authToken } = newVault();
    return vaults.create({ vaultId, authToken }, client);
  };
  const statuses = [];
  for (let index = 0; index <= limits.vaultsPerHour; index++) statuses.push((await attempt()).status);
  assert.deepEqual(statuses, [...Array(limits.vaultsPerHour).fill(201), 429]);
  const { vaultId, authToken } = newVault();
  assert.equal((await vaults.create({ vaultId, authToken }, `${client}-outro`)).status, 201);
});

test('reads the client address appended by Azure', () => {
  assert.equal(clientAddress('203.0.113.9:51234'), '203.0.113.9');
  assert.equal(clientAddress('198.51.100.1, 203.0.113.9:443'), '203.0.113.9');
  assert.equal(clientAddress('[2001:db8::1]:443'), '2001:db8::1');
  assert.equal(clientAddress('2001:db8::1'), '2001:db8::1');
  assert.equal(clientAddress(null), '');
});
