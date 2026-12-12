// Paridade com os testes de src-tauri/src/sync.rs. Rode com `npm run test:web`.
import assert from 'node:assert/strict';
import test from 'node:test';
import { decrypt, deriveKeys, encrypt, formatKey, mergeDay, newKey, NOTES_SEPARATOR, same } from './sync-core.ts';

const task = (id, title) => ({ id: id.repeat(32), title, category: '', status: 'open' });

test('deriva o mesmo cofre de uma chave digitada', async () => {
  const key = formatKey(new Uint8Array(20).fill(7));
  assert.equal(key, 'RSTR-A4DQ-OBYH-A4DQ-OBYH-A4DQ-OBYH-A4DQ-OBYH');
  const [first, second] = await Promise.all([deriveKeys(key), deriveKeys(key.toLowerCase().replaceAll('-', ' '))]);
  assert.equal(first.vaultId, 'bea48bb785323a1d2c815e60f6a2088e');
  assert.equal(first.vaultId, second.vaultId);
  assert.equal(first.authToken, second.authToken);
  await assert.rejects(deriveKeys('RSTR-ABCD'));
  await assert.rejects(deriveKeys('chave'));
});

test('registros cifrados só abrem no próprio lugar', async () => {
  const keys = await deriveKeys(newKey());
  const { nonce, payload } = encrypt(keys, 'day', '2026-12-11', '{"notes":"Reunião"}');
  assert.deepEqual(decrypt(keys, 'day', '2026-12-11', nonce, payload), { notes: 'Reunião' });
  assert.throws(() => decrypt(keys, 'day', '2026-12-12', nonce, payload));
  const other = await deriveKeys(newKey());
  assert.throws(() => decrypt(other, 'day', '2026-12-11', nonce, payload));
});

test('mescla dias alterados em dois dispositivos', () => {
  const base = { notes: 'Início', attachments: [], tasks: [task('a', 'A'), task('b', 'B'), task('c', 'C')] };
  const local = { ...base, notes: 'Início\nLocal', tasks: [task('a', 'A local'), task('c', 'C'), task('d', 'Nova local')] };
  const remote = { ...base, notes: 'Início\nRemoto', tasks: [task('a', 'A remota'), task('b', 'B remota'), task('e', 'Nova remota')], closing: [] };

  const merged = mergeDay(base, local, remote);
  assert.equal(merged.notes, `Início\nRemoto${NOTES_SEPARATOR}Início\nLocal`);
  // A: editada nos dois lados → remota. B: excluída aqui, editada lá → mantida.
  // C: intocada aqui, excluída lá → removida. D e E: novas dos dois lados.
  assert.deepEqual(merged.tasks.map(({ title }) => title), ['A remota', 'B remota', 'Nova remota', 'Nova local']);
  assert.deepEqual(merged.closing, []);

  assert.ok(same(mergeDay(base, local, base), { notes: local.notes, attachments: [], tasks: local.tasks }));

  const joined = mergeDay(undefined, { notes: '', attachments: [], tasks: [task('f', 'F')] }, remote);
  assert.equal(joined.notes, remote.notes);
  assert.equal(joined.tasks.length, 4);
});

test('compara valores sem depender da ordem das chaves', () => {
  assert.ok(same({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 }));
  assert.ok(same({ a: 1, b: undefined }, { a: 1 }));
  assert.ok(!same({ a: 1 }, { a: 2 }));
});
