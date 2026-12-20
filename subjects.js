/*
 * Memória de assuntos: contrato e mesclagem em três vias.
 *
 * Subject { id, name, aliases, status: 'active' | 'archived', createdOn, updatedOn,
 *   summary?: { text, asOf, sources }, timeline: [{ id, on, text, sources }] }
 * Source { date, quote, taskId? }
 *
 * A sincronização envia o acervo inteiro. Na mesclagem prevalece o lado que mudou em relação
 * à base; se os dois mudaram, o remoto, como nas tarefas. A linha do tempo une as entradas pelo
 * `id`, e uma exclusão só vale se o outro lado não editou o assunto ou a entrada.
 */

/** JSON com as chaves em ordem, para comparar valores vindos do Rust e do navegador. */
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).filter((key) => value[key] !== undefined).sort()
      .map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  return JSON.stringify(value ?? null);
}

const equal = (a, b) => canonical(a) === canonical(b);
const byId = (items) => new Map((items ?? []).map((item) => [item.id, item]));

function pick(base, local, remote) {
  if (equal(local, base)) return remote;
  if (equal(remote, base)) return local;
  return remote;
}

/** Une dois conjuntos pelo `id`. `both` resolve o item presente nos dois lados. */
function union(base, local, remote, both) {
  const [b, l, r] = [byId(base), byId(local), byId(remote)];
  const result = [];
  for (const id of new Set([...l.keys(), ...r.keys()])) {
    const [old, mine, theirs] = [b.get(id), l.get(id), r.get(id)];
    if (mine && theirs) result.push(both(old, mine, theirs));
    // Presente de um lado só: é novo ou foi excluído do outro. A exclusão cede a uma edição.
    else if (!old || !equal(mine ?? theirs, old)) result.push(mine ?? theirs);
  }
  return result;
}

function mergeSubject(base, local, remote) {
  const field = (name) => pick(base?.[name], local[name], remote[name]);
  const summary = field('summary');
  return {
    id: remote.id,
    name: field('name'),
    aliases: field('aliases'),
    status: field('status'),
    createdOn: local.createdOn < remote.createdOn ? local.createdOn : remote.createdOn,
    updatedOn: local.updatedOn > remote.updatedOn ? local.updatedOn : remote.updatedOn,
    ...(summary ? { summary } : {}),
    timeline: union(base?.timeline, local.timeline, remote.timeline, pick)
      .sort((a, b) => a.on.localeCompare(b.on) || a.id.localeCompare(b.id)),
  };
}

/** Mescla os acervos de assuntos. Sem base (primeira sincronização), une os dois lados. */
export function mergeSubjects(base, local, remote) {
  return union(base, local, remote, mergeSubject).sort((a, b) => a.id.localeCompare(b.id));
}

export const sameSubjects = (a, b) => equal(
  [...a].sort((x, y) => x.id.localeCompare(y.id)),
  [...b].sort((x, y) => x.id.localeCompare(y.id)),
);
