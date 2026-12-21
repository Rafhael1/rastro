/*
 * Tela **Linhas do tempo**: a memória de assuntos e pessoas confirmada no fechamento. Cada entrada abre
 * o dia de origem; uma entrada cujos trechos sumiram do diário aparece como "origem removida".
 */
import { $, days, escapeHTML, icon, navigate, newTask, setNavigation, shiftDate, shortDate, showToast, showWorkspace, today, updateDiary } from './app.js';
import { hasTask } from './briefing.js';
import { dismissedKeys, handledTasks, recordSignal, withFeedback } from './feedback.js';
import { BLOCKER_DAYS, REVIEW_DAYS, STALE_DAYS, lastActivity as activitySince, proposalKey, reviewDue, reviewFrom, reviewRequest, staleSubjects } from './memory-review.js';
import { fold, hasOrigin, joinSubjects } from './subjects.js';
import { loadSubjects, runIntelligence, saveSubjects } from './src/desktop';

/** Data da última revisão da memória neste dispositivo. */
const REVIEW_KEY = 'rastro.memoria.revisao';

let subjects = [];
let selectedId = null;

const lastActivity = (subject) => subject.timeline.at(-1)?.on ?? subject.updatedOn;
const selected = () => subjects.find(({ id }) => id === selectedId);

function setStatus(message, state = '') {
  $('timeline-status').textContent = message;
  $('timeline-status').dataset.state = state;
}

function render() {
  const ordered = [...subjects].sort((a, b) => (a.status === b.status ? lastActivity(b).localeCompare(lastActivity(a)) : a.status === 'active' ? -1 : 1));
  if (!selected()) selectedId = ordered[0]?.id ?? null;
  const option = (subject) => `<option value="${subject.id}" ${subject.id === selectedId ? 'selected' : ''}>${escapeHTML(subject.name)} · ${shortDate(lastActivity(subject))}</option>`;
  const active = ordered.filter(({ status }) => status === 'active');
  const archived = ordered.filter(({ status }) => status === 'archived');
  const people = active.filter(({ kind }) => kind === 'person');
  const topics = active.filter(({ kind }) => kind !== 'person');
  const group = (label, items) => (items.length ? `<optgroup label="${label}">${items.map(option).join('')}</optgroup>` : '');
  $('timeline-filter').innerHTML = (people.length ? group('Assuntos', topics) + group('Pessoas', people) : topics.map(option).join(''))
    + (archived.length ? `<optgroup label="Arquivadas">${archived.map(option).join('')}</optgroup>` : '');
  $('timeline-count').textContent = subjects.length
    ? `${active.length} ${active.length === 1 ? 'ativa' : 'ativas'}${archived.length ? ` · ${archived.length} ${archived.length === 1 ? 'arquivada' : 'arquivadas'}` : ''}`
    : '';
  const subject = selected();
  $('timeline-organize').hidden = !subject;
  $('timeline-filter').closest('.project-filters').hidden = !subject;
  if (!subject) {
    $('timeline-summary').innerHTML = '';
    $('timeline-entries').innerHTML = '<li class="empty-tasks">Nenhuma linha do tempo ainda. No fechamento do dia, use <strong>Sugerir atualizações</strong>.</li>';
    return;
  }
  const others = ordered.filter(({ id }) => id !== subject.id);
  $('timeline-summary').innerHTML = (subject.role ? `<p class="timeline-summary"><strong>${escapeHTML(subject.role)}</strong></p>` : '')
    + (subject.summary
      ? `<p class="timeline-summary">${escapeHTML(subject.summary.text)} <small>Resumo de ${shortDate(subject.summary.asOf)}</small></p>`
      : '');
  $('timeline-entries').innerHTML = [...subject.timeline].reverse().map((entry) => {
    const origin = hasOrigin(entry, days);
    return `<li class="decision-due" data-entry="${entry.id}">
      <small>${shortDate(entry.on)}${origin ? '' : ' · origem removida'}</small>
      <strong>${escapeHTML(entry.text)}</strong>
      ${entry.sources.map((source) => `<p>“${escapeHTML(source.quote.slice(0, 200))}”</p>
        <button type="button" class="source-link" data-open-day="${source.date}">${icon('book')} Ver anotação de ${shortDate(source.date)}</button>`).join('')}
      <div class="timeline-entry-actions">
        ${others.length ? `<label class="sr-only" for="move-${entry.id}">Mover para</label>
          <div class="select-field"><select id="move-${entry.id}" data-move="${entry.id}"><option value="">Mover para…</option>${others.map((other) => `<option value="${other.id}">${escapeHTML(other.name)}</option>`).join('')}</select></div>` : ''}
        <button type="button" class="button button-quiet" data-remove-entry="${entry.id}">Excluir entrada</button>
      </div>
    </li>`;
  }).join('') || '<li class="empty-tasks">Sem entradas.</li>';
  $('timeline-name').value = subject.name;
  $('timeline-aliases').value = subject.aliases.join(', ');
  $('timeline-role-field').hidden = subject.kind !== 'person';
  $('timeline-role').value = subject.role ?? '';
  $('timeline-join').innerHTML = `<option value="">Juntar com…</option>${others.map((other) => `<option value="${other.id}">${escapeHTML(other.name)}</option>`).join('')}`;
  $('timeline-join').disabled = !others.length;
  $('timeline-archive').textContent = subject.status === 'active' ? 'Arquivar' : 'Reativar';
}

