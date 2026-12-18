// Guardamos só hashes da última versão compartilhada. No desktop o texto continua nos .md.
export async function hash(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

export function tree(value) {
  const { notes, folders } = value;
  const result = new Map();
  function add(path, value) {
    if (typeof path !== 'string' || path.split('/').some(part => !part || part.startsWith('.') || /[\\:\0]/.test(part))
        || result.has(path) || (value !== null && (typeof value !== 'string' || !/\.md$/i.test(path)))) {
      throw Error('Caminho inválido ou duplicado no acervo. Confira os nomes das notas.');
    }
    result.set(path, value);
  }
  for (const path of folders) add(path, null);
  for (const note of notes) add(note.path, note.text);
  return result;
}

export function snapshot(items) {
  const folders = [], notes = [];
  for (const [path, text] of items) {
    if (text === null) folders.push(path);
    else notes.push({ path, text });
  }
  return { folders, notes };
}

export async function fingerprints(items) {
  const entries = await Promise.all([...items].map(async ([path, text]) => [path, text === null ? null : await hash(text)]));
  return new Map(entries);
}

export async function merge(base, local, remote) {
  const result = new Map(remote);
  const here = await fingerprints(local);
  const there = await fingerprints(remote);
  const conflicts = [];
  for (const path of new Set([...base.keys(), ...local.keys(), ...remote.keys()])) {
    const a = here.get(path), b = there.get(path);
    if (a === b || a === base.get(path)) continue;
    if (b === base.get(path)) {
      if (a === undefined) result.delete(path);
      else result.set(path, local.get(path));
    } else if (b === undefined) {
      // Uma edição vence uma exclusão simultânea.
      result.set(path, local.get(path));
    } else if (a !== undefined) {
      if (a === null || b === null) throw Error('Uma pasta e uma nota têm o mesmo caminho. Renomeie uma delas.');
      const name = path.slice(0, -3);
      let i = 1, copy;
      do {
        copy = name + ' (conflito ' + i++ + ').md';
      } while (local.has(copy) || (result.has(copy) && result.get(copy) !== local.get(path)));
      result.set(copy, local.get(path));
      conflicts.push(copy);
    }
  }
  for (const path of [...result.keys()]) {
    for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) {
      const parent = path.slice(0, i);
      if (result.has(parent) && result.get(parent) !== null) throw Error('Uma nota ocupa o caminho de uma pasta.');
      result.set(parent, null);
    }
  }
  return { result, conflicts };
}

export function changes(before, after) {
  const writes = [], removals = [], folders = [];
  for (const [path, text] of after) {
    const previous = before.get(path);
    if (previous === text) continue;
    if (previous !== undefined && (text === null || previous === null)) throw Error('Renomeie a pasta ou nota com o mesmo caminho.');
    writes.push(text === null ? { kind: 'folder', path } : { kind: 'write', path, text, previous: previous ?? null });
  }
  for (const [path, previous] of before) {
    if (after.has(path)) continue;
    if (previous === null) folders.push({ kind: 'rmdir', path });
    else removals.push({ kind: 'remove', path, previous });
  }
  return [...writes.sort((a,b) => Number(b.kind === 'folder') - Number(a.kind === 'folder')),
    ...removals, ...folders.sort((a,b) => b.path.length - a.path.length)];
}
