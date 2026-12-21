/*
 * Acervo aberto: as notas em memória e a fila que as grava.
 *
 * A interface muda a memória na hora. A fila repete no disco, em ordem, primeiro as mudanças de lugar
 * (mover, excluir, restaurar, criar pasta) e depois os textos que diferem da última versão lida ou gravada.
 */

const under = (path, base) => path === base || path.startsWith(base + '/');

export function openVault(storage, { onStatus, onFailure, onConflict }) {
  let notes = [];
  let folders = new Set();
  /** Caminhos das imagens da pasta. Elas não passam pela fila: são criadas uma vez e nunca regravadas. */
  let images = [];
  /** Caminho e texto da última versão lida ou gravada de cada nota. */
  let disk = new Map();
  let queue = Promise.resolve();
  /** Muda quando uma mudança de lugar falha: o que estava na fila partia de um arranjo que não existe. */
  let arrangement = 0;
  let failure = null;
  let moves = 0;

  async function relocate(operation) {
    // `restore` só conhece o código da lixeira depois que a exclusão terminou.
    const { undoes, taken, ...request } = operation;
    if (undoes) request.token = undoes.token;
    const result = await storage.apply(request);
    if (operation.kind === 'move') {
      disk = new Map([...disk].map(([path, text]) => [under(path, operation.from) ? operation.to + path.slice(operation.from.length) : path, text]));
    } else if (operation.kind === 'trash') {
      operation.token = result;
      operation.taken = [...disk].filter(([path]) => under(path, operation.path));
      for (const [path] of operation.taken) disk.delete(path);
    } else if (operation.kind === 'restore') for (const [path, text] of undoes.taken) disk.set(path, text);
  }

  async function write(texts) {
    const conflicts = [];
    for (const { note, path, text } of texts) {
      if (disk.get(path) === text || note.conflicted) continue;
      try {
        await storage.apply({ kind: 'write', path, text, previous: disk.get(path) ?? null });
        disk.set(path, text);
      } catch (error) {
        if (!error.conflict) throw error;
        note.conflicted = true;
        conflicts.push(note);
      }
    }
    return conflicts;
  }

  /** Traz o que mudou na pasta. Textos ainda não gravados continuam em memória. */
  async function read(vault) {
    const known = new Map(notes.map((note) => [note.path, note]));
    const before = JSON.stringify([notes.map(({ path, text }) => [path, text]).sort(), [...folders].sort()]);
    const next = vault.notes.map((file) => {
      const note = known.get(file.path);
      known.delete(file.path);
      if (!note) { disk.set(file.path, file.text); return { id: crypto.randomUUID(), ...file }; }
      if (note.text === disk.get(file.path) || note.text === file.text) { note.text = file.text; disk.set(file.path, file.text); }
      return note;
    });
    for (const note of known.values()) {
      const unsaved = note.text !== disk.get(note.path);
      disk.delete(note.path);
      if (unsaved) next.push(note);
    }
    notes = next;
    folders = new Set(vault.folders);
    images = vault.images ?? [];
    return before !== JSON.stringify([notes.map(({ path, text }) => [path, text]).sort(), [...folders].sort()]);
  }

  /** Uma mudança de lugar feita durante a leitura a torna velha. Nesse caso, a próxima leitura resolve. */
  async function refresh() {
    const before = moves;
    const vault = await storage.load();
    return before === moves && read(vault);
  }

  function enqueue(work) {
    queue = queue.then(work).catch((error) => {
      failure = error;
      onStatus('error', error.message);
    });
    return queue;
  }

  function persist(operations = []) {
    const snapshot = () => notes.map((note) => ({ note, path: note.path, text: note.text }));
    const texts = snapshot();
    const from = arrangement;
    if (operations.length) moves += 1;
    return enqueue(async () => {
      if (!failure && !operations.length && texts.every(({ path, text }) => disk.get(path) === text)) return;
      onStatus('saving');
      if (from === arrangement) {
        try {
          for (const operation of operations) await relocate(operation);
        } catch (error) {
          arrangement += 1;
          const vault = await storage.load();
          disk = new Map();
          notes = [];
          await read(vault);
          failure = null;
          onStatus('saved');
          onFailure(error.message);
          return;
        }
      }
      const conflicts = await write(from === arrangement ? texts : snapshot());
      failure = null;
      onStatus('saved');
      if (conflicts.length) {
        // A versão da pasta fica no lugar. A daqui vira outra nota, para nenhuma se perder.
        notes = notes.filter((note) => !note.conflicted);
        for (const { path } of conflicts) disk.delete(path);
        await refresh();
        onConflict(conflicts);
      }
    });
  }

  return {
    get notes() { return notes; },
    set notes(value) { notes = value; },
    get folders() { return folders; },
    get images() { return images; },
    addImage(path) { images = [...images, path].sort(); },
    set folders(value) { folders = value; },
    persist,
    /** Espera a fila e devolve o erro que ainda impede de salvar. */
    async settle() { await persist(); return failure; },
    start(vault) {
      disk = new Map();
      notes = [];
      failure = null;
      return read(vault);
    },
    async reload() {
      let changed = false;
      await enqueue(async () => { changed = await refresh(); });
      return changed;
    },
  };
}
