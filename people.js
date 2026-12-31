import {
  $, classificationKey, classificationOptions, completionPreview, days, escapeHTML, findNote, icon, isPending, newTask, notesBridge, setNavigation, shiftDate,
  shortDate, showToast, showWorkspace, statusLabels, taskClassification, today, updateDiary,
} from './app.js';
import { mentionsPerson, prepareOneOnOne } from './intelligence.js';
import { fold, hasOrigin } from './subjects.js';
import { loadSubjects } from './src/desktop';

/** Fichas de pessoas da memória (`Subject` com `kind: 'person'`), carregadas ao abrir a tela. */
let cards = [];

/** A ficha cujo nome ou outro nome é o nome dado, sem diferenciar acentos nem caixa. */
function cardFor(name) {
  return cards.find((card) => [card.name, ...card.aliases].some((alias) => fold(alias) === fold(name)));
}

function personCard(card) {
  const recent = card.timeline.filter((entry) => hasOrigin(entry, days)).slice(-3).reverse();
  return `<div class="person-card">
      <div class="person-card-heading">
        <div>${card.role ? `<strong>${escapeHTML(card.role)}</strong>` : ''}${card.status === 'archived' ? '<small>Arquivada</small>' : ''}</div>
        <button type="button" class="button button-quiet" data-open-timeline="${escapeHTML(card.id)}">Ver linha do tempo</button>
      </div>
      ${card.summary ? `<p class="timeline-summary">${escapeHTML(card.summary.text)} <small>Resumo de ${shortDate(card.summary.asOf)}</small></p>` : ''}
      ${recent.length ? `<ul class="person-card-entries">${recent.map((entry) => `<li><time datetime="${entry.on}">${shortDate(entry.on)}</time> ${escapeHTML(entry.text)}</li>`).join('')}</ul>` : ''}
    </div>`;
}

function normalize(text = '') {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}

/** Every decision recorded in a day closing, newest first. */
export function decisionEntries() {
  return Object.keys(days).sort().reverse().flatMap((date) =>
    (days[date].closing ?? []).filter(({ kind }) => kind === 'decision').map((decision) => ({ date, decision })));
}

function taskLink({ date, task }) {
  return `
    <li>
      <button class="project-task-link" type="button" data-date="${escapeHTML(date)}" data-task-id="${escapeHTML(task.id)}">
        <span class="task-copy"><span class="task-name">${escapeHTML(task.title)}</span>
          ${completionPreview(task)}
          <span class="task-meta">${taskClassification(task)}<span>${statusLabels[task.status]}</span>${task.reviewOn && isPending(task) ? `<span>${task.status === 'waiting' ? 'Cobrar' : 'Retomar'} em ${shortDate(task.reviewOn)}</span>` : ''}</span>
        </span>
        <time datetime="${escapeHTML(date)}">${shortDate(date)}</time>
        ${icon('right')}
      </button>
    </li>`;
}

function decisionLink({ date, decision }) {
  return `
    <li>
      <button class="project-task-link" type="button" data-date="${escapeHTML(date)}">
        <span class="task-copy"><span class="task-name">${escapeHTML(decision.text)}</span>
          ${decision.context ? `<span class="task-meta"><span>Por quê: ${escapeHTML(decision.context)}</span></span>` : ''}
        </span>
        <time datetime="${escapeHTML(date)}">${shortDate(date)}</time>
        ${icon('right')}
      </button>
    </li>`;
}

function group(title, entries, render, empty) {
  return `<h3 class="intel-subheading">${title} <small>${entries.length}</small></h3>
    <ul class="task-list project-task-list">${entries.map(render).join('') || `<li class="empty-tasks">${empty}</li>`}</ul>`;
}

