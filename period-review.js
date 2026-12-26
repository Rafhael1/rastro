/*
 * Revisão de período: datas, seleção dos registros enviados à IA e conferência da resposta.
 *
 * Recebe os registros já montados por `sourceCatalog` (intelligence.js), na forma usada pelo chat, em que
 * `date` é o dia que guarda o registro. Este módulo não acessa rede, armazenamento nem a página.
 */

export const reviewSections = ['Entregas', 'Impacto', 'Decisões', 'Aprendizados', 'Próximos passos'];
const SECTION_LIMIT = 5;

/** O backend Rust recusa contextos acima de 50.000 bytes. A folga cobre o modo e o período. */
const RECORDS_BYTES = 40_000;
const TEXT_LIMIT = 600;

function monthStart(year, month) {
  return String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-01';
}

/** Período com `months` meses a partir de `month`, que pode ser zero ou negativo (meses do ano anterior). */
function monthsFrom(year, month, months) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const last = new Date(Date.UTC(year, month - 1 + months, 0));
  return {
    start: monthStart(first.getUTCFullYear(), first.getUTCMonth() + 1),
    end: monthStart(last.getUTCFullYear(), last.getUTCMonth() + 1).slice(0, 8) + String(last.getUTCDate()).padStart(2, '0'),
  };
}

/** Datas do período escolhido, sem passar de hoje. `null` quando as datas personalizadas não formam um período. */
export function reviewPeriod(preset, today, custom = {}) {
  const [year, month] = today.split('-').map(Number);
  const quarter = month - (month - 1) % 3;
  const period = {
    'this-month': () => monthsFrom(year, month, 1),
    'previous-month': () => monthsFrom(year, month - 1, 1),
    'this-quarter': () => monthsFrom(year, quarter, 3),
    'previous-quarter': () => monthsFrom(year, quarter - 3, 3),
    custom: () => ({ start: custom.start, end: custom.end }),
  }[preset]();
  if (!period.start || !period.end || period.start > period.end || period.start > today) return null;
  return { start: period.start, end: period.end > today ? today : period.end };
}

/** Semanas começam na segunda-feira, como no resumo semanal. */
function weekOf(key) {
  const [year, month, day] = key.split('-').map(Number);
  return Math.floor((Date.UTC(year, month - 1, day) / 86_400_000 + 3) / 7);
}

function textKey(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\d]+/gu)?.join(' ') ?? '';
}

/** Título em "Concluída: Título · Pessoa relacionada: …", que continua igual quando o status da tarefa muda. */
function taskTitle(text) {
  return textKey(text.replace(/^[^:]+: /u, '').split(' · ')[0]);
}

function bytes(value) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

/** Um item de cada grupo por vez, até acabarem todos. */
function interleave(groups) {
  const mixed = [];
  for (let index = 0; groups.some((group) => index < group.length); index += 1) {
    for (const group of groups) if (index < group.length) mixed.push(group[index]);
  }
  return mixed;
}

/** O registro, como vai à IA. */
function payload({ id, eventDate, section, text }) {
  const characters = [...text];
  return { id, date: eventDate, section, text: characters.length > TEXT_LIMIT ? characters.slice(0, TEXT_LIMIT - 1).join('') + '…' : text };
}

/**
 * Escolhe os registros do período: decisões, entregas, anotações e pendências, sem repetição e distribuídos pelas
 * semanas até o limite do pedido. Os registros citados nos resumos semanais salvos vêm primeiro em cada semana.
 * `omitted` conta os registros que ficaram fora pelo limite; repetições não contam.
 */
