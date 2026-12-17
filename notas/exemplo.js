/** Acervo fictício no navegador, com as mesmas operações da pasta do desktop. Serve para desenvolver e testar a interface. */
import { localDate, sampleVault } from './acervo.js';

const STORE = 'rastro.notas.exemplo.v1';
const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null');
let files = new Map(saved?.files ?? sampleVault().map(({ path, text, created }) => [path, { text, created }]));
let folders = new Set(saved?.folders ?? []);
const trash = new Map();

const under = (path, base) => path === base || path.startsWith(base + '/');
function take(path) {
  const taken = { files: [...files].filter(([key]) => under(key, path)), folders: [...folders].filter((key) => under(key, path)) };
  for (const [key] of taken.files) files.delete(key);
  for (const key of taken.folders) folders.delete(key);
  return taken;
}
function put(taken, rename = (path) => path) {
  for (const [key, file] of taken.files) files.set(rename(key), file);
  for (const key of taken.folders) folders.add(rename(key));
}

export const isSample = true;
export const load = async () => ({ name: 'Exemplo no navegador', location: '', skipped: [], folders: [...folders], notes: [...files].map(([path, file]) => ({ path, ...file })) });
export const choose = load;

export async function apply({ kind, path, text, previous, from, to, token }) {
  let result = null;
  if (kind === 'write') {
    if ((files.get(path)?.text ?? null) !== previous) throw Object.assign(new Error(`“${path}” foi alterada fora do Rastro.`), { conflict: true });
    files.set(path, { text, created: files.get(path)?.created ?? localDate() });
  } else if (kind === 'move') put(take(from), (key) => to + key.slice(from.length));
  else if (kind === 'folder') folders.add(path);
  else if (kind === 'trash') { result = String(trash.size + 1); trash.set(result, take(path)); }
  else if (kind === 'restore') { put(trash.get(token)); trash.delete(token); }
  localStorage.setItem(STORE, JSON.stringify({ files: [...files], folders: [...folders] }));
  return result;
}

export function onClose() {}
