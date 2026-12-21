// Projetos marcados com #projeto nas linhas das anotações.
// Uma linha herda o projeto do item acima com recuo menor, e uma linha só com o #projeto
// vale para as linhas seguintes no mesmo recuo até uma linha em branco.

const TAG = /(^|\s)#(\p{L}(?:[\p{L}\p{N}_-]*[\p{L}\p{N}])?)/gu;
const BULLET = /^(\s*)(?:[•\-*]\s+)?/u;

/** Chave de comparação entre um #projeto e o nome de projeto de uma tarefa. */
export function projectTag(name = '') {
  return name.normalize('NFC').trim().replace(/^#/u, '').replace(/\s+/gu, '-').toLocaleLowerCase('pt-BR');
}

/** Os #projetos de uma linha, na ordem em que aparecem. */
export function lineTags(line) {
  return [...line.matchAll(TAG)].map((match) => match[2]);
}

/** O projeto de cada linha das anotações, próprio ou herdado. */
export function lineProjects(notes) {
  const stack = [];
  return notes.split('\n').map((line) => {
    if (!line.trim()) {
      stack.length = 0;
      return null;
    }
    const indent = line.match(/^\s*/u)[0].replace(/\t/gu, '  ').length;
    const [own] = lineTags(line);
    const header = own && !line.replace(BULLET, '').replace(TAG, '').trim();
    const level = header ? indent - 0.5 : indent;
    while (stack.length && stack.at(-1).level >= level) stack.pop();
    const project = own ?? stack.at(-1)?.project ?? null;
    if (project) stack.push({ level, project });
    return project;
  });
}

/** O projeto da linha em que começa o trecho, ou null. */
export function projectForText(notes, text) {
  const start = text ? notes.indexOf(text) : -1;
  if (start === -1) return null;
  return lineProjects(notes)[notes.slice(0, start).split('\n').length - 1];
}

/** O #projeto escrito para um nome de projeto: espaços viram hífens. */
export function tagText(name) {
  return name.trim().replace(/\s+/gu, '-');
}

/** O nome do projeto já usado nas tarefas que corresponde ao #projeto, ou o próprio texto. */
export function resolveProject(tag, names) {
  const key = projectTag(tag);
  return names.find((name) => projectTag(name) === key) ?? tag;
}

/** Troca o #projeto da linha; aplicar o mesmo de novo o remove. */
export function toggleLineTag(line, tag) {
  const [current] = lineTags(line);
  const without = current ? line.replace(new RegExp(`(^|\\s)#${escapeRegExp(current)}(?=\\s|$)`, 'u'), '$1').replace(/ {2,}/gu, ' ') : line;
  if (current && projectTag(current) === projectTag(tag)) return without;
  const prefix = without.match(BULLET)[0];
  const rest = without.slice(prefix.length).replace(/^\s+/u, '');
  return `${prefix}#${tag}${rest ? ` ${rest}` : ' '}`;
}

/** Linhas das anotações que pertencem ao projeto, com a posição de cada uma. */
export function linesOfProject(notes, tag) {
  const key = projectTag(tag);
  const projects = lineProjects(notes);
  let offset = 0;
  return notes.split('\n').flatMap((text, index) => {
    const start = offset;
    offset += text.length + 1;
    return projects[index] && projectTag(projects[index]) === key ? [{ text, start }] : [];
  });
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
