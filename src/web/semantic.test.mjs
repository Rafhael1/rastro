import assert from 'node:assert/strict';
import test from 'node:test';
import { excerptsOf, hashExcerpt, nearest, normalizeExcerpt, similarity, unit } from '../../semantic.js';

const days = {
  '2026-11-03': {
    notes: 'Começamos a migração do banco para o novo cluster.\n\nok',
    tasks: [{ title: 'Validar a migração', blockerReason: 'Falta acesso ao cluster' }],
    closing: [{ kind: 'decision', text: 'Decidimos migrar em duas etapas', context: 'reduz o risco' }, { kind: 'task', text: 'Ignorada' }],
  },
  '2026-11-01': { notes: 'Reunião de planejamento. Reunião de planejamento.', tasks: [] },
};

test('corta anotações, decisões e tarefas em trechos por data, sem repetir no mesmo dia', () => {
  assert.deepEqual(excerptsOf(days), [
    { date: '2026-11-01', kind: 'note', text: 'Reunião de planejamento.' },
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
