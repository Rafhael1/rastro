// Validação do backup, com os mesmos casos de src-tauri/src/diary.rs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { INVALID_BACKUP, isEmptyDay, parseBackup } from '../../backup.js';

const id = (letter) => letter.repeat(32);
const backup = () => ({
  format: 'rastro-backup', version: 1, exportedOn: '2026-12-26',
  days: { '2026-12-11': {
    notes: 'Reunião', closing: [{ kind: 'decision', text: 'Adiar', context: 'Falta verba', revisitOn: null }],
    attachments: [{ name: 'a.txt', type: 'text/plain', data: 'T2zDoQ==' }],
    tasks: [{ id: id('a'), title: 'Tarefa', category: '', status: 'waiting', person: 'Ana', completedOn: null, deferrals: 2,
      history: [{ on: '2026-12-11', kind: 'status', from: 'open', to: 'waiting' }] }],
  } },
  reports: [{ id: id('b'), kind: 'draft', periodStart: '2026-12-01', periodEnd: '2026-12-31', createdOn: '2026-12-26',
    data: { audience: 'Revisão', items: [{ text: 'Fluxo', sources: [] }] } }],
  subjects: [{ id: id('c'), name: 'Migração', aliases: [], status: 'active', createdOn: '2026-12-11', updatedOn: '2026-12-11',
    timeline: [{ id: id('d'), on: '2026-12-11', text: 'Começou', sources: [{ date: '2026-12-11', quote: 'Reunião' }] }] }],
});

test('lê o backup completo e o arquivo só com os dias', () => {
  const file = backup();
  assert.deepEqual(parseBackup(JSON.stringify(file)), { days: file.days, reports: file.reports, subjects: file.subjects });
  assert.deepEqual(parseBackup(JSON.stringify(file.days)), { days: file.days, reports: [], subjects: [] });
  assert.deepEqual(parseBackup('{"2026-12-01":{"notes":"","tasks":[]}}').days, { '2026-12-01': { notes: '', tasks: [] } });
});

test('recusa o arquivo inteiro quando algo não confere', () => {
  const day = (file) => file.days['2026-12-11'];
  const changes = [
    (file) => { file.version = 2; },
    (file) => { file.format = 'outro'; },
    (file) => { delete file.reports; },
    (file) => { file.days['2026-02-30'] = day(file); },
    (file) => { day(file).tasks[0].id = 'curto'; },
    (file) => { day(file).tasks[0].status = 'outro'; },
    (file) => { day(file).tasks[0].reviewOn = '11/12/2026'; },
    (file) => { day(file).attachments[0].data = '==='; },
    (file) => { day(file).closing[0].kind = 'outro'; },
    (file) => { file.days['2026-12-12'] = day(file); },
    (file) => { file.reports[0].data.items = []; },
    (file) => { file.reports.push(file.reports[0]); },
    (file) => { file.subjects[0].timeline[0].sources = []; },
    (file) => { file.subjects[0].role = 'Líder'; },
  ];
  for (const change of changes) {
    const file = backup();
    change(file);
    assert.throws(() => parseBackup(JSON.stringify(file)), { message: INVALID_BACKUP }, String(change));
  }
  for (const content of ['', '{', '[]', 'null', '"texto"']) assert.throws(() => parseBackup(content), { message: INVALID_BACKUP });
});

test('um dia só com espaços está vazio', () => {
  assert.ok(isEmptyDay({ notes: ' \n', tasks: [] }));
  assert.ok(!isEmptyDay({ notes: '', tasks: [], closing: [] }));
});

test('aceita e valida completionNote no backup', () => {
  const file = backup();
  file.days['2026-12-11'].tasks[0] = {
    id: id('e'),
    title: 'Publicar guia',
    category: '',
    status: 'done',
    completedOn: '2026-12-11',
    completionNote: 'Publicado no portal\nCom revisão da equipe',
  };
  const parsed = parseBackup(JSON.stringify(file));
  assert.equal(parsed.days['2026-12-11'].tasks[0].completionNote, 'Publicado no portal\nCom revisão da equipe');

  file.days['2026-12-11'].tasks[0].completionNote = null;
  assert.equal(parseBackup(JSON.stringify(file)).days['2026-12-11'].tasks[0].completionNote, null);

  file.days['2026-12-11'].tasks[0].completionNote = 123;
  assert.throws(() => parseBackup(JSON.stringify(file)), { message: INVALID_BACKUP });
});
