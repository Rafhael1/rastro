import { isTauri, invoke } from '@tauri-apps/api/core';
import { transact } from '../notas/banco.js';
import { changes, fingerprints, hash, merge, snapshot, tree } from '../notas/mesclar.js';
import { flushNotes, refreshNotes } from './notes';
import type { Json } from './web/sync-core';

const preference = 'rastro.notas.sincronizar';
const checkbox = document.querySelector<HTMLInputElement>('#sync-notes')!;
const storage = () => isTauri() ? import('../notas/pasta.js') : import('../notas/navegador.js');

export function disableNotesSync() {
  localStorage.removeItem(preference);
  checkbox.checked = false;
}
document.addEventListener('rastro:folder', disableNotesSync);
checkbox.checked = localStorage.getItem(preference) !== null;

async function load() {
  await flushNotes();
  const vault = await (await storage()).load();
  if (!vault) throw Error('Abra Notas e escolha a pasta antes de sincronizar.');
  if (vault.skipped.length) throw Error('Há itens que o Rastro não conseguiu ler. Confira a pasta antes de sincronizar.');
  return vault;
}

export async function enableNotesSync() {
  localStorage.setItem(preference, (await load()).location);
}

async function read(key: string) {
  if (isTauri()) return invoke<{ rev: number; value: Json }>('sync_notes');
  return (await import('./web/sync-engine')).cloudNotes.read(key);
}

async function write(key: string, rev: number, value: Json) {
  if (isTauri()) await invoke('sync_notes', { update: [rev, value] });
  else await (await import('./web/sync-engine')).cloudNotes.write(key, rev, value);
}

export async function syncNotes(key: string) {
  const location = localStorage.getItem(preference);
  if (location === null) return false;
  const vault = await load();
  if (vault.location !== location) {
    disableNotesSync();
    throw Error('A pasta mudou. Ative novamente a sincronização de Notas.');
  }
  const scope = await hash(key + ':' + location);
  const base = await transact(scope);
  const { rev, value } = await read(key);
  if (!value && base?.size) throw Error('O acervo remoto não está disponível. Confira a chave de sincronização.');
  const remote = value ? tree(value) : new Map();
  const local = tree(vault);
  const { result, conflicts } = await merge(base ?? new Map(), local, remote);
  const operations = changes(local, result);
  if (localStorage.getItem(preference) !== location) return false;
  if (changes(remote, result).length) await write(key, rev, snapshot(result));
  const disk = await storage();
  try {
    for (const operation of operations) await disk.apply(operation, location);
    const next = await fingerprints(result);
    await transact(scope, () => next);
  } finally {
    if (operations.length) await refreshNotes();
  }
  return conflicts.length > 0;
}
