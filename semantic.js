/*
 * Trechos do diário e semelhança por significado.
 *
 * Um trecho é um parágrafo das anotações (em pedaços de até 600 caracteres), uma decisão do fechamento ou uma tarefa.
 * O vetor de cada trecho vem do modelo de embeddings do ambiente e fica no cache local
 * (vector-index.js), indexado pelo hash do texto. Este módulo não acessa rede nem armazenamento.
 */

const MIN_LENGTH = 12;
const MAX_LENGTH = 1000;

export function normalizeExcerpt(text) {
  return text.replace(/\s+/gu, ' ').trim().slice(0, MAX_LENGTH);
}

/** Parágrafos das anotações em pedaços de até 600 caracteres, os mesmos registros do chat. */
export function noteChunks(notes) {
  return notes.split(/\n+/u).flatMap((paragraph) => paragraph.match(/.{1,600}(?:\s+|$)|.{1,600}/gu) ?? [])
    .map((chunk) => chunk.trim()).filter(Boolean);
}

export function decisionText(item) {
  return item.context ? `${item.text} (${item.context})` : item.text;
}

export function taskText(task) {
  const raw = task.status === 'done'
    ? task.completionNote
    : (task.status === 'blocked' || !task.status)
      ? task.blockerReason
      : '';
  const detail = raw ? raw.trim() : '';
  return detail ? `${task.title} · ${detail}` : task.title;
}

/** Ocorrências de trechos por data. O mesmo texto em datas diferentes gera uma ocorrência por data. */
export function excerptsOf(days) {
  const excerpts = [];
  for (const [date, day] of Object.entries(days)) {
    const seen = new Set();
    const add = (kind, text) => {
      const value = normalizeExcerpt(text);
      if (value.length < MIN_LENGTH || seen.has(value)) return;
      seen.add(value);
      excerpts.push({ date, kind, text: value });
    };
    for (const chunk of noteChunks(day.notes)) add('note', chunk);
    for (const item of day.closing ?? []) {
      if (item.kind === 'decision') add('decision', decisionText(item));
    }
    for (const task of day.tasks) add('task', taskText(task));
  }
  return excerpts.sort((a, b) => a.date.localeCompare(b.date));
}

export async function hashExcerpt(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Normaliza para comprimento 1: a semelhança passa a ser o produto escalar. */
export function unit(values) {
  const vector = Float32Array.from(values);
  const length = Math.hypot(...vector);
  if (!length) throw new Error('O modelo de embeddings retornou um vetor vazio.');
  return vector.map((value) => value / length);
}

export function similarity(a, b) {
  if (a.length !== b.length) throw new Error('Vetores de modelos diferentes não podem ser comparados.');
  let total = 0;
  for (let index = 0; index < a.length; index += 1) total += a[index] * b[index];
  return total;
}

/**
 * Ordena os candidatos pela maior semelhança com qualquer uma das consultas.
 * Descarta os que ficam abaixo do limiar e desempata pelo mais recente.
 */
export function nearest(queries, candidates, { limit, threshold }) {
  return candidates
    .map((candidate) => ({ ...candidate, score: Math.max(...queries.map((query) => similarity(query, candidate.vector))) }))
    .filter(({ score }) => score >= threshold)
    .sort((a, b) => b.score - a.score || b.date.localeCompare(a.date))
    .slice(0, limit);
}

/**
 * Trechos de dias anteriores à `date` mais próximos das consultas, sem repetir as próprias consultas.
 * Recebe ocorrências já com `hash` e `vector`.
 */
export function relatedExcerpts(queries, candidates, { date, limit, threshold, length }) {
  const own = new Set(queries.map(({ hash }) => hash));
  return nearest(queries.map(({ vector }) => vector), candidates.filter((candidate) => candidate.date < date && !own.has(candidate.hash)), { limit, threshold })
    .map((excerpt) => ({ date: excerpt.date, text: excerpt.text.slice(0, length) }));
}
