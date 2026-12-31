import assert from 'node:assert/strict';
import test from 'node:test';
import { openVault } from './acervo-aberto.js';
import { appendDatedSection, applySuggestionInVault, buildNoteCatalog, cleanName, formatNewNoteText, hasAppliedSuggestion } from './sugestoes.js';

test('buildNoteCatalog nunca expõe note.text e prioriza notas relevantes por TF-IDF, ligações e menções', () => {
  const notes = [
    { id: 'd1', diary: true, date: '2026-12-23', path: 'Diário/2026-12-23.md', created: '2026-12-23', text: 'Dia projetado não entra.' },
    { id: 'n1', path: 'Projetos/Portal.md', created: '2026-12-10', text: '#portal #arquitetura\n\nMigração da API de autenticação do portal.' },
    { id: 'n2', path: 'Pessoas/Marina.md', created: '2026-12-20', text: '#time\n\nReuniões semanais com Marina.' },
    { id: 'n3', path: 'Receitas/Bolo.md', created: '2026-12-22', text: '#casa\n\nFarinha, ovos e açúcar.' },
    { id: 'n4', path: 'Ideias/Cache.md', created: '2026-12-21', text: '#arquitetura #desempenho #t1 #t2 #t3 #t4 #t5 #t6 #t7\n\nEstratégia de cache distribuído.' },
  ];
  const catalog = buildNoteCatalog({
    notes,
    folders: ['', 'Projetos', 'Pessoas', 'Receitas', 'Ideias'],
    notesText: 'Alinhei com [[Marina]] a migração da API de autenticação e o cache distribuído.',
  });

  assert.deepEqual(catalog.folders, ['Ideias', 'Pessoas', 'Projetos', 'Receitas']);
  assert.ok(catalog.notes.every((item) => !('text' in item) && !('name' in item) && !('folder' in item)));
  assert.equal(catalog.notes.some((item) => item.id === 'd1'), false);
  // Marina foi citada em [[Marina]]; Portal e Cache batem termos; Bolo fica atrás.
  assert.equal(catalog.notes[0].id, 'n2');
  const ids = catalog.notes.map((item) => item.id);
  assert.ok(ids.indexOf('n1') < ids.indexOf('n3'));
  assert.ok(ids.indexOf('n4') < ids.indexOf('n3'));
  assert.equal(catalog.notes.find((item) => item.id === 'n4').tags.length, 8);
  assert.equal(catalog.tags[0], 'arquitetura');
});

test('buildNoteCatalog limita a 30 notas e 30 etiquetas mais frequentes', () => {
  const manyNotes = Array.from({ length: 40 }, (_, i) => ({
    id: `id-${i}`,
    path: `Pasta/Nota ${i}.md`,
    created: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
    text: `#tag${i} #comum\n\nConteúdo ${i}.`,
  }));
  const catalog = buildNoteCatalog({ notes: manyNotes, folders: ['Pasta'], notesText: 'comum' });
  assert.equal(catalog.notes.length, 30);
  assert.equal(catalog.tags.length, 30);
  assert.equal(catalog.tags[0], 'comum');
});

test('formatNewNoteText acrescenta ligação para a data apenas quando ainda não existe', () => {
  assert.equal(
    formatNewNoteText('  Resumo da reunião\n\n- Decisão A  ', '2026-12-23', '23 dez'),
    'Resumo da reunião\n\n- Decisão A\n\n[[2026-12-23|23 dez]]\n',
  );
  assert.equal(
    formatNewNoteText('Resumo ligado a [[2026-12-23|23 dez]].', '2026-12-23', '23 dez'),
    'Resumo ligado a [[2026-12-23|23 dez]].\n',
  );
});

test('appendDatedSection acrescenta ao fim quando não há seções de data e ignora frontmatter/código', () => {
  const base = '---\ntags: [portal]\n---\n# Portal\n\n```md\n## 10 de dezembro de 2026\n```\n\nVisão geral.\n';
  const result = appendDatedSection(base, '## 23 de dezembro de 2026 · [[2026-12-23|23 dez]]\n\nDefinido novo endpoint.', '2026-12-23', '23 dez');
  assert.equal(
    result,
    '---\ntags: [portal]\n---\n# Portal\n\n```md\n## 10 de dezembro de 2026\n```\n\nVisão geral.\n\n## 23 de dezembro de 2026 · [[2026-12-23|23 dez]]\n\nDefinido novo endpoint.\n',
  );
});