function renderPeople() {
  const entries = Object.keys(days).sort().reverse().flatMap((date) =>
    days[date].tasks.filter((task) => task.person && task.status !== 'moved').map((task) => ({ date, task })));
  const fromTasks = classificationOptions(entries.map(({ task }) => task), 'person');
  const people = [...fromTasks, ...cards.filter((card) => !fromTasks.some((name) => cardFor(name) === card)).map(({ name }) => name)]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const filter = $('person-filter');
  const selected = filter.value;
  filter.replaceChildren(...people.map((name) => new Option(name, classificationKey(name))));
  if (people.some((name) => classificationKey(name) === selected)) filter.value = selected;
  $('people-count').textContent = `${people.length} ${people.length === 1 ? 'pessoa' : 'pessoas'}`;
  $('prepare-one-on-one').disabled = !people.length;
  $('start-conversation').hidden = !notesBridge || !people.length;
  filter.disabled = !people.length;
  if (!people.length) {
    $('open-person-note').hidden = true;
    $('person-summary').innerHTML = '<p class="empty-tasks">Indique a pessoa relacionada em uma tarefa ou confirme uma pessoa no fechamento do dia para acompanhar o que você deve a ela e o que aguarda dela.</p>';
    return;
  }
  const person = people.find((name) => classificationKey(name) === filter.value);
  const personNote = person && findNote(person);
  $('open-person-note').hidden = !personNote;
  if (personNote) $('open-person-note').dataset.openNote = personNote.name;
  const card = cardFor(person);
  const own = entries.filter(({ task }) => classificationKey(task.person) === filter.value || (card && cardFor(task.person) === card));
  const since = shiftDate(today, -30);
  $('person-summary').innerHTML = [
    card ? personCard(card) : '',
    group('Eu devo', own.filter(({ task }) => task.status === 'open' || task.status === 'blocked'), taskLink, 'Nada em aberto.'),
    group('Aguardando', own.filter(({ task }) => task.status === 'waiting'), taskLink, `Nada aguardando ${escapeHTML(person)}.`),
    group('Concluídas nos últimos 30 dias', own.filter(({ task }) => task.status === 'done' && (task.completedOn ?? '') >= since), taskLink, 'Nenhuma conclusão recente.'),
    group('Decisões que citam', decisionEntries().filter(({ decision }) => mentionsPerson(`${decision.text} ${decision.context ?? ''}`, person)), decisionLink, 'Nenhuma decisão cita esta pessoa.'),
  ].join('');
}

function renderDecisions() {
  const query = normalize($('decision-filter').value.trim());
  const all = decisionEntries();
  const results = all.filter(({ decision }) => !query || normalize(`${decision.text} ${decision.context ?? ''}`).includes(query));
  const due = results.filter(({ decision }) => decision.revisitOn && decision.revisitOn <= today);
  const rest = results.filter((entry) => !due.includes(entry));
  $('decision-count').textContent = `${results.length} de ${all.length} ${all.length === 1 ? 'decisão' : 'decisões'}`;
  $('decision-list').innerHTML = [
    ...due.map(({ date, decision }) => `
      <li class="decision-due" data-decision-date="${escapeHTML(date)}" data-decision-text="${escapeHTML(decision.text)}">
        <small>Revisar desde ${shortDate(decision.revisitOn)} · decidida em ${shortDate(date)}</small>
        <strong>${escapeHTML(decision.text)}</strong>
        ${decision.context ? `<p>Por quê: ${escapeHTML(decision.context)}</p>` : ''}
        <div class="prompt-actions">
          <button class="button button-primary" type="button" data-decision="keep">${icon('check')} Mantida</button>
          <button class="button button-secondary" type="button" data-decision="revise">Revisar</button>
        </div>
      </li>`),
    ...rest.map((entry) => decisionLink(entry).replace('<li>', entry.decision.revisitOn ? `<li title="Revisar em ${shortDate(entry.decision.revisitOn)}">` : '<li>')),
  ].join('') || `<li class="empty-tasks">${all.length ? 'Nenhuma decisão encontrada.' : 'Decisões confirmadas em Fechar o dia aparecem aqui.'}</li>`;
}

function renderView() {
  renderPeople();
  renderDecisions();
}

$('go-people').addEventListener('click', async () => {
  showWorkspace('people');
  cards = (await loadSubjects()).filter(({ kind }) => kind === 'person');
  renderView();
  setNavigation(false);
  $('people-title').focus();
});
$('person-summary').addEventListener('click', (event) => {
  const open = event.target.closest('[data-open-timeline]');
  if (open) document.dispatchEvent(new CustomEvent('rastro:open-timeline', { detail: open.dataset.openTimeline }));
});
$('person-filter').addEventListener('change', renderPeople);
$('decision-filter').addEventListener('input', renderDecisions);
$('start-conversation').addEventListener('click', () => {
  setNavigation(false);
  notesBridge.openConversation($('person-filter').selectedOptions[0].text);
});
$('prepare-one-on-one').addEventListener('click', () => {
  prepareOneOnOne($('person-filter').selectedOptions[0].text);
});
$('decision-list').addEventListener('click', (event) => {
  const action = event.target.closest('[data-decision]');
  if (!action) return;
  const item = action.closest('[data-decision-date]');
  const { decisionDate: date, decisionText: text } = item.dataset;
  const decision = days[date].closing.find((entry) => entry.kind === 'decision' && entry.text === text);
  delete decision.revisitOn;
  if (action.dataset.decision === 'revise') {
    const task = newTask(`Revisar decisão: ${text}`.slice(0, 100), '');
    task.source = { date, text };
    (days[today] ??= { notes: '', tasks: [] }).tasks.push(task);
  }
  updateDiary();
  showToast(action.dataset.decision === 'revise' ? 'Tarefa de revisão criada para hoje' : 'Decisão mantida');
  $('decisions-heading').focus();
});
document.addEventListener('rastro:change', () => {
  if (!$('people-view').hidden) renderView();
});
document.addEventListener('rastro:notes-catalog', () => {
  if (!$('people-view').hidden) renderPeople();
});
