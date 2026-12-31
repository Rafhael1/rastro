/*
 * Blocos vivos: um trecho ```rastro guarda só um filtro, e a leitura mostra os registros do diário que ele pede.
 *
 * O diário continua sendo a única fonte. Este módulo não acessa a página, por isso os testes rodam no Node.
 */
import { isPending } from '../briefing.js';
import { projectForText, projectTag, subjectForText, subjectTag } from '../tags.js';
import { localDate } from './acervo.js';
import { BLOCK_FENCE, escapeHTML } from './markdown.js';
import { fold } from './vetores.js';

/** Por quantos dias uma tarefa concluída continua na lista. */
const RECENT_DAYS = 7;

const KINDS = new Map([
  ['tarefas', { kind: 'tasks', name: 'tarefas', filters: new Map([['projeto', 'project'], ['pessoa', 'person'], ['assunto', 'category']]) }],
  ['decisoes', { kind: 'decisions', name: 'decisões', filters: new Map([['citam', 'mention']]) }],
]);
const FILTER_LABELS = { project: 'projeto', person: 'pessoa', category: 'assunto', mention: 'citam' };
const FILTER_FIELDS = new Map([...KINDS.values()].flatMap(({ filters }) => [...filters]));

const sameName = (field, a, b) => {
  if (field === 'project') return projectTag(a) === projectTag(b);
  if (field === 'category') return fold(subjectTag(a)) === fold(subjectTag(b));
  return fold(a.trim()) === fold(b.trim());
};
/** O nome já usado que corresponde ao valor, para um filtro não criar variações de caixa ou acento. */
export const knownName = (field, value, names) => names.find((name) => sameName(field, name, value));

const filterNames = new Intl.ListFormat('pt-BR', { type: 'disjunction' });

/** Lê as linhas do bloco: o tipo na primeira e um filtro `nome: valor` em cada uma das seguintes. */
export function parseBlock(lines) {
  const [first, ...rest] = lines.map((line) => line.trim()).filter(Boolean);
  if (!first) return { error: 'Escreva tarefas ou decisões na primeira linha.' };
  const type = KINDS.get(fold(first));
  if (!type) return { error: `“${first}” não é um tipo de bloco. Use tarefas ou decisões na primeira linha.` };
  const filters = {};
  for (const line of rest) {
    const [, key = line, value] = line.match(/^([^:]+?)\s*:\s*(.*)$/) ?? [];
    const field = type.filters.get(fold(key));
    if (!field || value === undefined) return { error: `“${line}” não é um filtro de ${type.name}. Use ${filterNames.format([...type.filters.keys()].map((name) => name + ': nome'))}.` };
    if (!value) return { error: `Complete o filtro “${key}” ou apague a linha.` };
    filters[field] = value;
  }
  return { kind: type.kind, filters };
}

/** Filtros do primeiro bloco de tarefas válido da nota, ou `null`. Dizem a que projeto ou pessoa ela se refere. */
export function noteFilters(text) {
  for (const [, mark, code] of text.matchAll(/^```(.*)\n([\s\S]*?)^```/gm)) {
    if (mark.trim() !== BLOCK_FENCE) continue;
    const { kind, filters } = parseBlock(code.split('\n'));
    if (kind === 'tasks') return filters;
  }
  return null;
}

const byNewest = (days) => Object.keys(days).sort().reverse();

/** Pendências de todos os dias, do mais recente ao mais antigo, e depois as concluídas há pouco, da última à primeira. */
export function blockTasks(days, filters, today) {
  const since = new Date(today + 'T12:00');
  since.setDate(since.getDate() - RECENT_DAYS);
  const recent = localDate(since);
  const entries = byNewest(days).flatMap((date) => days[date].tasks
    .filter((task) => Object.entries(filters).every(([field, value]) => task[field] && sameName(field, task[field], value)))
    .map((task) => ({ date, task })));
  return [
    ...entries.filter(({ task }) => isPending(task)),
    ...entries.filter(({ task }) => task.status === 'done' && (task.completedOn ?? '') >= recent)
      .sort((a, b) => b.task.completedOn.localeCompare(a.task.completedOn)),
  ];
}

