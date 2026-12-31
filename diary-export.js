const dayFormat = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const taskStatus = { open: 'Em aberto', waiting: 'Aguardando', blocked: 'Bloqueada', done: 'Concluída', moved: 'Reprogramada' };

function hasContent(day, notes) {
  return Boolean(notes || day.tasks.length || day.closing || day.attachments?.length);
}

const longDate = (key) => dayFormat.format(new Date(`${key}T12:00:00`));
const numericDate = (key) => key.split('-').reverse().join('/');

/** Conteúdo do backup. Só entram os dias, os relatórios e as linhas do tempo: nenhuma chave passa por aqui. */
export function backupText({ days, reports, subjects, exportedOn }) {
  return JSON.stringify({
    format: 'rastro-backup',
    version: 1,
    exportedOn,
    days: Object.fromEntries(Object.entries(days).filter(([, day]) => hasContent(day, day.notes))),
    reports,
    subjects,
  });
}

/** Mantém o texto do usuário visível no Markdown: `<` não vira HTML. */
const plain = (text) => text.replaceAll('<', '\\<');
const inline = (text) => plain(text.replace(/\s+/gu, ' ').trim());
const names = (attachments) => attachments.map(({ name }) => inline(name)).join(', ');

/** Anotações com as quebras de linha e os itens “•” do diário em Markdown. */
function notesMarkdown(notes) {
  const lines = plain(notes.trim()).split('\n').map((line) => line.trimEnd()
    .replace(/^(\s*)•\s+/u, '$1- ')
    // Um título ou uma régua digitados nas anotações não mudam a estrutura do arquivo.
    .replace(/^(\s*)(#{1,6}\s|[-=]{2,}$)/u, '$1\\$2'));
  const isItem = (line) => /^\s*- /u.test(line);
  return lines.map((line, index) => {
    const next = lines[index + 1];
    if (!line || !next || isItem(next)) return line;
    return line + (isItem(line) ? '\n' : '  ');
  }).join('\n');
}

const labeled = (label, value) => {
  const clean = value ? inline(value) : '';
  return clean && `${label}: ${clean}`;
};

function taskMarkdown(task) {
  const details = [
    task.status === 'moved' && task.movedTo ? `Reprogramada para ${numericDate(task.movedTo)}`
      : task.status === 'done' && task.completedOn ? `Concluída em ${numericDate(task.completedOn)}`
        : task.status === 'blocked' && task.blockedOn ? `Bloqueada desde ${numericDate(task.blockedOn)}`
          : taskStatus[task.status],
    labeled('Motivo', task.status === 'blocked' && task.blockerReason),
    labeled('Anotação', task.status === 'done' && task.completionNote),
    labeled('Pessoa', task.person),
    ['open', 'waiting', 'blocked'].includes(task.status) && task.reviewOn
      && `${task.status === 'waiting' ? 'Cobrar' : 'Retomar'} em ${numericDate(task.reviewOn)}`,
    labeled('Projeto', task.project),
    labeled('Assunto', task.category),
    task.attachments?.length && `Anexos: ${names(task.attachments)}`,
  ].filter(Boolean);
  return `- [${task.status === 'done' ? 'x' : ' '}] ${inline(task.title)}\n  - ${details.join(' · ')}`;
}

function decisionMarkdown({ text, context, revisitOn }) {
  return [
    `- ${inline(text)}`,
    context && `  - Por quê: ${inline(context)}`,
    revisitOn && `  - Revisar em ${numericDate(revisitOn)}`,
  ].filter(Boolean).join('\n');
}

/** Diário do período em Markdown, do dia mais antigo ao mais novo. Vazio quando não há registros. */
export function periodMarkdown(days, start, end) {
  const keys = Object.keys(days).filter((key) => key >= start && key <= end && hasContent(days[key], days[key].notes.trim())).sort();
  if (!keys.length) return '';
  const blocks = [`# Diário de ${numericDate(start)} a ${numericDate(end)}`];
  for (const key of keys) {
    const { notes, tasks, closing, attachments } = days[key];
    const decisions = (closing ?? []).filter(({ kind }) => kind === 'decision');
    const title = longDate(key);
    blocks.push(`## ${title.charAt(0).toUpperCase()}${title.slice(1)}`);
    if (notes.trim()) blocks.push('### Anotações', notesMarkdown(notes));
    if (attachments?.length) blocks.push(`Anexos: ${names(attachments)}`);
    if (tasks.length) blocks.push('### Tarefas', tasks.map(taskMarkdown).join('\n'));
    if (decisions.length) blocks.push('### Decisões', decisions.map(decisionMarkdown).join('\n'));
    if (closing && !decisions.length) blocks.push('Dia fechado.');
  }
  return blocks.join('\n\n') + '\n';
}
