import assert from 'node:assert/strict';
import test from 'node:test';
import { blockCompletions, blockDecisions, blockTasks, noteFilters, parseBlock, renderBlock } from './blocos.js';
import { renderMarkdown } from './markdown.js';

const today = '2026-12-23';
const days = {
  '2026-12-10': {
    notes: '',
    tasks: [
      { id: 'antiga', title: 'Escopo inicial', category: '', project: 'Novo onboarding', status: 'done', completedOn: '2026-12-10' },
      { id: 'movida', title: 'Validar permissões', category: '', project: 'Novo onboarding', status: 'moved', movedTo: today },
      { id: 'recente', title: 'Fechar escopo', category: '', project: 'Novo onboarding', status: 'done', completedOn: '2026-12-16' },
    ],
  },
  '2026-12-22': {
    notes: '#novo-onboarding\n• Decidimos usar dois papéis\n\n• Decidimos adiar a festa',
    tasks: [{ id: 'espera', title: 'Receber a lista', category: 'Validação', project: 'Novo onboarding', person: 'José Prado', status: 'waiting', reviewOn: today }],
    closing: [
      { kind: 'decision', text: 'Decidimos usar dois papéis' },
      { kind: 'decision', text: 'Decidimos adiar a festa', context: 'Pedido do José Prado' },
      { kind: 'task', text: 'Validar permissões' },
    ],
  },
  [today]: {
    notes: '',
    tasks: [
      { id: 'hoje', title: 'Validar <b>permissões</b>', category: '', project: 'novo onboarding', status: 'open' },
      { id: 'solta', title: 'Comprar café', category: '', status: 'open' },
    ],
  },
};
const context = { days, today, shortDate: (key) => key, statusLabels: { open: 'Em aberto', waiting: 'Aguardando', blocked: 'Bloqueada', done: 'Concluída' } };
const ids = (filters) => blockTasks(days, filters, today).map(({ task }) => task.id);

test('lê o tipo e os filtros sem diferenciar acentos, caixa ou espaços', () => {
  assert.deepEqual(parseBlock(['tarefas', 'projeto: Portal: fase 2', ' Pessoa : Ana ']), { kind: 'tasks', filters: { project: 'Portal: fase 2', person: 'Ana' } });
  assert.deepEqual(parseBlock(['Decisoes']), { kind: 'decisions', filters: {} });
});

test('explica qual linha do bloco precisa de correção', () => {
  assert.match(parseBlock(['']).error, /primeira linha/);
  assert.match(parseBlock(['constructor']).error, /“constructor” não é um tipo de bloco/);
  assert.match(parseBlock(['tarefas', 'status: aberta']).error, /“status: aberta” não é um filtro de tarefas\. Use projeto: nome, pessoa: nome ou assunto: nome\.$/);
  assert.match(parseBlock(['tarefas', 'Portal']).error, /“Portal” não é um filtro/);
  assert.match(parseBlock(['tarefas', 'projeto']).error, /“projeto” não é um filtro/);
  assert.match(parseBlock(['decisões', 'projeto: Portal']).error, /Use citam:/);
  assert.match(parseBlock(['tarefas', 'projeto:']).error, /Complete o filtro “projeto”/);
});

test('mostra pendências de qualquer dia, depois as concluídas nos últimos 7 dias, sem as reprogramadas', () => {
  assert.deepEqual(ids({ project: 'Novo onboarding' }), ['hoje', 'espera', 'recente']);
  assert.deepEqual(ids({}), ['hoje', 'solta', 'espera', 'recente']);
});

test('ordena as concluídas pela data de conclusão, não pelo dia de origem', () => {
  const done = (id, completedOn) => ({ id, title: id, category: '', status: 'done', completedOn });
  const entries = blockTasks({
    '2026-12-18': { notes: '', tasks: [done('ontem', '2026-12-22'), done('agora', today)] },
    '2026-12-21': { notes: '', tasks: [done('segunda', '2026-12-21')] },
  }, {}, today);
  assert.deepEqual(entries.map(({ task }) => task.id), ['agora', 'ontem', 'segunda']);
});

test('compara projetos como #projeto e pessoas e assuntos sem acentos', () => {
  assert.deepEqual(ids({ project: 'novo-onboarding' }), ['hoje', 'espera', 'recente']);
  assert.deepEqual(ids({ person: 'jose prado' }), ['espera']);
  assert.deepEqual(ids({ category: 'validacao', project: 'Novo onboarding' }), ['espera']);
  assert.deepEqual(ids({ category: 'validacao', person: 'Ana' }), []);
});

