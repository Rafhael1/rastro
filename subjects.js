/*
 * Memória de assuntos: contrato e mesclagem em três vias.
 *
 * Subject { id, name, aliases, status: 'active' | 'archived', kind?: 'person', role?, createdOn, updatedOn,
 *   summary?: { text, asOf, sources }, timeline: [{ id, on, text, sources }] }
 * Source { date, quote, taskId? }
 *
 * A sincronização envia o acervo inteiro. Na mesclagem prevalece o lado que mudou em relação
 * à base; se os dois mudaram, o remoto, como nas tarefas. A linha do tempo une as entradas pelo
 * `id`, e uma exclusão só vale se o outro lado não editou o assunto ou a entrada.
 */
import { excerptsOf } from './semantic.js';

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
  const kind = field('kind');
  const role = field('role');
  return {
    id: remote.id,
    name: field('name'),
    aliases: field('aliases'),
    status: field('status'),
    ...(kind ? { kind } : {}),
    ...(role ? { role } : {}),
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

/** Compara nomes sem acentos nem caixa. */
export const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();

/** Texto que representa o assunto no índice: nome, apelidos, resumo e as últimas entradas. */
export function subjectText(subject) {
  return [subject.name, subject.aliases.join(', '), subject.summary?.text, ...subject.timeline.slice(-3).map(({ text }) => text)]
    .filter(Boolean).join(' · ');
}

/** Se o texto cita o nome como palavra inteira, sem diferenciar acentos nem caixa. */
export function mentionsName(text, name) {
  const pattern = fold(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Boolean(pattern) && new RegExp('(?<![\\p{L}\\d])' + pattern + '(?![\\p{L}\\d])', 'u').test(fold(text));
}

/** Pessoas ativas citadas no texto pelo nome ou por outro nome. */
export function mentionedPeople(subjects, text) {
  return subjects.filter((subject) => subject.kind === 'person' && subject.status === 'active'
    && [subject.name, ...subject.aliases].some((name) => mentionsName(text, name)));
}

/**
 * Valida a resposta do modo `remember`. `excerpts` e `candidates` são os itens enviados como E1… e S1….
 * Um nome novo igual ao nome ou apelido de um registro conhecido do mesmo tipo vira entrada dele.
 * Um papel só vale para pessoas e só é proposto quando difere do atual.
 * Devolve as propostas válidas, uma por assunto ou pessoa, e quantas foram descartadas.
 */
export function proposeFrom(raw, excerpts, candidates, known) {
  const valid = [];
  const used = new Set();
  let discarded = 0;
  const byRef = (prefix, items, ref) => {
    const match = new RegExp('^' + prefix + '([1-9]\\d*)$').exec(ref);
    return match ? items[Number(match[1]) - 1] : undefined;
  };
  for (const item of raw ?? []) {
    const entry = item.entry.trim().slice(0, 1000);
    const cited = [...new Set(item.sources)].map((ref) => byRef('E', excerpts, ref));
    let subject = item.subject ? byRef('S', candidates, item.subject) : null;
    const name = item.name.trim().slice(0, 120);
    const kind = subject ? subject.kind : item.kind === 'person' ? 'person' : undefined;
    if (!item.subject && name) {
      subject = known.find((other) => other.kind === kind && [other.name, ...other.aliases].some((alias) => fold(alias) === fold(name))) ?? null;
    }
    const role = kind === 'person' ? item.role.trim().slice(0, 120) : '';
    const key = subject ? subject.id : 'novo:' + fold(name);
    if (!entry || !cited.length || cited.some((excerpt) => !excerpt) || subject === undefined || (!subject && !name) || used.has(key)) {
      discarded += 1;
      continue;
    }
    used.add(key);
    valid.push({
      subject, name: subject ? '' : name, ...(kind ? { kind } : {}), role: role && fold(role) !== fold(subject?.role ?? '') ? role : '',
      entry, excerpts: cited, summary: item.summary.trim().slice(0, 2000),
    });
  }
  return { valid, discarded };
}

/** Se algum trecho citado pela entrada ainda existe no dia de origem. */
export function hasOrigin(entry, days) {
  return entry.sources.some(({ date, quote }) => days[date] && excerptsOf({ [date]: days[date] }).some(({ text }) => text === quote));
}

/** Junta `from` em `into`: une apelidos e linhas do tempo e mantém o resumo mais recente. */
export function joinSubjects(into, from, today) {
  const aliases = [...into.aliases, from.name, ...from.aliases]
    .filter((alias, index, list) => fold(alias) !== fold(into.name) && list.findIndex((other) => fold(other) === fold(alias)) === index);
  const summary = [into.summary, from.summary].filter(Boolean).sort((a, b) => b.asOf.localeCompare(a.asOf))[0];
  return {
    ...into,
    aliases: aliases.slice(0, 20),
    createdOn: into.createdOn < from.createdOn ? into.createdOn : from.createdOn,
    updatedOn: today > into.updatedOn ? today : into.updatedOn,
    ...(summary ? { summary } : {}),
    timeline: [...into.timeline, ...from.timeline].sort((a, b) => a.on.localeCompare(b.on) || a.id.localeCompare(b.id)),
  };
}

const clip = (text) => text.length > 300 ? text.slice(0, 299) + '…' : text;

/**
 * Estado conhecido dos assuntos, enviado às ações de IA como contexto (`memory`), nunca como fonte.
 * Só entram resumo e entradas cujo trecho de origem ainda existe no diário.
 */
export function memoryContext(subjects, days) {
  return subjects.map((subject) => ({
    kind: subject.kind ?? 'subject',
    name: subject.name,
    ...(subject.role ? { role: subject.role } : {}),
    aliases: subject.aliases,
    summary: subject.summary && hasOrigin(subject.summary, days) ? clip(subject.summary.text) : '',
    recent: subject.timeline.filter((entry) => hasOrigin(entry, days)).slice(-3).map(({ on, text }) => ({ on, text: clip(text) })),
  })).filter(({ summary, recent }) => summary || recent.length);
}