/** Grava o acervo inteiro e redesenha. Em erro, recarrega o que está salvo. Devolve se gravou. */
async function commit(next, message) {
  try {
    await saveSubjects(next);
    subjects = next;
    render();
    setStatus(message);
    return true;
  } catch (error) {
    subjects = await loadSubjects();
    render();
    setStatus(error instanceof Error ? error.message : 'Não foi possível salvar.', 'error');
    return false;
  }
}

const replace = (subject) => subjects.map((item) => (item.id === subject.id ? subject : item));

export async function openTimelines(id) {
  showWorkspace('timelines');
  setNavigation(false);
  setStatus('');
  subjects = await loadSubjects();
  if (id) selectedId = id;
  render();
  $('timelines-title').focus();
}

$('go-timelines').addEventListener('click', () => void openTimelines());
$('timeline-filter').addEventListener('change', () => {
  selectedId = $('timeline-filter').value;
  setStatus('');
  render();
});
$('timeline-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const subject = selected();
  const name = $('timeline-name').value.trim();
  const aliases = [...new Set($('timeline-aliases').value.split(',').map((alias) => alias.trim()).filter(Boolean))].slice(0, 20);
  if (subjects.some((other) => other.id !== subject.id && other.name.toLowerCase() === name.toLowerCase())) {
    setStatus('Já existe uma linha do tempo com esse nome. Use Juntar com…', 'error');
    return;
  }
  const { role: _, ...rest } = subject;
  const role = subject.kind === 'person' ? $('timeline-role').value.trim() : '';
  void commit(replace({ ...rest, name, aliases, ...(role ? { role } : {}), updatedOn: today > subject.updatedOn ? today : subject.updatedOn }), 'Linha do tempo salva.');
});
$('timeline-archive').addEventListener('click', () => {
  const subject = selected();
  const status = subject.status === 'active' ? 'archived' : 'active';
  void commit(replace({ ...subject, status }), status === 'archived' ? 'Linha do tempo arquivada.' : 'Linha do tempo reativada.');
});
$('timeline-join').addEventListener('change', () => {
  const into = subjects.find(({ id }) => id === $('timeline-join').value);
  const from = selected();
  if (!into) return;
  selectedId = into.id;
  void commit(subjects.filter(({ id }) => id !== from.id).map((item) => (item.id === into.id ? joinSubjects(into, from, today) : item)),
    `“${from.name}” foi juntada a “${into.name}”.`);
});
$('timeline-entries').addEventListener('click', (event) => {
  const day = event.target.closest('[data-open-day]');
  const remove = event.target.closest('[data-remove-entry]');
  if (day) navigate(day.dataset.openDay);
  if (remove) {
    const subject = selected();
    void commit(replace({ ...subject, timeline: subject.timeline.filter(({ id }) => id !== remove.dataset.removeEntry) }), 'Entrada excluída.');
  }
});
$('timeline-entries').addEventListener('change', (event) => {
  const move = event.target.closest('[data-move]');
  if (!move?.value) return;
  const from = selected();
  const entry = from.timeline.find(({ id }) => id === move.dataset.move);
  const into = subjects.find(({ id }) => id === move.value);
  const moved = { ...into, updatedOn: entry.on > into.updatedOn ? entry.on : into.updatedOn,
    timeline: [...into.timeline, entry].sort((a, b) => a.on.localeCompare(b.on) || a.id.localeCompare(b.id)) };
  void commit(subjects.map((item) => (item.id === from.id ? { ...from, timeline: from.timeline.filter(({ id }) => id !== entry.id) } : item.id === into.id ? moved : item)),
    `Entrada movida para “${into.name}”.`);
});
document.addEventListener('rastro:open-timeline', ({ detail }) => void openTimelines(detail));

