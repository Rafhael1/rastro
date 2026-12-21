import { localDate } from './acervo.js';
import { transact } from './banco.js';
import { isDateName, nameOf } from './vetores.js';

const under = (path, base) => path === base || path.startsWith(base + '/');
const trash = new Map();
// As imagens ficam só neste navegador: a sincronização leva apenas as notas e pastas.
const empty = () => ({ files: new Map(), folders: new Set(), images: new Map() });

export async function load() {
  const { files, folders, images = new Map() } = await transact('acervo') ?? empty();
  return {
    name: 'Minhas notas', location: '', skipped: [], folders: [...folders], images: [...images.keys()],
    notes: [...files].map(([path, file]) => ({ path, text: file.text, created: isDateName(path) ? nameOf(path) : file.created })),
  };
}

export const choose = load;

export async function apply(operation, location = '') {
  if (location) throw Error('Acervo inválido.');
  const { kind, path, text, previous, from, to, token, data } = operation;
  let removed;
  await transact('acervo', (state = empty()) => {
    state.images ??= new Map();
    const { files, folders, images } = state;
    function parents(item) {
      for (let i = item.indexOf('/'); i >= 0; i = item.indexOf('/', i + 1)) {
        const folder = item.slice(0, i);
        if (files.has(folder)) throw Error('Já existe uma nota no caminho da pasta.');
        folders.add(folder);
      }
    }
    function take(base) {
      const items = { files: [...files].filter(([key]) => under(key, base)), folders: [...folders].filter(key => under(key, base)), images: [...images].filter(([key]) => under(key, base)) };
      for (const [key] of items.files) files.delete(key);
      for (const [key] of items.images) images.delete(key);
      for (const key of items.folders) folders.delete(key);
      return items;
    }
    function put(items, rename) {
      for (const [key, file] of items.files) files.set(rename(key), file);
      for (const [key, image] of items.images ?? []) images.set(rename(key), image);
      for (const key of items.folders) folders.add(rename(key));
    }
    if (kind === 'write' || kind === 'remove') {
      if ((files.get(path)?.text ?? null) !== previous || folders.has(path)) {
        throw Object.assign(Error('A nota mudou em outro dispositivo.'), { conflict: true });
      }
      if (kind === 'remove') files.delete(path);
      else {
        parents(path);
        files.set(path, { text, created: files.get(path)?.created ?? localDate() });
      }
    } else if (kind === 'image') {
      if (files.has(path) || folders.has(path) || images.has(path)) throw Error(`Já existe um item em “${path}”.`);
      parents(path);
      images.set(path, new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))]));
    } else if (kind === 'trash') removed = take(path);
    else if (kind === 'rmdir') {
      if (![...files.keys(), ...images.keys(), ...folders].some(key => key !== path && under(key, path))) folders.delete(path);
    } else {
      const dest = to ?? path;
      if (files.has(dest) || folders.has(dest) || images.has(dest)) throw Error('Já existe um item nesse caminho.');
      parents(dest);
      if (kind === 'move') put(take(from), key => to + key.slice(from.length));
      else if (kind === 'restore') put(trash.get(token), key => key);
      else if (kind === 'folder') folders.add(path);
      else throw Error('Operação de notas desconhecida.');
    }
    return state;
  });
  if (removed) {
    const id = crypto.randomUUID();
    trash.set(id, removed);
    return id;
  }
  if (kind === 'restore') trash.delete(token);
}

export async function readImage(path) {
  const image = (await transact('acervo'))?.images?.get(path);
  if (!image) throw Error(`A imagem “${path}” não está neste navegador.`);
  return image;
}
