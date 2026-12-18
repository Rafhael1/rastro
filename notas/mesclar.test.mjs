import assert from 'node:assert/strict';
import test from 'node:test';
import { changes, fingerprints, merge, snapshot, tree } from './mesclar.js';

const map = (notes = {}, folders = []) => tree({
  folders,
  notes: Object.entries(notes).map(([path, text]) => ({ path, text })),
});

test('preserva alteração exclusiva de um dos lados na mesclagem', async () => {
  const base = await fingerprints(map({ 'a.md': 'um', 'b.md': 'um' }));
  const onlyLocal = await merge(base, map({ 'a.md': 'local', 'b.md': 'um' }), map({ 'a.md': 'um', 'b.md': 'um' }));
  assert.equal(onlyLocal.result.get('a.md'), 'local');
  assert.deepEqual(onlyLocal.conflicts, []);

  const onlyRemote = await merge(base, map({ 'a.md': 'um', 'b.md': 'um' }), map({ 'a.md': 'um', 'b.md': 'remoto' }));
  assert.equal(onlyRemote.result.get('b.md'), 'remoto');
  assert.deepEqual(onlyRemote.conflicts, []);
});

test('edição simultânea diferente mantém remota no caminho e cria cópia de conflito local', async () => {
  const base = await fingerprints(map({ 'pasta/nota.md': 'base' }, ['pasta']));
  const local = map({ 'pasta/nota.md': 'versão local' }, ['pasta']);
  const remote = map({ 'pasta/nota.md': 'versão remota' }, ['pasta']);
  const { result, conflicts } = await merge(base, local, remote);
  assert.equal(result.get('pasta/nota.md'), 'versão remota');
  assert.equal(result.get('pasta/nota (conflito 1).md'), 'versão local');
  assert.deepEqual(conflicts, ['pasta/nota (conflito 1).md']);
});

test('exclusão local remove se remota não mudou, mas edição vence exclusão simultânea', async () => {
  const base = await fingerprints(map({ 'apagada.md': 'um', 'editada.md': 'um' }));
  const local = map({ 'editada.md': 'nova edição' });
  const remote = map({ 'apagada.md': 'um' });
  const { result, conflicts } = await merge(base, local, remote);
  assert.equal(result.has('apagada.md'), false);
  assert.equal(result.get('editada.md'), 'nova edição');
  assert.deepEqual(conflicts, []);
});

test('nota aninhada nova garante pastas ancestrais no resultado', async () => {
  const base = new Map();
  const local = map({ 'a/b/nota.md': 'texto' });
  const remote = map();
  const { result } = await merge(base, local, remote);
  assert.equal(result.get('a'), null);
  assert.equal(result.get('a/b'), null);
  assert.equal(result.get('a/b/nota.md'), 'texto');
  assert.deepEqual(snapshot(result).folders.sort(), ['a', 'a/b']);
});

test('changes emite pastas antes de gravações, depois remoções e rmdir da mais funda para a raiz', () => {
  const before = map({ 'velha.md': 'antes', 'pasta/sub/x.md': 'x' }, ['pasta', 'pasta/sub']);
  const after = map({ 'nova/item.md': 'novo' }, ['nova']);
  const ops = changes(before, after);
  assert.deepEqual(ops.map(({ kind, path }) => [kind, path]), [
    ['folder', 'nova'],
    ['write', 'nova/item.md'],
    ['remove', 'velha.md'],
    ['remove', 'pasta/sub/x.md'],
    ['rmdir', 'pasta/sub'],
    ['rmdir', 'pasta'],
  ]);
});

test('tree rejeita caminhos inválidos ou duplicados', () => {
  for (const bad of [
    { folders: [], notes: [{ path: 'a/../b.md', text: 'x' }] },
    { folders: ['.oculto'], notes: [] },
    { folders: [], notes: [{ path: '.oculto/x.md', text: 'x' }] },
    { folders: [], notes: [{ path: 'nota.txt', text: 'x' }] },
    { folders: ['igual'], notes: [{ path: 'igual', text: 'x' }] },
    { folders: [], notes: [{ path: 'dup.md', text: '1' }, { path: 'dup.md', text: '2' }] },
  ]) {
    assert.throws(() => tree(bad));
  }
});
