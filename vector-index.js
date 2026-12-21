/*
 * Cache local dos vetores dos trechos e indexação explícita do diário.
 *
 * Os vetores são derivados do diário e podem ser recalculados, por isso ficam só no IndexedDB
 * deste dispositivo e não entram na sincronização. A chave inclui o modelo: trocar de modelo
 * não reaproveita vetores incompatíveis.
 */
import { $, days } from './app.js';
import { excerptsOf, hashExcerpt, nearest, normalizeExcerpt, noteChunks, relatedExcerpts, similarity, taskText, unit } from './semantic.js';
import { memoryContext, mentionedPeople, subjectText } from './subjects.js';
import { embeddingDestination, embeddingProfile, embedTexts, loadSubjects } from './src/desktop';

const BATCH = 64;

let opening;
function database() {
  return opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('rastro.vetores', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('vetores');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readCached(model, hashes) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const found = new Map();
    const tx = db.transaction('vetores', 'readonly');
    const store = tx.objectStore('vetores');
    for (const hash of hashes) {
      const request = store.get(model + '|' + hash);
      request.onsuccess = () => { if (request.result) found.set(hash, request.result); };
    }
    tx.oncomplete = () => resolve(found);
    tx.onabort = () => reject(tx.error);
  });
}

async function writeCached(model, entries) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('vetores', 'readwrite');
    const store = tx.objectStore('vetores');
    for (const [hash, vector] of entries) store.put(vector, model + '|' + hash);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
}

async function hashed(excerpts) {
  return Promise.all(excerpts.map((excerpt) => ({ ...excerpt, text: normalizeExcerpt(excerpt.text) }))
    .filter(({ text }) => text)
    .map(async (excerpt) => ({ ...excerpt, hash: await hashExcerpt(excerpt.text) })));
}

/** Trechos ainda sem vetor, dos mais recentes para os mais antigos, sem repetir textos. */
function missingOf(excerpts, known) {
  const missing = new Map();
  for (const excerpt of [...excerpts].reverse()) {
    if (!known.has(excerpt.hash) && !missing.has(excerpt.hash)) missing.set(excerpt.hash, excerpt.text);
  }
  return [...missing];
}

/**
 * Devolve as ocorrências com vetor. Calcula até `budget` textos que faltam, começando pelos mais
 * recentes. As que continuarem sem vetor ficam de fora e são contadas em `pending`.
 */
export async function vectorsFor(excerpts, { budget = Infinity, signal, onProgress } = {}) {
  const { model } = await embeddingProfile();
  const items = await hashed(excerpts);
  const known = await readCached(model, new Set(items.map(({ hash }) => hash)));
  const missing = missingOf(items, known);
  const queue = missing.slice(0, budget);
  for (let start = 0; start < queue.length; start += BATCH) {
    signal?.throwIfAborted();
    const batch = queue.slice(start, start + BATCH);
    const vectors = await embedTexts(batch.map(([, text]) => text), signal);
    if (vectors.length !== batch.length) throw new Error('O modelo de embeddings retornou uma quantidade inesperada de vetores.');
    const entries = batch.map(([hash], index) => [hash, unit(vectors[index])]);
    await writeCached(model, entries);
    for (const [hash, vector] of entries) known.set(hash, vector);
    onProgress?.(start + batch.length, queue.length);
  }
  return {
    vectors: items.filter(({ hash }) => known.has(hash)).map((item) => ({ ...item, vector: known.get(item.hash) })),
    pending: missing.length - queue.length,
  };
}

/** Vetores de textos avulsos (consultas), sem gravar no cache. */
async function embedQueries(texts, signal) {
  return (await embedTexts(texts, signal)).map(unit);
}

/**
 * Trechos de dias anteriores mais próximos, pelo significado, das anotações e das pendências enviadas
 * à análise. Não há janela de datas: um assunto de semanas atrás volta quando é parecido.
 * Cada análise indexa no máximo um lote de trechos antigos; o resto espera por **Indexar diário**.
 */
export async function relatedHistory(days, date, tasks, notes, signal) {
  const queries = [...noteChunks(notes), ...tasks.map(taskText)].map((text) => ({ date, text }));
  const { vectors: own } = await vectorsFor(queries, { signal });
  const { vectors } = await vectorsFor(excerptsOf(days).filter((excerpt) => excerpt.date < date), { budget: BATCH, signal });
  const { threshold } = await embeddingProfile();
  return relatedExcerpts(own, vectors, { date, limit: 8, threshold, length: 400 });
}

