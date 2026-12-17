import assert from 'node:assert/strict';
import test from 'node:test';
import { openVault } from './acervo-aberto.js';

/** Pasta em memória com o mesmo contrato do Rust. */
function fakeFolder(entries) {
  const files = new Map(Object.entries(entries));
  const trash = new Map();
  const folder = {
    files,
    broken: '',
    pause: null,
    async load() {
      const notes = [...files].map(([path, text]) => ({ path, text, created: '2026-12-01' }));
      await folder.pause;
      return { notes, folders: [] };
    },
    async apply({ kind, path, text, previous, from, to, token }) {
      if (folder.broken === kind) throw new Error('Sem acesso à pasta.');
      if (kind === 'write') {
        if ((files.get(path) ?? null) !== previous) throw Object.assign(new Error('conflito'), { conflict: true });
        files.set(path, text);
      } else if (kind === 'move') { files.set(to, files.get(from)); files.delete(from); }
      else if (kind === 'trash') { trash.set('1', files.get(path)); files.delete(path); return '1'; }
      else if (kind === 'restore') files.set(path, trash.get(token));
      return null;
    },
  };
  return folder;
}

async function start(entries) {
  const folder = fakeFolder(entries);
  const events = { failures: [], conflicts: [] };
  const vault = openVault(folder, { onStatus() {}, onFailure: (message) => events.failures.push(message), onConflict: (notes) => events.conflicts.push(...notes) });
  await vault.start(await folder.load());
  return { folder, vault, events, note: (path) => vault.notes.find((item) => item.path === path) };
}

test('grava textos e mudanças de lugar na ordem em que foram feitos', async () => {
  const { folder, vault, note } = await start({ 'a.md': 'um' });
  const a = note('a.md');
  a.text = 'dois';
  void vault.persist();
  a.path = 'b.md';
  void vault.persist([{ kind: 'move', from: 'a.md', to: 'b.md' }]);
  a.text = 'três';
  assert.equal(await vault.settle(), null);
  assert.deepEqual([...folder.files], [['b.md', 'três']]);
});

test('desfazer uma exclusão recupera o arquivo da lixeira', async () => {
  const { folder, vault, note } = await start({ 'a.md': 'um' });
  const a = note('a.md');
  const trash = { kind: 'trash', path: 'a.md' };
  vault.notes = [];
  void vault.persist([trash]);
  vault.notes.push(a);
  void vault.persist([{ kind: 'restore', path: 'a.md', undoes: trash }]);
  assert.equal(await vault.settle(), null);
  assert.deepEqual([...folder.files], [['a.md', 'um']]);
});

test('não sobrescreve uma nota alterada fora, nem com gravações já na fila', async () => {
  const { folder, vault, events, note } = await start({ 'a.md': 'um' });
  folder.files.set('a.md', 'de fora');
  note('a.md').text = 'daqui';
  void vault.persist();
  note('a.md').text = 'daqui também';
  void vault.persist();
  await vault.settle();
  assert.equal(folder.files.get('a.md'), 'de fora');
  assert.equal(note('a.md').text, 'de fora');
  assert.deepEqual(events.conflicts.map(({ text }) => text), ['daqui também']);
});

test('a leitura traz o que mudou fora e mantém o que falta gravar', async () => {
  const { folder, vault, note } = await start({ 'a.md': 'um', 'b.md': 'um', 'c.md': 'um' });
  folder.files.set('a.md', 'de fora');
  folder.files.delete('c.md');
  folder.files.set('d.md', 'nova');
  note('b.md').text = 'digitando';
  assert.equal(await vault.reload(), true);
  assert.deepEqual(vault.notes.map(({ path, text }) => [path, text]).sort(), [['a.md', 'de fora'], ['b.md', 'digitando'], ['d.md', 'nova']]);
  assert.equal(await vault.reload(), false);
});

test('mover durante uma leitura não duplica a nota', async () => {
  const { folder, vault, note } = await start({ 'a.md': 'um' });
  let resume;
  folder.pause = new Promise((resolve) => { resume = resolve; });
  const reading = vault.reload();
  await new Promise((resolve) => setTimeout(resolve));
  note('a.md').path = 'b.md';
  void vault.persist([{ kind: 'move', from: 'a.md', to: 'b.md' }]);
  resume();
  await reading;
  await vault.settle();
  assert.deepEqual(vault.notes.map(({ path }) => path), ['b.md']);
  assert.deepEqual([...folder.files], [['b.md', 'um']]);
});

test('uma falha ao mover volta ao que está na pasta, e uma falha ao gravar pode ser repetida', async () => {
  const { folder, vault, events, note } = await start({ 'a.md': 'um' });
  folder.broken = 'move';
  note('a.md').path = 'b.md';
  await vault.persist([{ kind: 'move', from: 'a.md', to: 'b.md' }]);
  assert.deepEqual(events.failures, ['Sem acesso à pasta.']);
  assert.equal(note('a.md').text, 'um');
  folder.broken = 'write';
  note('a.md').text = 'dois';
  assert.match((await vault.settle()).message, /Sem acesso/);
  folder.broken = '';
  assert.equal(await vault.settle(), null);
  assert.equal(folder.files.get('a.md'), 'dois');
});
