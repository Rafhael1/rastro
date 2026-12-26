import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reviewContext, reviewItems, reviewMarkdown, reviewPeriod, reviewSections, selectRecords, withItem, withoutItem } from '../../period-review.js';

let count = 0;
const record = (eventDate, section, text, changes = {}) => ({ id: 'R' + (count += 1), date: eventDate, eventDate, section, text, quote: '', taskId: '', ...changes });
const note = (date, text) => record(date, 'Acontecimentos', text, { quote: text });
const done = (date, title) => record(date, 'Entregas', 'Concluída: ' + title, { taskId: 't' + count });
const newestFirst = (records) => records.sort((a, b) => b.eventDate.localeCompare(a.eventDate));
const quarter = { start: '2026-07-01', end: '2026-09-30' };
const contextBytes = (records) => new TextEncoder().encode(JSON.stringify(reviewContext(quarter, records))).length;

test('os períodos prontos atravessam o ano, respeitam anos bissextos e terminam hoje', () => {
  const period = (preset, today) => Object.values(reviewPeriod(preset, today)).join(' ');
  assert.equal(period('this-month', '2026-12-26'), '2026-12-01 2026-12-26');
  assert.equal(period('this-month', '2026-12-31'), '2026-12-01 2026-12-31');
  assert.equal(period('previous-month', '2026-01-15'), '2025-12-01 2025-12-31');
  assert.equal(period('previous-month', '2028-03-31'), '2028-02-01 2028-02-29');
  assert.equal(period('previous-month', '2026-03-31'), '2026-02-01 2026-02-28');
  assert.equal(period('this-quarter', '2026-05-10'), '2026-04-01 2026-05-10');
  assert.equal(period('this-quarter', '2026-10-01'), '2026-10-01 2026-10-01');
  assert.equal(period('previous-quarter', '2026-02-10'), '2025-10-01 2025-12-31');
  assert.equal(period('previous-quarter', '2026-12-26'), '2026-07-01 2026-09-30');
});

test('as datas personalizadas terminam hoje e precisam formar um período', () => {
  const custom = (start, end) => reviewPeriod('custom', '2026-12-26', { start, end });
  assert.deepEqual(custom('2026-11-10', '2027-01-10'), { start: '2026-11-10', end: '2026-12-26' });
  assert.deepEqual(custom('2026-11-10', '2026-11-10'), { start: '2026-11-10', end: '2026-11-10' });
  assert.equal(custom('2026-11-10', '2026-11-09'), null);
  assert.equal(custom('2026-12-27', '2026-12-30'), null);
  assert.equal(custom('', '2026-12-10'), null);
});

test('um período sem registros não seleciona nada', () => {
  const catalog = [note('2026-06-30', 'Fora do período.'), note('2026-10-01', 'Também fora.')];
  assert.deepEqual(selectRecords(catalog, [], quarter), { records: [], omitted: 0 });
});

test('junta repetições e deixa a decisão no lugar da anotação de onde ela saiu', () => {
  const decision = record('2026-07-02', 'Decisões', 'Decidimos usar o Postgres. · Por quê: custo menor', { quote: 'Decidimos usar o Postgres.' });
  const { records, omitted } = selectRecords(newestFirst([
    note('2026-07-02', 'Decidimos usar o Postgres.'), decision,
    note('2026-07-02', 'Reunião de equipe'), note('2026-07-09', 'reuniao de equipe.'),
    record('2026-07-03', 'Reprogramações', 'Revisar plano · Reprogramada para 2026-07-04', { taskId: 'x' }),
  ]), [], quarter);
  assert.deepEqual(records.map(({ eventDate, section }) => [eventDate, section]), [['2026-07-02', 'Decisões'], ['2026-07-09', 'Acontecimentos']]);
  assert.equal(omitted, 0);
});