/**
 * Os `limit` assuntos mais próximos, pelo significado, de algum dos trechos dados, com a semelhança.
 * Sem `threshold`, usa o limiar do modelo; `-1` devolve os mais próximos mesmo que distantes.
 */
export async function nearestSubjects(excerpts, subjects, { limit, threshold, signal }) {
  if (!excerpts.length || !subjects.length) return [];
  const { vectors: own } = await vectorsFor(excerpts, { signal });
  const { vectors } = await vectorsFor(subjects.map((subject) => ({ date: subject.updatedOn, text: subjectText(subject), subject })), { signal });
  threshold ??= (await embeddingProfile()).threshold;
  return nearest(own.map(({ vector }) => vector), vectors, { limit, threshold }).map(({ subject, score }) => ({ subject, score }));
}

/**
 * Memória das linhas do tempo para uma ação de IA: os assuntos e as pessoas ativos mais próximos dos
 * textos dados, acima do limiar do modelo, e até três pessoas citadas pelo nome. Sem nada próximo,
 * devolve uma lista vazia.
 */
export async function relevantMemory(texts, date, signal) {
  const active = (await loadSubjects()).filter(({ status }) => status === 'active');
  const near = (await nearestSubjects(texts.filter(Boolean).map((text) => ({ date, text })), active, { limit: 5, signal })).map(({ subject }) => subject);
  const named = mentionedPeople(active, texts.join('\n')).filter((person) => !near.includes(person)).slice(0, 3);
  return memoryContext([...near, ...named], days);
}

/**
 * Ordena as fontes do chat pela semelhança com a pergunta (e, com peso menor, com a anterior).
 * Indexa no máximo dois lotes de fontes por pergunta. As que seguem sem vetor ficam de fora
 * e são contadas em `pending`.
 */
export async function searchSources(sources, question, previousQuestion, signal) {
  const { vectors, pending } = await vectorsFor(sources.map((source) => ({ date: source.eventDate, text: source.excerpt, source })), { budget: BATCH * 2, signal });
  const [current, previous] = await embedQueries(previousQuestion ? [question, previousQuestion] : [question], signal);
  const ranked = vectors
    .map(({ vector, source }) => ({ source, score: similarity(current, vector) + (previous ? 0.2 * similarity(previous, vector) : 0) }))
    .sort((a, b) => b.score - a.score || b.source.eventDate.localeCompare(a.source.eventDate));
  return { sources: ranked.slice(0, 16).map(({ source }) => source), pending };
}

// Configurações → Índice do diário

const summary = $('index-summary');
const button = $('index-diary');
const status = $('index-status');

function showStatus(message, state = '') {
  status.textContent = message;
  status.dataset.state = state;
}

async function pendingTexts() {
  const { model } = await embeddingProfile();
  const items = await hashed(excerptsOf(days));
  const known = await readCached(model, new Set(items.map(({ hash }) => hash)));
  return { total: new Set(items.map(({ hash }) => hash)).size, missing: missingOf(items, known).length };
}

async function renderSummary() {
  button.hidden = true;
  try {
    const { total, missing } = await pendingTexts();
    summary.textContent = !total ? 'O diário ainda não tem trechos para indexar.'
      : !missing ? `Todos os ${total} trechos estão indexados.`
        : `${missing} de ${total} trechos sem índice. Ao indexar, o texto desses trechos é enviado ${embeddingDestination}.`;
    button.hidden = !missing;
  } catch (error) {
    summary.textContent = '';
    showStatus(error instanceof Error ? error.message : String(error), 'error');
  }
}

button.addEventListener('click', async () => {
  button.disabled = true;
  showStatus('Indexando o diário…', 'busy');
  try {
    await vectorsFor(excerptsOf(days), {
      onProgress: (done, total) => showStatus(`Indexando o diário… ${done} de ${total} trechos.`, 'busy'),
    });
    showStatus('Diário indexado.');
  } catch (error) {
    showStatus((error instanceof Error ? error.message : String(error)) + ' O que já foi indexado fica guardado; tente de novo para continuar.', 'error');
  } finally {
    button.disabled = false;
    await renderSummary();
  }
});

$('open-settings').addEventListener('click', () => {
  showStatus('');
  void renderSummary();
});
