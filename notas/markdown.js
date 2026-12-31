/** Leitura de Markdown para o acervo: texto do usuário é sempre escapado antes de virar HTML. */

// Só entidades nomeadas: `&#39;` colocaria um `#` dentro de ligações e etiquetas.
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const characters = Object.fromEntries(Object.entries(entities).map(([char, entity]) => [entity, char]));
export const escapeHTML = (text) => text.replace(/[&<>"']/g, (char) => entities[char]);
const unescapeHTML = (text) => text.replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => characters[entity]);

/** Extensões de imagem mostradas dentro das notas. */
export const IMAGE = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)$/i;
// `![[foto.png|300]]`, como no Obsidian, ou `![texto](pasta/foto.png)`.
const EMBED = /!\[\[([^\]|#\n]+?)(?:\|([^\]\n]*))?\]\]|!\[([^\]\n]*)\]\((?!https?:|mailto:)([^\s)]+)\)/g;
const WIKILINK = /\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]/g;
const TAG = /(^|[\s(])#([\p{L}][\p{L}\d_/-]*)/gu;
const SUBJECT_TAG = /(^|[\s(])##([\p{L}][\p{L}\d_/-]*)/gu;

/** Separa as propriedades (frontmatter) do corpo da nota. `offset` é a linha em que o corpo começa. */
export function splitFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  return match ? { meta: match[1], body: text.slice(match[0].length), offset: match[0].split('\n').length - 1 } : { meta: '', body: text, offset: 0 };
}

const withoutCode = (text) => text.replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');

export const linkTargets = (text) => [...withoutCode(text).matchAll(WIKILINK)].map((match) => match[1].trim()).filter((target) => !IMAGE.test(target));

/** Imagens citadas na nota, na ordem em que aparecem. */
export const imageTargets = (text) => [...withoutCode(text).matchAll(EMBED)].map((match) => (match[1] ?? safeDecode(match[4])).trim()).filter((target) => IMAGE.test(target));

export function tagsOf(text) {
  const { meta, body } = splitFrontmatter(text);
  const listed = meta.match(/^tags:\s*(.*(?:\n\s*-\s*.+)*)/m)?.[1] ?? '';
  return [...new Set([
    ...listed.split(/[\n,[\]]|\s-\s/).map((tag) => tag.replace(/^[\s\-#"']+|["'\s]+$/g, '')).filter(Boolean),
    ...[...withoutCode(body).matchAll(TAG)].map((match) => match[2]),
  ].map((tag) => tag.toLowerCase()))];
}

/** Texto corrido, sem marcação, para vetores, busca e trechos. */
export function plainText(text) {
  return splitFrontmatter(text).body
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(EMBED, (whole, target, size, alt) => (target ?? '') && !IMAGE.test(target) ? whole : alt ?? ' ')
    .replace(WIKILINK, (_, target, label) => label ?? target)
    .replace(TAG, '$1')
    .replace(/^\s*(?:[-*+]\s+\[[ xX]\]|[-*+]|\d+\.|#{1,6}|>)\s+/gm, '')
    .replace(/^\|?[\s:|-]+\|$/gm, '')
    .replace(/[*_`~=|]+/g, ' ');
}

const safeDecode = (path) => { try { return decodeURI(path); } catch { return path; } };

function inline(text, resolve) {
  const codes = [];
  let html = escapeHTML(text.replace(/\u0000/g, '')).replace(/`([^`]+)`/g, (_, code) => `\u0000${codes.push(code) - 1}\u0000`);
  html = html
    .replace(EMBED, (whole, wiki, size, alt, path) => {
      const target = unescapeHTML((wiki ?? safeDecode(path)).trim());
      if (!IMAGE.test(target)) return whole;
      const label = alt ?? escapeHTML(target.split('/').at(-1));
      const width = /^\d+(?:x\d+)?$/.test(size ?? '') ? ` width="${size.split('x')[0]}"` : '';
      return `<img class="embed" data-image="${escapeHTML(target)}" alt="${label}"${width}>`;
    })
    .replace(WIKILINK, (_, target, label) => {
      const found = resolve(unescapeHTML(target.trim()));
      return `<a href="#" class="wikilink${found ? '' : ' is-missing'}" data-target="${target.trim()}"${found ? '' : ' title="Esta nota ainda não existe. Clique para criar."'}>${label ?? target}</a>`;
    })
    .replace(/!?\[([^\]]*)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>')
    .replace(/==(.+?)==/g, '<mark>$1</mark>')
    .replace(SUBJECT_TAG, '$1<button type="button" class="tag is-subject" data-tag="#$2">##$2</button>')
    .replace(TAG, '$1<button type="button" class="tag" data-tag="$2">$2</button>');
  return html.replace(/\u0000(\d+)\u0000/g, (_, index) => `<code>${codes[index]}</code>`);
}

const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const DIVIDER = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*(?::?-{3,}:?)?\s*$/;
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());

function list(items, render, taskAction) {
  let html = '';
  let index = 0;
  const level = (indent) => {
    const tag = /\d/.test(items[index].mark) ? 'ol' : 'ul';
    html += `<${tag}>`;
    while (index < items.length && items[index].indent >= indent) {
      const item = items[index];
      html += item.task === undefined ? `<li>${render(item.text)}`
        : `<li class="task"><div class="task-line"><label><input type="checkbox" data-line="${item.line}"${item.task.trim() ? ' checked' : ''}><span>${render(item.text)}</span></label>${item.task === ' ' && item.text.trim() ? taskAction(item) : ''}</div>`;
      index += 1;
      if (index < items.length && items[index].indent > item.indent) level(items[index].indent);
      html += '</li>';
    }
    html += `</${tag}>`;
  };
  while (index < items.length) level(items[index].indent);
  return html;
}

/** Marca dos trechos que mostram registros do diário (veja `blocos.js`). */
export const BLOCK_FENCE = 'rastro';

/**
 * `renderBlock` recebe as linhas de cada trecho ```rastro. Sem ele, o trecho aparece como código.
 * `taskAction` devolve o HTML do botão de cada `- [ ]` com texto.
 */
export function renderMarkdown(source, resolve, { renderBlock, taskAction = () => '' } = {}) {
  const { body, offset } = splitFrontmatter(source);
  const lines = body.split(/\r?\n/);
  const render = (text) => inline(text, resolve);
  let html = '';
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (!line.trim()) i += 1;
    else if (line.startsWith('```')) {
      const code = [];
      for (i += 1; i < lines.length && !lines[i].startsWith('```'); i += 1) code.push(lines[i]);
      i += 1;
      html += renderBlock && line.slice(3).trim() === BLOCK_FENCE ? renderBlock(code)
        : `<pre tabindex="0"><code>${escapeHTML(code.join('\n'))}</code></pre>`;
    } else if (heading) {
      const level = Math.min(heading[1].length + 1, 6);
      html += `<h${level}>${render(heading[2])}</h${level}>`;
      i += 1;
    } else if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      html += '<hr>';
      i += 1;
    } else if (line.startsWith('>')) {
      const quote = [];
      for (; i < lines.length && lines[i].startsWith('>'); i += 1) quote.push(lines[i].replace(/^>\s?/, ''));
      html += `<blockquote>${quote.join('\n').split(/\n\s*\n/).map((part) => `<p>${render(part)}</p>`).join('')}</blockquote>`;
    } else if (line.includes('|') && DIVIDER.test(lines[i + 1] ?? '')) {
      html += `<div class="table" tabindex="0"><table><thead><tr>${cells(line).map((cell) => `<th scope="col">${render(cell)}</th>`).join('')}</tr></thead><tbody>`;
      for (i += 2; i < lines.length && lines[i].includes('|'); i += 1) html += `<tr>${cells(lines[i]).map((cell) => `<td>${render(cell)}</td>`).join('')}</tr>`;
      html += '</tbody></table></div>';
    } else if (ITEM.test(line)) {
      const items = [];
      for (; i < lines.length && ITEM.test(lines[i]); i += 1) {
        const [, indent, mark, task, text] = lines[i].match(ITEM);
        items.push({ indent: indent.replace(/\t/g, '  ').length, mark, task, text, line: i + offset });
      }
      html += list(items, render, taskAction);
    } else {
      const start = i;
      for (i += 1; i < lines.length && lines[i].trim() && !/^(?:#{1,6}\s|>|```)/.test(lines[i]) && !ITEM.test(lines[i]); i += 1);
      html += `<p>${render(lines.slice(start, i).join('\n')).replace(/\n/g, '<br>')}</p>`;
    }
  }
  return html;
}

/** Realce da fonte no modo Escrever. Só muda cor, para o texto continuar alinhado ao campo. */
export function highlightSource(source) {
  return escapeHTML(source)
    .replace(/^(#{1,6}\s.*)$/gm, '<b class="s-heading">$1</b>')
    .replace(/^(\s*(?:[-*+]|\d+\.)(?:\s\[[ xX]\])?)(?=\s)/gm, '<b class="s-mark">$1</b>')
    .replace(/(\[\[[^\]\n]*\]\])/g, '<b class="s-link">$1</b>')
    .replace(/(^|[\s(])(#{1,2}[\p{L}][\p{L}\d_/-]*)/gmu, '$1<b class="s-link">$2</b>') + '\n';
}

/** O item `- [ ]` em aberto da linha, ou `null`. */
export function taskLine(line = '') {
  const [, indent, mark, task, text] = line.replace(/\r$/, '').match(ITEM) ?? [];
  return task === ' ' ? { indent, mark, text } : null;
}

export const openTasks = (text) => text.split('\n').flatMap((line, index) => {
  const item = taskLine(line);
  return item ? [{ line: index, text: item.text }] : [];
});

export function toggleTask(text, line) {
  const lines = text.split('\n');
  lines[line] = lines[line].replace(/\[([ xX])\]/, (_, mark) => mark === ' ' ? '[x]' : '[ ]');
  return lines.join('\n');
}
