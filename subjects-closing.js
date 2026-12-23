/*
 * Seção **Linhas do tempo** do fechamento: a IA (modo `remember`) propõe entradas para a linha do tempo
 * dos assuntos e das pessoas e, quando nenhum serve, registros novos. Nada é gravado sem a confirmação
 * do fechamento.
 */
import { $, activeDate, activeDay, escapeHTML, newId, renderClosingAction, showToast, today } from './app.js';
import { dismissedKeys, recordSignal, signalKey, withFeedback } from './feedback.js';
import { excerptsOf } from './semantic.js';
import { fold, mentionedPeople, proposeFrom, subjectText } from './subjects.js';
import { nearestSubjects } from './vector-index.js';
import { loadSubjects, runIntelligence, saveSubjects } from './src/desktop';

/** Assuntos e pessoas enviados como candidatos. Acima disso, vão os mais próximos dos trechos do dia. */
const CANDIDATES = 8;
/** Pessoas citadas pelo nome nos trechos do dia, enviadas além dos candidatos mais próximos. */
const MENTIONED = 6;

let job;
let request;
let proposals = [];

function setStatus(message, state = '') {
  $('subjects-status').textContent = message;
  $('subjects-status').dataset.state = state;
}

function reset() {
  job?.abort();
  request = undefined;
  proposals = [];
  $('subject-proposals').innerHTML = '';
  $('suggest-subjects').disabled = false;
  setStatus('');
}

function badge({ subject, kind }) {
  if (kind === 'person') return subject ? 'Pessoa' : 'Nova pessoa';
  return subject ? 'Linha do tempo' : 'Nova linha do tempo';
}

function render() {
  $('subject-proposals').innerHTML = proposals.map(({ subject, kind, name, role, entry, excerpts }, index) => `
    <div class="closing-item" data-closing-item>
      <label class="closing-choice"><input type="checkbox" name="subject-proposal" value="${index}" checked>
        <span><small data-kind="${kind === 'person' ? 'person' : 'subject'}">${badge({ subject, kind })}</small>
        <strong>${escapeHTML(subject ? subject.name : name)}</strong></span>
      </label>
      ${subject ? '' : `<div class="closing-date"><label for="subject-name-${index}">Nome</label>
        <input id="subject-name-${index}" required maxlength="120" pattern=".*\\S.*" value="${escapeHTML(name)}"></div>`}
      ${kind === 'person' && (role || !subject) ? `<div class="closing-date"><label for="subject-role-${index}">Papel</label>
        <input id="subject-role-${index}" maxlength="120" placeholder="Opcional" value="${escapeHTML(role)}"></div>` : ''}
      <div class="closing-date closing-context"><label for="subject-entry-${index}">Registro</label>
        <input id="subject-entry-${index}" required maxlength="1000" pattern=".*\\S.*" value="${escapeHTML(entry)}"></div>
      ${excerpts.map((excerpt) => `<p>“${escapeHTML(excerpt.text.slice(0, 200))}”</p>`).join('')}
    </div>`).join('');
  renderClosingAction();
}

async function suggest() {
  reset();
  const date = activeDate;
  const excerpts = excerptsOf({ [date]: activeDay() }).slice(0, 40);
  if (!excerpts.length) {
    setStatus('Escreva no diário antes de pedir sugestões para as linhas do tempo.');
    return;
  }
  const controller = new AbortController();
  job = controller;
  $('suggest-subjects').disabled = true;
  setStatus('Procurando linhas do tempo relacionadas…', 'busy');
  try {
    const known = (await loadSubjects()).filter(({ status }) => status === 'active');
    const nearest = known.length > CANDIDATES
      ? (await nearestSubjects(excerpts, known, { limit: CANDIDATES, threshold: -1, signal: controller.signal })).map(({ subject }) => subject)
      : known;
    const mentioned = mentionedPeople(known, excerpts.map(({ text }) => text).join('\n')).filter((person) => !nearest.includes(person));
    const candidates = [...nearest, ...mentioned.slice(0, MENTIONED)];
    const context = {
      date,
      excerpts: excerpts.map(({ kind, text }, index) => ({ id: 'E' + (index + 1), kind, text })),
      subjects: candidates.map((subject, index) => ({
        id: 'S' + (index + 1),
        kind: subject.kind ?? 'subject',
        name: subject.name,
        ...(subject.role ? { role: subject.role } : {}),
        aliases: subject.aliases,
        summary: subject.summary?.text ?? '',
        recent: subject.timeline.slice(-3).map(({ on, text }) => ({ on, text })),
      })),
    };
    const result = await runIntelligence('remember', { ...context, ...withFeedback('remember') }, controller.signal);
    if (job !== controller) return;
    const { valid, discarded } = proposeFrom(result.proposals, excerpts, candidates, known);
    const dismissed = dismissedKeys('remember');
    request = { date, excerpts };
    proposals = valid.filter((proposal) => !dismissed.has(proposalKey(proposal)));
    render();
    setStatus([
      valid.length ? '' : 'Nenhuma mudança para as linhas do tempo nos registros deste dia.',
      discarded ? `${discarded === 1 ? 'Uma sugestão foi descartada' : discarded + ' sugestões foram descartadas'} por citar registros ou linhas do tempo inexistentes.` : '',
    ].filter(Boolean).join(' '));
  } catch (error) {
    if (controller.signal.aborted) return;
    setStatus(error instanceof Error ? error.message : 'Não foi possível sugerir atualizações.', 'error');
  } finally {
    if (job === controller) $('suggest-subjects').disabled = false;
  }
}

