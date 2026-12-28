import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareRewrite, restoreBlocks, REWRITE_LIMIT, rewriteChanges, rewriteProblem } from './reescrita.js';

const block = '```rastro\ntarefas\npessoa: Marina\n```';
const note = `---\ntags: [cliente]\n---\n\nPrimeiro texto.\n\n${block}\n\nSegundo texto.\n`;

test('sem seleção, envia a nota sem as propriedades e com os blocos como marcadores', () => {
  const request = prepareRewrite(note, 5, 5);
  assert.equal(request.sent, 'Primeiro texto.\n\n⟦BLOCO-1⟧\n\nSegundo texto.');
  assert.deepEqual(request.blocks, [block]);
  assert.equal(note.slice(request.start, request.end), request.source);
  assert.equal(note.slice(0, request.start), '---\ntags: [cliente]\n---\n\n');
  assert.equal(note.slice(request.end), '\n');
});

test('com seleção, envia só o trecho e completa um bloco selecionado pela metade', () => {
  const at = note.indexOf('Segundo');
  assert.equal(prepareRewrite(note, at, at + 'Segundo texto.'.length).sent, 'Segundo texto.');
  assert.equal(prepareRewrite(note, note.indexOf('pessoa'), note.length).source, `${block}\n\nSegundo texto.`);
  assert.equal(prepareRewrite(note, 0, note.indexOf('pessoa')).source, `Primeiro texto.\n\n${block}`);
});

test('mantém o recuo da primeira linha e trata um bloco sem fim como código até o fim', () => {
  assert.equal(prepareRewrite('- a\n  - b\n', 4, 10).source, '  - b');
  assert.equal(prepareRewrite('Texto\n```js\nabc', 0, 0).sent, 'Texto\n⟦BLOCO-1⟧');
});

test('recusa trechos sem texto ou longos demais', () => {
  assert.match(rewriteProblem(prepareRewrite('---\na: b\n---\n', 0, 0)), /não tem texto/);
  assert.match(rewriteProblem(prepareRewrite(block, 0, 0)), /não tem texto/);
  assert.match(rewriteProblem(prepareRewrite(note, 2, 8)), /A seleção não tem texto/);
  assert.match(rewriteProblem(prepareRewrite('a'.repeat(REWRITE_LIMIT + 1), 0, 0)), /12\.000/);
  assert.equal(rewriteProblem(prepareRewrite('a'.repeat(REWRITE_LIMIT), 0, 0)), null);
});

test('repõe os blocos literalmente', () => {
  const code = '```sh\necho "$1 $& $$"\n```';
  assert.equal(restoreBlocks('\nNovo.\n\n ⟦BLOCO-2⟧\n⟦BLOCO-1⟧\n', [block, code]), `Novo.\n\n${code}\n${block}`);
});

test('recusa a proposta que perde, repete, inventa ou desloca um bloco', () => {
  for (const answer of ['Texto', '⟦BLOCO-1⟧\n⟦BLOCO-1⟧', '⟦BLOCO-1⟧\n⟦BLOCO-2⟧', 'Veja ⟦BLOCO-1⟧', '⟦BLOCO-1⟧\n```\nx\n```']) {
    assert.throws(() => restoreBlocks(answer, [block]), /alterou um bloco/);
  }
  assert.throws(() => restoreBlocks(' \n', []), /vazio/);
});

test('lista o que mudou em ligações, imagens, etiquetas e tarefas', () => {
  const before = 'Falei com [[Marina|a Marina]] #cliente ![[foto.png]] https://a.com/x.\n- [ ] Enviar\n- [x] Ler';
  assert.deepEqual(rewriteChanges(before, before.replace('Falei', 'Conversei')), []);
  assert.deepEqual(rewriteChanges(before, 'Falei com [[Bruno]] #cliente\n- [x] Enviar\n- [x] Ler'), [
    'Ligações que saem: Marina, https://a.com/x',
    'Ligações que entram: Bruno',
    'Imagens que saem: foto.png',
    'Tarefas em aberto: de 1 para 0',
    'Tarefas concluídas: de 1 para 2',
  ]);
});
