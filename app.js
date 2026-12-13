import { initializeStorage } from './src/desktop';
import { createAttachmentEditor, createAttachmentPreview } from './attachments.js';
import { mascotSVG } from './mascot-art.js';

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
let toastTimeout;
const closingKinds = { decision: 'Decisão', task: 'Tarefa', blocker: 'Bloqueio' };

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

function setTaskStatus(task, status, onDate, reason = '') {
  const previous = task.status;
  task.status = status;
  if (status !== previous) logTaskEvent(task, { on: onDate, kind: 'status', from: previous, to: status });
  if (status === 'done' && previous !== 'done') task.completedOn = onDate;
  if (status !== 'done') delete task.completedOn;
  if (status === 'blocked') {
    if (previous !== 'blocked') {
      task.blockedOn = onDate;
      delete task.unblockedOn;
    }
    task.blockerReason = reason;
  }
  if (status !== 'blocked' && previous === 'blocked') task.unblockedOn = onDate;
  if (status === 'open' && previous === 'blocked') delete task.question;
  if (status !== previous) delete task.reviewOn;
}

function isPending(task) {
  return task.status === 'open' || task.status === 'waiting' || task.status === 'blocked';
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
  $('recent-days').innerHTML = renderLinks(ordered.slice(0, 4));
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
    const summary = [hasNotes && 'com anotações', tasks.length && `${tasks.length} ${tasks.length === 1 ? 'tarefa' : 'tarefas'}`].filter(Boolean).join(', ') || 'sem registros';
    const marks = [
      hasNotes ? '<i data-kind="note"></i>' : '',
      ...tasks.slice(0, 5).map((_, index) => `<i data-kind="${index < done ? 'done' : 'task'}"></i>`),
    ].join('');
    const outside = key < firstDate || key > lastDate;
    return `<li><button type="button" class="trail-day" data-date="${key}" ${outside ? 'disabled' : ''}
      ${key === activeDate ? 'aria-current="date"' : ''} ${key === today ? 'data-today' : ''} aria-label="${dateLabel(key)}, ${summary}">
      <span class="trail-weekday">${weekdayFormat.format(dateFromKey(key)).replace('.', '')}</span>
      <span class="trail-number">${dateFromKey(key).getDate()}</span>
      <span class="trail-marks" aria-hidden="true">${marks}</span>
    </button></li>`;
  }).join('');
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