const proposalName = ({ subject, name }) => subject ? subject.name : name;
const proposalKey = (proposal) => signalKey('remember', proposal.subject?.id ?? 'novo:' + proposal.name, proposal.entry);

/** Aprende com o fechamento: propostas desmarcadas foram dispensadas, e as marcadas com texto alterado, corrigidas. */
function learn(chosen) {
  proposals.forEach((proposal, index) => {
    const suggested = proposalName(proposal) + ': ' + proposal.entry + (proposal.role ? ' · Papel: ' + proposal.role : '');
    const sources = proposal.excerpts.map(({ date, text }) => ({ date, quote: text }));
    const signal = { on: today, mode: 'remember', key: proposalKey(proposal), suggested, sources };
    if (!chosen.includes(index)) {
      recordSignal({ ...signal, action: 'dismissed' });
      return;
    }
    const final = (proposal.subject ? proposal.subject.name : $('subject-name-' + index).value.trim()) + ': ' + $('subject-entry-' + index).value.trim()
      + (proposal.role || $('subject-role-' + index)?.value.trim() ? ' · Papel: ' + ($('subject-role-' + index)?.value.trim() || '—') : '');
    if (final !== signal.suggested) recordSignal({ ...signal, action: 'edited', final });
  });
}

/** Grava as propostas marcadas. Confere de novo os trechos citados contra o dia salvo. */
async function save() {
  const chosen = [...$('subject-proposals').querySelectorAll('input[name="subject-proposal"]:checked')].map((input) => Number(input.value));
  if (!request) return;
  learn(chosen);
  if (!chosen.length) return;
  const { date } = request;
  const current = new Set(excerptsOf({ [date]: activeDay() }).map(({ text }) => text));
  const subjects = await loadSubjects();
  let skipped = 0;
  for (const index of chosen) {
    const proposal = proposals[index];
    const entryText = $('subject-entry-' + index).value.trim();
    const sources = proposal.excerpts.map(({ text }) => ({ date, quote: text }));
    const target = proposal.subject && subjects.find(({ id }) => id === proposal.subject.id);
    if (date !== activeDate || !proposal.excerpts.every(({ text }) => current.has(text)) || (proposal.subject && !target)) {
      skipped += 1;
      continue;
    }
    const entry = { id: newId(), on: date, text: entryText, sources };
    const role = $('subject-role-' + index)?.value.trim() ?? '';
    const summary = proposal.summary ? { text: proposal.summary, asOf: date, sources } : undefined;
    if (target) {
      target.timeline = [...target.timeline, entry].sort((a, b) => a.on.localeCompare(b.on) || a.id.localeCompare(b.id));
      if (summary && (!target.summary || target.summary.asOf <= date)) target.summary = summary;
      if (role) target.role = role;
      if (target.updatedOn < date) target.updatedOn = date;
    } else {
      const name = $('subject-name-' + index).value.trim();
      const same = subjects.find((subject) => subject.kind === proposal.kind && [subject.name, ...subject.aliases].some((item) => fold(item) === fold(name)));
      if (same) {
        same.timeline = [...same.timeline, entry].sort((a, b) => a.on.localeCompare(b.on) || a.id.localeCompare(b.id));
        if (same.updatedOn < date) same.updatedOn = date;
        if (role) same.role = role;
      } else {
        subjects.push({
          id: newId(), name, aliases: [], status: 'active', ...(proposal.kind ? { kind: proposal.kind } : {}), ...(role ? { role } : {}),
          createdOn: date, updatedOn: date, ...(summary ? { summary } : {}), timeline: [entry],
        });
      }
    }
  }
  await saveSubjects(subjects);
  if (skipped) showToast(`${skipped === 1 ? 'Uma atualização não foi salva' : skipped + ' atualizações não foram salvas'}: o registro mudou.`, 'error');
}

$('suggest-subjects').addEventListener('click', () => void suggest());
$('subject-proposals').addEventListener('change', (event) => {
  const checkbox = event.target.closest('input[type="checkbox"]');
  if (!checkbox) return;
  for (const field of checkbox.closest('[data-closing-item]').querySelectorAll('.closing-date input')) field.disabled = !checkbox.checked;
  renderClosingAction();
});
document.addEventListener('rastro:closing-open', reset);
document.addEventListener('rastro:closing-confirmed', (event) => {
  if (event.detail.skipped) return;
  save().catch((error) => showToast(error instanceof Error ? error.message : 'Não foi possível salvar as linhas do tempo.', 'error'));
});
$('closing-dialog').addEventListener('close', () => job?.abort());