function cites(day, { text, context = '' }, term) {
  const project = projectForText(day.notes, text);
  if (project && projectTag(project) === projectTag(term)) return true;
  const subject = subjectForText(day.notes, text);
  if (subject && fold(subjectTag(subject)) === fold(subjectTag(term))) return true;
  const name = fold(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\d])${name}(?![\\p{L}\\d])`, 'u').test(fold(`${text} ${context}`));
}

/** Decisões dos fechamentos que citam o termo ou nasceram em uma linha desse #projeto. */
export function blockDecisions(days, { mention }) {
  return byNewest(days).flatMap((date) => (days[date].closing ?? [])
    .filter((item) => item.kind === 'decision' && (!mention || cites(days[date], item, mention)))
    .map((decision) => ({ date, decision })));
}

const MARKERS = { waiting: 'i-clock', blocked: 'i-pause', done: 'i-check' };

function taskRow({ date, task }, filters, { today, shortDate, statusLabels }) {
  const title = escapeHTML(task.title);
  const meta = [
    !filters.project && task.project,
    !filters.category && task.category,
    !filters.person && task.person && (task.status === 'waiting' ? 'Aguardando ' + task.person : task.person),
    task.status === 'blocked' && task.blockerReason,
    task.status === 'done' && task.completionNote?.trim(),
    isPending(task) && task.reviewOn && `${task.status === 'waiting' ? 'Cobrar' : 'Retomar'} em ${shortDate(task.reviewOn)}`,
    task.status === 'done' ? `Concluída em ${shortDate(task.completedOn)}` : date === today ? 'Hoje' : `Desde ${shortDate(date)}`,
  ].filter(Boolean).join(' · ');
  const options = Object.entries(statusLabels).map(([value, label]) => `<option value="${value}"${value === task.status ? ' selected' : ''}>${label}</option>`).join('');
  return `<li class="block-task ${escapeHTML(task.status)}" data-date="${escapeHTML(date)}" data-id="${escapeHTML(task.id)}">
    <span class="marker" aria-hidden="true">${MARKERS[task.status] ? `<svg><use href="#${MARKERS[task.status]}"/></svg>` : ''}</span>
    <button type="button" class="go" data-edit-day="${escapeHTML(date)}" data-task-id="${escapeHTML(task.id)}" title="Abrir em Hoje"><b>${title}</b><span>${escapeHTML(meta)}</span></button>
    <select aria-label="Status de ${title}">${options}</select></li>`;
}

function decisionRow({ date, decision }, { shortDate }) {
  const meta = [decision.context && `Por quê: ${decision.context}`, decision.revisitOn && `Revisar em ${shortDate(decision.revisitOn)}`, shortDate(date)].filter(Boolean).join(' · ');
  return `<li class="block-decision"><button type="button" class="go" data-edit-day="${escapeHTML(date)}" title="Abrir em Hoje"><b>${escapeHTML(decision.text)}</b><span>${escapeHTML(meta)}</span></button></li>`;
}

/**
 * HTML de um bloco para o modo Ler. `position` identifica o bloco na nota quando ela é refeita.
 * `context` traz o diário e os textos do aplicativo: `{ days, today, shortDate, statusLabels }`.
 */
export function renderBlock(lines, position, context) {
  const { kind, filters, error } = parseBlock(lines);
  if (error) {
    return { tasks: [], html: `<section class="block is-invalid" aria-label="Bloco com erro"><p>${escapeHTML(error)}</p><pre><code>${escapeHTML(lines.join('\n'))}</code></pre></section>` };
  }
  const name = kind === 'tasks' ? 'Tarefas' : 'Decisões';
  const description = Object.entries(filters).map(([field, value]) => `${FILTER_LABELS[field]} ${value}`).join(' · ');
  const frame = (count, body) => `<section class="block" data-block="${position}" aria-label="${escapeHTML([name, description].filter(Boolean).join(', '))}">
    <p class="block-head"><strong>${name}</strong>${description ? `<span>${escapeHTML(description)}</span>` : ''}<small>${count}</small></p>${body}</section>`;
  if (kind === 'decisions') {
    const decisions = blockDecisions(context.days, filters);
    return { tasks: [], html: frame(decisions.length, decisions.length
      ? `<ul>${decisions.map((entry) => decisionRow(entry, context)).join('')}</ul>`
      : '<p class="block-empty">Nenhuma decisão encontrada. Decisões confirmadas em Fechar o dia aparecem aqui.</p>') };
  }
  const tasks = blockTasks(context.days, filters, context.today);
  const pending = tasks.filter(({ task }) => isPending(task)).length;
  return { tasks: tasks.map(({ task }) => task.id), html: frame(`${pending} ${pending === 1 ? 'pendente' : 'pendentes'}`,
    `${tasks.length ? `<ul>${tasks.map((entry) => taskRow(entry, filters, context)).join('')}</ul>` : '<p class="block-empty">Nenhuma tarefa por aqui ainda.</p>'}
    <form class="block-add" data-filters="${escapeHTML(JSON.stringify(filters))}"><input type="text" maxlength="100" autocomplete="off" aria-label="Nova tarefa para hoje" placeholder="Nova tarefa para hoje"><button type="submit" class="plain">Adicionar</button></form>`) };
}

const TEMPLATES = [
  { label: 'Tarefas do projeto', type: 'tarefas', key: 'projeto' },
  { label: 'Tarefas da pessoa', type: 'tarefas', key: 'pessoa' },
  { label: 'Tarefas do assunto', type: 'tarefas', key: 'assunto' },
  { label: 'Decisões', type: 'decisões', key: 'citam' },
];

/** Marca do trecho de código ainda aberto antes da linha do cursor, ou `null` fora de um. */
function openFence(lines) {
  let fence = null;
  for (const line of lines) if (line.startsWith('```')) fence = fence === null ? line.slice(3).trim() : null;
  return fence;
}

