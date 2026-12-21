import assert from 'node:assert/strict';
import test from 'node:test';
import { proposalKey, reviewDue, reviewFrom, reviewRequest, staleSubjects } from '../../memory-review.js';

const id = (char) => char.repeat(32);
const quote = (date) => 'Registro de ' + date;
const days = Object.fromEntries(['2026-10-01', '2026-12-01', '2026-12-10', '2026-12-15'].map((date) => [date, { notes: quote(date), tasks: [] }]));
const entry = (char, on) => ({ id: id(char), on, text: 'Entrada ' + on, sources: [{ date: on, quote: quote(on) }] });
const subject = (char, changes = {}) => ({
  id: id(char), name: 'Assunto ' + char, aliases: [], status: 'active', createdOn: '2026-10-01', updatedOn: '2026-12-15',
  timeline: [entry(char + '1', '2026-12-01'), entry(char + '2', '2026-12-15')], ...changes,
});
const blocked = (char, date, person = 'Jurídico') => ({ id: id(char), title: 'Tarefa ' + char, category: '', status: 'blocked', blockedOn: date, blockerReason: 'Aguardando aprovação', person });

test('stale subjects are active topics without entries since the cutoff; people are never stale', () => {
  const old = subject('a', { timeline: [entry('a1', '2026-10-01')] });
  const person = subject('b', { kind: 'person', timeline: [entry('b1', '2026-10-01')] });
  const archived = subject('c', { status: 'archived', timeline: [entry('c1', '2026-10-01')] });
  assert.deepEqual(staleSubjects([old, person, archived, subject('d')], '2026-11-21'), [old]);
});

test('a review is due a week after the last one, or after the oldest record when there was none', () => {
  assert.equal(reviewDue([], null, '2026-12-14'), false);
  assert.equal(reviewDue([subject('a', { createdOn: '2026-12-15' })], null, '2026-12-14'), false);
  assert.equal(reviewDue([subject('a')], null, '2026-12-14'), true);
  assert.equal(reviewDue([subject('a')], '2026-12-15', '2026-12-14'), false);
  assert.equal(reviewDue([subject('a')], '2026-12-10', '2026-12-14'), true);
});

test('the request sends active records with origin and needs three blocked tasks', () => {
  const withTasks = { ...days, '2026-12-10': { notes: quote('2026-12-10'), tasks: [blocked('1', '2026-12-10'), blocked('2', '2026-12-11'), blocked('3', '2026-09-01')] } };
  const lost = { ...subject('a'), timeline: [...subject('a').timeline, { ...entry('a3', '2026-12-16'), sources: [{ date: '2026-12-16', quote: 'apagado' }] }] };
  const { context, empty } = reviewRequest([lost, subject('b', { status: 'archived' })], withTasks, { today: '2026-12-21', blockersSince: '2026-10-26' });
  assert.equal(empty, false);
  assert.deepEqual(context.subjects.map(({ id: ref, entries }) => [ref, entries.map(({ id: entryRef }) => entryRef)]), [['S1', ['E1', 'E2']]]);
  assert.equal(context.subjects[0].newSinceSummary, true);
  assert.deepEqual(context.tasks, []);

  const three = { ...withTasks, '2026-12-15': { notes: quote('2026-12-15'), tasks: [blocked('4', '2026-12-15')] } };
  assert.deepEqual(reviewRequest([], three, { today: '2026-12-21', blockersSince: '2026-10-26' }).context.tasks.map(({ title }) => title), ['Tarefa 4', 'Tarefa 2', 'Tarefa 1']);
  assert.equal(reviewRequest([], days, { today: '2026-12-21', blockersSince: '2026-10-26' }).empty, true);
});

test('moved copies and blockers already handled are not sent', () => {
  const since = { today: '2026-12-21', blockersSince: '2026-10-26' };
  const moved = (char, date) => ({ ...blocked(char, date), title: 'Tarefa 1', status: 'moved' });
  const one = { '2026-12-10': { notes: '', tasks: [moved('5', '2026-12-10')] }, '2026-12-11': { notes: '', tasks: [moved('6', '2026-12-10')] },
    '2026-12-12': { notes: '', tasks: [{ ...blocked('1', '2026-12-10') }] } };
  assert.equal(reviewRequest([], one, since).empty, true);
  const three = { '2026-12-12': { notes: '', tasks: [blocked('1', '2026-12-12'), blocked('2', '2026-12-12'), blocked('3', '2026-12-12')] } };
  assert.equal(reviewRequest([], three, since).context.tasks.length, 3);
  assert.equal(reviewRequest([], three, { ...since, handled: new Set(['tarefa 1']) }).empty, true);
});

test('the answer is checked against what was sent', () => {
  const ana = subject('a', { kind: 'person' });
  const tasks = ['1', '2', '3', '4'].map((char) => ({ date: '2026-12-10', task: blocked(char, '2026-12-10') }));
  const sent = {
    subjects: [subject('x', { summary: { text: 'Igual.', asOf: '2026-12-01', sources: [] } }), subject('y'), ana],
    entries: [{ subject: null }, { subject: null }],
    tasks,
  };
  sent.entries = [{ subject: sent.subjects[0], entry: entry('x1', '2026-12-01') }, { subject: sent.subjects[1], entry: entry('y1', '2026-12-01') }];
  const { proposals, discarded } = reviewFrom({
    summaries: [
      { subject: 'S1', text: 'Novo estado.', entries: ['E1', 'E1'] },
      { subject: 'S1', text: 'De novo.', entries: ['E1'] },   // segundo resumo do mesmo assunto
      { subject: 'S2', text: 'Cita outro.', entries: ['E1'] }, // entrada de outro assunto
      { subject: 'S2', text: 'igual.', entries: ['E2'] },       // válido: o resumo atual de S2 é vazio
    ],
    merges: [
      { into: 'S1', from: 'S3', reason: 'Tipos diferentes' },
      { into: 'S1', from: 'S2', reason: 'Mesmo trabalho' },
      { into: 'S2', from: 'S9', reason: 'Inexistente' },
    ],
    blockers: [
      { cause: 'Aprovação do jurídico', title: 'Combinar prazo com o jurídico', tasks: ['T1', 'T2', 'T3'] },
      { cause: 'Repetida', title: 'Outra', tasks: ['T3', 'T4', 'T1'] },
      { cause: 'Poucas', title: 'Poucas', tasks: ['T4', 'T4'] },
    ],
  }, sent);
  assert.equal(discarded, 6);
  assert.deepEqual(proposals.map(({ kind }) => kind), ['summary', 'summary', 'merge', 'blocker']);
  assert.deepEqual(proposals[0].sources, [{ date: '2026-12-01', quote: quote('2026-12-01') }]);
  assert.equal(proposals[2].into, sent.subjects[0]);
  assert.equal(proposalKey(proposals[3]), 'blocker|' + [id('1'), id('2'), id('3')].join('|'));
});