test('um trimestre cheio cobre todas as semanas dentro do limite e conta o que ficou fora', () => {
  const catalog = [];
  const dates = Array.from({ length: 92 }, (_, index) => new Date(Date.UTC(2026, 6, 1 + index)).toISOString().slice(0, 10));
  for (const date of dates) {
    for (let index = 0; index < 12; index += 1) catalog.push(note(date, `Anotação ${index} de ${date}: ` + 'revisão da migração "não" concluída\t'.repeat(12)));
    for (let index = 0; index < 5; index += 1) catalog.push(done(date, `Entrega ${index} de ${date}`));
  }
  catalog.push(record('2026-08-12', 'Decisões', 'Decisão longa: ' + 'ação '.repeat(20_000), { quote: 'Decisão longa' }));
  const weekly = note('2026-08-14', 'Cliente aprovou o piloto.');
  const task = done('2026-08-13', 'Publicar o piloto');
  const reports = [{ kind: 'week', periodStart: '2026-08-10', periodEnd: '2026-08-16', data: { items: [{ text: 'Piloto', sources: [
    { date: weekly.date, text: weekly.text, quote: weekly.quote },
    { date: '2026-08-01', text: 'Em aberto: Publicar o piloto', quote: '' },
  ] }] } }];
  catalog.push(weekly, task);
  const { records, omitted } = selectRecords(newestFirst(catalog), reports, quarter);

  assert.ok(contextBytes(records) > 35_000 && contextBytes(records) < 45_000, String(contextBytes(records)));
  assert.equal(records.length + omitted, catalog.length);
  assert.ok(records.includes(weekly) && records.includes(task));
  const perWeek = Object.values(Object.groupBy(records, ({ eventDate }) => Math.floor((Date.parse(eventDate) / 86_400_000 + 3) / 7))).map((week) => week.length);
  assert.equal(perWeek.length, 14);
  assert.ok(Math.max(...perWeek) - Math.min(...perWeek) <= 1, perWeek.join());
  assert.deepEqual(records.map(({ eventDate }) => eventDate), records.map(({ eventDate }) => eventDate).sort());
});

test('a resposta só mantém itens com fonte enviada, sem números novos e até cinco por seção', () => {
  const records = [note('2026-07-03', 'O tempo de carga caiu 30% no piloto.'), done('2026-07-08', 'Publicar o piloto')];
  const [measured, delivered] = records.map(({ id }) => id);
  const item = (section, text, ...sources) => ({ section, text, sources });
  const items = reviewItems({ items: [
    item('Próximos passos', 'Sem fonte'),
    item('Impacto', 'O tempo de carga caiu 30% em 3 de julho.', measured, 'R999', measured),
    item('Impacto', 'O tempo de carga caiu 45%.', measured),
    item('Impacto', 'A receita subiu.', 'R999'),
    item('Entregas', '  ', delivered),
    ...Array.from({ length: 7 }, (_, index) => item('Entregas', 'Piloto publicado' + '!'.repeat(index), delivered)),
  ] }, records);
  assert.deepEqual(items.map(({ section }) => section), [...Array(5).fill('Entregas'), 'Impacto']);
  assert.deepEqual(items.at(-1), item('Impacto', 'O tempo de carga caiu 30% em 3 de julho.', measured));
  assert.deepEqual(reviewItems({ items: [] }, records), []);
});

test('o modo review oferece as mesmas seções da interface', () => {
  const { review } = JSON.parse(readFileSync(new URL('../../src-tauri/src/intelligence-modes.json', import.meta.url), 'utf8'));
  assert.deepEqual(review.format.properties.items.items.properties.section.enum, reviewSections);
});

test('marcar e desmarcar um item preserva o texto editado', () => {
  const items = [['Entregas', 'Piloto publicado'], ['Entregas', 'Guia escrito'], ['Decisões', 'Usar o Postgres'], ['Próximos passos', 'Medir o uso']]
    .map(([section, text]) => ({ section, text }));
  const text = reviewMarkdown(items);
  assert.equal(text, '## Entregas\n- Piloto publicado\n- Guia escrito\n\n## Decisões\n- Usar o Postgres\n\n## Próximos passos\n- Medir o uso');
  const edited = text.replace('Guia escrito', 'Guia escrito e revisado') + '\n\nObrigado!';
  const removed = withoutItem(edited, items[2]);
  assert.equal(removed, '## Entregas\n- Piloto publicado\n- Guia escrito e revisado\n\n## Próximos passos\n- Medir o uso\n\nObrigado!');
  assert.equal(withItem(removed, items[2]), edited);
  assert.equal(withoutItem(edited, items[1]), null);
  assert.equal(withItem(withoutItem(text, items[1]), items[1]), text);
  const empty = items.reduce(withoutItem, text);
  assert.equal(empty, '');
  assert.equal(items.toReversed().reduce(withItem, empty).split('\n').filter((line) => line.startsWith('## ')).join(), '## Entregas,## Decisões,## Próximos passos');
});