export function selectRecords(catalog, reports, { start, end }) {
  const cited = reports.filter(({ kind, periodStart, periodEnd }) => kind === 'week' && periodStart <= end && periodEnd >= start)
    .flatMap(({ data }) => data.items.flatMap(({ sources }) => sources));
  const citedNotes = cited.filter(({ quote }) => quote);
  const citedTitles = new Set(cited.map(({ text }) => taskTitle(text)));
  const highlighted = (record) => record.taskId ? citedTitles.has(taskTitle(record.text))
    : citedNotes.some(({ date, quote }) => date === record.date && record.quote.includes(quote));

  const seen = new Set();
  // Uma decisão do fechamento costuma repetir a anotação de onde saiu: a anotação é que fica de fora.
  const unique = (records) => records.filter((record) => {
    const key = textKey(record.text);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    if (record.section === 'Decisões') seen.add(textKey(record.quote));
    return true;
  });
  const inPeriod = catalog.filter(({ eventDate }) => eventDate >= start && eventDate <= end);
  const kinds = [['Decisões'], ['Entregas'], ['Acontecimentos'], ['Próximos passos', 'Bloqueios']]
    .map((sections) => unique(inPeriod.filter(({ section }) => sections.includes(section))));
  const records = kinds.flat();

  const weeks = [...new Set(records.map(({ eventDate }) => weekOf(eventDate)))].sort((a, b) => a - b);
  const queue = interleave(weeks.map((week) => {
    const groups = kinds.map((kind) => kind.filter(({ eventDate }) => weekOf(eventDate) === week));
    return [true, false].flatMap((first) => interleave(groups.map((group) => group.filter((record) => highlighted(record) === first))));
  }));
  const selected = [];
  let size = 0;
  for (const record of queue) {
    const cost = bytes(payload(record)) + 1;
    if (size + cost > RECORDS_BYTES) break;
    size += cost;
    selected.push(record);
  }
  selected.sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  return { records: selected, omitted: records.length - selected.length };
}

export function reviewContext({ start, end }, records) {
  return { start, end, records: records.map(payload) };
}

function numbers(text) {
  return (text.match(/\d+(?:[.,]\d+)*/gu) ?? []).map((value) => value.replace(/^0+(?=\d)/u, ''));
}

/**
 * Itens da resposta que podem ser mostrados, na ordem das seções e com até cinco por seção. Descarta fontes que não
 * foram enviadas, itens sem fonte e itens com um número que não está nos registros citados.
 */
export function reviewItems(result, records) {
  const sent = new Map(records.map((record) => [record.id, payload(record)]));
  const items = result.items.map((item) => ({
    section: item.section, text: item.text.replace(/\s+/gu, ' ').trim(), sources: [...new Set(item.sources)].filter((id) => sent.has(id)),
  })).filter(({ text, sources }) => {
    if (!text || !sources.length) return false;
    const known = new Set(sources.flatMap((id) => numbers(sent.get(id).date.replaceAll('-', ' ') + ' ' + sent.get(id).text)));
    return numbers(text).every((value) => known.has(value));
  });
  return reviewSections.flatMap((section) => items.filter((item) => item.section === section).slice(0, SECTION_LIMIT));
}

export function reviewMarkdown(items) {
  return reviewSections.map((section) => {
    const lines = items.filter((item) => item.section === section).map(({ text }) => '- ' + text);
    return lines.length ? '## ' + section + '\n' + lines.join('\n') : '';
  }).filter(Boolean).join('\n\n');
}

function joinBlocks(lines) {
  return lines.join('\n').replace(/\n{3,}/gu, '\n\n').trim();
}

/** Tira o item do texto e preserva o resto como o usuário deixou. `null` quando a linha do item foi editada. */
export function withoutItem(markdown, { text }) {
  const lines = markdown.split('\n');
  const index = lines.indexOf('- ' + text);
  if (index === -1) return null;
  lines.splice(index, 1);
  const heading = lines.slice(0, index).findLastIndex((line) => line.trim());
  const next = lines.slice(index).find((line) => line.trim());
  if (lines[heading]?.startsWith('## ') && (!next || next.startsWith('## '))) lines.splice(heading, 1);
  return joinBlocks(lines);
}

/** Põe o item no fim da sua seção, que é criada na ordem da revisão quando falta. */
export function withItem(markdown, { section, text }) {
  const lines = markdown.split('\n');
  const heading = lines.indexOf('## ' + section);
  if (heading !== -1) {
    const next = lines.findIndex((line, index) => index > heading && line.startsWith('## '));
    const last = lines.slice(0, next === -1 ? undefined : next).findLastIndex((line) => line.trim());
    lines.splice(last + 1, 0, '- ' + text);
    return joinBlocks(lines);
  }
  const later = reviewSections.slice(reviewSections.indexOf(section) + 1).map((name) => '## ' + name);
  const next = lines.findIndex((line) => later.includes(line));
  lines.splice(next === -1 ? lines.length : next, 0, '', '## ' + section, '- ' + text, '');
  return joinBlocks(lines);
}
