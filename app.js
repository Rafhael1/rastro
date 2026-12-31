import { hasTask, isPending, oppositeDecision, reviewsFor, titleKey } from './briefing.js';
import { initializeStorage, loadReports, loadSubjects, saveFile } from './src/desktop';
import { createAttachmentEditor, createAttachmentPreview } from './attachments.js';
import { mascotSVG } from './mascot-art.js';
import { backupText, periodMarkdown } from './diary-export.js';
import { matchesWords, matchRanges, searchWords } from './diary-search.js';
import {
  lineProjects, lineScopes, lineSubjectTags, lineTags, linesOfProject, projectForText, projectTag, resolveProject, resolveSubject,
  scopeForText, subjectTag, tagText, toggleLineTag,
} from './tags.js';

const $ = (id) => document.getElementById(id);
const icon = (name) => `<svg aria-hidden="true"><use href="#${name}"/></svg>`;
const dayFormat = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
const monthFormat = new Intl.DateTimeFormat('pt-BR', { month: 'short' });
const weekdayFormat = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' });
const clockFormat = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const firstDate = '0001-01-02';
const lastDate = '9999-12-30';

function dateKey(date) {
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function dateFromKey(key) {
  return new Date(`${key}T12:00:00`);
}

function shiftDate(key, days) {
  const date = dateFromKey(key);
  date.setDate(date.getDate() + days);
  return dateKey(date);
}

function shortDate(key) {
  const date = dateFromKey(key);
  return `${String(date.getDate()).padStart(2, '0')} ${monthFormat.format(date).replace('.', '')}`;
}

function weekdayLabel(key) {
  return weekdayFormat.format(dateFromKey(key)).replace('.', '');
}

function dateLabel(key) {
  const label = dayFormat.format(dateFromKey(key));
  return label.charAt(0).toUpperCase() + label.slice(1);
}

let today = dateKey(new Date());
let yesterday = shiftDate(today, -1);
let tomorrow = shiftDate(today, 1);
let activeDate = today;
let editingTaskId = null;
let taskDraft;
let selectedReviewId = null;
let waitingTask = null;
let closingSuggestions = [];
let closingDate;
let toastTimeout;
let toastAction = null;
let toastReturn = null;
const closingKinds = { decision: 'Decisão', task: 'Tarefa', blocker: 'Bloqueio', waiting: 'Aguardando', update: 'Atualizar tarefa' };

function newId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, '0')).join('');
}

function newTask(title, category, status = 'open') {
  return { id: newId(), title, category, status };
}

function logTaskEvent(task, event) {
  task.history = [...(task.history ?? []), event].slice(-50);
}

function scheduleReview(task, date, onDate) {
  task.reviewOn = date;
  logTaskEvent(task, { on: onDate, kind: 'review', to: date });
}

function setTaskStatus(task, status, onDate, reason = '', completionNote) {
  const previous = task.status;
  task.status = status;
  if (status !== previous) logTaskEvent(task, { on: onDate, kind: 'status', from: previous, to: status });
  if (status === 'done' && previous !== 'done') task.completedOn = onDate;
  if (status !== 'done') {
    delete task.completedOn;
    delete task.completionNote;
  } else if (completionNote !== undefined) {
    const note = completionNote.trim().slice(0, 500);
    if (note) task.completionNote = note;
    else delete task.completionNote;
  }
  if (status === 'blocked') {
    if (previous !== 'blocked') {
      task.blockedOn = onDate;
      delete task.unblockedOn;
    }
    task.blockerReason = reason;
  }
  if (status !== 'blocked' && previous === 'blocked') task.unblockedOn = onDate;
  if (status === 'open' && previous !== 'open') delete task.question;
  if (status !== previous) delete task.reviewOn;
}

/** @type {import('./src/desktop').Diary} */
const days = {};
const storage = initializeStorage(days, (status) => {
  const labels = {
    loading: 'Abrindo diário…',
    saving: 'Salvando…',
    saved: 'Salvo neste dispositivo',
    error: 'Alterações pendentes',
    full: 'Armazenamento cheio. Remova anexos para salvar.',
  };
  const failed = status === 'error' || status === 'full';
  $('save-status').dataset.state = failed ? 'error' : status;
  $('save-status').querySelector('span').textContent = labels[status];
  $('retry-save').hidden = !failed;
});

export function flushDiary() { return storage.flush(); }

function persist() {
  void storage.flush().catch(() => {
    // The status and retry control stay visible until the save succeeds.
  });
}

async function startDiary() {
  try {
    await storage.load();
    renderDay();
    $('rastro-app').inert = false;
  } catch {
    $('startup-error').hidden = false;
  }
}

function activeDay() {
  return days[activeDate] ??= { notes: '', tasks: [] };
}

const previewAttachment = createAttachmentPreview($('attachment-dialog'));
const noteAttachments = createAttachmentEditor($('notes-attachments'), previewAttachment);
const taskAttachments = createAttachmentEditor($('task-attachments'), previewAttachment);

function hasRecord(day, notes = day.notes) {
  return notes || day.tasks.length || day.closing || day.attachments?.length;
}

function dayName(key) {
  if (key === today) return 'Hoje';
  if (key === yesterday) return 'Ontem';
  if (key === tomorrow) return 'Amanhã';
  return dateLabel(key).split(',')[0];
}

/** “Hoje · seg, 21 dez”; o ano aparece quando não é o atual. */
function dayTitle(key) {
  const date = `${weekdayLabel(key)}, ${shortDate(key)}${key.slice(0, 4) === today.slice(0, 4) ? '' : ` ${key.slice(0, 4)}`}`;
  return key >= yesterday && key <= tomorrow ? `${dayName(key)} · ${date}` : date.charAt(0).toUpperCase() + date.slice(1);
}

