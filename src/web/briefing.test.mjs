import test from 'node:test';
import assert from 'node:assert/strict';
import { hasTask, oppositeDecision, reviewsFor } from '../../briefing.js';

test('a fila respeita datas, não cobra esperas sem prazo e atravessa o fim da semana', () => {
  const sunday = '2026-12-13';
  const monday = '2026-12-14';
  const tuesday = '2026-12-15';
  const tasks = [
    { status: 'open' }, { status: 'waiting' }, { status: 'blocked' },
    { status: 'waiting', reviewOn: monday }, { status: 'blocked', reviewOn: tuesday },
    { status: 'done', reviewOn: sunday }, { status: 'moved', reviewOn: sunday },
    { status: 'open', reviewOn: sunday },
  ];
  const days = { [sunday]: { tasks }, [tuesday]: { tasks: [{ status: 'open' }] } };
  const due = (date) => reviewsFor(days, date).map(({ task }) => tasks.indexOf(task));
  assert.deepEqual(due(sunday), [7]);
  assert.deepEqual(due(monday), [7, 3, 0]);
  assert.deepEqual(due(tuesday), [7, 3, 4, 0]);
});

test('não repete pendências e permite recorrência de tarefas concluídas em outro dia', () => {
  const days = { '2026-12-13': { tasks: [
    { title: 'Revisar o plano', status: 'waiting' }, { title: 'Publicar', status: 'done' },
    { title: 'Ler', status: 'moved' },
  ] } };
  assert.ok(hasTask(days, '2026-12-14', '  revisar   O plano!'));
  assert.ok(hasTask(days, '2026-12-13', 'Publicar'));
  assert.ok(!hasTask(days, '2026-12-14', 'Publicar'));
  assert.ok(!hasTask(days, '2026-12-13', 'Ler'));
});

test('avisa somente sobre negação explícita da última decisão correspondente', () => {
  const days = { '2026-12-11': { closing: [{ kind: 'decision', text: 'Decidimos migrar.' }] } };
  assert.equal(oppositeDecision(days, '2026-12-14', 'Decidimos não migrar.').key, '2026-12-11');
  assert.equal(oppositeDecision(days, '2026-12-14', 'Decidimos não migrar hoje.'), undefined);
  days['2026-12-12'] = { closing: [{ kind: 'decision', text: 'Decidimos não migrar.' }] };
  assert.equal(oppositeDecision(days, '2026-12-14', 'Decidimos não migrar.'), undefined);
});
