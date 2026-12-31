import assert from 'node:assert/strict';
import test from 'node:test';
import { addConversation, sentItem } from './conversas.js';

const today = '2026-12-23';
const heading = '## 23 de dezembro de 2026';
const blocks = '```rastro\ntarefas\npessoa: Marina\n```\n\n```rastro\ndecisões\ncitam: Marina\n```';
/** O texto com `|` no lugar do cursor. */
const at = ({ text, caret }) => `${text.slice(0, caret)}|${text.slice(caret)}`;

test('uma nota nova recebe os blocos da pessoa e a conversa do dia', () => {
  assert.equal(at(addConversation('', 'Marina', today)), `${blocks}\n\n${heading}\n\n|`);
});

test('a conversa nova entra acima da mais recente, sem repetir os blocos', () => {
  const before = `${blocks}\n\n## 16 de dezembro de 2026\n\nCombinamos o prazo.\n`;
  assert.equal(at(addConversation(before, 'Marina', today)), `${blocks}\n\n${heading}\n\n|\n\n## 16 de dezembro de 2026\n\nCombinamos o prazo.\n`);
});

test('uma nota existente sem conversas mantém o texto e recebe os blocos e a conversa no fim', () => {
  const before = '---\ntags: [time]\n---\n# Marina\n\n## Contato\n\nPrefere e-mail.\n';
  assert.equal(at(addConversation(before, 'Marina', today)), `${before.trimEnd()}\n\n${blocks}\n\n${heading}\n\n|`);
});

test('abrir de novo no mesmo dia não muda a nota e leva o cursor ao fim da conversa', () => {
  const opened = addConversation(`${blocks}\n\n## 16 de dezembro de 2026\n\nPrazo.`, 'Marina', today);
  assert.deepEqual(addConversation(opened.text, 'Marina', today), opened);
  const written = `${opened.text.slice(0, opened.caret)}Falamos do convite.${opened.text.slice(opened.caret)}`;
  const again = addConversation(written, 'Marina', today);
  assert.equal(again.text, written);
  assert.ok(at(again).includes('Falamos do convite.|\n\n## 16 de dezembro de 2026'));
  assert.deepEqual(addConversation(heading, 'Marina', today), { text: heading, caret: heading.length });
});

test('datas dentro de trechos de código não contam como conversas', () => {
  const before = `${blocks}\n\n\`\`\`\n${heading}\n\`\`\`\n\nFim.`;
  assert.equal(at(addConversation(before, 'Marina', today)), `${before}\n\n${heading}\n\n|`);
});

test('o item levado para o diário vira texto com a ligação do dia, no mesmo lugar da lista', () => {
  const text = '- [ ] Enviar a proposta \n  2. [ ] Rever [[Contrato|o contrato]]\n- [ ] Outro';
  const once = sentItem(text, 0, today, '23 dez');
  assert.equal(sentItem(once, 1, today, '23 dez'), '- Enviar a proposta · [[2026-12-23|23 dez]]\n  2. Rever [[Contrato|o contrato]] · [[2026-12-23|23 dez]]\n- [ ] Outro');
  assert.equal(sentItem('- [ ] Enviar\r\nFim', 0, today, '23 dez'), '- Enviar · [[2026-12-23|23 dez]]\r\nFim');
});

test('reconhece cabeçalhos com ligação para o dia e insere conversas novas acima deles', () => {
  const older = `${blocks}\n\n## 16 de dezembro de 2026 · [[2026-12-16|16 dez]]\n\nCombinamos o prazo.\n`;
  assert.equal(at(addConversation(older, 'Marina', today)), `${blocks}\n\n${heading}\n\n|\n\n## 16 de dezembro de 2026 · [[2026-12-16|16 dez]]\n\nCombinamos o prazo.\n`);

  const todayEmpty = `${blocks}\n\n${heading} · [[2026-12-23|23 dez]]\n\n\n## 16 de dezembro de 2026 · [[2026-12-16|16 dez]]\n\nPrazo.`;
  const reopenedEmpty = addConversation(todayEmpty, 'Marina', today);
  assert.equal(reopenedEmpty.text, todayEmpty);
  assert.ok(at(reopenedEmpty).includes(`${heading} · [[2026-12-23|23 dez]]\n\n|\n## 16 de dezembro de 2026`));

  const todayWritten = `${blocks}\n\n${heading} · [[2026-12-23|23 dez]]\n\nAlinhado escopo.\n\n## 16 de dezembro de 2026`;
  const reopenedWritten = addConversation(todayWritten, 'Marina', today);
  assert.equal(reopenedWritten.text, todayWritten);
  assert.ok(at(reopenedWritten).includes('Alinhado escopo.|\n\n## 16 de dezembro de 2026'));
});
