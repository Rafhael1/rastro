// Projetos marcados com #projeto e assuntos marcados com ##assunto nas linhas das anotações.
// Uma linha herda o projeto e o assunto do item acima com recuo menor, e uma linha só com
// #projeto e/ou ##assunto vale para as linhas seguintes no mesmo recuo até uma linha em branco.

const TAG = /(^|\s)#(\p{L}(?:[\p{L}\p{N}_-]*[\p{L}\p{N}])?)/gu;
const SUBJECT_TAG = /(^|\s)##(\p{L}(?:[\p{L}\p{N}_-]*[\p{L}\p{N}])?)/gu;
const BULLET = /^(\s*)(?:[•\-*]\s+)?/u;

/** Chave de comparação entre um #projeto e o nome de projeto de uma tarefa. */
export function projectTag(name = '') {
  return name.normalize('NFC').trim().replace(/^#/u, '').replace(/\s+/gu, '-').toLocaleLowerCase('pt-BR');
}

/** Chave de comparação entre um ##assunto e o assunto de uma tarefa. */
export function subjectTag(name = '') {
  return name.normalize('NFC').trim().replace(/^#{1,2}/u, '').replace(/\s+/gu, '-').toLocaleLowerCase('pt-BR');
}

/** Os #projetos de uma linha, na ordem em que aparecem. */
export function lineTags(line) {
  return [...line.matchAll(TAG)].map((match) => match[2]);
}

/** Os ##assuntos de uma linha, na ordem em que aparecem. */
export function lineSubjectTags(line) {
  return [...line.matchAll(SUBJECT_TAG)].map((match) => match[2]);
}

/** O projeto e o assunto de cada linha das anotações, próprios ou herdados. */
export function lineScopes(notes) {
  const stack = [];
  return notes.split('\n').map((line) => {
    if (!line.trim()) {
      stack.length = 0;
      return { project: null, subject: null };
    }
    const indent = line.match(/^\s*/u)[0].replace(/\t/gu, '  ').length;
    const ownProject = lineTags(line)[0] ?? null;
    const ownSubject = lineSubjectTags(line)[0] ?? null;
    const isHeader = Boolean((ownProject || ownSubject) && !line.replace(BULLET, '').replace(TAG, '').replace(SUBJECT_TAG, '').trim());
    if (isHeader) {
      if (ownProject) {
        const projLevel = indent - 0.5;
        while (stack.length && stack.at(-1).level >= projLevel) stack.pop();
        stack.push({ level: projLevel, project: ownProject, subject: null });
        if (ownSubject) stack.push({ level: indent - 0.25, project: ownProject, subject: ownSubject });
        return { project: ownProject, subject: ownSubject };
      }
      const subjLevel = indent - 0.25;
      while (stack.length && stack.at(-1).level >= subjLevel) stack.pop();
      const inheritedProject = stack.at(-1)?.project ?? null;
      if (!inheritedProject) return { project: null, subject: null };
      stack.push({ level: subjLevel, project: inheritedProject, subject: ownSubject });
      return { project: inheritedProject, subject: ownSubject };
    }
    const level = indent;
    while (stack.length && stack.at(-1).level >= level) stack.pop();
    const parent = stack.at(-1);
    const project = ownProject ?? parent?.project ?? null;
    if (!project) return { project: null, subject: null };
    const subject = ownProject && (!parent?.project || projectTag(ownProject) !== projectTag(parent.project))
      ? ownSubject ?? null
      : ownSubject ?? parent?.subject ?? null;
    stack.push({ level, project, subject });
    return { project, subject };
  });
}

/** O projeto de cada linha das anotações, próprio ou herdado. */
export function lineProjects(notes) {
  return lineScopes(notes).map(({ project }) => project);
}

/** O assunto de cada linha das anotações, próprio ou herdado. */
export function lineSubjects(notes) {
  return lineScopes(notes).map(({ subject }) => subject);
}

/** O projeto e o assunto da linha em que começa o trecho, ou nulls. */
export function scopeForText(notes, text) {
  const start = text ? notes.indexOf(text) : -1;
  if (start === -1) return { project: null, subject: null };
  return lineScopes(notes)[notes.slice(0, start).split('\n').length - 1];
}

/** O projeto da linha em que começa o trecho, ou null. */
export function projectForText(notes, text) {
  return scopeForText(notes, text).project;
}

/** O assunto da linha em que começa o trecho, ou null. */
export function subjectForText(notes, text) {
  return scopeForText(notes, text).subject;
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

/** O nome do assunto já usado nas tarefas que corresponde ao ##assunto, ou o próprio texto. */
export function resolveSubject(tag, names) {
  const key = subjectTag(tag);
  return names.find((name) => subjectTag(name) === key) ?? tag;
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

/** Linhas das anotações que pertencem ao projeto (e ao assunto, se informado), com a posição de cada uma. */
export function linesOfProject(notes, tag, subject = '') {
  const key = projectTag(tag);
  const subjKey = subjectTag(subject);
  const scopes = lineScopes(notes);
  let offset = 0;
  return notes.split('\n').flatMap((text, index) => {
    const start = offset;
    offset += text.length + 1;
    const scope = scopes[index];
    if (!scope.project || projectTag(scope.project) !== key) return [];
    if (subjKey && (!scope.subject || subjectTag(scope.subject) !== subjKey)) return [];
    return [{ text, start }];
  });
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