test('appendDatedSection mantém ordem cronológica reversa, reconhece 1º de mês e anexa na mesma data', () => {
  const existing = '# Diário de Projeto\n\n## 25 de dezembro de 2026 · [[2026-12-25|25 dez]]\n\nEntrega final.\n\n## 1º de janeiro de 2026\n\nInício do ano.\n';

  // Data intermediária entra entre 25/12 e 01/01.
  const mid = appendDatedSection(existing, 'Ajuste de escopo.', '2026-12-20', '20 dez');
  assert.equal(
    mid,
    '# Diário de Projeto\n\n## 25 de dezembro de 2026 · [[2026-12-25|25 dez]]\n\nEntrega final.\n\n## 20 de dezembro de 2026 · [[2026-12-20|20 dez]]\n\nAjuste de escopo.\n\n## 1º de janeiro de 2026\n\nInício do ano.\n',
  );

  // Mesma data (1º de janeiro sem link) anexa no fim da seção de 2026-01-01 sem duplicar título.
  const sameDay = appendDatedSection(mid, 'Segundo ponto do dia.', '2026-01-01', '01 jan');
  assert.ok(sameDay.endsWith('## 1º de janeiro de 2026\n\nInício do ano.\n\nSegundo ponto do dia.\n'));

  // Data ainda mais antiga entra ao fim da última seção de data (antes de seções finais fora de datas, se houver).
  const withTrailer = `${existing}\n## Referências\n\nLink útil.\n`;
  const oldest = appendDatedSection(withTrailer, 'Nota histórica.', '2025-11-10', '10 nov');
  assert.equal(
    oldest,
    '# Diário de Projeto\n\n## 25 de dezembro de 2026 · [[2026-12-25|25 dez]]\n\nEntrega final.\n\n## 1º de janeiro de 2026\n\nInício do ano.\n\n## 10 de novembro de 2025 · [[2025-11-10|10 nov]]\n\nNota histórica.\n\n## Referências\n\nLink útil.\n',
  );
});

test('appendDatedSection preserva subseções ### dentro da mesma seção datada', () => {
  const existing = '## 23 de dezembro de 2026 · [[2026-12-23|23 dez]]\n\n### Manhã\n\nReunião.\n\n## 16 de dezembro de 2026\n\nAnterior.\n';
  const updated = appendDatedSection(existing, 'Decisão da tarde.', '2026-12-23', '23 dez');
  assert.equal(
    updated,
    '## 23 de dezembro de 2026 · [[2026-12-23|23 dez]]\n\n### Manhã\n\nReunião.\n\nDecisão da tarde.\n\n## 16 de dezembro de 2026\n\nAnterior.\n',
  );
});

test('hasAppliedSuggestion evita duplicatas em create e append sem vazar note.text', () => {
  const notes = [
    {
      id: 'n1',
      path: 'Projetos/Arquitetura API.md',
      text: 'Decidimos usar filas assíncronas.\n\n[[2026-12-23|23 dez]]\n',
    },
    {
      id: 'n2',
      path: 'Projetos/Portal.md',
      text: '# Portal\n\n## 23 de dezembro de 2026 · [[2026-12-23|23 dez]]\n\nNovo fluxo aprovado.\n\n## 16 de dezembro de 2026\n\nPonto antigo.\n',
    },
  ];

  assert.equal(hasAppliedSuggestion(notes, {
    action: 'create',
    folder: 'Projetos',
    title: 'Arquitetura: API',
    content: 'Decidimos usar filas assíncronas.',
    date: '2026-12-23',
  }), true);
  assert.equal(cleanName('Arquitetura: API'), 'Arquitetura API');

  assert.equal(hasAppliedSuggestion(notes, {
    action: 'create',
    folder: 'Projetos',
    title: 'Arquitetura: API',
    content: 'Outro assunto inédito.',
    date: '2026-12-23',
  }), false);

  assert.equal(hasAppliedSuggestion(notes, {
    action: 'append',
    noteId: 'n2',
    content: '## 23 de dezembro de 2026\n\nNovo fluxo aprovado.',
    date: '2026-12-23',
  }), true);

  // Mesmo texto em outra data não conta como já aplicado na data atual.
  assert.equal(hasAppliedSuggestion(notes, {
    action: 'append',
    noteId: 'n2',
    content: 'Ponto antigo.',
    date: '2026-12-23',
  }), false);

  // Nota criada no mesmo dia sem seção ## também evita append duplicado.
  assert.equal(hasAppliedSuggestion(notes, {
    action: 'append',
    noteId: 'n1',
    content: 'Decidimos usar filas assíncronas.',
    date: '2026-12-23',
  }), true);

  // Títulos com sufixo .md não duplicam .md na verificação.
  assert.equal(hasAppliedSuggestion([
    { id: 'n3', path: 'Nota.md', text: 'Anotação importante.\n\n[[2026-12-23|23 dez]]\n' },
  ], {
    action: 'create',
    folder: '',
    title: 'Nota.md',
    content: 'Anotação importante.',
    date: '2026-12-23',
  }), true);
});

