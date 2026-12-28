/** Reescrita de notas com IA: o que é enviado, o que volta e o que mudou. Sem DOM, para ser testado no Node. */

import { imageTargets, linkTargets, splitFrontmatter, tagsOf } from './markdown.js';

/** Acima disso a resposta poderia passar do `maxOutputTokens` do modo `rewrite`. */
export const REWRITE_LIMIT = 12_000;

export const REWRITE_ACTIONS = [
  { id: 'melhorar', label: 'Melhorar' },
  { id: 'encurtar', label: 'Encurtar' },
  { id: 'organizar', label: 'Organizar em tópicos' },
];

// A mesma regra de `renderMarkdown`: da linha que começa com ``` até a próxima, ou até o fim da nota.
const FENCE = /^```[^\n]*(?:\n(?!```)[^\n]*)*(?:\n```[^\n]*)?/gm;
const MARKER = /⟦BLOCO-\d+⟧/g;
const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s/gm;

/**
 * Separa o trecho a reescrever: a seleção ou, sem ela, a nota inteira. As propriedades ficam de fora, um bloco
 * selecionado pela metade entra inteiro, e cada bloco vai como marcador. `start` e `end` são posições em `text`.
 */
export function prepareRewrite(text, from, to) {
  const body = text.length - splitFrontmatter(text).body.length;
  const selected = from !== to;
  let start = selected ? Math.max(from, body) : body;
  let end = selected ? Math.max(to, body) : text.length;
  for (const { 0: fence, index } of text.matchAll(FENCE)) {
    const close = index + fence.length;
    if (index < body) continue;
    if (start > index && start < close) start = index;
    if (end > index && end < close) end = close;
  }
  const chosen = text.slice(start, end);
  // Os espaços em volta continuam na nota. O recuo da primeira linha faz parte de uma lista e vai junto.
  start += chosen.match(/^(?:[ \t]*\n)*/)[0].length;
  end = Math.max(start, end - chosen.match(/\s*$/)[0].length);
  const source = text.slice(start, end);
  const blocks = [];
  const sent = source.replace(FENCE, (fence) => `⟦BLOCO-${blocks.push(fence)}⟧`);
  return { start, end, source, sent, blocks, selected };
}

/** Por que o trecho não pode ser enviado, ou `null`. */
export function rewriteProblem({ sent, selected }) {
  if (!sent.replace(MARKER, '').trim()) return selected ? 'A seleção não tem texto para reescrever.' : 'Esta nota não tem texto para reescrever.';
  if (sent.length > REWRITE_LIMIT) {
    return `${selected ? 'A seleção' : 'A nota'} passa de ${REWRITE_LIMIT.toLocaleString('pt-BR')} caracteres. Selecione um trecho menor.`;
  }
  return null;
}

/** Repõe os blocos na resposta. Recusa a proposta se um deles sumiu, se repetiu ou deixou de ocupar uma linha própria. */
export function restoreBlocks(answer, blocks) {
  const text = answer.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+|\s+$/g, '');
  if (!text) throw new Error('A IA devolveu um texto vazio. Tente de novo.');
  const markers = [...text.matchAll(MARKER)].map(([marker]) => marker).sort();
  const expected = blocks.map((_, index) => `⟦BLOCO-${index + 1}⟧`).sort();
  const alone = text.split('\n').filter((line) => /^[ \t]*⟦BLOCO-\d+⟧[ \t]*$/.test(line)).length;
  if (markers.join() !== expected.join() || alone !== blocks.length || /^```/m.test(text)) {
    throw new Error('A IA alterou um bloco ou código da nota. Tente de novo.');
  }
  return text.replace(/^[ \t]*⟦BLOCO-(\d+)⟧[ \t]*$/gm, (_, number) => blocks[number - 1]);
}

function difference(before, after) {
  const left = [...after];
  return before.filter((item) => {
    const at = left.indexOf(item);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
}

const webLinks = (text) => [...text.matchAll(/https?:\/\/[^\s)\]>]+/g)].map(([url]) => url.replace(/[.,;:!?]+$/, ''));

function taskCounts(text) {
  const marks = [...text.matchAll(TASK)].map((match) => match[1]);
  const open = marks.filter((mark) => mark === ' ').length;
  return { open, done: marks.length - open };
}

/** Frases sobre ligações, imagens, etiquetas e tarefas que a proposta tirou, acrescentou ou mudou. */
export function rewriteChanges(before, after) {
  const changes = [];
  for (const [label, list] of [
    ['Ligações', (text) => [...linkTargets(text), ...webLinks(text)]],
    ['Imagens', imageTargets],
    ['Etiquetas', (text) => tagsOf(text).map((tag) => '#' + tag)],
  ]) {
    const removed = difference(list(before), list(after));
    const added = difference(list(after), list(before));
    if (removed.length) changes.push(`${label} que saem: ${removed.join(', ')}`);
    if (added.length) changes.push(`${label} que entram: ${added.join(', ')}`);
  }
  const [old, now] = [taskCounts(before), taskCounts(after)];
  if (old.open !== now.open) changes.push(`Tarefas em aberto: de ${old.open} para ${now.open}`);
  if (old.done !== now.done) changes.push(`Tarefas concluídas: de ${old.done} para ${now.done}`);
  return changes;
}
