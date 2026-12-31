import assert from 'node:assert/strict';
import test from 'node:test';
import { excerptsOf, hashExcerpt, nearest, normalizeExcerpt, relatedExcerpts, similarity, taskText, unit } from '../../semantic.js';

const days = {
  '2026-11-03': {
    notes: 'Começamos a migração do banco para o novo cluster.\n\nok',
    tasks: [{ title: 'Validar a migração', blockerReason: 'Falta acesso ao cluster' }],
    closing: [{ kind: 'decision', text: 'Decidimos migrar em duas etapas', context: 'reduz o risco' }, { kind: 'task', text: 'Ignorada' }],
  },
  '2026-11-01': { notes: 'Reunião de planejamento. Reunião de planejamento.', tasks: [] },
};

test('corta anotações em parágrafos e inclui decisões e tarefas, sem repetir no mesmo dia', () => {
  assert.deepEqual(excerptsOf({ ...days, '2026-11-02': { notes: 'Mesmo texto aqui.\nMesmo texto aqui.', tasks: [] } }), [
    { date: '2026-11-01', kind: 'note', text: 'Reunião de planejamento. Reunião de planejamento.' },
    { date: '2026-11-02', kind: 'note', text: 'Mesmo texto aqui.' },
    { date: '2026-11-03', kind: 'note', text: 'Começamos a migração do banco para o novo cluster.' },
    { date: '2026-11-03', kind: 'decision', text: 'Decidimos migrar em duas etapas (reduz o risco)' },
    { date: '2026-11-03', kind: 'task', text: 'Validar a migração · Falta acesso ao cluster' },
  ]);
});

test('o hash depende só do texto normalizado', async () => {
  assert.equal(normalizeExcerpt('  O Postgres\n travou  '), 'O Postgres travou');
  assert.equal(await hashExcerpt('O Postgres travou'), await hashExcerpt(normalizeExcerpt(' O Postgres  travou')));
  assert.notEqual(await hashExcerpt('O Postgres travou'), await hashExcerpt('O Postgres voltou'));
});

test('vetores normalizados comparam pelo produto escalar', () => {
  const a = unit([3, 4]);
  assert.ok(Math.abs(similarity(a, a) - 1) < 1e-6);
  assert.ok(Math.abs(similarity(a, unit([-3, -4])) + 1) < 1e-6);
  assert.throws(() => unit([0, 0]));
  assert.throws(() => similarity(a, unit([1, 2, 3])));
});

test('ordena pela consulta mais próxima, aplica o limiar e desempata pelo mais recente', () => {
  const candidates = [
    { date: '2026-10-01', text: 'antigo', vector: unit([1, 0]) },
    { date: '2026-11-01', text: 'recente', vector: unit([1, 0]) },
    { date: '2026-11-02', text: 'parecido', vector: unit([1, 1]) },
    { date: '2026-11-03', text: 'distante', vector: unit([0, 1]) },
  ];
  const result = nearest([unit([1, 0]), unit([-1, 0])], candidates, { limit: 3, threshold: 0.5 });
  assert.deepEqual(result.map(({ text }) => text), ['recente', 'antigo', 'parecido']);
});

test('o histórico relacionado usa qualquer data anterior, sem a janela de dias e sem repetir as consultas', () => {
  const query = { date: '2026-12-14', hash: 'hoje', text: 'O Postgres travou.', vector: unit([1, 0]) };
  const candidates = [
    { date: '2026-09-01', hash: 'antigo', text: 'Começamos a migração do banco.', vector: unit([0.9, 0.1]) },
    { date: '2026-12-13', hash: 'ontem', text: 'Almoço com o time.', vector: unit([0, 1]) },
    { date: '2026-12-10', hash: 'hoje', text: 'O Postgres travou.', vector: unit([1, 0]) },
    { date: '2026-12-15', hash: 'depois', text: 'O banco voltou.', vector: unit([1, 0]) },
  ];
  assert.deepEqual(relatedExcerpts([query], candidates, { date: '2026-12-14', limit: 8, threshold: 0.5, length: 12 }), [
    { date: '2026-09-01', text: 'Começamos a ' },
  ]);
  assert.deepEqual(relatedExcerpts([query], candidates, { date: '2026-12-14', limit: 8, threshold: 1.01, length: 400 }), []);
});

test('taskText usa completionNote em tarefas concluídas e preserva blockerReason em bloqueadas ou sem status', () => {
  assert.equal(
    taskText({ title: 'Validar cluster', status: 'done', completionNote: 'Aprovado em produção', blockerReason: 'Falta acesso antigo' }),
    'Validar cluster · Aprovado em produção',
  );
  assert.equal(
    taskText({ title: 'Validar cluster', status: 'done', blockerReason: 'Falta acesso antigo' }),
    'Validar cluster',
  );
  assert.equal(
    taskText({ title: 'Validar cluster', status: 'done', completionNote: '   \n\t  ' }),
    'Validar cluster',
  );
  assert.equal(
    taskText({ title: 'Validar cluster', status: 'blocked', blockerReason: 'Falta acesso', completionNote: 'Ignorada' }),
    'Validar cluster · Falta acesso',
  );
  assert.equal(
    taskText({ title: 'Validar cluster', status: 'open', blockerReason: 'Antigo', completionNote: 'Ignorada' }),
    'Validar cluster',
  );
  assert.equal(
    taskText({ title: 'Validar cluster', blockerReason: 'Falta acesso' }),
    'Validar cluster · Falta acesso',
  );
});
