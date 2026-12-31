/*
 * Catálogo TF-IDF, formatação Markdown e deduplicação para sugestões de nota da análise do diário (RAF-34).
 *
 * Este módulo não acessa DOM nem expõe `note.text` para fora do acervo, permitindo testes diretos no Node.
 */
import { terms } from '../diary-search.js';
import { localDate } from './acervo.js';
import { linkTargets, plainText, splitFrontmatter, tagsOf } from './markdown.js';
import { fold, folderOf, isDay, nameOf, resolver } from './vetores.js';

const longDate = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
const LEADING_DATE_HEADING = /^## \d{1,2}º? de \p{L}+ de \d{4}(?:\s*·\s*\[\[[^\]\n]+\]\])?\s*(?:\n+|$)/u;
const DATE_SECTION = /^## (\d{1,2})º? de (\p{L}+) de (\d{4})(?:\s*·\s*\[\[(\d{4}-\d{2}-\d{2})(?:\|[^\]\n]*)?\]\])?\s*$/u;
const MONTHS = new Map([
  ['janeiro', '01'], ['fevereiro', '02'], ['marco', '03'], ['abril', '04'],
  ['maio', '05'], ['junho', '06'], ['julho', '07'], ['agosto', '08'],
  ['setembro', '09'], ['outubro', '10'], ['novembro', '11'], ['dezembro', '12'],
]);

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Caracteres que quebram nomes de arquivo, caminhos relativos ou a sintaxe `[[nota]]`. */
export const cleanName = (name = '') => String(name ?? '')
  .replace(/[\\/:*?"<>|#^[\]\n]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .replace(/\.md$/iu, '')
  .replace(/^[.\s]+/, '')
  .trim();

export const joinPath = (folder, name) => folder ? `${folder}/${name}` : name;

function addWeightedTerms(count, text, weight) {
  for (const word of String(text ?? '').toLowerCase().match(/[\p{L}\d]+/gu) ?? []) {
    const [key] = terms(word);
    if (!key || key.length <= 2 || /^\d+$/.test(key)) continue;
    count.set(key, (count.get(key) ?? 0) + weight);
  }
}

function toUnitVector(count, totalDocs, df) {
  const vec = new Map();
  let normSq = 0;
  for (const [key, tf] of count) {
    const docFreq = df.get(key) ?? 0;
    if (!docFreq) continue;
    const weight = (1 + Math.log(tf)) * Math.log(1 + totalDocs / docFreq);
    vec.set(key, weight);
    normSq += weight * weight;
  }
  const norm = Math.sqrt(normSq) || 1;
  for (const [key, value] of vec) vec.set(key, value / norm);
  return vec;
}

function cosine(a, b) {
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  let sum = 0;
  for (const [key, value] of small) sum += value * (large.get(key) ?? 0);
  return sum;
}

/**
 * Monta o catálogo enxuto para o modo `resolve` sem expor `note.text`:
 * - `folders`: caminhos de pastas existentes ordenados (sem `''`);
 * - `notes`: até 30 notas priorizadas por TF-IDF local contra `notesText` (+ citações e menções), apenas `{ id, path, tags }`;
 * - `tags`: até 30 etiquetas mais frequentes do acervo (sem `#`).
 */
export function buildNoteCatalog({ notes = [], folders = [], notesText = '' } = {}) {
  const vaultNotes = notes.filter((note) => !isDay(note));
  const catalogFolders = [...new Set(folders.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));

  const tagCounts = new Map();
  const noteTagsList = vaultNotes.map((note) => {
    const tags = tagsOf(note.text);
    for (const tag of tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    return tags;
  });
  const topTags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'))
    .slice(0, 30)
    .map(([tag]) => tag);

  if (!vaultNotes.length) return { folders: catalogFolders, notes: [], tags: topTags };

  const noteCounts = vaultNotes.map((note, index) => {
    const count = new Map();
    addWeightedTerms(count, nameOf(note.path), 2);
    addWeightedTerms(count, noteTagsList[index].join(' '), 2);
    addWeightedTerms(count, plainText(note.text), 1);
    return count;
  });

  const df = new Map();
  for (const count of noteCounts) {
    for (const key of count.keys()) df.set(key, (df.get(key) ?? 0) + 1);
  }

  const queryCount = new Map();
  addWeightedTerms(queryCount, tagsOf(notesText).join(' '), 2);
  addWeightedTerms(queryCount, plainText(notesText), 1);
  const queryVec = toUnitVector(queryCount, vaultNotes.length, df);

  const resolve = resolver(vaultNotes);
  const citedIds = new Set(linkTargets(notesText).map((target) => resolve(target)?.id).filter(Boolean));
  const foldedNotesText = fold(notesText);

  const ranked = vaultNotes.map((note, index) => {
    const noteVec = toUnitVector(noteCounts[index], vaultNotes.length, df);
    const tfidf = queryVec.size ? cosine(queryVec, noteVec) : 0;
    const citeBoost = citedIds.has(note.id) ? 2 : 0;
    const name = nameOf(note.path);
    const mentionBoost = !citeBoost && name.length >= 3 && foldedNotesText
      && new RegExp(`(?<![\\p{L}\\d])${escapeRegExp(fold(name))}(?![\\p{L}\\d])`, 'u').test(foldedNotesText)
      ? 1 : 0;
    return {
      note,
      tags: noteTagsList[index].slice(0, 8),
      score: tfidf + citeBoost + mentionBoost,
    };
  }).sort((a, b) => b.score - a.score
    || (b.note.created ?? '').localeCompare(a.note.created ?? '')
    || a.note.path.localeCompare(b.note.path, 'pt-BR'))
    .slice(0, 30)
    .map(({ note, tags }) => ({ id: note.id, path: note.path, tags }));

  return { folders: catalogFolders, notes: ranked, tags: topTags };
}

/** Formata o corpo inicial de uma nota nova, garantindo ligação `[[AAAA-MM-DD|...]]` quando ausente. */
export function formatNewNoteText(content, date, shortDateLabel = '') {
  const body = String(content ?? '').replace(/\r\n?/g, '\n').trim();
  const hasDateLink = Boolean(date) && new RegExp(`\\[\\[${escapeRegExp(date)}(?:[|\\]#])`).test(body);
  if (date && !hasDateLink) {
    const link = shortDateLabel ? `[[${date}|${shortDateLabel}]]` : `[[${date}]]`;
    return `${body ? `${body}\n\n` : ''}${link}\n`;
  }
  return body ? `${body}\n` : '';
}

function proseLinesAfterFrontmatter(text) {
  const { body } = splitFrontmatter(text);
  let start = text.length - body.length;
  let code = false;
  return body.split('\n').flatMap((line) => {
    const entry = { start, end: start + line.length, line };
    start += line.length + 1;
    if (line.startsWith('```')) { code = !code; return []; }
    return code ? [] : [entry];
  });
}

function parseDateSections(proseLines) {
  const sections = [];
  proseLines.forEach(({ start, end, line }, lineIndex) => {
    const match = line.match(DATE_SECTION);
    if (!match) return;
    let sectionDate = match[4];
    if (!sectionDate) {
      const month = MONTHS.get(fold(match[2]));
      if (!month) return;
      sectionDate = `${match[3]}-${month}-${match[1].padStart(2, '0')}`;
    }
    sections.push({ date: sectionDate, lineIndex, start, headingEnd: end });
  });
  return sections;
}

/**
 * Acrescenta `content` em uma seção datada `## DD de mês de AAAA · [[AAAA-MM-DD|...]]` mantendo ordem cronológica
 * reversa (mais recente no topo), ignorando frontmatter YAML e blocos de código.
 */
export function appendDatedSection(existingText, content, date, shortDateLabel = '') {
  const longDateLabel = longDate.format(new Date(`${date}T12:00:00`));
  const link = shortDateLabel ? `[[${date}|${shortDateLabel}]]` : `[[${date}]]`;
  const heading = `## ${longDateLabel} · ${link}`;
  const body = String(content ?? '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .replace(LEADING_DATE_HEADING, '')
    .trim();

  const text = String(existingText ?? '').replace(/\r\n?/g, '\n');
  const lines = proseLinesAfterFrontmatter(text);
  const sections = parseDateSections(lines);

  if (!sections.length) {
    const trimmed = text.trimEnd();
    return `${trimmed}${trimmed ? '\n\n' : ''}${heading}\n\n${body}\n`;
  }

  const same = sections.find((section) => section.date === date);
  if (same) {
    const nextStart = lines.slice(same.lineIndex + 1).find(({ line }) => /^#{1,2}\s/.test(line))?.start ?? text.length;
    const before = text.slice(0, nextStart).trimEnd();
    const after = text.slice(nextStart);
    return `${before}\n\n${body}${after ? `\n\n${after}` : '\n'}`;
  }

  const older = sections.find((section) => section.date < date);
  if (older) {
    const before = text.slice(0, older.start).trimEnd();
    const after = text.slice(older.start);
    return `${before}${before ? '\n\n' : ''}${heading}\n\n${body}\n\n${after}`;
  }

  const last = sections.at(-1);
  const nextStart = lines.slice(last.lineIndex + 1).find(({ line }) => /^#{1,2}\s/.test(line))?.start ?? text.length;
  const before = text.slice(0, nextStart).trimEnd();
  const after = text.slice(nextStart);
  return `${before}\n\n${heading}\n\n${body}${after ? `\n\n${after}` : '\n'}`;
}

const normalizeComparable = (value) => fold(
  String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .replace(LEADING_DATE_HEADING, '')
    .replace(/\s+/gu, ' ')
    .trim(),
);

/**
 * Predicado local de deduplicação para reanálises sem expor `note.text` ao consumidor.
 */
export function hasAppliedSuggestion(notes, { action, noteId = '', folder = '', title = '', content = '', date = '' } = {}) {
  const wanted = normalizeComparable(content);
  if (!wanted) return false;
  const vaultNotes = (notes ?? []).filter((note) => !isDay(note));
  const datePattern = date ? new RegExp(`\\[\\[${escapeRegExp(date)}(?:[|\\]#])`) : null;

  if (action === 'append') {
    const note = vaultNotes.find((item) => item.id === noteId);
    if (!note) return false;
    const text = String(note.text ?? '').replace(/\r\n?/g, '\n');
    const lines = proseLinesAfterFrontmatter(text);
    const sections = parseDateSections(lines);
    const sameSections = sections.filter((section) => section.date === date);
    if (sameSections.length) {
      return sameSections.some((section) => {
        const nextStart = lines.slice(section.lineIndex + 1).find(({ line }) => /^#{1,2}\s/.test(line))?.start ?? text.length;
        const sectionBody = text.slice(section.headingEnd, nextStart);
        return fold(sectionBody.replace(/\s+/gu, ' ')).includes(wanted);
      });
    }
    const preamble = sections.length ? text.slice(0, sections[0].start) : text;
    return Boolean(datePattern?.test(preamble)) && fold(preamble.replace(/\s+/gu, ' ')).includes(wanted);
  }

  if (action === 'create') {
    const cleanTitle = cleanName(String(title ?? '')).slice(0, 100).trim();
    if (!cleanTitle) return false;
    const expectedPath = fold(joinPath(String(folder ?? '').trim(), cleanTitle) + '.md');
    return vaultNotes.some((note) => fold(note.path) === expectedPath
      && (!datePattern || datePattern.test(note.text))
      && fold(String(note.text ?? '').replace(/\s+/gu, ' ')).includes(wanted));
  }

  return false;
}

/**
 * Valida, aplica e persiste uma sugestão no acervo em memória e disco, revertendo o estado em memória se a gravação falhar.
 */
export async function applySuggestionInVault(
  {
    vault,
    folders = [],
    uniquePath,
    expandTo = () => {},
    reindex = () => {},
    renderTree = () => {},
    onUpdated = () => {},
    created = localDate(),
  },
  { action, noteId = '', folder = '', title = '', content = '', date = '', shortDateLabel = '' } = {},
) {
  const rawContent = String(content ?? '').trim();
  if (!rawContent) throw new Error('O conteúdo da nota não pode ficar vazio.');

  if (action === 'create') {
    const targetFolder = String(folder ?? '').trim();
    if (targetFolder && !folders.includes(targetFolder)) {
      throw new Error('A pasta selecionada não existe no acervo.');
    }
    const cleanTitle = cleanName(String(title ?? '')).slice(0, 100).trim();
    if (!cleanTitle) throw new Error('Informe um título válido para a nova nota.');
    const path = uniquePath(joinPath(targetFolder, cleanTitle));
    const text = formatNewNoteText(rawContent, date, shortDateLabel);
    const note = { id: crypto.randomUUID(), path, text, created };
    vault.notes.push(note);
    expandTo(folderOf(note.path));
    const error = await vault.settle();
    if (error) {
      const idx = vault.notes.indexOf(note);
      if (idx !== -1) vault.notes.splice(idx, 1);
      reindex();
      renderTree();
      await vault.persist();
      throw error;
    }
    reindex();
    renderTree();
    return { id: note.id, path: note.path, name: nameOf(note.path), created: true };
  }

  if (action === 'append') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? ''))) {
      throw new Error('Data inválida para registrar na nota.');
    }
    const note = vault.notes.find((item) => !isDay(item) && item.id === noteId);
    if (!note) throw new Error('A nota selecionada não está mais no acervo.');
    const previousText = note.text;
    note.text = appendDatedSection(previousText, rawContent, date, shortDateLabel);
    const error = await vault.settle();
    if (error) {
      note.text = previousText;
      reindex();
      renderTree();
      onUpdated(note.id);
      await vault.persist();
      throw error;
    }
    reindex();
    renderTree();
    onUpdated(note.id);
    return { id: note.id, path: note.path, name: nameOf(note.path), created: false };
  }

  throw new Error('Ação de sugestão inválida.');
}
