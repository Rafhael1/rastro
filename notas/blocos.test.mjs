import assert from 'node:assert/strict';
import test from 'node:test';
import { blockCompletions, blockDecisions, blockTasks, knownName, noteFilters, parseBlock, renderBlock } from './blocos.js';
import { highlightSource, renderMarkdown, tagsOf } from './markdown.js';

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

test('assunto casa ##assunto com nome com espaços e decisões herdadas de ##assunto', () => {
  const extraDays = {
    '2026-12-22': {
      notes: '#novo-onboarding\n##novo-fluxo\n• Decidimos simplificar o cadastro',
      tasks: [
        { id: 't1', title: 'Desenhar tela', category: 'Novo fluxo', project: 'Novo onboarding', status: 'open' },
      ],
      closing: [
        { kind: 'decision', text: 'Decidimos simplificar o cadastro' },
      ],
    },
  };
  assert.deepEqual(blockTasks(extraDays, { category: '##novo-fluxo' }, today).map(({ task }) => task.id), ['t1']);
  assert.equal(knownName('category', 'novo-fluxo', ['Novo fluxo']), 'Novo fluxo');
  assert.deepEqual(blockDecisions(extraDays, { mention: 'Novo fluxo' }).map(({ decision }) => decision.text), ['Decidimos simplificar o cadastro']);
  assert.deepEqual(blockDecisions(extraDays, { mention: '##novo-fluxo' }).map(({ decision }) => decision.text), ['Decidimos simplificar o cadastro']);
});

test('bloco exibe anotação de conclusão escapada apenas quando a tarefa está concluída', () => {
  const sampleDays = {
    [today]: {
      notes: '',
      tasks: [
        { id: 'feita', title: 'Publicar API', category: '', status: 'done', completedOn: today, completionNote: '  Versão <v2> no ar  ' },
        { id: 'vazia', title: 'Limpar fila', category: '', status: 'done', completedOn: today, completionNote: '   \n  ' },
        { id: 'reaberta', title: 'Revisar logs', category: '', status: 'open', completionNote: 'Nota antiga não exibida' },
      ],
    },
  };
  const { html } = renderBlock(['tarefas'], 0, { ...context, days: sampleDays });
  assert.ok(html.includes(`<span>Versão &lt;v2&gt; no ar · Concluída em ${today}</span>`));
  assert.ok(html.includes(`<span>Concluída em ${today}</span>`));
  assert.ok(!html.includes('Nota antiga não exibida'));
});

test('markdown destaca ##assunto na leitura e na escrita sem colidir com títulos ou #projeto', () => {
  const md = '## Título\n\nTexto com #projeto, ##assunto, (##outro-tema), `##codigo`, ###ignorar, site.com/##x e item##2.\n\n### Subtítulo';
  const html = renderMarkdown(md, () => null);
  assert.ok(html.includes('<h3>Título</h3>'));
  assert.ok(html.includes('<h4>Subtítulo</h4>'));
  assert.ok(html.includes('<button type="button" class="tag" data-tag="projeto">projeto</button>'));
  assert.ok(html.includes('<button type="button" class="tag is-subject" data-tag="#assunto">##assunto</button>'));
  assert.ok(html.includes('(<button type="button" class="tag is-subject" data-tag="#outro-tema">##outro-tema</button>)'));
  assert.ok(html.includes('<code>##codigo</code>'));
  assert.ok(html.includes('###ignorar'));
  assert.ok(html.includes('site.com/##x'));
  assert.ok(html.includes('item##2'));

  assert.deepEqual(tagsOf(md), ['projeto']);

  const hl = highlightSource('## Título com #proj e ##subj\n##assunto\n###ignorar item##2');
  assert.ok(hl.includes('<b class="s-heading">## Título com <b class="s-link">#proj</b> e <b class="s-link">##subj</b></b>'));
  assert.ok(hl.includes('\n<b class="s-link">##assunto</b>\n'));
  assert.ok(!hl.includes('<b class="s-link">###ignorar</b>'));
  assert.ok(!hl.includes('<b class="s-link">##2</b>'));
});
