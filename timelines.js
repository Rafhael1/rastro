/*
 * Tela **Linhas do tempo**: a memória de assuntos e pessoas confirmada no fechamento. Cada entrada abre
 * o dia de origem; uma entrada cujos trechos sumiram do diário aparece como "origem removida".
 */
import { $, days, escapeHTML, icon, navigate, setNavigation, shortDate, showWorkspace, today } from './app.js';
import { hasOrigin, joinSubjects } from './subjects.js';
import { loadSubjects, saveSubjects } from './src/desktop';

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

/** Grava o acervo inteiro e redesenha. Em erro, recarrega o que está salvo. */
async function commit(next, message) {
  try {
    await saveSubjects(next);
    subjects = next;
    render();
    setStatus(message);
  } catch (error) {
    subjects = await loadSubjects();
    render();
    setStatus(error instanceof Error ? error.message : 'Não foi possível salvar.', 'error');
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
