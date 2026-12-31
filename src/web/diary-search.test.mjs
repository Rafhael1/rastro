import test from 'node:test';
import assert from 'node:assert/strict';
import { titleKey } from '../../briefing.js';
import { matchesWords, matchExcerpt, matchRanges, relevance, searchWords, terms } from '../../diary-search.js';

const found = (text, query) => matchesWords(text, searchWords(query));
const marked = (text, query) => matchRanges(text, searchWords(query)).map(([start, end]) => text.slice(start, end));

test('ignora acentos, caixa e pontuação final', () => {
  assert.ok(found('A validação depende da lista.', 'validacao'));
  assert.ok(found('a validacao ficou pronta', 'VALIDAÇÃO.'));
  assert.ok(found('A validac\u0327a\u0303o decomposta', 'validação'));
});

test('exige todas as palavras, em qualquer ordem e por partes', () => {
  assert.ok(found('A validação depende da lista que a Ana vai enviar.', 'lista Ana'));
  assert.ok(found('A validação depende da lista que a Ana vai enviar.', 'ana valid'));
  assert.ok(!found('A lista chegou.', 'lista Ana'));
  assert.deepEqual(searchWords('  ?  '), []);
});

test('marca os trechos no texto original', () => {
  assert.deepEqual(marked('🚀 Validação e VALIDACAO', 'validacao'), ['Validação', 'VALIDACAO']);
  assert.deepEqual(marked('a validac\u0327a\u0303o final', 'validacao'), ['validac\u0327a\u0303o']);
  assert.deepEqual(marked('onboarding', 'onboard boarding'), ['onboarding']);
  assert.deepEqual(marked('<b>&amp;</b>', 'amp'), ['amp']);
});

test('recorta em torno da correspondência distante', () => {
  const text = 'x '.repeat(100) + 'reunião com a Ana';
  assert.match(matchExcerpt(text, ['reuniao'], 110), /^….*reunião com a Ana$/u);
  assert.equal(matchExcerpt('início curto', ['inicio'], 110), 'início curto');
});

test('a comparação de tarefas repetidas continua a diferenciar acentos', () => {
  assert.notEqual(titleKey('Validação'), titleKey('Validacao'));
});

test('relevance considera completionNote apenas quando a tarefa está concluída', () => {
  const words = terms('portal homologacao');
  assert.equal(
    relevance({ title: 'Publicar guia', status: 'done', completionNote: 'Publicado no portal após homologação' }, words),
    2,
  );
  assert.equal(
    relevance({ title: 'Publicar guia', status: 'open', completionNote: 'Publicado no portal após homologação' }, words),
    0,
  );
});