// Revisão da memória

let review = [];

function setReviewStatus(message, state = '') {
  $('memory-review-status').textContent = message;
  $('memory-review-status').dataset.state = state;
}

/** A proposta em uma linha, como vai à IA no retorno quando é dispensada. */
function describe(proposal) {
  if (proposal.kind === 'summary') return `Novo resumo de ${proposal.subject.name}: ${proposal.text}`;
  if (proposal.kind === 'merge') return `Juntar “${proposal.from.name}” em “${proposal.into.name}”`;
  if (proposal.kind === 'blocker') return `Tarefa para a causa recorrente “${proposal.cause}”: ${proposal.title}`;
  return `Arquivar ${proposal.subject.name}`;
}

function reviewItem(proposal, index) {
  const actions = (label) => `<div class="prompt-actions">
      <button type="button" class="button button-primary" data-review-apply="${index}">${icon('check')} ${label}</button>
      <button type="button" class="button button-quiet" data-review-dismiss="${index}">Dispensar</button></div>`;
  if (proposal.kind === 'summary') {
    return `<li class="decision-due"><small>Resumo · ${escapeHTML(proposal.subject.name)}</small><strong>${escapeHTML(proposal.text)}</strong>
      ${proposal.subject.summary ? `<p>Atual: ${escapeHTML(proposal.subject.summary.text)}</p>` : ''}${actions('Atualizar resumo')}</li>`;
  }
  if (proposal.kind === 'merge') {
    return `<li class="decision-due"><small>${proposal.into.kind === 'person' ? 'Pessoas' : 'Linhas do tempo'} duplicadas</small>
      <strong>“${escapeHTML(proposal.from.name)}” → “${escapeHTML(proposal.into.name)}”</strong>
      ${proposal.reason ? `<p>${escapeHTML(proposal.reason)}</p>` : ''}${actions('Juntar')}</li>`;
  }
  if (proposal.kind === 'blocker') {
    return `<li class="decision-due"><small>Bloqueio recorrente · ${escapeHTML(proposal.cause)}</small><strong>${escapeHTML(proposal.title)}</strong>
      ${proposal.tasks.map(({ date, task }) => `<p>${escapeHTML(task.title)} · ${shortDate(task.blockedOn ?? date)}</p>`).join('')}${actions('Criar tarefa para hoje')}</li>`;
  }
  return `<li class="decision-due"><small>Sem entradas desde ${shortDate(activitySince(proposal.subject))}</small><strong>${escapeHTML(proposal.subject.name)}</strong>
    <p>Arquivar tira a linha do tempo das sugestões e da memória das ações. Dá para reativar depois.</p>${actions('Arquivar')}</li>`;
}

function renderReview() {
  $('memory-review-list').innerHTML = review.map(reviewItem).join('');
}

async function runReview() {
  $('review-memory').disabled = true;
  review = [];
  renderReview();
  setReviewStatus('Revisando a memória…', 'busy');
  try {
    subjects = await loadSubjects();
    // Os assuntos parados são encontrados aqui mesmo, e nada sobre eles vai à IA.
    const stale = staleSubjects(subjects, shiftDate(today, -STALE_DAYS));
    const { sent, context, empty } = reviewRequest(subjects.filter((subject) => !stale.includes(subject)), days,
      { today, blockersSince: shiftDate(today, -BLOCKER_DAYS), handled: handledTasks() });
    const { proposals, discarded } = empty ? { proposals: [], discarded: 0 }
      : reviewFrom(await runIntelligence('consolidate', { ...context, ...withFeedback('consolidate') }), sent);
    const dismissed = dismissedKeys('consolidate');
    review = [...proposals, ...stale.map((subject) => ({ kind: 'archive', subject }))].filter((proposal) => !dismissed.has(proposalKey(proposal)));
    localStorage.setItem(REVIEW_KEY, today);
    document.dispatchEvent(new CustomEvent('rastro:review-due', { detail: false }));
    renderReview();
    setReviewStatus([
      review.length ? '' : 'A memória está em dia: nada para atualizar, juntar ou arquivar.',
      discarded ? `${discarded === 1 ? 'Uma sugestão foi descartada' : discarded + ' sugestões foram descartadas'} por citar registros inexistentes.` : '',
    ].filter(Boolean).join(' '));
  } catch (error) {
    setReviewStatus(error instanceof Error ? error.message : 'Não foi possível revisar a memória.', 'error');
  } finally {
    $('review-memory').disabled = false;
  }
}

