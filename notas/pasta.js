/** Pasta de notas do desktop. O Rust lê e grava os arquivos e guarda qual pasta foi escolhida. */
import { invoke } from '@tauri-apps/api/core';
import { localDate } from './acervo.js';
import { isDateName, nameOf } from './vetores.js';

async function call(command, args) {
  try {
    return await invoke(command, args);
  } catch (error) {
    throw Object.assign(new Error(error?.message ?? 'Não foi possível acessar a pasta de notas.', { cause: error }), { conflict: Boolean(error?.conflict) });
  }
}

let location = '';
function open(vault) {
  if (!vault) return null;
  location = vault.location;
  return { ...vault, name: location.split(/[\\/]/).filter(Boolean).at(-1) ?? location, notes: vault.notes.map((note) => ({ ...note, created: isDateName(note.path) ? nameOf(note.path) : localDate(new Date(note.created)) })) };
}

export const load = async () => open(await call('load_vault'));
export const choose = async () => open(await call('choose_vault'));
export const apply = (operation, root = location) => call('change_vault', { location: root, operation });
export const readImage = async (path) => new Blob([await call('read_vault_image', { location, path })]);