function escapeHTML(value) {
  return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function renderRecent() {
  const records = Object.keys(days).filter((key) => hasRecord(days[key], days[key].notes.trim()));
  const ordered = [...new Set([today, ...records])].sort().reverse();
  const renderLinks = (keys) => keys.map((key) => `
    <button class="recent-link" type="button" data-date="${escapeHTML(key)}" ${key === activeDate ? 'aria-current="date"' : ''}>
      <span>${dayName(key)}</span><span class="recent-date">${shortDate(key)}${key.slice(0, 4) === today.slice(0, 4) ? '' : ` ${escapeHTML(key.slice(0, 4))}`}</span>
    </button>`).join('');
  $('history-days').innerHTML = renderLinks(ordered);
  renderTrail();
}

function renderTrail() {
  const monday = shiftDate(activeDate, -((dateFromKey(activeDate).getDay() + 6) % 7));
  $('day-trail').innerHTML = Array.from({ length: 7 }, (_, index) => shiftDate(monday, index)).map((key) => {
    const day = days[key];
    const tasks = day?.tasks.filter((task) => task.status !== 'moved') ?? [];
    const done = tasks.filter((task) => task.status === 'done').length;
    const hasNotes = Boolean(day?.notes.trim());
    const summary = [
      hasNotes && 'Anotações',
      tasks.length && `${tasks.length} ${tasks.length === 1 ? 'tarefa' : 'tarefas'}`,
      done && `${done} ${done === 1 ? 'concluída' : 'concluídas'}`,
    ].filter(Boolean).join(' · ') || 'Sem registros';
    const marks = [
      hasNotes ? '<i data-kind="note"></i>' : '',
      ...tasks.slice(0, 5).map((_, index) => `<i data-kind="${index < done ? 'done' : 'task'}"></i>`),
    ].join('');
    const outside = key < firstDate || key > lastDate;
    return `<li><button type="button" class="trail-day" data-date="${key}" ${outside ? 'disabled' : ''}
      ${key === activeDate ? 'aria-current="date"' : ''} ${key === today ? 'data-today' : ''} title="${summary}" aria-label="${dateLabel(key)}, ${summary.toLocaleLowerCase('pt-BR').replaceAll(' ·', ',')}">
      <span class="trail-weekday">${weekdayLabel(key)}</span>
      <span class="trail-number">${dateFromKey(key).getDate()}</span>
      <span class="trail-marks" aria-hidden="true">${marks}</span>
    </button></li>`;
  }).join('');
}

/** O texto espelhado no CSS define a altura do campo. */
function fitNotes() {
  $('notes-field').dataset.text = $('notes').value;
}

function renderWordCount() {
  const notes = $('notes').value.trim();
  const words = notes ? notes.split(/\s+/).length : 0;
  $('word-count').textContent = `${words} ${words === 1 ? 'palavra' : 'palavras'}`;
}

const statusLabels = { open: 'Em aberto', waiting: 'Aguardando', blocked: 'Bloqueada', done: 'Concluída' };

function statusOptions(current) {
  return Object.entries(statusLabels).map(([value, label]) =>
    `<option value="${value}" ${current === value ? 'selected' : ''}>${label}</option>`).join('');
}

$('task-status').innerHTML = statusOptions('open');

function taskClassification({ project, category: subject }) {
  const tone = [...subject.toLocaleLowerCase('pt-BR')].reduce((sum, char) => sum + char.codePointAt(0), 0) % 3;
  return (project ? `<span class="task-project"><span class="sr-only">Projeto </span>${escapeHTML(project)}</span>` : '')
    + (subject ? `<span class="task-subject" data-tone="${tone}"><span class="sr-only">Assunto </span>${escapeHTML(subject)}</span>` : '');
}

function completionPreview(task) {
  if (task.status !== 'done' || !task.completionNote) return '';
  const collapsed = task.completionNote.replace(/\s+/gu, ' ').trim();
  if (!collapsed) return '';
  const truncated = collapsed.length > 120 ? `${collapsed.slice(0, 120).trimEnd()}…` : collapsed;
  return `<span class="task-completion-preview">${escapeHTML(truncated)}</span>`;
}

let notesBridge = null;
function findNote(name) {
  return notesBridge?.find(name) ?? null;
}

function connectNotes(bridge) {
  notesBridge = bridge;
  $('search-title').textContent = 'Buscar';
  $('search-query').placeholder = 'Nota, anotação, tarefa, pessoa ou decisão';
  $('search-query').setAttribute('aria-label', 'Buscar dia ou nota');
  renderDiaryNoteLinks();
  renderTasks();
  if (!$('projects-view').hidden) renderProjects();
}

function diaryLinkTargets(text = '') {
  const seen = new Set();
  const targets = [];
  for (const match of text.matchAll(/\[\[([^\]|#\n]+)(?:[|#][^\]\n]*)?\]\]/g)) {
    const clean = match[1].trim();
    const key = clean.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    if (clean && !seen.has(key)) { seen.add(key); targets.push(clean); }
  }
  return targets;
}

function renderDiaryNoteLinks() {
  const bar = $('diary-note-links');
  if (!bar) return;
  const targets = notesBridge ? diaryLinkTargets(activeDay().notes) : [];
  bar.hidden = !targets.length;
  if (!targets.length) { bar.innerHTML = ''; return; }
  bar.innerHTML = '<span class="diary-links-label">Ligações</span>' + targets.map((target) => {
    const found = notesBridge.find(target);
    const label = found ? found.name : target;
    return `<button type="button" class="source-chip${found ? '' : ' is-missing-note'}" data-open-note="${escapeHTML(target)}" title="${found ? 'Abrir nota em Notas' : 'Criar nota em Notas'}">${icon('notebook')} ${escapeHTML(label)}</button>`;
  }).join('');
}

function taskNoteChips(task) {
  if (!notesBridge) return '';
  const matches = [];
  for (const value of [task.person, task.project]) {
    const found = value && notesBridge.find(value);
    if (found && !matches.some((item) => item.id === found.id)) matches.push(found);
  }
  if (!matches.length) return '';
  if (matches.length === 1) {
    return `<button type="button" class="source-chip" data-open-note="${escapeHTML(matches[0].name)}">${icon('notebook')} Abrir nota</button>`;
  }
  return matches.map((item) => `<button type="button" class="source-chip" data-open-note="${escapeHTML(item.name)}">${icon('notebook')} Nota: ${escapeHTML(item.name)}</button>`).join('');
}

/** Símbolo do status ao lado do título. O seletor da linha é o único controle e já nomeia o status. */
const statusIcons = { waiting: 'clock', blocked: 'pause', done: 'check' };

function renderTasks() {
  renderProjectBar();
  const tasks = activeDay().tasks.filter((task) =>
    (!dayProject || sameProject(task.project, dayProject))
    && (!daySubject || sameSubject(task.category, daySubject)));
  const done = tasks.filter((task) => task.status === 'done').length;
  const blocked = tasks.filter((task) => task.status === 'blocked').length;
  const waiting = tasks.filter((task) => task.status === 'waiting').length;
  const total = tasks.filter((task) => task.status !== 'moved').length;
  $('task-summary').hidden = !total;
  $('task-summary').textContent = [
    `${done} de ${total} ${total === 1 ? 'tarefa concluída' : 'tarefas concluídas'}`,
    waiting && `${waiting} aguardando`,
    blocked && `${blocked} ${blocked === 1 ? 'bloqueada' : 'bloqueadas'}`,
  ].filter(Boolean).join(' · ');
  $('task-list').innerHTML = tasks.map((task) => {
    const { id, title, status, movedTo, reviewOn, blockerReason, completionNote, person, attachments } = task;
    const safeTitle = escapeHTML(title);
    return `
      <li class="task-row ${escapeHTML(status)}" data-id="${escapeHTML(id)}">
        ${status === 'moved' ? `<span class="task-marker" role="img" aria-label="Reprogramada">${icon('return')}</span>` : `<span class="task-marker" aria-hidden="true">${statusIcons[status] ? icon(statusIcons[status]) : ''}</span>`}
        <div class="task-copy">
          <span class="task-name">${safeTitle}</span>
          <div class="task-meta">
            ${taskClassification({ project: dayProject ? '' : task.project, category: daySubject ? '' : task.category })}
            ${person ? `<span>${status === 'waiting' ? 'Aguardando ' : ''}${escapeHTML(person)}</span>` : ''}
            ${isPending({ status }) && reviewOn ? `<span>${status === 'waiting' ? 'Cobrar' : 'Retomar'} em ${shortDate(reviewOn)}</span>` : ''}
            ${status === 'moved' ? `<span>Reprogramada para ${shortDate(movedTo)}</span>` : ''}
            ${attachments?.length ? `<button type="button" class="attachment-count" data-action="attachments" aria-label="Anexos de ${safeTitle}">${icon('paperclip')} ${attachments.length} ${attachments.length === 1 ? 'anexo' : 'anexos'}</button>` : ''}
            ${taskNoteChips(task)}
          </div>
          ${status === 'blocked' ? blockerReason
            ? `<span class="blocker-note">${escapeHTML(blockerReason)}</span>`
            : '<button type="button" class="reason-link" data-action="reason">Adicionar motivo</button>' : ''}
          ${status === 'done' ? completionNote?.trim()
            ? `<span class="completion-note">${escapeHTML(completionNote.trim())}</span>`
            : '<button type="button" class="reason-link completion-note-link" data-action="completion-note">Adicionar anotação</button>' : ''}
        </div>
        ${status === 'moved' ? '' : `<select class="row-status" aria-label="Status de ${safeTitle}">${statusOptions(status)}</select>`}
        <button type="button" class="icon-button task-edit" data-action="edit" aria-label="Editar ${safeTitle}" title="Editar tarefa">${icon('pen')}</button>
      </li>`;
  }).join('') || `<li class="empty-tasks">${daySubject ? 'Nenhuma tarefa deste assunto neste dia.' : dayProject ? 'Nenhuma tarefa deste projeto neste dia.' : 'Nenhuma tarefa neste dia.'}</li>`;
}

function classificationKey(value = '') {
  return value.toLocaleLowerCase('pt-BR');
}

function classificationOptions(tasks, field) {
  const names = new Map();
  for (const task of tasks) {
    const name = task[field];
    if (name && !names.has(classificationKey(name))) names.set(classificationKey(name), name);
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

/** As anotações do dia aberto sem o #projeto ou ##assunto que está sendo digitado no cursor. */
function settledNotes(date) {
  const field = $('notes');
  const notes = days[date]?.notes ?? '';
  if (date !== activeDate || document.activeElement !== field || field.value !== notes) return notes;
  const caret = field.selectionStart;
  const typing = notes.slice(0, caret).match(/(?:^|\s)#{1,2}[\p{L}\p{N}_-]*$/u);
  return typing ? notes.slice(0, caret - typing[0].length) + notes.slice(caret) : notes;
}

/** Projetos das tarefas e #projetos das anotações, dos mais usados aos menos usados. */
function knownProjects() {
  const counts = new Map();
  const add = (name, weight = 1) => {
    const entry = counts.get(projectTag(name)) ?? { name, count: 0 };
    entry.count += weight;
    counts.set(projectTag(name), entry);
  };
  for (const day of Object.values(days)) for (const task of day.tasks) if (task.project) add(task.project);
  // As marcações do dia aberto não mudam a ordem, para os atalhos ⌥1–9 ficarem estáveis enquanto você escreve.
  for (const date of Object.keys(days)) for (const tag of lineTags(settledNotes(date))) add(tag, date === activeDate ? 0 : 1);
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR')).map(({ name }) => name);
}

/** O projeto da linha das anotações em que o trecho começa, com o nome já usado nas tarefas. */
function notesProject(date, text) {
  const tag = projectForText(days[date]?.notes ?? '', text);
  return tag ? resolveProject(tag, knownProjects()) : null;
}

function projectSubjects(project) {
  if (!project) return [];
  const counts = new Map();
  const add = (name, weight = 1) => {
    if (!name) return;
    const key = subjectTag(name);
    const entry = counts.get(key) ?? { name, count: 0 };
    entry.count += weight;
    counts.set(key, entry);
  };
  for (const day of Object.values(days)) {
    for (const task of day.tasks) {
      if (task.project && sameProject(task.project, project) && task.category) add(task.category);
    }
  }
  for (const date of Object.keys(days)) {
    const weight = date === activeDate ? 0 : 1;
    for (const scope of lineScopes(settledNotes(date))) {
      if (scope.project && sameProject(scope.project, project) && scope.subject) add(scope.subject, weight);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR')).map(({ name }) => name);
}

/** O projeto e o assunto da linha das anotações em que o trecho começa, com os nomes já usados. */
function notesScope(date, text) {
  const scope = scopeForText(days[date]?.notes ?? '', text);
  const project = scope.project ? resolveProject(scope.project, knownProjects()) : null;
  const subject = project && scope.subject ? resolveSubject(scope.subject, projectSubjects(project)) : null;
  return { project, subject };
}

let dayProject = '';
let daySubject = '';

function sameProject(a = '', b = '') {
  return projectTag(a) === projectTag(b);
}

function sameSubject(a = '', b = '') {
  return subjectTag(a) === subjectTag(b);
}

function renderProjectBar() {
  const { notes, tasks } = activeDay();
  const scopes = lineScopes(settledNotes(activeDate));
  const present = [...scopes.map(({ project }) => project), ...tasks.map((task) => task.project)].filter(Boolean);
  const known = knownProjects();
  const names = [...new Map(present.map((tag) => [projectTag(tag), resolveProject(tag, known)])).values()];
  if (dayProject && !names.some((name) => sameProject(name, dayProject))) dayProject = '';
  const bar = $('project-bar');
  bar.hidden = !names.length;
  bar.innerHTML = names.length ? [['', 'Tudo'], ...names.map((name) => [name, `#${tagText(name)}`])].map(([value, label]) =>
    `<button type="button" class="project-chip" data-project="${escapeHTML(value)}" aria-pressed="${sameProject(value, dayProject) && Boolean(value) === Boolean(dayProject)}">${escapeHTML(label)}</button>`).join('') : '';

  const subjectBar = $('subject-bar');
  const projectSubjectTags = dayProject ? [
    ...scopes.filter((scope) => scope.project && sameProject(scope.project, dayProject) && scope.subject).map((scope) => scope.subject),
    ...tasks.filter((task) => sameProject(task.project, dayProject) && task.category).map((task) => task.category),
  ] : [];
  const knownSubjects = dayProject ? projectSubjects(dayProject) : [];
  const subjectNames = [...new Map(projectSubjectTags.map((tag) => [subjectTag(tag), resolveSubject(tag, knownSubjects)])).values()];
  if (!dayProject || !subjectNames.length || (daySubject && !subjectNames.some((name) => sameSubject(name, daySubject)))) {
    daySubject = '';
  }
  subjectBar.hidden = !subjectNames.length;
  subjectBar.innerHTML = subjectNames.length ? [['', 'Todos os assuntos'], ...subjectNames.map((name) => [name, `##${tagText(name)}`])].map(([value, label]) =>
    `<button type="button" class="project-chip" data-subject="${escapeHTML(value)}" aria-pressed="${sameSubject(value, daySubject) && Boolean(value) === Boolean(daySubject)}">${escapeHTML(label)}</button>`).join('') : '';

  const filtered = $('notes-filtered');
  $('notes-field').hidden = Boolean(dayProject);
  filtered.hidden = !dayProject;
  filtered.innerHTML = dayProject ? linesOfProject(notes, dayProject, daySubject).map(({ text, start }) =>
    `<li><button type="button" data-start="${start}">${escapeHTML(text)}</button></li>`).join('')
    || `<li class="empty-tasks">${daySubject ? 'Nenhuma anotação deste assunto neste dia.' : 'Nenhuma anotação deste projeto neste dia.'}</li>` : '';
}

function setClassificationFilter(filter, options, defaultLabel) {
  const selected = filter.value;
  filter.replaceChildren(new Option(defaultLabel, ''), ...options.map((name) => new Option(name, classificationKey(name))));
  if (options.some((name) => classificationKey(name) === selected)) filter.value = selected;
}

function renderProjects() {
  const entries = Object.keys(days).sort().reverse().flatMap((date) =>
    days[date].tasks.filter((task) => task.project || task.category).map((task) => ({ date, task })));
  const projectFilter = $('project-filter');
  const subjectFilter = $('subject-filter');
  const projectOptions = classificationOptions(entries.map(({ task }) => task), 'project');
  setClassificationFilter(projectFilter, projectOptions, 'Todos os projetos');
  const projectEntries = entries.filter(({ task }) => !projectFilter.value || classificationKey(task.project) === projectFilter.value);
  setClassificationFilter(subjectFilter, classificationOptions(projectEntries.map(({ task }) => task), 'category'), 'Todos os assuntos');
  const results = projectEntries.filter(({ task }) => !subjectFilter.value || classificationKey(task.category) === subjectFilter.value);
  $('project-task-count').textContent = `${results.length} ${results.length === 1 ? 'tarefa' : 'tarefas'}`;
  const selectedProject = projectFilter.value && projectOptions.find((name) => classificationKey(name) === projectFilter.value);
  const projectNote = selectedProject && findNote(selectedProject);
  const openProjectBtn = $('open-project-note');
  if (openProjectBtn) {
    openProjectBtn.hidden = !projectNote;
    if (projectNote) openProjectBtn.dataset.openNote = projectNote.name;
  }
  const projectLinks = $('project-note-links');
  if (projectLinks) {
    const linkedProjects = !projectFilter.value && notesBridge
      ? projectOptions.map((name) => findNote(name)).filter((found, idx, arr) => found && arr.findIndex((x) => x.id === found.id) === idx)
      : [];
    projectLinks.hidden = !linkedProjects.length;
    projectLinks.innerHTML = linkedProjects.length
      ? '<span class="diary-links-label">Notas de projetos</span>' + linkedProjects.map((found) => `<button type="button" class="source-chip" data-open-note="${escapeHTML(found.name)}">${icon('notebook')} ${escapeHTML(found.name)}</button>`).join('')
      : '';
  }
  $('project-task-list').innerHTML = results.map(({ date, task }) => `
    <li>
      <button class="project-task-link" type="button" data-date="${escapeHTML(date)}" data-task-id="${escapeHTML(task.id)}">
        <span class="task-copy"><span class="task-name">${escapeHTML(task.title)}</span>
          ${completionPreview(task)}
          <span class="task-meta">${taskClassification(task)}<span>${statusLabels[task.status] ?? 'Reprogramada'}</span></span>
        </span>
        <time datetime="${escapeHTML(date)}">${dateFromKey(date).toLocaleDateString('pt-BR')}</time>
        ${icon('right')}
      </button>
    </li>`).join('') || '<li class="empty-tasks">Nenhuma tarefa com projeto ou assunto.</li>';
}

function pendingReview(onDate = activeDate) {
  return reviewsFor(days, onDate);
}

function reviewDeck(pending) {
  const selected = pending.find(({ task }) => task.id === selectedReviewId);
  return { selected, others: pending.filter((entry) => entry !== selected) };
}

function reviewReason({ key, task }) {
  if (task.reviewOn) return `${task.status === 'waiting' ? 'Aguardando ' + escapeHTML(task.person) + ' · ' : ''}${task.reviewOn < activeDate ? 'Atrasada' : 'Agendada'} · ${shortDate(task.reviewOn)}`;
  return key === shiftDate(activeDate, -1) ? `Em aberto desde ontem · ${shortDate(key)}` : `Em aberto desde ${shortDate(key)}`;
}

function reviewPrompt(entry, others) {
  if (!entry) return reviewList(others);
  const { key, task } = entry;
  const question = task.status === 'waiting' ? `${task.person} já respondeu?` : task.question ?? (task.deferrals >= 3 ? 'O que está impedindo esta tarefa de avançar?'
    : task.status === 'blocked' ? 'Esta tarefa ainda está bloqueada?'
      : 'Você conseguiu concluir esta tarefa?');
  return `
    <div class="prompt">
      <div class="prompt-header">${reviewReason(entry)}</div>
      <h3 tabindex="-1">${escapeHTML(question)}</h3>
      ${task.source?.text.replace(/[.!?]+$/u, '') === task.title ? '' : `<p>${escapeHTML(task.title)}</p>`}
      ${task.project || task.category ? `<div class="task-meta">${taskClassification(task)}</div>` : ''}
      ${task.source ? `<blockquote>${escapeHTML(task.source.text)}</blockquote>` : ''}
      ${task.status === 'blocked' && task.blockerReason && task.blockerReason !== task.source?.text ? `<p class="review-blocker">${escapeHTML(task.blockerReason)}</p>` : ''}
      <button class="source-link" type="button" data-review-source>${icon('book')} Ver anotação de ${shortDate(task.source?.date ?? key)}</button>
      <label class="sr-only" for="review-completion-note">Anotação de conclusão (opcional)</label>
      <textarea id="review-completion-note" class="review-completion-note" rows="2" maxlength="500" placeholder="Anotação de conclusão (opcional)"></textarea>
      <div class="prompt-actions">
        <button class="button button-new" type="button" data-review="done">${icon('check')} ${task.status === 'waiting' ? 'Recebi e concluí' : 'Concluir'}</button>
        ${task.status === 'waiting' ? '<button class="button button-secondary" type="button" data-review="open">Recebi, agora depende de mim</button>' : ''}
        ${task.status === 'blocked' ? '<button class="button button-secondary" type="button" data-review="open">Desbloquear</button>' : ''}
        ${key < activeDate ? `<button class="button button-secondary" type="button" data-review="carry">${icon('return')} Trazer para este dia</button>` : ''}
        <button class="button button-quiet wait-button" type="button" data-review="wait" ${activeDate === lastDate ? 'disabled' : ''}>${icon('clock')} Reagendar retomada</button>
        ${task.status === 'blocked' || task.deferrals >= 3 ? `<button class="button button-new next-step-button" type="button" data-unblock="${escapeHTML(task.id)}">${icon('spark')} Pensar no próximo passo</button>` : ''}
      </div>
    </div>
    ${reviewList(others)}`;
}

function reviewList(others) {
  return others.length ? `<ul class="review-queue">${others.map((item) => `
      <li><button type="button" data-review-select="${escapeHTML(item.task.id)}"><span><small>${reviewReason(item)}</small>${escapeHTML(item.task.title)}</span>${icon('right')}</button></li>`).join('')}</ul>` : '';
}

function renderAssistant() {
  const pending = pendingReview();
  const { selected, others } = reviewDeck(pending);
  const decisions = activeDate === today ? Object.entries(days).flatMap(([date, day]) =>
    (day.closing ?? []).filter((item) => item.kind === 'decision' && item.revisitOn && item.revisitOn <= today)
      .map((item) => ({ date, item }))) : [];
  const count = pending.length + decisions.length;
  $('review-panel').hidden = !count;
  $('assistant-count').textContent = String(count);
  $('assistant-content').innerHTML = reviewPrompt(selected, others);
  $('decision-reviews').innerHTML = decisions.map(({ date, item }) =>
    `<li><button type="button" data-revisit="${escapeHTML(item.text)}"><span><small>Revisar decisão de ${shortDate(date)}</small>${escapeHTML(item.text)}</span>${icon('right')}</button></li>`).join('');
}

$('decision-reviews').addEventListener('click', (event) => {
  const button = event.target.closest('[data-revisit]');
  if (!button) return;
  $('go-people').click();
  $('decision-filter').value = button.dataset.revisit;
  $('decision-filter').dispatchEvent(new Event('input'));
  $('decisions-heading').focus();
});

function renderClosing() {
  const { closing } = activeDay();
  const decisions = closing?.filter(({ kind }) => kind === 'decision') ?? [];
  $('closing-action').textContent = closing ? 'Revisar fechamento' : 'Fechar o dia';
  $('closing-decisions').hidden = !decisions.length;
  $('closing-decisions').innerHTML = decisions.map(({ text }) => `<li><small>Decisão</small>${escapeHTML(text)}</li>`).join('');
  const next = shiftDate(activeDate, 1);
  const count = pendingReview(next).length;
  $('tomorrow-label').textContent = activeDate === lastDate ? 'Última data do diário' : `${next === tomorrow ? 'Amanhã' : shortDate(next)} · ${count} ${count === 1 ? 'pendência' : 'pendências'}`;
}

function waitingDate(text) {
  const weekday = text.match(/\baté (?:a )?(domingo|segunda|terça|quarta|quinta|sexta|sábado)(?:-feira)?$/iu);
  if (!weekday) return '';
  const target = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'].indexOf(weekday[1].toLowerCase());
  const date = shiftDate(activeDate, (target - dateFromKey(activeDate).getDay() + 7) % 7);
  return date.length === 10 && date <= lastDate ? date : '';
}

function classifyNote(text, previous) {
  const sentence = text.replace(/[.!?]+$/u, '');
  if (text.endsWith('?')) return null;
  const waiting = sentence.match(/^(?:[OA] )?(\p{Lu}[\p{L}-]+) ficou de (.{3,})$/u);
  if (waiting) {
    const person = /^(Ele|Ela)$/u.test(waiting[1])
      ? previous?.match(/^Conversei com (?:[oa] )?(\p{Lu}[\p{L}-]+)(?: sobre |[.!]|$)/u)?.[1] ?? ''
      : waiting[1];
    return { kind: 'waiting', text, person, title: person ? `${person} ficou de ${waiting[2]}` : sentence };
  }
  if (/^(?:aguardo|aguardando)\s+/iu.test(sentence)) return { kind: 'waiting', text, title: sentence, person: '' };
  if (/^(?:bloqueio\s*:|(?:estou |estamos )?bloquead[oa]s?\b)|\b(?:depende|dependemos) (?:d[aeo]s?|que)\s/iu.test(sentence)
      && !/\b(?:não|nunca|já|resolvid[oa])\b/iu.test(sentence)) {
    const handoff = sentence.match(/\bdepende\s+d([ao]s?)\s+(.+?)\s+que\s+([oa])\s+(.+?)\s+vai\s+enviar$/iu);
    let question = 'O bloqueio foi resolvido?';
    if (handoff) {
      const [, article, item, personArticle, person] = handoff;
      question = `${personArticle.toUpperCase()} ${person} enviou ${article} ${item}?`;
    }
    return { kind: 'blocker', text, title: sentence, question };
  }
  if (/^(?:decisão\s*:|decidimos\b|ficou combinad[oa]\b|acordamos\b|definimos\b)/iu.test(sentence)) {
    return { kind: 'decision', text, previous: oppositeDecision(days, activeDate, text) };
  }
  const action = sentence.match(/^(?:tarefa\s*:|(?:ainda\s+)?(?:precisamos|preciso|falta|vou|vamos)\s+|próximo passo\s*:)\s*(.+)$/iu);
  if (action) {
    const title = action[1][0].toLocaleUpperCase('pt-BR') + action[1].slice(1);
    return { kind: 'task', text, title };
  }
  return null;
}

function suggestClosing() {
  const { notes, closing = [] } = activeDay();
  const saved = new Set(closing.map(({ text }) => text));
  for (const day of Object.values(days)) {
    for (const task of day.tasks) {
      if (task.source?.date === activeDate) saved.add(task.source.text);
    }
  }
  const titles = new Set();
  const excerpts = notes.split(/\n+|(?<=[.!?])\s+/u)
    .map((line) => line.trim().replace(/^(?:[-•]\s+|\d{1,2}:\d{2}\s+)/u, ''));
  return excerpts.map((text, index) => {
    if (saved.has(text)) return null;
    saved.add(text);
    return classifyNote(text, excerpts[index - 1]);
  }).filter((item) => {
    if (!item) return false;
    if (!item.title) return true;
    const key = titleKey(item.title);
    if (hasTask(days, activeDate, item.title) || titles.has(key)) return false;
    titles.add(key);
    return true;
  });
}

export function reviewTitle(update) {
  return [update.title, update.project, update.category, shortDate(update.key)].filter(Boolean).join(' · ');
}

export function currentTask(update) {
  return activeDate === update.date && days[update.key]?.tasks.find((task) =>
    task.id === update.id && task.status === update.from && task.title === update.title
    && task.project === update.project && task.category === update.category
    && task.person === update.person && task.reviewOn === update.reviewOn && task.blockerReason === update.reason);
}

export function openClosing(proposals) {
  closingDate = activeDate;
  $('closing-error').textContent = '';
  const updates = proposals.filter(({ update }) => update && currentTask(update)).map(({ update, evidence }) => ({ kind: 'update', text: evidence.text, update }));
  const local = suggestClosing().filter((item) => item.kind === 'decision' || !updates.some(({ text }) => text === item.text));
  const followUps = proposals.filter(({ create, update }) => create && (!update || currentTask(update)) && !hasTask(days, activeDate, create.title)
    && !local.some(({ title }) => title && titleKey(title) === titleKey(create.title)))
    .map(({ create, evidence }) => ({
      kind: create.status === 'waiting' && create.person ? 'waiting' : create.status === 'blocked' ? 'blocker' : 'task',
      title: create.title,
      person: create.person ?? '',
      text: evidence.text,
    }));
  closingSuggestions = [...updates, ...local, ...followUps];
  $('skip-closing').hidden = !closingSuggestions.length || Boolean(activeDay().closing);
  const next = shiftDate(activeDate, 1);
  $('closing-instructions').hidden = !closingSuggestions.length;
  $('closing-suggestions').innerHTML = closingSuggestions.map(({ kind, text, title, person, update, previous }, index) => `
    <div class="closing-item" data-closing-item>
      <label class="closing-choice"><input type="checkbox" name="suggestion" value="${index}" checked>
        <span><small data-kind="${kind}">${closingKinds[kind]}</small><strong>${escapeHTML(update ? reviewTitle(update) : text)}</strong></span>
      </label>
      ${previous ? `<p><span class="bico-voice">Bico · </span>Confira a decisão de ${shortDate(previous.key)} — ${escapeHTML(previous.text)}</p>` : ''}
      ${update ? `<p>${escapeHTML(text)}</p><label for="change-${index}">Novo status</label>
        <select id="change-${index}"><option value="done" ${update.to === 'done' ? 'selected' : ''}>Concluída</option><option value="open" ${update.to === 'open' ? 'selected' : ''}>Em aberto</option></select>
        <div class="closing-done-fields" id="closing-done-${index}" ${update.to === 'done' ? '' : 'hidden'}><label for="closing-completion-${index}">Anotação de conclusão <span>(opcional)</span></label><textarea id="closing-completion-${index}" rows="2" maxlength="500" placeholder="O que foi entregue ou decidido?" ${update.to === 'done' ? '' : 'disabled'}></textarea></div>` : ''}
      ${title ? `<div class="closing-date"><label for="title-${index}">Tarefa</label><input required maxlength="100" pattern=".*\\S.*" id="title-${index}" value="${escapeHTML(title.slice(0, 100))}"></div>` : ''}
      ${kind === 'waiting' ? `<div class="closing-date"><label for="person-${index}">Quem?</label><input required pattern=".*\\S.*" id="person-${index}" maxlength="60" value="${escapeHTML(person)}"></div>` : ''}
      ${kind === 'decision' ? `
        <div class="closing-date closing-context"><label for="closing-context-${index}">Por quê <span>(opcional)</span></label>
        <input id="closing-context-${index}" maxlength="200" placeholder="Motivo ou contexto"></div>
        <div class="closing-date"><label for="closing-revisit-${index}">Revisar em <span>(opcional)</span></label>
        <input type="date" id="closing-revisit-${index}" min="${next}" max="${lastDate}"></div>` : ''}
      ${kind === 'blocker' || kind === 'waiting' ? `
        <div class="closing-date"><label for="closing-date-${index}">Retomar em (opcional)</label>
        <input type="date" id="closing-date-${index}" value="${kind === 'waiting' ? waitingDate(title) : ''}" min="${activeDate}" max="${lastDate}"></div>` : ''}
    </div>`).join('') || (activeDay().closing
    ? '<p class="closing-empty">Fechamento confirmado. Nenhuma sugestão nova.</p>'
    : '<p class="closing-empty">Nenhuma sugestão nova. Você pode confirmar o fechamento com os registros que já tem.</p>');
  renderClosingAction();
  document.dispatchEvent(new Event('rastro:closing-open'));
  $('closing-dialog').showModal();
}

export function renderClosingAction() {
  const hasSelection = $('closing-form').querySelector('input[type="checkbox"]:checked');
  $('confirm-closing').textContent = activeDay().closing
    ? (hasSelection ? 'Salvar sugestões' : 'Voltar')
    : 'Confirmar fechamento';
}

function renderNotes() {
  const day = activeDay();
  if ($('notes').value !== day.notes) $('notes').value = day.notes;
  fitNotes();
  noteAttachments.show(day, () => {
    persist();
    renderRecent();
  });
  renderWordCount();
  renderDiaryNoteLinks();
}

function renderDay() {
  $('day-title').textContent = dayTitle(activeDate);
  renderNotes();
  $('previous-day').disabled = activeDate === firstDate;
  $('next-day').disabled = activeDate === lastDate;
  $('go-tomorrow').disabled = activeDate === lastDate;
  renderRecent();
  renderTasks();
  renderAssistant();
  renderClosing();
  document.dispatchEvent(new Event('rastro:day'));
}

function showWorkspace(view) {
  $('search-dialog').close();
  const settingsView = $('settings-view');
  const leavingSettings = view !== 'settings' && !settingsView.hidden;
  for (const [name, navId] of [['diary', 'go-today'], ['projects', 'go-projects'], ['people', 'go-people'], ['timelines', 'go-timelines'], ['intelligence', 'go-intelligence'], ['notes', 'open-notes'], ['settings', 'open-settings']]) {
    const selected = view === name;
    $(name + '-view').hidden = !selected;
    const element = $(navId);
    element.classList.toggle('nav-active', selected);
    if (selected) element.setAttribute('aria-current', 'page');
    else element.removeAttribute('aria-current');
  }
  if (leavingSettings) settingsView.dispatchEvent(new Event('rastro:settings-close'));
}

function navigate(key) {
  activeDate = key;
  selectedReviewId = null;
  showWorkspace('diary');
  renderDay();
  setNavigation(false);
}

function refreshToday() {
  const current = dateKey(new Date());
  if (current === today) return;
  const isEditing = document.activeElement === $('notes') || document.querySelector('dialog[open]');
  if (activeDate === today && !isEditing) activeDate = current;
  today = current;
  yesterday = shiftDate(today, -1);
  tomorrow = shiftDate(today, 1);
  renderDay();
}

/**
 * Aviso curto. O Bico fala em `ok`, `celebrate` e `unsure`; em `error`, a falha é do app e ele fica de fora.
 * Com `action`, o aviso ganha um botão e dura mais; o tempo só corre sem foco nem ponteiro sobre ele.
 */
function showToast(message, mood = 'ok', action = null) {
  clearTimeout(toastTimeout);
  const toast = $('toast');
  toast.innerHTML = `${mood === 'error' ? icon('warning') : mascotSVG({ state: mood, size: 28, head: true })}<span id="toast-message"></span>`;
  toast.lastElementChild.textContent = message;
  toastAction = action;
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button button-secondary';
    button.textContent = action.label;
    button.setAttribute('aria-describedby', 'toast-message');
    toast.append(button);
  }
  toast.dataset.mood = mood;
  toast.hidden = false;
  if (!action || !toast.matches(':hover')) startToastTimer(action ? 10_000 : mood === 'celebrate' ? 3600 : 2800);
  document.dispatchEvent(new CustomEvent('rastro:moment', { detail: mood }));
}

function startToastTimer(duration) {
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(hideToast, duration);
}

function hideToast() {
  clearTimeout(toastTimeout);
  toastAction = null;
  $('toast').hidden = true;
}

for (const type of ['pointerenter', 'focusin']) $('toast').addEventListener(type, (event) => {
  if (!toastAction) return;
  clearTimeout(toastTimeout);
  if (type === 'focusin') toastReturn = event.relatedTarget;
});
for (const type of ['pointerleave', 'focusout']) $('toast').addEventListener(type, () => {
  if (toastAction && !$('toast').matches(type === 'focusout' ? ':hover' : ':focus-within')) startToastTimer(10_000);
});
$('toast').addEventListener('click', (event) => {
  if (!toastAction || !event.target.closest('button')) return;
  const { run } = toastAction;
  hideToast();
  toastReturn?.focus();
  run();
});
$('toast').addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !toastAction) return;
  hideToast();
  toastReturn?.focus();
});

function renderStatusFields() {
  const status = $('task-status').value;
  $('task-blocked-fields').hidden = status !== 'blocked';
  $('task-done-fields').hidden = status !== 'done';
  $('task-waiting-fields').hidden = !['waiting', 'blocked'].includes(status);
  $('waiting-review').disabled = $('task-waiting-fields').hidden;
  $('review-label').textContent = status === 'waiting' ? 'Cobrar em' : 'Retomar em';
  $('task-person').required = status === 'waiting';
  $('task-person-label').innerHTML = status === 'waiting' ? 'Aguardando quem?' : 'Pessoa relacionada <span>(opcional)</span>';
}

function editTask(task, focusField = 'task-title', status = task?.status) {
  editingTaskId = task?.id ?? null;
  taskDraft = { attachments: task?.attachments };
  taskAttachments.show(taskDraft, () => {});
  $('task-dialog-title').textContent = task ? 'Editar tarefa' : 'Nova tarefa';
  $('task-title').value = task?.title ?? '';
  $('task-title').setCustomValidity('');
  $('task-project').value = task?.project ?? '';
  $('task-subject').value = task?.category ?? '';
  const tasks = Object.values(days).flatMap((day) => day.tasks);
  $('task-projects').replaceChildren(...classificationOptions(tasks, 'project').map((name) => new Option('', name)));
  renderSubjectSuggestions();
  $('task-details').hidden = task?.status === 'moved';
  $('task-status').value = status === 'moved' ? 'open' : status ?? 'open';
  $('blocked-reason').value = task?.status === 'blocked' ? task.blockerReason ?? '' : '';
  $('task-completion-note').value = task?.status === 'done' ? task.completionNote ?? '' : '';
  $('task-person').value = task?.person ?? '';
  $('task-people').replaceChildren(...classificationOptions(tasks, 'person').map((name) => new Option('', name)));
  $('waiting-review').min = activeDate;
  $('waiting-review').max = lastDate;
  $('waiting-review').value = task?.reviewOn ?? '';
  renderStatusFields();
  $('remove-task').hidden = !task;
  $('save-task').textContent = task ? 'Salvar alterações' : 'Adicionar tarefa';
  $('task-dialog').showModal();
  $(focusField).focus();
}

function renderSubjectSuggestions() {
  const rawProject = $('task-project').value.trim();
  const tasks = Object.values(days).flatMap((day) => day.tasks)
    .filter((task) => rawProject ? sameProject(task.project, rawProject) : !task.project);
  const fromTasks = classificationOptions(tasks, 'category');
  const fromNotes = rawProject
    ? Object.keys(days).flatMap((date) => lineScopes(settledNotes(date))
        .filter((scope) => scope.project && sameProject(scope.project, rawProject) && scope.subject)
        .map((scope) => scope.subject))
    : [];
  const names = new Map();
  for (const name of [...fromTasks, ...fromNotes]) {
    const key = subjectTag(name);
    if (!names.has(key)) names.set(key, name);
  }
  const options = [...names.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  $('task-subjects').replaceChildren(...options.map((name) => new Option('', name)));
}

function appendNote(date, note) {
  const day = days[date] ??= { notes: '', tasks: [] };
  if (day.notes && !day.notes.endsWith('\n\n')) day.notes += day.notes.endsWith('\n') ? '\n' : '\n\n';
  day.notes += note;
  if (date !== activeDate) return;
  renderNotes();
  document.dispatchEvent(new Event('rastro:notes'));
}

function updateDiary() {
  persist();
  renderTasks();
  renderAssistant();
  renderClosing();
  renderRecent();
  document.dispatchEvent(new Event('rastro:change'));
}

function finishReview(message) {
  selectedReviewId = null;
  updateDiary();
  ($('assistant-content').querySelector('button') ?? $('decision-reviews').querySelector('button') ?? $('notes')).focus();
  showToast(message);
}

function setNavigation(open) {
  $('sidebar').classList.toggle('is-open', open);
  $('nav-scrim').hidden = !open;
  document.querySelector('.workspace').inert = open;
  $('mobile-menu').setAttribute('aria-expanded', open);
}

const palettePicker = $('color-palette');
const paletteStatus = $('palette-status');
const paletteKey = 'rastro.paleta';
try {
  const storedPalette = localStorage.getItem(paletteKey);
  if (Array.from(palettePicker.options).some((option) => option.value === storedPalette)) {
    palettePicker.value = storedPalette;
  }
} catch {
  paletteStatus.textContent = 'Não foi possível carregar a paleta salva.';
}
document.documentElement.dataset.palette = palettePicker.value;

$('open-settings').addEventListener('click', () => {
  setNavigation(false);
  showWorkspace('settings');
  $('settings-title').focus();
});
palettePicker.addEventListener('change', () => {
  try {
    localStorage.setItem(paletteKey, palettePicker.value);
    document.documentElement.dataset.palette = palettePicker.value;
    paletteStatus.textContent = '';
  } catch {
    palettePicker.value = document.documentElement.dataset.palette;
    paletteStatus.textContent = 'Não foi possível salvar a paleta. Tente novamente.';
  }
});

/** Abre o dia sem o filtro de projeto, seleciona o trecho das anotações e rola até ele. */
function openNoteText(date, text) {
  dayProject = '';
  daySubject = '';
  navigate(date);
  const field = $('notes');
  field.focus({ preventScroll: true });
  // A linha inteira tem preferência sobre o mesmo trecho dentro de outra linha.
  const line = text ? `\n${field.value}\n`.indexOf(`\n${text}\n`) : -1;
  const start = line !== -1 || !text ? line : field.value.indexOf(text);
  if (start !== -1) {
    field.setSelectionRange(start, start + text.length);
    field.scrollTop = notesPosition(field, start).top - field.clientHeight / 3;
  }
  const top = start === -1 ? 0 : notesPosition(field, start).top - field.scrollTop;
  window.scrollBy(0, field.getBoundingClientRect().top + top - window.innerHeight / 3);
}

let diarySuggestion = null;
let diaryMirror = null;

/** Posição, dentro do campo, do caractere `index` das anotações. */
function notesPosition(field, index) {
  if (!diaryMirror) {
    diaryMirror = document.createElement('div');
    diaryMirror.setAttribute('aria-hidden', 'true');
    diaryMirror.style.cssText = 'position:absolute;inset:0 auto auto 0;visibility:hidden;pointer-events:none;white-space:pre-wrap;overflow-wrap:break-word;';
    field.parentElement.append(diaryMirror);
  }
  const computed = getComputedStyle(field);
  for (const prop of ['font', 'lineHeight', 'padding', 'letterSpacing', 'wordSpacing', 'boxSizing']) diaryMirror.style[prop] = computed[prop];
  diaryMirror.style.width = field.clientWidth + 'px';
  diaryMirror.textContent = field.value.slice(0, index);
  const marker = document.createElement('span');
  marker.textContent = '\u200b';
  diaryMirror.append(marker);
  return { left: marker.offsetLeft, top: marker.offsetTop };
}

function positionDiarySuggest(field, list) {
  const marker = notesPosition(field, field.selectionStart);
  const maxLeft = Math.max(8, field.clientWidth - list.offsetWidth - 8);
  const left = Math.max(8, Math.min(marker.left, maxLeft));
  const rawTop = marker.top - field.scrollTop + 28;
  const top = Math.max(8, Math.min(rawTop, field.clientHeight - 12));
  list.style.left = left + 'px';
  list.style.top = top + 'px';
}

function updateDiarySuggest() {
  const list = $('diary-note-suggest');
  const field = $('notes');
  if (!list) return;
  const before = field.value.slice(0, field.selectionStart);
  const match = notesBridge && before.match(/\[\[([^\]\n[]*)$/);
  const subjectMatch = !match && before.match(/(?:^|\s)##([\p{L}\p{N}_-]*)$/u);
  const tagMatch = !match && !subjectMatch && before.match(/(?:^|\s)#([\p{L}\p{N}_-]*)$/u);
  let options;
  if (match) {
    options = notesBridge.suggest(match[1]);
  } else if (subjectMatch) {
    const probe = before.replace(/(^|\s)##[\p{L}\p{N}_-]*$/u, '$1x');
    const scopeProject = lineProjects(probe).at(-1) ?? null;
    options = subjectSuggestions(subjectMatch[1], scopeProject);
  } else if (tagMatch) {
    options = tagSuggestions(tagMatch[1]);
  }
  list.hidden = !options?.length;
  if (list.hidden) { diarySuggestion = null; return; }
  const kind = match ? 'note' : subjectMatch ? 'subject' : 'tag';
  diarySuggestion = { options, at: 0, typed: (match ?? subjectMatch ?? tagMatch)[1].length, kind };
  list.innerHTML = options.map((item, i) => `<li role="option" aria-selected="${!i}" data-at="${i}"><span>${escapeHTML(item.name)}</span>${item.folder ? `<small>${escapeHTML(item.folder)}</small>` : ''}</li>`).join('');
  positionDiarySuggest(field, list);
}

function tagSuggestions(typed) {
  const ranked = knownProjects();
  const key = projectTag(typed);
  const options = ranked.map((name, index) => ({ name: `#${tagText(name)}`, linkText: `${tagText(name)} `, folder: index < 9 ? `⌥${index + 1}` : '' }))
    .filter(({ linkText }) => projectTag(linkText).startsWith(key)).slice(0, 8);
  if (/^\p{L}/u.test(typed) && !ranked.some((name) => projectTag(name) === key)) {
    options.push({ name: `Criar #${typed}`, linkText: `${typed} `, folder: 'novo projeto' });
  }
  return options;
}

function subjectSuggestions(typed, scopeProject) {
  const key = subjectTag(typed);
  if (scopeProject) {
    const ranked = projectSubjects(scopeProject);
    const options = ranked.map((name) => ({
      name: `##${tagText(name)}`,
      linkText: `${tagText(name)} `,
      folder: '',
      replacePrefix: 0,
    })).filter(({ linkText }) => subjectTag(linkText).startsWith(key)).slice(0, 8);
    if (/^\p{L}/u.test(typed) && !ranked.some((name) => subjectTag(name) === key)) {
      options.push({ name: `Criar ##${typed}`, linkText: `${typed} `, folder: 'novo assunto', replacePrefix: 0 });
    }
    return options;
  }
  const known = knownProjects();
  const pairs = new Map();
  const addPair = (rawProject, rawSubject, weight = 1) => {
    if (!rawProject || !rawSubject) return;
    const project = resolveProject(rawProject, known);
    const pairKey = `${projectTag(project)}\0${subjectTag(rawSubject)}`;
    const entry = pairs.get(pairKey) ?? { project, subject: rawSubject, count: 0 };
    entry.count += weight;
    pairs.set(pairKey, entry);
  };
  for (const day of Object.values(days)) {
    for (const task of day.tasks) addPair(task.project, task.category, 1);
  }
  for (const date of Object.keys(days)) {
    const weight = date === activeDate ? 0 : 1;
    for (const scope of lineScopes(settledNotes(date))) addPair(scope.project, scope.subject, weight);
  }
  return [...pairs.values()]
    .sort((a, b) => b.count - a.count || a.subject.localeCompare(b.subject, 'pt-BR') || a.project.localeCompare(b.project, 'pt-BR'))
    .filter(({ subject }) => subjectTag(subject).startsWith(key))
    .slice(0, 8)
    .map(({ project, subject }) => ({
      name: `##${tagText(subject)}`,
      folder: `#${tagText(project)}`,
      linkText: `#${tagText(project)} ##${tagText(subject)} `,
      replacePrefix: 2,
    }));
}

function acceptDiarySuggest() {
  if (!diarySuggestion) return;
  const field = $('notes');
  const { options, at, typed, kind } = diarySuggestion;
  const end = field.selectionStart;
  if (kind === 'tag' || kind === 'subject') {
    const replacePrefix = options[at].replacePrefix ?? 0;
    field.setSelectionRange(end - typed - replacePrefix, end);
    $('diary-note-suggest').hidden = true;
    diarySuggestion = null;
    insertNote(options[at].linkText);
    return;
  }
  const closed = field.value.startsWith(']]', end) ? 2 : 0;
  field.setSelectionRange(end - typed, end + closed);
  $('diary-note-suggest').hidden = true;
  diarySuggestion = null;
  insertNote(options[at].linkText + ']]');
}

function handleDiarySuggestKey(event) {
  const list = $('diary-note-suggest');
  if (!list || list.hidden || !diarySuggestion) return false;
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) {
    diarySuggestion.at = (diarySuggestion.at + step + diarySuggestion.options.length) % diarySuggestion.options.length;
    [...list.children].forEach((item, i) => item.setAttribute('aria-selected', String(i === diarySuggestion.at)));
  } else if (event.key === 'Enter' || event.key === 'Tab') {
    acceptDiarySuggest();
  } else if (event.key === 'Escape') {
    list.hidden = true;
    diarySuggestion = null;
  } else {
    return false;
  }
  event.preventDefault();
  return true;
}

$('diary-note-suggest')?.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  const item = event.target.closest('[data-at]');
  if (item && diarySuggestion) {
    diarySuggestion.at = Number(item.dataset.at);
    acceptDiarySuggest();
  }
});

$('notes').addEventListener('blur', () => {
  setTimeout(() => {
    const list = $('diary-note-suggest');
    if (list) list.hidden = true;
    diarySuggestion = null;
  }, 150);
});

$('notes').addEventListener('input', () => {
  activeDay().notes = $('notes').value;
  fitNotes();
  persist();
  renderWordCount();
  renderRecent();
  renderDiaryNoteLinks();
  renderProjectBar();
  updateDiarySuggest();
  document.dispatchEvent(new Event('rastro:notes'));
});

function insertNote(text) {
  const notes = $('notes');
  notes.setRangeText(text, notes.selectionStart, notes.selectionEnd, 'end');
  notes.focus();
  notes.dispatchEvent(new Event('input'));
}

$('expand-notes').addEventListener('click', () => {
  const button = $('expand-notes');
  const expanded = button.getAttribute('aria-expanded') !== 'true';
  button.setAttribute('aria-expanded', String(expanded));
  button.textContent = expanded ? 'Reduzir' : 'Ampliar';
  $('notes').focus();
});

/** Aplica, troca ou remove o #projeto da linha do cursor, mantendo o cursor no mesmo texto. */
function tagCurrentLine(field, tag) {
  const { value, selectionStart: caret } = field;
  const start = value.lastIndexOf('\n', caret - 1) + 1;
  const end = value.includes('\n', caret) ? value.indexOf('\n', caret) : value.length;
  const line = value.slice(start, end);
  const next = toggleLineTag(line, tag);
  field.setSelectionRange(start, end);
  insertNote(next);
  const moved = Math.min(start + next.length, Math.max(start, caret + next.length - line.length));
  field.setSelectionRange(moved, moved);
}

$('notes').addEventListener('keydown', (event) => {
  if (handleDiarySuggestKey(event)) return;
  const field = event.currentTarget;
  if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && /^Digit[1-9]$/.test(event.code)) {
    const name = knownProjects()[Number(event.code.slice(5)) - 1];
    if (!name) return;
    event.preventDefault();
    tagCurrentLine(field, tagText(name));
    return;
  }
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey || field.selectionStart !== field.selectionEnd) return;
  const caret = field.selectionStart;
  const line = field.value.slice(0, caret).split('\n').pop();
  const bullet = line.match(/^( *)• /);
  if (!bullet) return;
  const lineStart = caret - line.length;
  // Tab logo após o marcador recua o item; em outro ponto, Tab segue para o próximo controle.
  if (event.key === 'Tab' && line === bullet[0] && (event.shiftKey ? bullet[1].length >= 2 : bullet[1].length < 8)) {
    event.preventDefault();
    field.setSelectionRange(lineStart, lineStart + (event.shiftKey ? 2 : 0));
    insertNote(event.shiftKey ? '' : '  ');
    field.setSelectionRange(caret + (event.shiftKey ? -2 : 2), caret + (event.shiftKey ? -2 : 2));
    return;
  }
  if (event.key !== 'Enter' || event.shiftKey) return;
  const empty = line === bullet[0];
  if (empty && field.value[caret] && field.value[caret] !== '\n') return;
  event.preventDefault();
  if (empty && bullet[1]) {
    field.setSelectionRange(lineStart, lineStart + 2);
    insertNote('');
    field.setSelectionRange(caret - 2, caret - 2);
  } else if (empty) {
    field.setSelectionRange(lineStart, caret);
    insertNote('');
  } else {
    insertNote(`\n${bullet[0]}`);
  }
});

$('project-bar').addEventListener('click', (event) => {
  const chip = event.target.closest('[data-project]');
  if (!chip) return;
  dayProject = chip.dataset.project;
  daySubject = '';
  renderTasks();
  $('project-bar').querySelector(`[data-project="${CSS.escape(dayProject)}"]`)?.focus();
});

$('subject-bar').addEventListener('click', (event) => {
  const chip = event.target.closest('[data-subject]');
  if (!chip) return;
  daySubject = chip.dataset.subject;
  renderTasks();
  $('subject-bar').querySelector(`[data-subject="${CSS.escape(daySubject)}"]`)?.focus();
});

$('notes-filtered').addEventListener('click', (event) => {
  const line = event.target.closest('[data-start]');
  if (!line) return;
  dayProject = '';
  daySubject = '';
  renderTasks();
  const start = Number(line.dataset.start);
  const end = $('notes').value.indexOf('\n', start);
  $('notes').focus();
  $('notes').setSelectionRange(end === -1 ? $('notes').value.length : end, end === -1 ? $('notes').value.length : end);
});

$('insert-bullet').addEventListener('click', () => {
  const notes = $('notes');
  const previous = notes.value.slice(0, notes.selectionStart);
  insertNote(`${previous && !previous.endsWith('\n') ? '\n' : ''}• `);
});
$('insert-time').addEventListener('click', () => insertNote(`${clockFormat.format(new Date())} `));
$('add-task').addEventListener('click', () => editTask());
$('task-project').addEventListener('input', renderSubjectSuggestions);
$('task-status').addEventListener('change', renderStatusFields);
$('task-title').addEventListener('input', () => $('task-title').setCustomValidity(''));
$('task-person').addEventListener('input', () => $('task-person').setCustomValidity(''));
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

$('task-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (taskAttachments.pending) return;
  const typedTitle = $('task-title').value.trim();
  const [titleTag] = lineTags(typedTitle);
  const [subjectToken] = lineSubjectTags(typedTitle);
  const typedProject = $('task-project').value.trim();
  const project = typedProject || (titleTag ? resolveProject(titleTag, knownProjects()) : '');
  const typedSubject = $('task-subject').value.trim();
  const category = typedSubject || (project && subjectToken ? resolveSubject(subjectToken, projectSubjects(project)).slice(0, 48) : '');
  let title = typedTitle;
  if (titleTag && !typedProject) {
    title = title.replace(new RegExp(`(^|\\s)#${escapeRegExp(titleTag)}(?=\\s|$)`, 'u'), '$1');
  }
  if (project && subjectToken && !typedSubject) {
    title = title.replace(new RegExp(`(^|\\s)##${escapeRegExp(subjectToken)}(?=\\s|$)`, 'u'), '$1');
  }
  title = title.replace(/\s{2,}/gu, ' ').trim();
  if (!title) {
    $('task-title').setCustomValidity('Digite o nome da tarefa.');
    $('task-title').reportValidity();
    return;
  }
  const person = $('task-person').value.trim();
  if ($('task-status').value === 'waiting' && !person) {
    $('task-person').setCustomValidity('Informe quem você está aguardando.');
    $('task-person').reportValidity();
    return;
  }
  const existingTask = activeDay().tasks.find((task) => task.id === editingTaskId);
  const task = existingTask ?? newTask(title, category);
  Object.assign(task, { title, category });
  if (project) task.project = project;
  else delete task.project;
  if (person) task.person = person;
  else delete task.person;
  if (taskDraft.attachments?.length) task.attachments = taskDraft.attachments;
  else delete task.attachments;
  if (task.status !== 'moved') {
    const previousReview = task.reviewOn;
    const nextStatus = $('task-status').value;
    setTaskStatus(
      task,
      nextStatus,
      activeDate,
      $('blocked-reason').value.trim(),
      nextStatus === 'done' ? $('task-completion-note').value : undefined,
    );
    if (!$('waiting-review').disabled) {
      const review = $('waiting-review').value;
      if (review && review !== previousReview) scheduleReview(task, review, activeDate);
      else if (review) task.reviewOn = review;
      else delete task.reviewOn;
    }
  }
  if (!existingTask) activeDay().tasks.push(task);
  $('task-dialog').close();
  updateDiary();
  if (existingTask) $('task-list').querySelector(`[data-id="${CSS.escape(existingTask.id)}"] .task-edit`).focus();
  showToast(existingTask ? 'Tarefa atualizada' : 'Tarefa adicionada');
});
/** Devolve a tarefa excluída ao dia de origem, junto das vizinhas que ela tinha em `order`. */
function restoreTask(date, task, order) {
  // Uma sincronização pode ter trocado o dia: usa sempre o registro atual.
  const { tasks } = days[date] ??= { notes: '', tasks: [] };
  if (!tasks.some(({ id }) => id === task.id)) {
    const position = order.indexOf(task.id);
    const previous = tasks.findLastIndex(({ id }) => order.slice(0, position).includes(id));
    const next = tasks.findIndex(({ id }) => order.slice(position + 1).includes(id));
    tasks.splice(previous !== -1 || next === -1 ? previous + 1 : next, 0, task);
    updateDiary();
  }
  showToast(date === activeDate ? 'Tarefa restaurada' : `Tarefa restaurada em ${shortDate(date)}`);
  if (date === activeDate) $('task-list').querySelector(`[data-id="${CSS.escape(task.id)}"] .task-edit`)?.focus();
}

$('remove-task').addEventListener('click', () => {
  const date = activeDate;
  const order = activeDay().tasks.map(({ id }) => id);
  const task = activeDay().tasks.find(({ id }) => id === editingTaskId);
  activeDay().tasks = activeDay().tasks.filter((item) => item !== task);
  $('task-dialog').close();
  updateDiary();
  $('add-task').focus();
  showToast('Tarefa excluída', 'ok', { label: 'Desfazer', run: () => restoreTask(date, task, order) });
  $('toast').querySelector('button').focus();
});
$('task-list').addEventListener('change', (event) => {
  const select = event.target.closest('.row-status');
  if (!select) return;
  const task = activeDay().tasks.find((item) => item.id === select.closest('[data-id]').dataset.id);
  if (select.value === 'waiting' && !task.person) {
    select.value = task.status;
    editTask(task, 'task-person', 'waiting');
    return;
  }
  setTaskStatus(task, select.value, activeDate);
  updateDiary();
  $('task-list').querySelector(`[data-id="${CSS.escape(task.id)}"] .row-status`).focus();
  const listed = activeDay().tasks.filter(({ status }) => status !== 'moved');
  if (task.status === 'done' && listed.length > 1 && listed.every(({ status }) => status === 'done')) {
    showToast('Todas as tarefas do dia concluídas!', 'celebrate');
  } else {
    showToast(`Status atualizado · ${statusLabels[task.status]}`);
  }
});

$('task-list').addEventListener('click', (event) => {
  const action = event.target.closest('[data-action]');
  if (!action) return;
  const task = activeDay().tasks.find((item) => item.id === action.closest('[data-id]').dataset.id);
  if (action.dataset.action === 'attachments') {
    editTask(task, 'task-title');
    $('task-attachments').querySelector('.attachment-name').focus();
    return;
  }
  editTask(task, action.dataset.action === 'reason' ? 'blocked-reason'
    : action.dataset.action === 'completion-note' ? 'task-completion-note' : 'task-title');
});


$('closing-suggestions').addEventListener('change', (event) => {
  const item = event.target.closest('[data-closing-item]');
  if (!item) return;
  const checkbox = item.querySelector('input[name="suggestion"]');
  const changeSelect = item.querySelector('select[id^="change-"]');
  if (event.target === checkbox) {
    for (const field of item.querySelectorAll('.closing-date input, select, textarea')) field.disabled = !checkbox.checked;
    if (changeSelect) {
      const doneFields = item.querySelector('.closing-done-fields');
      const showDone = changeSelect.value === 'done';
      if (doneFields) doneFields.hidden = !showDone;
      const completion = doneFields?.querySelector('textarea');
      if (completion) completion.disabled = !checkbox.checked || !showDone;
    }
    renderClosingAction();
    return;
  }
  if (event.target === changeSelect) {
    const doneFields = item.querySelector('.closing-done-fields');
    const showDone = changeSelect.value === 'done';
    if (doneFields) doneFields.hidden = !showDone;
    const completion = doneFields?.querySelector('textarea');
    if (completion) completion.disabled = !checkbox.checked || !showDone;
  }
});
$('closing-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const day = activeDay();
  const chosen = event.submitter === $('skip-closing') ? [] : new FormData(event.currentTarget).getAll('suggestion');
  const titles = new Set();
  const error = $('closing-error');
  if (closingDate !== activeDate) {
    error.textContent = 'A data mudou. Abra o fechamento novamente.';
    return;
  }
  for (const index of chosen) {
    const { text, update, title } = closingSuggestions[index];
    if (!day.notes.includes(text) || (update && !currentTask(update))) {
      error.textContent = 'O registro mudou. Abra o fechamento novamente.';
      return;
    }
    if (closingSuggestions[index].kind === 'waiting' && !$(`person-${index}`).value.trim()) {
      error.textContent = 'Informe quem deve responder.';
      return;
    }
    if (title) {
      const value = $(`title-${index}`).value.trim();
      if (titles.has(titleKey(value)) || hasTask(days, activeDate, value)) {
        error.textContent = 'Tarefa repetida. Altere o título ou desmarque a sugestão.';
        return;
      }
      titles.add(titleKey(value));
    }
  }
  document.dispatchEvent(new CustomEvent('rastro:closing-confirmed', { detail: { skipped: event.submitter === $('skip-closing') } }));
  $('closing-dialog').close();
  if (day.closing && !chosen.length) return;
  day.closing ??= [];
  for (const index of chosen) {
    const { kind, text, question, update } = closingSuggestions[index];
    if (update) {
      const nextStatus = $(`change-${index}`).value;
      setTaskStatus(
        currentTask(update),
        nextStatus,
        activeDate,
        '',
        nextStatus === 'done' ? $(`closing-completion-${index}`)?.value : undefined,
      );
      continue;
    }
    const title = $(`title-${index}`)?.value.trim();
    if (kind === 'decision') {
      const decision = { kind, text };
      const context = $(`closing-context-${index}`).value.trim();
      const revisitOn = $(`closing-revisit-${index}`).value;
      if (context) decision.context = context;
      if (revisitOn) decision.revisitOn = revisitOn;
      day.closing.push(decision);
      continue;
    }
    day.closing.push({ kind: kind === 'waiting' ? 'task' : kind, text });
    const { project, subject } = notesScope(activeDate, text);
    const task = newTask(title, (subject ?? '').slice(0, 48));
    task.source = { date: activeDate, text };
    if (project) task.project = project;
    if (kind === 'blocker') {
      setTaskStatus(task, 'blocked', activeDate, text);
      task.question = question;
    }
    if (kind === 'waiting') {
      task.person = $(`person-${index}`).value.trim();
      setTaskStatus(task, 'waiting', activeDate);
    }
    const review = $(`closing-date-${index}`)?.value;
    if (review) scheduleReview(task, review, activeDate);
    day.tasks.push(task);
  }
  updateDiary();
  showToast('Dia fechado. Bom trabalho!', 'celebrate');
});

$('assistant-content').addEventListener('click', (event) => {
  const selection = event.target.closest('[data-review-select]');
  const answer = event.target.closest('[data-review]');
  const sourceLink = event.target.closest('[data-review-source]');
  if (selection) {
    selectedReviewId = selection.dataset.reviewSelect;
    renderAssistant();
    $('assistant-content').querySelector('h3').focus();
    return;
  }
  if (!answer && !sourceLink) return;
  const { selected: { key, task } } = reviewDeck(pendingReview());
  if (sourceLink) {
    openNoteText(task.source?.date ?? key, task.source?.text);
    return;
  }
  const action = answer.dataset.review;
  if (action === 'wait') {
    waitingTask = task;
    const date = $('waiting-date');
    date.min = shiftDate(activeDate, 1);
    date.max = lastDate;
    date.value = date.min;
    $('waiting-task').textContent = task.title;
    $('waiting-dialog').showModal();
    date.focus();
    return;
  }
  const received = task.status === 'waiting' && action === 'open';
  if (action === 'carry' || (received && key < activeDate)) {
    const carried = newTask(task.title, task.category, task.status);
    if (task.project) carried.project = task.project;
    carried.deferrals = (task.deferrals ?? 0) + 1;
    if (task.person) carried.person = task.person;
    if (task.status === 'blocked') {
      carried.blockedOn = task.blockedOn ?? key;
      carried.blockerReason = task.blockerReason;
    }
    if (task.source) carried.source = task.source;
    if (task.question) carried.question = task.question;
    if (task.attachments) carried.attachments = task.attachments;
    if (received) {
      setTaskStatus(carried, 'open', activeDate);
      delete carried.deferrals;
    }
    activeDay().tasks.unshift(carried);
    logTaskEvent(task, { on: activeDate, kind: 'moved', from: task.status, to: activeDate });
    task.status = 'moved';
    task.movedTo = activeDate;
  } else {
    setTaskStatus(
      task,
      action === 'open' ? 'open' : 'done',
      activeDate,
      '',
      action === 'done' ? ($('review-completion-note')?.value ?? '') : undefined,
    );
  }
  finishReview(received ? 'Resposta recebida. Tarefa em aberto neste dia.' : action === 'carry' ? 'Tarefa trazida para este dia' : action === 'open' ? 'Tarefa desbloqueada' : 'Tarefa marcada como concluída');
});
$('waiting-form').addEventListener('submit', (event) => {
  event.preventDefault();
  scheduleReview(waitingTask, $('waiting-date').value, activeDate);
  waitingTask.deferrals = (waitingTask.deferrals ?? 0) + 1;
  $('waiting-dialog').close();
  finishReview(`Retomada agendada para ${shortDate(waitingTask.reviewOn)}`);
  waitingTask = null;
});

$('go-today').addEventListener('click', () => {
  const fromDrawer = !$('nav-scrim').hidden;
  navigate(today);
  if (fromDrawer) $('mobile-menu').focus();
});
$('go-projects').addEventListener('click', () => {
  showWorkspace('projects');
  renderProjects();
  setNavigation(false);
  $('projects-title').focus();
});
$('project-filter').addEventListener('change', renderProjects);
$('subject-filter').addEventListener('change', renderProjects);
document.addEventListener('rastro:change', () => {
  if (!$('projects-view').hidden) renderProjects();
});
// Only the desktop app syncs; the merged days are already in `days` when this fires.
document.addEventListener('rastro:synced', ({ detail }) => {
  if (!detail.dates.length) return;
  renderDay();
  document.dispatchEvent(new Event('rastro:change'));
});
$('previous-day').addEventListener('click', () => navigate(shiftDate(activeDate, -1)));
$('next-day').addEventListener('click', () => navigate(shiftDate(activeDate, 1)));
$('go-tomorrow').addEventListener('click', () => navigate(shiftDate(activeDate, 1)));
function highlight(text, words) {
  let at = 0;
  return matchRanges(text, words).map(([start, end]) => {
    const part = `${escapeHTML(text.slice(at, start))}<mark>${escapeHTML(text.slice(start, end))}</mark>`;
    at = end;
    return part;
  }).join('') + escapeHTML(text.slice(at));
}

function noteResult(note, words) {
  const kind = note.folder ? `Nota · ${note.folder}` : 'Nota';
  return `<button class="project-task-link" type="button" data-open-note-id="${escapeHTML(note.id)}"><span class="task-copy"><span class="task-name">${highlight(note.name, words)}</span>${note.excerpt ? `<span class="task-meta"><span>${highlight(note.excerpt, words)}</span></span>` : ''}</span><time>${highlight(kind, words)}</time></button>`;
}

function searchDiary() {
  const raw = $('search-query').value;
  const words = searchWords(raw);
  const searching = words.length > 0;
  const results = notesBridge && searching ? notesBridge.search(raw).map((note) => noteResult(note, words)) : [];
  for (const key of Object.keys(days).sort().reverse()) {
    const day = days[key];
    const rows = day.tasks.filter((task) => task.status !== 'moved' && (searching || isPending(task)))
      .map((task) => ({
        id: task.id,
        text: [
          statusLabels[task.status],
          task.title,
          task.project,
          task.category,
          task.person,
          task.status === 'done' && task.completionNote ? task.completionNote.replace(/\s+/gu, ' ').trim() : '',
        ].filter(Boolean).join(' · '),
      }));
    if (searching) {
      for (const text of new Set([...day.notes.split(/\n/u), ...(day.closing ?? []).map((item) => item.text)])) rows.push({ text });
    }
    for (const { id, text } of rows) {
      if (!matchesWords(text, words)) continue;
      const label = notesBridge ? `${id ? 'Tarefa' : 'Diário'} · ${shortDate(key)}` : shortDate(key);
      const target = id ? `data-task-id="${escapeHTML(id)}"` : `data-note-text="${escapeHTML(text)}"`;
      results.push(`<button class="project-task-link" type="button" data-date="${key}" ${target}><span class="task-copy"><span>${highlight(text, words)}</span></span><time>${escapeHTML(label)}</time></button>`);
    }
  }
  const recent = notesBridge && !searching ? notesBridge.search('').map((note) => noteResult(note, words)) : [];
  $('search-results').innerHTML = (searching ? '' : '<h3>Pendências de todos os dias</h3>') + (results.join('') || '<p>Nenhum resultado.</p>')
    + (recent.length ? `<h3>Notas recentes</h3>${recent.join('')}` : '');
}

$('open-search').addEventListener('click', () => {
  setNavigation(false);
  $('search-query').value = '';
  searchDiary();
  $('search-dialog').showModal();
});
$('search-query').addEventListener('input', searchDiary);
$('open-history').addEventListener('click', async () => {
  const fromDrawer = !$('nav-scrim').hidden;
  setNavigation(false);
  // Ao fechar o diálogo, o foco volta a um controle visível.
  if (fromDrawer) $('mobile-menu').focus();
  $('import-file').hidden = true;
  $('import-status').textContent = '';
  $('export-status').textContent = '';
  $('export-start').value ||= `${today.slice(0, 8)}01`;
  $('export-end').value ||= today;
  renderExport();
  $('history-dialog').showModal();
  $('import-file').hidden = !await storage.canImport();
});

const exportNotes = {
  backup: 'Inclui todos os dias com os anexos, os resumos, rascunhos e revisões salvos e as linhas do tempo. As Notas e as chaves da OpenAI e da sincronização não entram. O arquivo não é cifrado: guarde-o em um lugar seguro.',
  markdown: 'Inclui as anotações, as tarefas e as decisões do período. Os anexos aparecem só pelo nome. As Notas não entram.',
};

function renderExport() {
  const format = $('export-format').value;
  $('export-note').textContent = exportNotes[format];
  $('export-period').hidden = format !== 'markdown';
  for (const field of [$('export-start'), $('export-end')]) field.disabled = format !== 'markdown';
}

function exportStatus(message, state = '') {
  $('export-status').textContent = message;
  $('export-status').dataset.state = state;
}

async function exportDiary() {
  const markdown = $('export-format').value === 'markdown';
  const [start, end] = [$('export-start').value, $('export-end').value];
  if (markdown && start > end) {
    exportStatus('A data final deve ser igual ou posterior à inicial.', 'error');
    $('export-end').focus();
    return;
  }
  $('export-submit').disabled = true;
  exportStatus('Preparando o arquivo…', 'busy');
  try {
    // O arquivo sai do diário aberto. Se a gravação falhar, o aviso já aparece no topo e exportar ainda protege o texto.
    await storage.flush().catch(() => {});
    const text = markdown ? periodMarkdown(days, start, end)
      : backupText({ days, reports: await loadReports(), subjects: await loadSubjects(), exportedOn: today });
    if (!text) {
      exportStatus('Nenhum registro neste período.');
      return;
    }
    const saved = await saveFile(markdown ? `rastro-${start}-a-${end}.md` : `rastro-backup-${today}.json`, text);
    exportStatus(saved ? 'Arquivo exportado.' : 'Exportação cancelada.');
  } catch (error) {
    exportStatus(error.message ?? 'Não foi possível exportar.', 'error');
  } finally {
    $('export-submit').disabled = false;
  }
}

$('export-format').addEventListener('change', () => {
  exportStatus('');
  renderExport();
});
$('export-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void exportDiary();
});
$('retry-save').addEventListener('click', persist);
$('import-diary').addEventListener('change', async (event) => {
  const picker = event.currentTarget;
  const file = picker.files[0];
  if (!file) return;
  picker.disabled = true;
  $('import-status').dataset.state = 'busy';
  $('import-status').textContent = 'Importando…';
  try {
    await storage.importFile(file);
    // Linhas do tempo e Pessoas leem os dados ao abrir: voltar a Hoje evita uma tela desatualizada.
    navigate(activeDate);
    document.dispatchEvent(new CustomEvent('rastro:synced', { detail: { dates: Object.keys(days), reports: true } }));
    $('import-file').hidden = true;
    $('import-status').dataset.state = '';
    $('import-status').textContent = 'Backup importado.';
  } catch (error) {
    $('import-status').dataset.state = 'error';
    $('import-status').textContent = error.message;
  } finally {
    picker.value = '';
    picker.disabled = false;
  }
});
$('open-calendar').addEventListener('click', () => {
  $('calendar-date').value = activeDate;
  $('calendar-dialog').showModal();
  $('calendar-date').focus();
});
$('calendar-form').addEventListener('submit', (event) => {
  event.preventDefault();
  $('calendar-dialog').close();
  navigate($('calendar-date').value);
});
$('mobile-menu').addEventListener('click', () => {
  const open = $('nav-scrim').hidden;
  setNavigation(open);
  if (open) $('go-today').focus();
});
$('nav-scrim').addEventListener('click', () => {
  setNavigation(false);
  $('mobile-menu').focus();
});
window.matchMedia('(max-width: 960px)').addEventListener('change', ({ matches }) => {
  if (!matches) setNavigation(false);
});
document.addEventListener('visibilitychange', refreshToday);
setInterval(refreshToday, 60_000);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('nav-scrim').hidden && !document.querySelector('dialog[open]')) {
    setNavigation(false);
    $('mobile-menu').focus();
  }
});

document.addEventListener('rastro:notes-catalog', () => {
  renderDiaryNoteLinks();
  renderTasks();
  if (!$('projects-view').hidden) renderProjects();
});

document.addEventListener('click', (event) => {
  const noteById = event.target.closest('[data-open-note-id]');
  if (noteById) {
    noteById.closest('dialog')?.close();
    setNavigation(false);
    notesBridge?.openById(noteById.dataset.openNoteId);
    return;
  }
  const noteTarget = event.target.closest('[data-open-note]');
  if (noteTarget) {
    noteTarget.closest('dialog')?.close();
    setNavigation(false);
    notesBridge?.openOrCreate(noteTarget.dataset.openNote);
    return;
  }
  const link = event.target.closest('[data-date]');
  if (link) {
    const dialog = link.closest('dialog');
    if (dialog) dialog.close();
    if (link.dataset.noteText) {
      openNoteText(link.dataset.date, link.dataset.noteText);
      return;
    }
    const focusTarget = $('nav-scrim').hidden ? $('open-calendar') : $('mobile-menu');
    // O filtro de projeto pode esconder a tarefa procurada.
    if (link.dataset.taskId) {
      dayProject = '';
      daySubject = '';
    }
    navigate(link.dataset.date);
    const taskEdit = link.dataset.taskId && $('task-list').querySelector(`[data-id="${CSS.escape(link.dataset.taskId)}"] .task-edit`);
    const trailDay = link.classList.contains('trail-day') && $('day-trail').querySelector('[aria-current]');
    (taskEdit || trailDay || focusTarget).focus();
  }
  const close = event.target.closest('.close-dialog');
  if (close) close.closest('dialog').close();
});

export {
  $, activeDate, activeDay, appendNote, classificationKey, classificationOptions, completionPreview, connectNotes, dateFromKey, dateKey, dateLabel, days, editTask, escapeHTML,
  findNote, firstDate, hasRecord, icon, isPending, knownProjects, lastDate, navigate, newId, newTask, notesBridge, notesProject, notesScope, pendingReview, scheduleReview, setNavigation, setTaskStatus,
  shiftDate, shortDate, showToast, showWorkspace, startDiary, statusLabels, taskClassification, today, updateDiary,
};
