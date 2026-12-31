import test from 'node:test';
import assert from 'node:assert/strict';
import {
  lineProjects, lineScopes, linesOfProject, lineSubjects, lineSubjectTags, lineTags,
  projectForText, projectTag, resolveProject, resolveSubject, scopeForText,
  subjectForText, subjectTag, toggleLineTag,
} from '../../tags.js';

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

test('reconhece ##assunto sem colidir com #projeto, títulos ou texto colado', () => {
  assert.deepEqual(lineSubjectTags('• #cliente-x ##novo-fluxo revisão ##Ação_2'), ['novo-fluxo', 'Ação_2']);
  assert.deepEqual(lineTags('• #cliente-x ##novo-fluxo'), ['cliente-x']);
  assert.deepEqual(lineSubjectTags('## Título\n### Título\n###assunto\nsite.com/##x item##2'), []);
});

test('normaliza e resolve ##assunto para o nome usado nas tarefas', () => {
  assert.equal(subjectTag('##Novo Fluxo'), 'novo-fluxo');
  assert.equal(subjectTag('  Validação  final '), 'validação-final');
  assert.equal(resolveSubject('novo-fluxo', ['Outro', 'Novo fluxo']), 'Novo fluxo');
  assert.equal(resolveSubject('sem-par', ['Outro']), 'sem-par');
});

test('herda ##assunto dentro de #projeto, respeita recuos, trocas de projeto e ignora órfãos', () => {
  const notes = [
    '##orfao',
    '  • filho de orfao',
    '• ##solto sem projeto',
    '#portal ##arquitetura',
    '• revisar contrato',
    '  • detalhar rotas',
    '##testes',
    '• rodar suíte',
    '• #Portal mesmo projeto mantém assunto',
    '• #outro troca projeto encerra assunto',
    '  • ##subitem-novo',
    '  • detalhe do subitem',
    '• volta para #outro sem assunto',
    '',
    '#rastro',
    '  ##sync',
    '  • ajustar fila',
    '• tarefa geral do rastro',
    '• ##avulso item pontual',
    '  • filho pontual',
    '• volta para geral',
  ].join('\n');

  assert.deepEqual(lineScopes(notes), [
    { project: null, subject: null },
    { project: null, subject: null },
    { project: null, subject: null },
    { project: 'portal', subject: 'arquitetura' },
    { project: 'portal', subject: 'arquitetura' },
    { project: 'portal', subject: 'arquitetura' },
    { project: 'portal', subject: 'testes' },
    { project: 'portal', subject: 'testes' },
    { project: 'Portal', subject: 'testes' },
    { project: 'outro', subject: null },
    { project: 'outro', subject: 'subitem-novo' },
    { project: 'outro', subject: 'subitem-novo' },
    { project: 'outro', subject: null },
    { project: null, subject: null },
    { project: 'rastro', subject: null },
    { project: 'rastro', subject: 'sync' },
    { project: 'rastro', subject: 'sync' },
    { project: 'rastro', subject: null },
    { project: 'rastro', subject: 'avulso' },
    { project: 'rastro', subject: 'avulso' },
    { project: 'rastro', subject: null },
  ]);

  assert.deepEqual(lineSubjects(notes), lineScopes(notes).map((s) => s.subject));
  assert.deepEqual(scopeForText(notes, 'ajustar fila'), { project: 'rastro', subject: 'sync' });
  assert.equal(subjectForText(notes, 'filho pontual'), 'avulso');
  assert.deepEqual(scopeForText(notes, 'inexistente'), { project: null, subject: null });
  assert.equal(subjectForText(notes, 'filho de orfao'), null);
});

test('filtra linhas de um projeto opcionalmente por ##assunto preservando os deslocamentos', () => {
  const notes = '#portal\n##api\n• endpoint\n##ui\n• botão';
  assert.deepEqual(linesOfProject(notes, 'Portal', 'API'), [
    { text: '##api', start: 8 },
    { text: '• endpoint', start: 14 },
  ]);
  assert.deepEqual(linesOfProject(notes, 'Portal', '   ').length, 5);
});