function renderTasks() {
  const { tasks } = activeDay();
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
    const { id, title, status, movedTo, reviewOn, blockerReason, person, attachments } = task;
    const safeTitle = escapeHTML(title);
    return `
      <li class="task-row ${escapeHTML(status)}" data-id="${escapeHTML(id)}">
        ${status === 'moved' ? `<span class="task-marker" role="img" aria-label="Reprogramada">${icon('return')}</span>` : `<button type="button" class="task-check" data-action="toggle" aria-label="Conclusão de ${safeTitle}" aria-pressed="${status === 'done'}"><span>${status === 'done' ? icon('check') : ''}</span></button>`}
        <div class="task-copy">
          <span class="task-name">${safeTitle}</span>
          <div class="task-meta">
            ${taskClassification(task)}
            ${person ? `<span>${status === 'waiting' ? 'Aguardando ' : ''}${escapeHTML(person)}</span>` : ''}
            ${isPending({ status }) && reviewOn ? `<span>${status === 'waiting' ? 'Cobrar' : 'Retomar'} em ${shortDate(reviewOn)}</span>` : ''}
            ${status === 'moved' ? `<span>Reprogramada para ${shortDate(movedTo)}</span>` : ''}
            ${attachments?.length ? `<button type="button" class="attachment-count" data-action="attachments" aria-label="Anexos de ${safeTitle}">${icon('paperclip')} ${attachments.length} ${attachments.length === 1 ? 'anexo' : 'anexos'}</button>` : ''}
          </div>
          ${status === 'blocked' ? blockerReason
            ? `<span class="blocker-note">${escapeHTML(blockerReason)}</span>`
            : '<button type="button" class="reason-link" data-action="reason">Adicionar motivo</button>' : ''}
        </div>
        ${status === 'moved' ? '' : `<select class="row-status" aria-label="Status de ${safeTitle}">${statusOptions(status)}</select>`}
        <button type="button" class="icon-button task-edit" data-action="edit" aria-label="Editar ${safeTitle}" title="Editar tarefa">${icon('pen')}</button>
      </li>`;
  }).join('') || '<li class="empty-tasks">Nenhuma tarefa neste dia.</li>';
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
  setClassificationFilter(projectFilter, classificationOptions(entries.map(({ task }) => task), 'project'), 'Todos os projetos');
  const projectEntries = entries.filter(({ task }) => !projectFilter.value || classificationKey(task.project) === projectFilter.value);
  setClassificationFilter(subjectFilter, classificationOptions(projectEntries.map(({ task }) => task), 'category'), 'Todos os assuntos');
  const results = projectEntries.filter(({ task }) => !subjectFilter.value || classificationKey(task.category) === subjectFilter.value);
  $('project-task-count').textContent = `${results.length} ${results.length === 1 ? 'tarefa' : 'tarefas'}`;
  $('project-task-list').innerHTML = results.map(({ date, task }) => `
    <li>
      <button class="project-task-link" type="button" data-date="${escapeHTML(date)}" data-task-id="${escapeHTML(task.id)}">
        <span class="task-copy"><span class="task-name">${escapeHTML(task.title)}</span>
          <span class="task-meta">${taskClassification(task)}<span>${statusLabels[task.status] ?? 'Reprogramada'}</span></span>
        </span>
        <time datetime="${escapeHTML(date)}">${dateFromKey(date).toLocaleDateString('pt-BR')}</time>
        ${icon('right')}
      </button>
    </li>`).join('') || '<li class="empty-tasks">Nenhuma tarefa com projeto ou assunto.</li>';
}

function pendingReview(onDate = activeDate) {
  return Object.keys(days).filter((key) => key <= onDate).sort().reverse().flatMap((key) =>
    days[key].tasks
      .filter((task) => isPending(task) && (task.reviewOn ? task.reviewOn <= onDate : key < onDate))
      .map((task) => ({ key, task })),
  ).sort((a, b) => {
    const dueNow = Number(b.task.reviewOn === onDate) - Number(a.task.reviewOn === onDate);
    return dueNow || (a.task.reviewOn ?? '9999-12-31').localeCompare(b.task.reviewOn ?? '9999-12-31');
  });
}

function reviewDeck(pending) {
  const deck = pending.slice(0, 3);
  const selected = deck.find(({ task }) => task.id === selectedReviewId) ?? deck[0];
  return { selected, others: deck.filter((entry) => entry !== selected) };
}

function reviewReason({ key, task }) {
  if (task.reviewOn) return `Retomada agendada · ${shortDate(task.reviewOn)}`;
  if (task.status === 'blocked') return `Bloqueada · ${shortDate(task.blockedOn ?? key)}`;
  if (task.status === 'waiting') return `Aguardando ${escapeHTML(task.person)} · desde ${shortDate(key)}`;
  return key === shiftDate(activeDate, -1) ? `Em aberto desde ontem · ${shortDate(key)}` : `Em aberto desde ${shortDate(key)}`;
}

