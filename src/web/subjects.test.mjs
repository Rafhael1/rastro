import assert from 'node:assert/strict';
import test from 'node:test';
import { canonical, mergeSubjects, sameSubjects } from '../../subjects.js';

const id = (char) => char.repeat(32);
const source = { date: '2026-11-25', quote: 'Começamos a migração' };
const entry = (char, on, text = 'Migração começou.') => ({ id: id(char), on, text, sources: [source] });
const subject = (char, changes = {}) => ({
  id: id(char), name: 'Migração do banco', aliases: [], status: 'active',
  createdOn: '2026-11-25', updatedOn: '2026-11-25', timeline: [entry('e', '2026-11-25')], ...changes,
});

test('a side that changed a field wins, and the remote wins when both changed', () => {
  const base = [subject('a')];
  const local = [subject('a', { name: 'Banco 16', updatedOn: '2026-12-01' })];
  const remote = [subject('a', { status: 'archived', updatedOn: '2026-11-30' })];
  const [merged] = mergeSubjects(base, local, remote);
  assert.equal(merged.name, 'Banco 16');
  assert.equal(merged.status, 'archived');
  assert.equal(merged.updatedOn, '2026-12-01');

  const [conflict] = mergeSubjects(base, [subject('a', { name: 'Local' })], [subject('a', { name: 'Remoto' })]);
  assert.equal(conflict.name, 'Remoto');
});

test('timelines are joined by entry id in date order', () => {
  const base = [subject('a')];
  const local = [subject('a', { timeline: [entry('e', '2026-11-25'), entry('f', '2026-12-10')] })];
  const remote = [subject('a', { timeline: [entry('e', '2026-11-25'), entry('1', '2026-12-02')] })];
  const [merged] = mergeSubjects(base, local, remote);
  assert.deepEqual(merged.timeline.map(({ on }) => on), ['2026-11-25', '2026-12-02', '2026-12-10']);
});

test('a deletion holds unless the other side edited the record', () => {
  const base = [subject('a'), subject('b')];
  // Local excluiu "a" e a entrada de "b"; o remoto não mexeu em "a" e editou a entrada de "b".
  const local = [subject('b', { timeline: [] })];
  const remote = [subject('a'), subject('b', { timeline: [entry('e', '2026-11-25', 'Texto revisto.')] })];
  const merged = mergeSubjects(base, local, remote);
  assert.deepEqual(merged.map(({ id }) => id), [id('b')]);
  assert.equal(merged[0].timeline[0].text, 'Texto revisto.');

  const edited = mergeSubjects(base, [subject('b')], [subject('a', { name: 'Editado' }), subject('b')]);
  assert.deepEqual(edited.map(({ name }) => name), ['Editado', 'Migração do banco']);
});

test('without a base both sides are kept', () => {
  const merged = mergeSubjects(null, [subject('a')], [subject('b'), subject('a', { timeline: [entry('f', '2026-12-01')] })]);
  assert.deepEqual(merged.map(({ id }) => id), [id('a'), id('b')]);
  assert.equal(merged[0].timeline.length, 2);
});

test('comparison ignores key order and list order', () => {
  const reordered = { timeline: [], updatedOn: '2026-11-25', createdOn: '2026-11-25', status: 'active', aliases: [], name: 'Migração do banco', id: id('a') };
  assert.equal(canonical(reordered), canonical(subject('a', { timeline: [] })));
  assert.ok(sameSubjects([subject('b'), subject('a')], [subject('a'), subject('b')]));
});

test('remember proposals are checked against the excerpts and subjects that were sent', async () => {
  const { proposeFrom } = await import('../../subjects.js');
  const excerpts = [{ text: 'O Postgres travou no deploy.' }, { text: 'Entrevistei dois candidatos.' }];
  const known = [subject('a', { aliases: ['Postgres 16'] }), subject('b', { name: 'Contratação' })];
  const candidates = [known[0]];
  const item = (changes) => ({ subject: '', name: '', entry: 'Avanço.', sources: ['E1'], summary: '', ...changes });
  const { valid, discarded } = proposeFrom([
    item({ subject: 'S1' }),
    item({ subject: 'S1', entry: 'Repetido' }),       // mesmo assunto duas vezes
    item({ subject: 'S2' }),                          // não foi enviado
    item({ name: 'Vaga de frontend', sources: ['E2', 'E2'] }),
    item({ name: 'contratação', sources: ['E2'] }),   // nome de um assunto conhecido
    item({ name: 'Algo', sources: ['E9'] }),          // trecho inexistente
    item({ name: '  ', sources: ['E1'] }),
    item({ subject: '', name: 'Sem registro', entry: ' ' }),
  ], excerpts, candidates, known);
  assert.equal(discarded, 5);
  assert.deepEqual(valid.map(({ subject, name }) => subject?.name ?? name), ['Migração do banco', 'Vaga de frontend', 'Contratação']);
  assert.deepEqual(valid[1].excerpts, [excerpts[1]]);
});

test('joining keeps both timelines, adds the old name as an alias and the newest summary', async () => {
  const { joinSubjects } = await import('../../subjects.js');
  const into = subject('a', { aliases: ['Banco'], summary: { text: 'Antigo', asOf: '2026-11-25', sources: [source] } });
  const from = subject('b', { name: 'Postgres 16', aliases: ['banco'], createdOn: '2026-11-01', timeline: [entry('f', '2026-11-30')], summary: { text: 'Novo', asOf: '2026-12-01', sources: [source] } });
  const joined = joinSubjects(into, from, '2026-12-20');
  assert.deepEqual(joined.aliases, ['Banco', 'Postgres 16']);
  assert.equal(joined.summary.text, 'Novo');
  assert.equal(joined.createdOn, '2026-11-01');
  assert.equal(joined.updatedOn, '2026-12-20');
  assert.deepEqual(joined.timeline.map(({ on }) => on), ['2026-11-25', '2026-11-30']);
});

test('an entry keeps its origin while a cited excerpt is still in the day', async () => {
  const { hasOrigin } = await import('../../subjects.js');
  const days = { '2026-11-25': { notes: 'Começamos a migração do banco.', tasks: [] } };
  const cited = { sources: [{ date: '2026-11-25', quote: 'Começamos a migração do banco.' }] };
  assert.ok(hasOrigin(cited, days));
  assert.ok(!hasOrigin(cited, { '2026-11-25': { notes: 'Outro texto.', tasks: [] } }));
});