/**
 * Sugestões para o texto antes do cursor: `/` no início da linha insere um bloco, e a linha de um filtro
 * completa o valor. `namesFor(field)` devolve os nomes usados no diário. `back` é quanto o cursor recua depois
 * de inserir, para completar o filtro.
 */
export function blockCompletions(before, noteName, namesFor) {
  const lines = before.split('\n');
  const line = lines.pop();
  const fence = openFence(lines);
  const slash = fence === null && line.match(/^\/([\p{L} ]*)$/u);
  if (slash) {
    return {
      typed: line.length,
      options: TEMPLATES.filter(({ label }) => fold(label).includes(fold(slash[1]))).map(({ label, type, key }) => {
        const field = FILTER_FIELDS.get(key);
        const value = knownName(field, noteName, namesFor(field)) ?? '';
        const end = '\n```\n';
        return { label, text: `\`\`\`${BLOCK_FENCE}\n${type}\n${key}: ${value}${end}`, block: true, back: value ? 0 : end.length };
      }),
    };
  }
  const filter = fence === BLOCK_FENCE && line.match(/^\s*([^:]+?)\s*:\s*(.*)$/);
  const field = filter && FILTER_FIELDS.get(fold(filter[1]));
  if (!field) return null;
  const names = namesFor(field);
  // Com o nome já completo, Enter deve quebrar a linha em vez de trocar o valor por um parecido.
  if (names.some((name) => fold(name) === fold(filter[2]))) return null;
  return { typed: filter[2].length, options: names.filter((name) => fold(name).includes(fold(filter[2]))).slice(0, 7).map((name) => ({ label: name, text: name })) };
}