function reviewPrompt(entry, others) {
  const { key, task } = entry;
  const question = task.question ?? (task.deferrals >= 3 ? 'O que está impedindo esta tarefa de avançar?'
    : task.status === 'blocked' ? 'Esta tarefa ainda está bloqueada?'
      : task.status === 'waiting' ? `${task.person} já respondeu?` : 'Você conseguiu concluir esta tarefa?');
  return `
    <div class="prompt">
      <div class="prompt-header">${reviewReason(entry)}</div>
      <h3 tabindex="-1">${escapeHTML(question)}</h3>
      ${task.source?.text.replace(/[.!?]+$/u, '') === task.title ? '' : `<p>${escapeHTML(task.title)}</p>`}
      ${task.project || task.category ? `<div class="task-meta">${taskClassification(task)}</div>` : ''}
      ${task.source ? `<blockquote>${escapeHTML(task.source.text)}</blockquote>` : ''}
      ${task.status === 'blocked' && task.blockerReason && task.blockerReason !== task.source?.text ? `<p class="review-blocker">${escapeHTML(task.blockerReason)}</p>` : ''}
      <button class="source-link" type="button" data-review-source>${icon('book')} Ver anotação de ${shortDate(task.source?.date ?? key)}</button>
      <div class="prompt-actions">
        <button class="button button-primary" type="button" data-review="done">${icon('check')} ${task.question ? 'Sim, foi resolvido' : task.status === 'blocked' ? 'Marcar concluída' : task.status === 'waiting' ? 'Sim, recebi' : 'Sim, concluí'}</button>
        ${task.status === 'blocked' && !task.question ? '<button class="button button-secondary" type="button" data-review="open">Desbloquear</button>' : ''}
        ${key < activeDate ? `<button class="button button-secondary" type="button" data-review="carry">${icon('return')} Trazer para este dia</button>` : ''}
        <button class="button button-quiet wait-button" type="button" data-review="wait" ${activeDate === lastDate ? 'disabled' : ''}>${icon('clock')} Reagendar retomada</button>
        ${task.status === 'blocked' || task.deferrals >= 3 ? `<button class="button button-new next-step-button" type="button" data-unblock="${escapeHTML(task.id)}">${icon('spark')} Pensar no próximo passo</button>` : ''}
      </div>
    </div>
    ${others.length ? `<ul class="review-queue">${others.map((item) => `
      <li><button type="button" data-review-select="${escapeHTML(item.task.id)}"><span><small>${reviewReason(item)}</small>${escapeHTML(item.task.title)}</span>${icon('right')}</button></li>`).join('')}</ul>` : ''}`;
}

function renderAssistant() {
  const pending = pendingReview();
  const { selected, others } = reviewDeck(pending);
  const remaining = pending.length;
  const reviewCount = `${remaining} ${remaining === 1 ? 'pendência' : 'pendências'}`;
  $('assistant-count').textContent = remaining ? reviewCount : 'Nenhuma pendência';
  $('review-shortcut').hidden = !remaining;
  $('review-shortcut-label').textContent = reviewCount;
  $('assistant-content').innerHTML = selected ? reviewPrompt(selected, others) : '<p class="assistant-empty" tabindex="-1">Nenhuma pendência para revisar.</p>';
}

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

function classifyNote(text) {
  const sentence = text.replace(/[.!?]+$/u, '');
  if (/\b(?:depende|dependemos|aguardando|aguardo|bloquead[oa]s?|bloqueio)\b/iu.test(sentence)) {
    const handoff = sentence.match(/\bdepende\s+d([ao]s?)\s+(.+?)\s+que\s+([oa])\s+(.+?)\s+vai\s+enviar$/iu);
    let question = 'O bloqueio foi resolvido?';
    if (handoff) {
      const [, article, item, personArticle, person] = handoff;
      question = `${personArticle.toUpperCase()} ${person} enviou ${article} ${item}?`;
    }
    return { kind: 'blocker', text, title: sentence, question };
  }
  if (/^(?:decisão\s*:|decidimos\b|ficou combinad[oa]\b|acordamos\b|definimos\b)/iu.test(sentence)) {
    return { kind: 'decision', text };
  }
  const action = sentence.match(/^(?:tarefa\s*:|(?:ainda\s+)?(?:precisamos|preciso|falta|vou|vamos)\s+|próximo passo\s*:)\s*(.+)$/iu);
  if (action) {
    const title = action[1][0].toLocaleUpperCase('pt-BR') + action[1].slice(1);
    return { kind: 'task', text, title };
  }
  return null;
}

