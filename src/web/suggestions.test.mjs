import test from 'node:test';
import assert from 'node:assert/strict';
import { findEvidence, relatedHistory, relevance, terms, usefulSteps, validResolution } from '../../diary-search.js';
import modes from '../../src-tauri/src/intelligence-modes.json' with { type: 'json' };

const date = '2026-12-14';
const task = { title: 'Aguardar parecer para publicar o painel', project: 'Cedro', person: 'Lia', status: 'waiting' };

test('o contrato comporta mais de quatro resoluções, exige a ação liberada e aceita novas tarefas', () => {
  const matches = modes.resolve.format.properties.matches;
  assert.ok(matches.maxItems >= 5);
  assert.ok(matches.items.required.includes('remainingAction'));
  const newTasks = modes.resolve.format.properties.newTasks;
  assert.ok(newTasks.maxItems >= 4);
  assert.deepEqual(newTasks.items.properties.status.enum, ['open', 'waiting', 'blocked']);
  for (const field of ['title', 'status', 'person', 'reason', 'date', 'dateEvidence', 'reminder', 'evidence']) {
    assert.ok(newTasks.items.required.includes(field));
  }
  assert.deepEqual(modes.resolve.format.required, ['matches', 'newTasks']);
});

test('findEvidence recupera o trecho literal mesmo com marcador ou pontuação omitida', () => {
  const notes = '• Preciso enviar o orçamento para o Bruno na sexta.\nAguardando a Carla aprovar o contrato.';
  assert.equal(findEvidence(notes, 'Preciso enviar o orçamento para o Bruno na sexta'), 'Preciso enviar o orçamento para o Bruno na sexta');
  assert.equal(findEvidence(notes, '• Aguardando a Carla aprovar o contrato.'), 'Aguardando a Carla aprovar o contrato.');
  assert.equal(findEvidence(notes, 'Tarefa inventada pela IA'), '');
});

test('o histórico inclui só trechos relacionados, anteriores e dentro da janela', () => {
  const days = {
    '2026-12-06': { notes: 'Lia revisa o painel.' },
    '2026-12-07': { notes: 'Almoço às 12. Lia aguarda o laudo L42.' },
    '2026-12-11': { notes: '', closing: [{ kind: 'decision', text: 'Usar o painel Cedro.' }] },
    [date]: { notes: 'Lia liberou o painel.' },
    '2026-12-15': { notes: 'Lia publicou o painel.' },
  };
  const history = relatedHistory(days, '2026-12-07', date, [task], 'O laudo L42 foi entregue.');
  assert.deepEqual(history.map(({ text }) => text), ['Lia aguarda o laudo L42.', 'Usar o painel Cedro.']);
});

test('projeto e pessoa distinguem tarefas com o mesmo título', () => {
  const words = terms('Lia respondeu sobre o Cedro.');
  assert.ok(relevance(task, words) > relevance({ ...task, project: 'Ipê', person: 'Bia' }, words));
});

test('uma ação liberada não deve virar conclusão, nem um recebimento parcial virar trabalho liberado', () => {
  const evidence = 'Lia aprovou, agora posso publicar o painel.';
  const match = { evidence, status: 'open', remainingAction: 'Publicar o painel' };
  assert.ok(validResolution(task, match, evidence));
  assert.ok(!validResolution(task, match, 'Sem novidades.'));
  assert.ok(!validResolution(task, { ...match, status: 'done', remainingAction: '' }, evidence));
  assert.ok(!validResolution(task, { ...match, remainingAction: 'Enviar o contrato' }, evidence));
  const receipt = { title: 'Receber os quatro arquivos', status: 'waiting' };
  const partial = 'Chegaram dois arquivos.';
  assert.ok(!validResolution(receipt, { ...match, evidence: partial, remainingAction: receipt.title }, partial));
});

test('passos precisam acrescentar informação e citar fontes válidas e atuais', () => {
  const sources = [{ id: 'R1', text: 'Revisar o contrato', taskId: 't' }, { id: 'R2', date: '2026-12-11', text: 'Comparar a cláusula 8.' }];
  const step = { text: 'Comparar a cláusula 8.', reason: 'Critério definido na revisão.', sources: ['R1', 'R2'] };
  const items = [step, step, { ...step, text: 'Revisar contrato.' }, { ...step, text: 'Pedir parecer', sources: ['R2'] },
    { ...step, text: 'Verificar dados', sources: ['R1', 'R9'] }];
  assert.deepEqual(usefulSteps(items, sources, date), [step]);
});
