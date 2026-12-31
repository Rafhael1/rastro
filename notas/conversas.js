/*
 * Conversas com uma pessoa: uma nota só, com os blocos vivos no alto e uma seção por data, da mais recente à mais antiga.
 *
 * Este módulo só trata o texto da nota, por isso os testes rodam no Node.
 */
import { noteFilters } from './blocos.js';
import { BLOCK_FENCE, taskLine } from './markdown.js';

const longDate = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });
const CONVERSATION = /^## \d{1,2}º? de \p{L}+ de \d{4}(?:\s*·\s*\[\[\d{4}-\d{2}-\d{2}(?:\|[^\]\n]*)?\]\])?\s*$/u;

/** Início de cada linha fora de trechos de código, com o texto dela. */
function proseLines(text) {
  let start = 0;
  let code = false;
  return text.split('\n').flatMap((line) => {
    const entry = { start, line };
    start += line.length + 1;
    if (line.startsWith('```')) { code = !code; return []; }
    return code ? [] : [entry];
  });
}

/**
 * Abre a conversa do dia na nota da pessoa e devolve o texto e a posição do cursor. O que já estava escrito não muda:
 * a seção entra acima da conversa mais recente, com os blocos vivos se a nota ainda não mostra tarefas. Se a conversa
 * do dia já existe, o texto volta igual.
 */
export function addConversation(text, person, date) {
  const heading = `## ${longDate.format(new Date(date + 'T12:00'))}`;
  const lines = proseLines(text);
  const today = lines.findIndex(({ line }) => {
    const trimmed = line.trimEnd();
    return trimmed === heading || (CONVERSATION.test(trimmed) && (trimmed.startsWith(heading) || trimmed.includes(`[[${date}`)));
  });
  if (today !== -1) {
    const todayHeading = lines[today].line.trimEnd();
    const next = lines.slice(today + 1).find(({ line }) => /^#{1,2}\s/.test(line))?.start ?? text.length;
    const written = text.slice(0, next).trimEnd();
    // Sem nada escrito na seção, o cursor vai para a linha em branco abaixo do título.
    return { text, caret: written.endsWith(todayHeading) ? Math.min(written.length + 2, next) : written.length };
  }
  const position = lines.find(({ line }) => CONVERSATION.test(line))?.start ?? text.length;
  const before = text.slice(0, position).trimEnd();
  const after = text.slice(position);
  const blocks = noteFilters(text) ? '' : ['tarefas\npessoa', 'decisões\ncitam'].map((filter) => `\`\`\`${BLOCK_FENCE}\n${filter}: ${person}\n\`\`\`\n\n`).join('');
  const opened = `${before}${before && '\n\n'}${blocks}${heading}\n\n`;
  return { text: `${opened}${after ? '\n\n' + after : ''}`, caret: opened.length };
}

/** O item `- [ ]` da linha depois de ir para o diário: deixa de ser pendência da nota e liga ao dia. */
export function sentItem(text, line, date, label) {
  const lines = text.split('\n');
  const { indent, mark, text: item } = taskLine(lines[line]);
  lines[line] = `${indent}${mark} ${item.trimEnd()} · [[${date}|${label}]]${lines[line].endsWith('\r') ? '\r' : ''}`;
  return lines.join('\n');
}