function suggestClosing() {
  const { notes, tasks, closing = [] } = activeDay();
  const saved = new Set(closing.map(({ text }) => text));
  const titles = new Set(tasks.map(({ title }) => title.toLocaleLowerCase('pt-BR')));
  const excerpts = new Set(notes.split(/\n+|(?<=[.!?])\s+/u)
    .map((line) => line.trim().replace(/^(?:[-•]\s+|\d{1,2}:\d{2}\s+)/u, '')));
  return [...excerpts].filter((text) => !saved.has(text)).map(classifyNote).filter((item) => {
    if (!item || (item.kind === 'blocker' && activeDate === lastDate)) return false;
    if (!item.title) return true;
    const key = item.title.toLocaleLowerCase('pt-BR');
    if (titles.has(key)) return false;
    titles.add(key);
    return true;
  });
}

function openClosing() {
  closingSuggestions = suggestClosing();
  const next = shiftDate(activeDate, 1);
  $('closing-instructions').hidden = !closingSuggestions.length;
  $('closing-suggestions').innerHTML = closingSuggestions.map(({ kind, text, title }, index) => `
    <div class="closing-item" data-closing-item>
      <label class="closing-choice"><input type="checkbox" name="suggestion" value="${index}" checked>
        <span><small data-kind="${kind}">${closingKinds[kind]}</small><strong>${escapeHTML(title ?? text)}</strong></span>
      </label>
      ${kind === 'task' ? `<p>${escapeHTML(text)}</p>` : ''}
      ${kind === 'decision' ? `
        <div class="closing-date closing-context"><label for="closing-context-${index}">Por quê <span>(opcional)</span></label>
        <input id="closing-context-${index}" maxlength="200" placeholder="Motivo ou contexto"></div>
        <div class="closing-date"><label for="closing-revisit-${index}">Revisar em <span>(opcional)</span></label>
        <input type="date" id="closing-revisit-${index}" min="${next}" max="${lastDate}"></div>` : ''}
      ${kind === 'blocker' ? `
        <div class="closing-date"><label for="closing-date-${index}">Retomar em</label>
        <input type="date" id="closing-date-${index}" min="${next}" max="${lastDate}" value="${next}" required></div>` : ''}
    </div>`).join('') || (activeDay().closing
    ? '<p class="closing-empty">Fechamento confirmado. Nenhuma sugestão nova.</p>'
    : '<p class="closing-empty">Nenhuma sugestão nova. Você pode confirmar o fechamento com os registros que já tem.</p>');
  renderClosingAction();
  $('closing-dialog').showModal();
}

function renderClosingAction() {
  const hasSelection = $('closing-suggestions').querySelector('input:checked');
  $('confirm-closing').textContent = activeDay().closing
    ? (hasSelection ? 'Salvar sugestões' : 'Voltar')
    : 'Confirmar fechamento';
}

function renderNotes() {
  const day = activeDay();
  if ($('notes').value !== day.notes) $('notes').value = day.notes;
  noteAttachments.show(day, () => {
    persist();
    renderRecent();
  });
  renderWordCount();
}

