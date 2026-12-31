/*
 * Leitura do arquivo de backup nas versões web e download de arquivos.
 *
 * Backup: { format: 'rastro-backup', version: 1, exportedOn, days, reports, subjects }.
 * Um arquivo só com os dias, { 'AAAA-MM-DD': dia }, também vale. As regras são as mesmas de
 * src-tauri/src/diary.rs, reports.rs e subjects.rs: o que entra pela web precisa sincronizar com
 * o desktop. No desktop, o Rust valida o arquivo.
 */
import { validAttachments } from './attachments.js';

export const INVALID_BACKUP = 'Este arquivo não é um backup válido do Rastro. Nada foi importado.';
export const NOT_EMPTY = 'A importação precisa de um Rastro vazio: sem dias, resumos salvos ou linhas do tempo.';

const text = (value) => typeof value === 'string';
const id = (value) => text(value) && /^[0-9a-f]{32}$/i.test(value);
const date = (value) => text(value) && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
const count = (value) => Number.isInteger(value) && value >= 0 && value < 2 ** 32;
const filled = (limit) => (value) => text(value) && value.trim() !== '' && [...value].length <= limit;
const oneOf = (...values) => (value) => values.includes(value);
const optional = (check) => (value) => value === undefined || value === null || check(value);
const list = (check) => (value) => Array.isArray(value) && value.every((item) => check(item));
const object = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const shape = (fields) => (value) => object(value) && Object.entries(fields).every(([name, check]) => check(value[name]));
const unique = (values) => new Set(values).size === values.length;

const day = shape({
  notes: text,
  attachments: validAttachments,
  tasks: list(shape({
    id, title: text, category: text, project: optional(text),
    status: oneOf('open', 'waiting', 'blocked', 'done', 'moved'),
    completedOn: optional(date), blockedOn: optional(date), unblockedOn: optional(date),
    blockerReason: optional(text), completionNote: optional(text), reviewOn: optional(date), deferrals: optional(count), movedTo: optional(date),
    source: optional(shape({ date, text })), question: optional(text), person: optional(text),
    history: optional(list(shape({ on: date, kind: oneOf('status', 'review', 'moved'), from: optional(text), to: optional(text) }))),
    attachments: validAttachments,
  })),
  closing: optional(list(shape({
    kind: oneOf('decision', 'task', 'blocker'), text, context: optional(text), revisitOn: optional(date),
  }))),
});

const reportShape = shape({
  id, kind: oneOf('week', 'draft'), periodStart: date, periodEnd: date, createdOn: date,
  data: shape({
    audience: optional(text), finalText: optional(text),
    items: list(shape({
      text, section: optional(text),
      sources: list(shape({ date, text, quote: text, taskId: optional(text) })),
    })),
  }),
});
const report = (value) => reportShape(value) && value.data.items.length > 0 && value.periodEnd >= value.periodStart;

const sources = (value) => list(shape({ date, quote: (quote) => text(quote) && [...quote].length <= 1000, taskId: optional(id) }))(value) && value.length > 0;
const subjectShape = shape({
  id, name: filled(120), aliases: list(filled(120)), status: oneOf('active', 'archived'),
  kind: optional(oneOf('person')), role: optional(filled(120)), createdOn: date, updatedOn: date,
  summary: optional(shape({ text: filled(2000), asOf: date, sources })),
  timeline: list(shape({ id, on: date, text: filled(1000), sources })),
});
const subject = (value) => subjectShape(value) && value.aliases.length <= 20 && value.updatedOn >= value.createdOn
  && (!value.role || value.kind === 'person') && unique(value.timeline.map((entry) => entry.id));

/** Lê o arquivo inteiro antes de qualquer gravação e lança um erro quando algo não confere. */
export function parseBackup(content) {
  let file;
  try { file = JSON.parse(content); } catch { throw new Error(INVALID_BACKUP); }
  const full = object(file) && 'format' in file;
  const { days, reports, subjects } = full ? file : { days: file, reports: [], subjects: [] };
  const valid = (!full || (file.format === 'rastro-backup' && file.version === 1))
    && object(days) && Object.keys(days).every(date) && Object.values(days).every(day)
    && list(report)(reports) && list(subject)(subjects)
    && unique(Object.values(days).flatMap(({ tasks }) => tasks.map((task) => task.id)))
    && unique(reports.map((item) => item.id)) && unique(subjects.map((item) => item.id));
  if (!valid) throw new Error(INVALID_BACKUP);
  return { days, reports, subjects };
}

/** Se o dia não tem registro algum. Espaços e quebras de linha não contam. */
export function isEmptyDay(entry) {
  return !entry.notes.trim() && !entry.tasks.length && !entry.closing && !entry.attachments?.length;
}

/** Entrega um arquivo de texto como download do navegador. */
export async function saveFile(name, content) {
  const url = URL.createObjectURL(new Blob([content], { type: name.endsWith('.json') ? 'application/json' : 'text/markdown' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
