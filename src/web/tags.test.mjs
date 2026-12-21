import test from 'node:test';
import assert from 'node:assert/strict';
import { lineProjects, linesOfProject, lineTags, projectForText, projectTag, resolveProject, toggleLineTag } from '../../tags.js';

test('reconhece #projeto sem pegar âncoras, pontuação ou números soltos', () => {
  assert.deepEqual(lineTags('• #cliente-x reunião com #Ação.'), ['cliente-x', 'Ação']);
  assert.deepEqual(lineTags('veja site.com/#topo e item#2'), []);
  assert.deepEqual(lineTags('# título e item #2'), []);
});

test('sub-itens herdam o projeto do item acima, e a linha em branco encerra o bloco', () => {
  const notes = [
    '• #cliente-x kickoff',
    '  • Ana manda a planilha',
    '    • até quinta',
    '• almoço com o time',
    '#rastro',
    '• testar sync',
    '  • no celular',
    '',
    '• solto',
  ].join('\n');
  assert.deepEqual(lineProjects(notes), ['cliente-x', 'cliente-x', 'cliente-x', null, 'rastro', 'rastro', 'rastro', null, null]);
});

test('um item com projeto próprio dentro de um bloco vale só para ele e seus sub-itens', () => {
  const notes = '#trabalho\n• revisar PR\n• #rastro sync\n  • detalhe\n• deploy';
  assert.deepEqual(lineProjects(notes), ['trabalho', 'trabalho', 'rastro', 'rastro', 'trabalho']);
});

test('o trecho citado leva o projeto da linha em que começa', () => {
  const notes = '• #cliente-x kickoff\n  • Ana vai mandar a planilha até quinta';
  assert.equal(projectForText(notes, 'Ana vai mandar a planilha'), 'cliente-x');
  assert.equal(projectForText(notes, 'não existe'), null);
});

test('o #projeto encontra o nome usado nas tarefas', () => {
  assert.equal(projectTag('Novo onboarding'), 'novo-onboarding');
  assert.equal(resolveProject('novo-onboarding', ['Rastro', 'Novo onboarding']), 'Novo onboarding');
  assert.equal(resolveProject('casa', ['Rastro']), 'casa');
});

test('o atalho aplica, troca e remove o projeto da linha', () => {
  assert.equal(toggleLineTag('  • revisar PR', 'rastro'), '  • #rastro revisar PR');
  assert.equal(toggleLineTag('• #casa revisar PR', 'rastro'), '• #rastro revisar PR');
  assert.equal(toggleLineTag('• #rastro revisar PR', 'Rastro'), '• revisar PR');
  assert.equal(toggleLineTag('• ', 'rastro'), '• #rastro ');
});

test('o filtro devolve as linhas do projeto com a posição no texto', () => {
  const notes = '• #casa mercado\n• reunião\n  • #casa pagar luz';
  assert.deepEqual(linesOfProject(notes, 'Casa'), [{ text: '• #casa mercado', start: 0 }, { text: '  • #casa pagar luz', start: 26 }]);
});