test('cleanName impede dotfiles ocultos, travessia e sufixo .md duplicado', () => {
  assert.equal(cleanName('../../segredo'), 'segredo');
  assert.equal(cleanName(' .secreto'), 'secreto');
  assert.equal(cleanName('. .'), '');
  assert.equal(cleanName('.. ..'), '');
  assert.equal(cleanName('Nota.md'), 'Nota');
  assert.equal(cleanName(' .md'), '');
});

test('applySuggestionInVault reverte criação e acréscimo quando vault.persist falha no disco', async () => {
  let failWrites = true;
  const vault = openVault({
    async load() { return { notes: [], folders: [] }; },
    async apply() {
      if (failWrites) throw new Error('Falha simulada de disco');
    },
  }, { onStatus() {}, onFailure() {}, onConflict() {} });

  await vault.start({
    notes: [{ path: 'Projetos/Portal.md', text: '# Portal\n', created: '2026-12-01' }],
    folders: ['Projetos'],
  });
  const uniquePath = (base) => `${base}.md`;
  let reindexed = 0;
  let renderedTree = 0;
  let updatedId = null;

  await assert.rejects(() => applySuggestionInVault({
    vault,
    folders: ['Projetos'],
    uniquePath,
    reindex: () => { reindexed += 1; },
    renderTree: () => { renderedTree += 1; },
  }, {
    action: 'create',
    folder: 'Projetos',
    title: 'Nova Ideia.md',
    content: 'Conteúdo novo.',
    date: '2026-12-23',
    shortDateLabel: '23 dez',
  }), /Falha simulada de disco/);

  assert.equal(vault.notes.length, 1);
  assert.equal(vault.notes[0].path, 'Projetos/Portal.md');
  assert.equal(reindexed, 1);
  assert.equal(renderedTree, 1);

  const existing = vault.notes[0];
  await assert.rejects(() => applySuggestionInVault({
    vault,
    folders: ['Projetos'],
    uniquePath,
    reindex: () => { reindexed += 1; },
    renderTree: () => { renderedTree += 1; },
    onUpdated: (id) => { updatedId = id; },
  }, {
    action: 'append',
    noteId: existing.id,
    content: 'Trecho que falhou ao salvar.',
    date: '2026-12-23',
    shortDateLabel: '23 dez',
  }), /Falha simulada de disco/);

  assert.equal(existing.text, '# Portal\n');
  assert.equal(updatedId, existing.id);
  assert.equal(reindexed, 2);
  assert.equal(renderedTree, 2);

  // Quando o disco volta a aceitar gravações, a criação funciona e não gera .md.md.
  failWrites = false;
  const created = await applySuggestionInVault({
    vault,
    folders: ['Projetos'],
    uniquePath,
  }, {
    action: 'create',
    folder: 'Projetos',
    title: 'Nova Ideia.md',
    content: 'Conteúdo novo.',
    date: '2026-12-23',
    shortDateLabel: '23 dez',
  });
  assert.equal(created.path, 'Projetos/Nova Ideia.md');
  assert.equal(created.created, true);
  assert.equal(vault.notes.length, 2);
});