test('encontra decisões pelo texto, pelo motivo e pelo #projeto herdado da anotação', () => {
  const texts = (mention) => blockDecisions(days, { mention }).map(({ decision }) => decision.text);
  assert.deepEqual(texts('Novo onboarding'), ['Decidimos usar dois papéis']);
  assert.deepEqual(texts('jose prado'), ['Decidimos adiar a festa']);
  assert.deepEqual(texts('papel'), []);
  assert.equal(texts(undefined).length, 2);
});

test('o HTML escapa textos do diário e do filtro e informa as tarefas mostradas', () => {
  const { html, tasks } = renderBlock(['tarefas', 'projeto: Novo onboarding'], 0, context);
  assert.deepEqual(tasks, ['hoje', 'espera', 'recente']);
  assert.ok(html.includes('Validar &lt;b&gt;permissões&lt;/b&gt;'));
  assert.ok(html.includes('2 pendentes'));
  assert.ok(html.includes('Aguardando José Prado'));
  const hostile = renderBlock(['tarefas', 'projeto: "><img src=x>'], 0, context).html;
  assert.ok(!hostile.includes('<img'));
  assert.ok(renderBlock(['<i>'], 0, context).html.includes('&lt;i&gt;'));
});

test('só trechos rastro viram blocos, e sem o desenho deles continuam como código', () => {
  const source = '```rastro\ntarefas\n```\n\n```js\ntarefas\n```';
  const seen = [];
  const html = renderMarkdown(source, () => null, { renderBlock: (lines) => { seen.push(lines); return '<section>bloco</section>'; } });
  assert.deepEqual(seen, [['tarefas']]);
  assert.equal(html, '<section>bloco</section><pre tabindex="0"><code>tarefas</code></pre>');
  assert.equal(renderMarkdown(source, () => null).match(/<pre/g).length, 2);
});

test('o botão de cada item aparece só nos que estão em aberto e têm texto', () => {
  const source = '---\ntags: x\n---\n- [ ] Enviar\n  - [ ] Rever\n- [x] Pronto\n- [ ] \n- Texto';
  const seen = [];
  renderMarkdown(source, () => null, { taskAction: ({ line, text }) => { seen.push([line, text]); return ''; } });
  assert.deepEqual(seen, [[3, 'Enviar'], [4, 'Rever']]);
});

test('os filtros da nota vêm do primeiro bloco de tarefas válido', () => {
  const block = (...lines) => ['```rastro', ...lines, '```'].join('\n');
  assert.deepEqual(noteFilters(`${block('decisões')}\n${block('tarefas', 'status: x')}\n${block('tarefas', 'pessoa: Ana', 'projeto: Portal')}\n${block('tarefas', 'pessoa: Rui')}`), { person: 'Ana', project: 'Portal' });
  assert.equal(noteFilters('```js\ntarefas\n```\n- [ ] Enviar'), null);
});

test('a barra no início da linha sugere blocos e já preenche o projeto com o nome da nota', () => {
  const names = (field) => ({ project: ['Novo onboarding'], person: ['Ana'], category: [], mention: ['Novo onboarding', 'Ana'] })[field];
  const all = blockCompletions('texto\n/', 'novo onboarding', names);
  assert.equal(all.typed, 1);
  assert.equal(all.options.length, 4);
  assert.deepEqual(all.options[0], { label: 'Tarefas do projeto', text: '```rastro\ntarefas\nprojeto: Novo onboarding\n```\n', block: true, back: 0 });
  const [person] = blockCompletions('/tarefas da p', 'Outra nota', names).options;
  assert.equal(person.text.slice(0, -person.back), '```rastro\ntarefas\npessoa: ');
  assert.equal(blockCompletions('e/ou', 'Nota', names), null);
  assert.equal(blockCompletions('```sh\n/', 'Nota', names), null);
  assert.equal(blockCompletions('```sh\nls\n```\n/dec', 'Nota', names).options[0].label, 'Decisões');
});

test('a linha do filtro completa nomes do diário até o nome ficar inteiro', () => {
  const names = () => ['Portal', 'Portal 2', 'Cedro'];
  const open = '```rastro\ntarefas\n';
  assert.deepEqual(blockCompletions(open + 'projeto: por', '', names), { typed: 3, options: [{ label: 'Portal', text: 'Portal' }, { label: 'Portal 2', text: 'Portal 2' }] });
  assert.equal(blockCompletions(open + 'projeto: Portal', '', names), null);
  assert.equal(blockCompletions(open + 'status: a', '', names), null);
  assert.equal(blockCompletions('projeto: por', '', names), null);
});
