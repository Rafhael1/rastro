import assert from 'node:assert/strict';
import test from 'node:test';
import { buildIndex, fold, isDateName, isDay, resolver } from './vetores.js';

test('distingue dias projetados do diário de arquivos .md com nome de data no acervo', () => {
  const vaultDateNote = { id: 'n1', path: '2026-12-16.md', text: 'Nota do Obsidian' };
  const diaryDay = { id: 'diary:2026-12-16', diary: true, date: '2026-12-16', path: 'Diário/2026-12-16.md', text: 'Anotação do diário' };
  assert.equal(isDateName(vaultDateNote.path), true);
  assert.equal(isDateName('Pessoas/Ana Prado.md'), false);
  assert.equal(isDay(vaultDateNote), false);
  assert.equal(isDay(diaryDay), true);

  const resolve = resolver([vaultDateNote, diaryDay]);
  assert.equal(resolve('2026-12-16')?.id, 'n1');
  assert.equal(resolve('Diário/2026-12-16')?.id, 'diary:2026-12-16');
});

test('indexa ligações e backlinks entre dias projetados e notas do acervo', () => {
  const ana = { id: 'ana', path: 'Pessoas/Ana Prado.md', text: '#pesquisa\n\nCoordena [[Papéis e permissões]].' };
  const papeis = { id: 'papeis', path: 'Projetos/Papéis e permissões.md', text: '#permissões\n\nDois papéis.' };
  const day = {
    id: 'diary:2026-12-17',
    diary: true,
    date: '2026-12-17',
    path: 'Diário/2026-12-17.md',
    text: 'Alinhado com [[ana prado]] revisar [[Papéis e permissões]].',
  };
  const index = buildIndex([ana, papeis, day]);
  assert.equal(fold('Papéis e Permissões'), 'papeis e permissoes');
  assert.deepEqual([...index.links.get(day.id)].sort(), ['ana', 'papeis']);
  assert.equal(index.backlinks.get('ana').has(day.id), true);
  assert.equal(index.backlinks.get('papeis').has(day.id), true);
});