function renderDay() {
  $('day-title').textContent = activeDate >= yesterday && activeDate <= tomorrow ? dayName(activeDate) : 'Diário';
  $('date-label').textContent = dateFromKey(activeDate).toLocaleDateString('pt-BR', { dateStyle: 'full' });
  $('date-short').textContent = shortDate(activeDate);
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
  const settingsView = $('settings-view');
  const leavingSettings = view !== 'settings' && !settingsView.hidden;
  for (const [name, navId] of [['diary', 'go-today'], ['projects', 'go-projects'], ['people', 'go-people'], ['intelligence', 'go-intelligence'], ['settings', 'open-settings']]) {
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

/** Aviso curto falado pelo Bico. `mood` escolhe a expressão: `ok`, `celebrate` ou `alert`. */
function showToast(message, mood = 'ok') {
  clearTimeout(toastTimeout);
  $('toast').innerHTML = `${mascotSVG({ state: mood, size: 18, head: true })}<span></span>`;
  $('toast').lastElementChild.textContent = message;
  $('toast').dataset.mood = mood;
  $('toast').hidden = false;
  toastTimeout = setTimeout(() => { $('toast').hidden = true; }, mood === 'celebrate' ? 3600 : 2800);
  document.dispatchEvent(new CustomEvent('rastro:moment', { detail: mood }));
}

function renderStatusFields() {
  const status = $('task-status').value;
  $('task-blocked-fields').hidden = status !== 'blocked';
  $('task-waiting-fields').hidden = status !== 'waiting';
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
  $('task-person').value = task?.person ?? '';
  $('task-people').replaceChildren(...classificationOptions(tasks, 'person').map((name) => new Option('', name)));
  $('waiting-review').min = shiftDate(activeDate, 1);
  $('waiting-review').max = lastDate;
  $('waiting-review').value = task?.status === 'waiting' ? task.reviewOn ?? '' : '';
  renderStatusFields();
  $('remove-task').hidden = !task;
  $('save-task').textContent = task ? 'Salvar alterações' : 'Adicionar tarefa';
  $('task-dialog').showModal();
  $(focusField).focus();
}

function renderSubjectSuggestions() {
  const project = classificationKey($('task-project').value.trim());
  const tasks = Object.values(days).flatMap((day) => day.tasks)
    .filter((task) => classificationKey(task.project) === project);
  $('task-subjects').replaceChildren(...classificationOptions(tasks, 'category').map((name) => new Option('', name)));
}

function appendNote(date, note) {
  const day = days[date] ??= { notes: '', tasks: [] };
  if (day.notes && !day.notes.endsWith('\n\n')) day.notes += day.notes.endsWith('\n') ? '\n' : '\n\n';
  day.notes += note;
  if (date !== activeDate) return;
  renderNotes();
  document.dispatchEvent(new Event('rastro:notes'));
}

function updateDiary(note = '') {
  if (note) appendNote(activeDate, note);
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
  $('assistant-content').querySelector('[tabindex]').focus();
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

$('notes').addEventListener('input', () => {
  activeDay().notes = $('notes').value;
  persist();
  renderWordCount();
  renderRecent();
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

$('notes').addEventListener('keydown', (event) => {
  const field = event.currentTarget;
  if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.metaKey || event.ctrlKey ||
      event.altKey || field.selectionStart !== field.selectionEnd) return;
  const caret = field.selectionStart;
  const line = field.value.slice(0, caret).split('\n').pop();
  if (!line.startsWith('• ')) return;
  if (line === '• ' && field.value[caret] && field.value[caret] !== '\n') return;
  event.preventDefault();
  if (line === '• ') {
    field.setSelectionRange(caret - 2, caret);
    insertNote('');
  } else {
    insertNote('\n• ');
  }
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
$('task-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (taskAttachments.pending) return;
  const title = $('task-title').value.trim();
  const project = $('task-project').value.trim();
  const category = $('task-subject').value.trim();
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
    setTaskStatus(task, $('task-status').value, activeDate, $('blocked-reason').value.trim());
    if (task.status === 'waiting') {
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
$('remove-task').addEventListener('click', () => {
  activeDay().tasks = activeDay().tasks.filter((task) => task.id !== editingTaskId);
  $('task-dialog').close();
  updateDiary();
  $('add-task').focus();
  showToast('Tarefa excluída');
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
  showToast(`Status atualizado · ${statusLabels[task.status]}`);
});

$('task-list').addEventListener('click', (event) => {
  const action = event.target.closest('[data-action]');
  if (!action) return;
  const task = activeDay().tasks.find((item) => item.id === action.closest('[data-id]').dataset.id);
  if (action.dataset.action !== 'toggle') {
    if (action.dataset.action === 'attachments') {
      editTask(task, 'task-title');
      $('task-attachments').querySelector('.attachment-name').focus();
      return;
    }
    editTask(task, action.dataset.action === 'reason' ? 'blocked-reason' : 'task-title');
    return;
  }
  setTaskStatus(task, task.status === 'done' ? 'open' : 'done', activeDate);
  updateDiary();
  const listed = activeDay().tasks.filter(({ status }) => status !== 'moved');
  if (task.status === 'done' && listed.length > 1 && listed.every(({ status }) => status === 'done')) {
    showToast('Todas as tarefas do dia concluídas!', 'celebrate');
  }
  $('task-list').querySelector(`[data-id="${CSS.escape(task.id)}"] .task-check`).focus();
});

$('open-closing').addEventListener('click', openClosing);
$('closing-suggestions').addEventListener('change', (event) => {
  const checkbox = event.target.closest('input[type="checkbox"]');
  if (!checkbox) return;
  for (const field of checkbox.closest('[data-closing-item]').querySelectorAll('.closing-date input')) field.disabled = !checkbox.checked;
  renderClosingAction();
});
$('closing-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const day = activeDay();
  const chosen = new FormData(event.currentTarget).getAll('suggestion');
  $('closing-dialog').close();
  if (day.closing && !chosen.length) return;
  day.closing ??= [];
  for (const index of chosen) {
    const { kind, text, title, question } = closingSuggestions[index];
    if (kind === 'decision') {
      const decision = { kind, text };
      const context = $(`closing-context-${index}`).value.trim();
      const revisitOn = $(`closing-revisit-${index}`).value;
      if (context) decision.context = context;
      if (revisitOn) decision.revisitOn = revisitOn;
      day.closing.push(decision);
      continue;
    }
    day.closing.push({ kind, text });
    const task = newTask(title, '');
    task.source = { date: activeDate, text };
    if (kind === 'blocker') {
      setTaskStatus(task, 'blocked', activeDate, text);
      scheduleReview(task, $(`closing-date-${index}`).value, activeDate);
      task.question = question;
    }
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
    navigate(task.source?.date ?? key);
    const notes = $('notes');
    const text = task.source?.text;
    notes.focus();
    if (text) {
      const start = notes.value.indexOf(text);
      if (start !== -1) notes.setSelectionRange(start, start + text.length);
    }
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
  if (action === 'carry') {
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
    activeDay().tasks.unshift(carried);
    logTaskEvent(task, { on: activeDate, kind: 'moved', from: task.status, to: activeDate });
    task.status = 'moved';
    task.movedTo = activeDate;
  } else {
    setTaskStatus(task, action === 'open' ? 'open' : 'done', activeDate);
  }
  finishReview(action === 'carry' ? 'Tarefa trazida para este dia' : action === 'open' ? 'Tarefa desbloqueada' : 'Tarefa marcada como concluída');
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
$('review-shortcut').addEventListener('click', () => {
  $('review-panel').open = true;
  $('assistant-heading').focus();
});
$('open-history').addEventListener('click', () => {
  $('import-file').hidden = Object.values(days).some((day) => hasRecord(day));
  $('import-status').textContent = '';
  $('history-dialog').showModal();
});
$('retry-save').addEventListener('click', persist);
$('import-diary').addEventListener('change', async (event) => {
  const picker = event.currentTarget;
  const file = picker.files[0];
  if (!file) return;
  picker.disabled = true;
  try {
    await storage.importFile(file);
    document.dispatchEvent(new Event('rastro:change'));
    renderDay();
    $('import-file').hidden = true;
    $('import-status').textContent = 'Diário importado.';
  } catch {
    $('import-status').textContent = 'Não foi possível importar. Use um arquivo JSON válido e um diário vazio.';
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

document.addEventListener('click', (event) => {
  const link = event.target.closest('[data-date]');
  if (link) {
    const dialog = link.closest('dialog');
    if (dialog) dialog.close();
    const focusTarget = $('nav-scrim').hidden ? $('open-calendar') : $('mobile-menu');
    navigate(link.dataset.date);
    const taskEdit = link.dataset.taskId && $('task-list').querySelector(`[data-id="${CSS.escape(link.dataset.taskId)}"] .task-edit`);
    const trailDay = link.classList.contains('trail-day') && $('day-trail').querySelector('[aria-current]');
    (taskEdit || trailDay || focusTarget).focus();
  }
  const close = event.target.closest('.close-dialog');
  if (close) close.closest('dialog').close();
});

export {
  $, activeDate, activeDay, appendNote, classificationKey, classificationOptions, dateFromKey, dateKey, dateLabel, days, escapeHTML, firstDate, icon,
  isPending, lastDate, navigate, newId, newTask, pendingReview, scheduleReview, setNavigation, setTaskStatus, shiftDate, shortDate,
  showToast, showWorkspace, startDiary, statusLabels, taskClassification, today, updateDiary,
};