const SHARED = (tasks, field) => {
  const [first] = tasks;
  return first[field] && tasks.every((task) => task[field] === first[field]) ? first[field] : '';
};

/** Cria a tarefa de causa de raiz para hoje, com as tarefas bloqueadas na origem. */
function createRootCause(proposal) {
  const tasks = proposal.tasks.map(({ date, task }) => days[date]?.tasks.find(({ id }) => id === task.id));
  if (tasks.some((task) => !task)) return 'As tarefas bloqueadas mudaram. Revise a memória de novo.';
  if (hasTask(days, today, proposal.title)) return 'Esta tarefa já está registrada.';
  const task = newTask(proposal.title, '');
  const person = SHARED(tasks, 'person');
  const project = SHARED(tasks, 'project');
  if (person) task.person = person;
  if (project) task.project = project;
  task.source = { date: today, text: `Causa recorrente: ${proposal.cause} · Tarefas: ${tasks.map(({ title }) => title).join('; ')}`.slice(0, 1000) };
  (days[today] ??= { notes: '', tasks: [] }).tasks.push(task);
  updateDiary();
  // As tarefas da causa ficam marcadas como tratadas: a próxima revisão não as propõe de novo.
  recordSignal({ on: today, mode: 'consolidate', action: 'accepted', key: proposalKey(proposal), suggested: describe(proposal), tasks: tasks.map(({ title }) => fold(title)) });
  showToast('Tarefa criada para hoje');
  return '';
}

async function applyReview(index) {
  const proposal = review[index];
  if (proposal.kind === 'blocker') {
    const error = createRootCause(proposal);
    setReviewStatus(error, error ? 'error' : '');
    if (!error) {
      review.splice(index, 1);
      renderReview();
    }
    return;
  }
  subjects = await loadSubjects();
  const find = (subject) => subjects.find(({ id }) => id === subject.id);
  let next;
  let message;
  if (proposal.kind === 'merge') {
    const [into, from] = [find(proposal.into), find(proposal.from)];
    if (into && from) {
      selectedId = into.id;
      next = subjects.filter(({ id }) => id !== from.id).map((item) => (item.id === into.id ? joinSubjects(into, from, today) : item));
      message = `“${from.name}” foi juntada a “${into.name}”.`;
    }
  } else {
    const target = find(proposal.subject);
    if (target && (proposal.kind === 'archive' ? target.status === 'active' : hasOrigin({ sources: proposal.sources }, days))) {
      selectedId = target.id;
      next = replace(proposal.kind === 'archive' ? { ...target, status: 'archived' }
        : { ...target, summary: { text: proposal.text, asOf: today, sources: proposal.sources }, updatedOn: today > target.updatedOn ? today : target.updatedOn });
      message = proposal.kind === 'archive' ? 'Linha do tempo arquivada.' : 'Resumo atualizado.';
    }
  }
  if (!next) {
    setReviewStatus('A memória mudou desde a revisão. Revise de novo.', 'error');
    return;
  }
  setReviewStatus('');
  if (await commit(next, message)) {
    review.splice(index, 1);
    renderReview();
  }
}

$('review-memory').addEventListener('click', () => void runReview());
$('memory-review-list').addEventListener('click', (event) => {
  const apply = event.target.closest('[data-review-apply]');
  const dismiss = event.target.closest('[data-review-dismiss]');
  if (apply) void applyReview(Number(apply.dataset.reviewApply));
  if (dismiss) {
    const [proposal] = review.splice(Number(dismiss.dataset.reviewDismiss), 1);
    recordSignal({ on: today, mode: 'consolidate', action: 'dismissed', key: proposalKey(proposal), suggested: describe(proposal) });
    renderReview();
  }
});
document.addEventListener('rastro:open-review', async () => {
  await openTimelines();
  $('memory-review-heading').focus();
});
// O Bico lembra a revisão uma semana depois da última. Nada vai à IA até o clique em Revisar memória.
document.addEventListener('rastro:day', async () => {
  const due = reviewDue(await loadSubjects(), localStorage.getItem(REVIEW_KEY), shiftDate(today, -REVIEW_DAYS));
  document.dispatchEvent(new CustomEvent('rastro:review-due', { detail: due }));
}, { once: true });
