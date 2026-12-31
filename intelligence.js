import { hasTask, titleKey } from './briefing.js';
import { findEvidence, terms, relevance, validResolution } from './diary-search.js';
import {
  $, currentTask, openClosing, reviewTitle, activeDate, activeDay, appendNote, dateFromKey, dateKey, dateLabel, days, escapeHTML, firstDate, icon,
  isPending, lastDate, navigate, newId, newTask, notesBridge, notesScope, scheduleReview, setNavigation, setTaskStatus, shiftDate, shortDate,
  showToast, showWorkspace, statusLabels, today, updateDiary,
} from './app.js';
import { mascotSVG } from './mascot-art.js';
import { decisionText, noteChunks, taskText } from './semantic.js';
import { nearestSubjects, relatedHistory, relevantMemory, searchSources } from './vector-index.js';
import './subjects-closing.js';
import './timelines.js';
import { hasOrigin } from './subjects.js';
import { reviewContext, reviewItems, reviewMarkdown, reviewPeriod, reviewSections, selectRecords, withItem, withoutItem } from './period-review.js';
import { dismissedKeys, recordSignal, signalKey, withFeedback } from './feedback.js';
import { deleteReport, loadReports, loadSubjects, runIntelligence as invokeIntelligence, saveReport } from './src/desktop';

/** Executa um modo de IA e avisa o Bico enquanto ele "pensa". */
async function runIntelligence(...args) {
  document.dispatchEvent(new CustomEvent('rastro:thinking', { detail: true }));
  try {
    return await invokeIntelligence(...args);
  } finally {
    document.dispatchEvent(new CustomEvent('rastro:thinking', { detail: false }));
  }
}

/**
 * Uma revisão salva é um relatório `draft` com esta audiência. Um `kind` novo faria a sincronização parar nas
 * versões do desktop já instaladas, que recusam tipos desconhecidos.
 */
const reviewAudience = 'Revisão do período';
const isReview = ({ kind, data }) => kind === 'draft' && data.audience === reviewAudience;

const sectionOrder = ['Acontecimentos', 'Entregas', 'Decisões', 'Bloqueios', 'Próximos passos'];
let weekStart;
let weekJob;
let draftJob;
let scanJob;
let proposals = [];
let actionPlan;
let unblockRequest;
let reports;
let weekOutput;
let draftOutput;
let reviewJob;
let reviewOutput;

function calendarFrom(key) {
  const dates = [];
  for (let date = key; dates.length < 8 && date <= lastDate; date = shiftDate(date, 1)) {
    dates.push({ date, day: dateLabel(date).split(',')[0] });
  }
  return dates;
}

function mondayOf(key) {
  const day = dateFromKey(key).getDay();
  return shiftDate(key, -((day + 6) % 7));
}

function validKey(key, min = firstDate) {
  return typeof key === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(key) && key >= min && key <= lastDate
    && dateKey(dateFromKey(key)) === key;
}

function statusMessage(target, message, state = '') {
  const thinking = state === 'busy' ? mascotSVG({ state: 'think', size: 18, head: true }) : '';
  target.innerHTML = '<p class="intel-message" data-state="' + state + '">' + thinking + escapeHTML(message) + '</p>';
}

function sourceCatalog(start = firstDate, end = lastDate, forChat = false, subjects = []) {
  const sources = [];
  const seen = new Set();
  // `excerpt` é o trecho do índice do diário que representa o registro na busca do chat.
  function add(date, eventDate, section, text, quote = '', taskId = '', excerpt = text) {
    const signature = JSON.stringify([eventDate, section, text, taskId]);
    if (eventDate < start || eventDate > end || seen.has(signature)) return;
    seen.add(signature);
    sources.push({ id: 'R' + (sources.length + 1), date, eventDate, section, text, quote, taskId: forChat ? taskId : undefined, excerpt });
  }
  for (const [date, day] of Object.entries(days).sort(([a], [b]) => a.localeCompare(b))) {
    const chunks = forChat ? noteChunks(day.notes) : day.notes.split(/\n+/u).map((paragraph) => paragraph.slice(0, 460).trim()).filter(Boolean);
    for (const quote of chunks) add(date, date, 'Acontecimentos', quote, quote);
    for (const item of day.closing ?? []) {
      if (item.kind === 'decision') add(date, date, 'Decisões', item.text + (item.context ? ' · Por quê: ' + item.context : ''), item.text, '', decisionText(item));
    }
    for (const task of day.tasks) {
      const reference = forChat ? date : task.source?.date ?? date;
      const quote = task.source?.text ?? '';
      const context = (task.person ? ' · Pessoa relacionada: ' + task.person : '')
        + (forChat && task.project ? ' · Projeto: ' + task.project : '')
        + (forChat && task.category ? ' · Assunto: ' + task.category : '');
      if (task.status === 'moved') {
        if (forChat) add(date, date, 'Reprogramações', task.title + context + ' · Reprogramada para ' + task.movedTo, quote, task.id, taskText(task));
        continue;
      }
      if (task.status === 'done') {
        const completionNote = task.completionNote ? task.completionNote.replace(/\s+/gu, ' ').trim() : '';
        add(reference, task.completedOn ?? date, 'Entregas', 'Concluída: ' + task.title + context + (completionNote ? ' · Anotação: ' + completionNote : ''), quote, task.id, taskText(task));
      }
      if (task.blockedOn || task.status === 'blocked') {
        const reason = task.blockerReason ? ' · Motivo: ' + task.blockerReason : '';
        const review = task.reviewOn ? ' · Retomar em ' + task.reviewOn : '';
        const blockedDate = task.blockedOn ?? date;
        const resolved = task.unblockedOn ? ' · Resolvida em ' + task.unblockedOn : '';
        if (task.status === 'blocked' && blockedDate < start && today >= start && today <= end) {
          add(reference, today, 'Bloqueios', 'Continua bloqueada: ' + task.title + context + reason + review, quote, task.id, taskText(task));
        } else {
          add(reference, blockedDate, 'Bloqueios', 'Bloqueio registrado: ' + task.title + context + reason + review + resolved, quote, task.id, taskText(task));
        }
      }
      if (task.status === 'open') {
        const review = task.reviewOn ? ' · Retomar em ' + task.reviewOn : '';
        add(reference, task.unblockedOn ?? date, 'Próximos passos', (task.unblockedOn ? 'Desbloqueada, em aberto: ' : 'Em aberto: ') + task.title + context + review, quote, task.id, taskText(task));
      }
      if (task.status === 'waiting') {
        const review = task.reviewOn ? ' · Cobrar em ' + task.reviewOn : '';
        add(reference, date, 'Próximos passos', 'Aguardando resposta: ' + task.title + context + review, quote, task.id, taskText(task));
      }
    }
  }
  // Entradas e resumos das linhas do tempo apontam para o trecho original. Sem origem, ficam de fora.
  for (const subject of subjects) {
    for (const entry of subject.timeline) {
      const [source] = entry.sources;
      if (hasOrigin(entry, days)) add(source.date, entry.on, 'Linhas do tempo', subject.name + ': ' + entry.text, source.quote, '', subject.name + ' · ' + entry.text);
    }
    const summary = subject.summary;
    if (summary && hasOrigin(summary, days)) {
      add(summary.sources[0].date, summary.asOf, 'Linhas do tempo', subject.name + ' (resumo): ' + summary.text, summary.sources[0].quote, '', subject.name + ' · ' + summary.text);
    }
  }
  return sources.sort((a, b) => b.eventDate.localeCompare(a.eventDate));
}

const conversation = [];

/** Troca a expressão do Bico numa resposta do chat conforme a etapa. Em `error`, a falha é do app e ele fica de fora. */
function setReplyMood(says, state) {
  says.dataset.state = state;
  says.firstElementChild.innerHTML = state === 'error' ? icon('warning') : mascotSVG({ state, size: 28, head: true });
}

async function askDiary(event) {
  event.preventDefault();
  const input = $('diary-question');
  const question = input.value.trim();
  if (!question || $('ask-diary').disabled) return;
  const turn = document.createElement('article');
  turn.className = 'chat-turn';
  const asked = document.createElement('p');
  asked.className = 'chat-question';
  asked.textContent = question;
  const says = document.createElement('div');
  says.className = 'bico-says';
  says.append(document.createElement('span'));
  const reply = document.createElement('div');
  reply.className = 'bico-reply';
  says.append(reply);
  turn.append(asked, says);
  $('diary-conversation').append(turn);
  $('chat-intro').hidden = true;
  $('new-chat').hidden = false;
  input.value = '';
  setChatBusy(true);
  setReplyMood(says, 'think');
  statusMessage(reply, 'Procurando no diário…', 'busy');
  turn.scrollIntoView({ block: 'nearest' });
  try {
    const catalog = sourceCatalog(firstDate, lastDate, true, await loadSubjects());
    const { sources, pending } = await searchSources(catalog, question, conversation.at(-1)?.question);
    const unindexed = pending ? `<p class="intel-message">${pending} ${pending === 1 ? 'trecho ainda sem índice ficou' : 'trechos ainda sem índice ficaram'} fora desta consulta. Use Indexar diário em Configurações.</p>` : '';
    if (sources.length) {
      statusMessage(reply, `Lendo ${sources.length} ${sources.length === 1 ? 'registro' : 'registros'} do diário…`, 'busy');
      const result = await runIntelligence('ask', {
        question, today, history: conversation.slice(-4), records: sourcePayload(sources),
      });
      const citations = evidenceButtons(sources, [...new Set(result.sources)], true);
      if (citations && result.answer.trim()) {
        setReplyMood(says, 'found');
        reply.innerHTML = formatChatAnswer(result.answer) + '<div class="source-list" aria-label="Fontes da resposta">' + citations + '</div>' + unindexed;
        conversation.push({ question, answer: result.answer.slice(0, 800) });
        return;
      }
    }
    setReplyMood(says, 'unsure');
    statusMessage(reply, 'Não encontrei registros sobre isso no diário. Tente citar uma pessoa, um projeto ou um período.');
    reply.insertAdjacentHTML('beforeend', unindexed);
  } catch (error) {
    setReplyMood(says, 'error');
    statusMessage(reply, error.message, 'error');
    if (!input.value) input.value = question;
  } finally {
    setChatBusy(false);
    turn.scrollIntoView({ block: 'nearest' });
  }
}

function setChatBusy(busy) {
  $('ask-diary').disabled = busy;
  $('new-chat').disabled = busy;
  $('diary-conversation').setAttribute('aria-busy', String(busy));
}

/** `memory` só vai à IA quando há linha do tempo próxima: sem ela, o pedido é o mesmo de antes. */
const withMemory = (memory) => memory.length ? { memory } : {};

function sourcePayload(sources) {
  return sources.map(({ id, eventDate, section, text }) => ({ id, date: eventDate, section, text }));
}

function formatChatAnswer(answer) {
  function inline(text) {
    return escapeHTML(text)
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  }

  const blocks = [];
  let type = '';
  let lines = [];
  function flush() {
    if (!lines.length) return;
    const content = type === 'p' ? lines.join(' ') : lines.map(line => '<li>' + line + '</li>').join('');
    blocks.push('<' + type + '>' + content + '</' + type + '>');
    lines = [];
  }
  for (const raw of answer.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const marker = /^(?:([-*•])|\d+[.)])\s+/.exec(line);
    const next = marker ? (marker[1] ? 'ul' : 'ol') : 'p';
    if (next !== type) flush();
    type = next;
    lines.push(inline(marker ? line.slice(marker[0].length) : line));
  }
  flush();
  return '<div class="chat-prose">' + blocks.join('') + '</div>';
}

function evidenceButtons(sources, ids, showId = false) {
  return ids.map((id) => sources.find((source) => source.id === id)).filter(Boolean).map((source) =>
    '<button type="button" class="source-chip" data-evidence-date="' + escapeHTML(source.date) + '" data-evidence-quote="' + escapeHTML(source.quote) + '"'
      + (source.taskId ? ' data-evidence-task="' + escapeHTML(source.taskId) + '"' : '')
      + ' title="' + escapeHTML(source.text) + '"'
      + '>' + icon(source.taskId ? 'check' : 'book') + (showId ? escapeHTML(source.id) + ' · ' : '') + escapeHTML(shortDate(source.date)) + '</button>',
  ).join('');
}

function citedItems(result, sources) {
  const valid = new Set(sources.map(({ id }) => id));
  return result.items.map((item) => ({
    ...item,
    sources: [...new Set(item.sources.filter((id) => valid.has(id)))],
  })).filter((item) => item.text.trim() && item.sources.length);
}

function visibleWeek() {
  return { start: weekStart, end: shiftDate(weekStart, 6) };
}

export function mentionsPerson(text, person) {
  const normalize = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
  const name = normalize(person).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![\\p{L}\\d])' + name + '(?![\\p{L}\\d])', 'u').test(normalize(text));
}

function weeklyEvidence(start, end, person = '') {
  const catalog = sourceCatalog(start, end).filter(({ text }) => !person || mentionsPerson(text, person));
  const groups = Object.values(Object.groupBy(catalog, ({ eventDate }) => eventDate));
  const sources = [];
  for (let index = 0; sources.length < 28 && groups.some((group) => index < group.length); index += 1) {
    for (const group of groups) {
      if (group[index]) sources.push(group[index]);
      if (sources.length === 28) break;
    }
  }
  return sources;
}

function clearWeekOutput() {
  weekJob?.abort();
  draftJob?.abort();
  weekJob = undefined;
  draftJob = undefined;
  $('generate-week').disabled = false;
  $('generate-draft').disabled = false;
  weekOutput = undefined;
  draftOutput = undefined;
  $('week-summary').replaceChildren();
  $('draft-result').replaceChildren();
}

function renderWeek() {
  const { start, end } = visibleWeek();
  const sources = sourceCatalog(start, end);
  $('week-range').textContent = shortDate(start) + ' – ' + shortDate(end) + ' · ' + start.slice(0, 4);
  $('previous-week').disabled = start <= firstDate;
  if (reports) renderSavedReports();
  $('next-week').disabled = end >= lastDate;
  const stats = [
    [new Set(sources.map(({ eventDate }) => eventDate)).size, 'Dias com atividade'],
    [sources.filter(({ section }) => section === 'Entregas').length, 'Entregas'],
    [sources.filter(({ section }) => section === 'Decisões').length, 'Decisões'],
    [sources.filter(({ section }) => section === 'Bloqueios').length, 'Bloqueios'],
  ];
  $('week-stats').innerHTML = stats.map(([count, label]) =>
    '<div class="week-stat"><dt>' + label + '</dt><dd>' + count + '</dd></div>',
  ).join('');
  const dates = [...new Set(sources.map(({ eventDate }) => eventDate))];
  $('week-timeline').innerHTML = dates.map((date) => {
    const entries = sources.filter(({ eventDate }) => eventDate === date);
    return '<details class="timeline-day"><summary class="disclosure"><span>' + dateLabel(date) + '</span><small>' + entries.length + ' ' + (entries.length === 1 ? 'registro' : 'registros') + '</small>'
      + '<svg class="disclosure-chevron" aria-hidden="true"><use href="#right"/></svg></summary>'
      + '<ul>' + entries.map((entry) => '<li><small>' + entry.section + '</small><p>' + escapeHTML(entry.text) + '</p><div class="source-list">' + evidenceButtons(sources, [entry.id]) + '</div></li>').join('') + '</ul></details>';
  }).join('');
  if (!sources.length) statusMessage($('week-timeline'), 'Nenhum registro nesta semana.');
  $('generate-week').disabled = !sources.length || Boolean(weekJob);
  $('generate-draft').disabled = !sources.length || Boolean(draftJob);
}

function changeWeek(direction) {
  const next = shiftDate(weekStart, direction * 7);
  if (next < '0001-01-01' || next > lastDate) return;
  weekStart = next;
  clearWeekOutput();
  renderWeek();
}

function openIntelligence() {
  const next = mondayOf(activeDate);
  if (weekStart !== next) clearWeekOutput();
  weekStart = next;
  showWorkspace('intelligence');
  setNavigation(false);
  renderWeek();
  $('intelligence-title').focus();
  if (!reports) void openReports();
}

async function openReports() {
  try {
    reports = await loadReports();
    renderSavedReports();
  } catch (error) {
    $('saved-reports-section').hidden = false;
    statusMessage($('saved-reports'), error.message ?? 'Não foi possível abrir os resumos salvos.', 'error');
  }
}

function snapshotItems(items, sources) {
  return items.map(({ text, section, sources: ids }) => ({
    text, section,
    sources: ids.map((id) => sources.find((source) => source.id === id)).map(({ date, text: sourceText, quote, taskId }) =>
      ({ date, text: sourceText, quote, taskId: taskId || undefined })),
  }));
}

function reportText(report) {
  return report.data.finalText ?? report.data.items.map(({ text }) => '• ' + text).join('\n');
}

function rangeLabel(start, end) {
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return shortDate(start) + (sameYear ? '' : ' ' + start.slice(0, 4)) + ' – ' + shortDate(end) + ' ' + end.slice(0, 4);
}

function renderSavedReports() {
  const saved = reports ?? [];
  renderReportList('saved-reports', saved.filter((report) => !isReview(report) && report.periodStart === weekStart));
  renderReportList('saved-reviews', saved.filter(isReview));
}

function renderReportList(id, saved) {
  $(id + '-section').hidden = !saved.length;
  $(id).innerHTML = saved.map((report) => {
    const title = isReview(report) ? rangeLabel(report.periodStart, report.periodEnd)
      : report.kind === 'week' ? 'Resumo semanal' : 'Rascunho · ' + (report.data.audience ?? '');
    return '<details class="timeline-day saved-report"><summary class="disclosure"><span>' + escapeHTML(title) + '</span><small>Salvo em ' + shortDate(report.createdOn) + '</small>'
      + '<svg class="disclosure-chevron" aria-hidden="true"><use href="#right"/></svg></summary>'
      + '<ul>' + report.data.items.map((item) => {
        const sources = item.sources.map((source, index) => ({ ...source, id: 'S' + (index + 1) }));
        return '<li>' + (item.section ? '<small>' + escapeHTML(item.section) + '</small>' : '') + '<p>' + escapeHTML(item.text) + '</p>'
          + '<div class="source-list">' + evidenceButtons(sources, sources.map(({ id }) => id)) + '</div></li>';
      }).join('') + '</ul>'
      + (report.data.finalText ? '<p class="saved-report-text">' + escapeHTML(report.data.finalText) + '</p>' : '')
      + '<div class="saved-report-actions"><button class="button button-secondary" type="button" data-copy-report="' + escapeHTML(report.id) + '">' + (isReview(report) ? 'Copiar Markdown' : 'Copiar texto') + '</button>'
      + '<button class="button button-quiet" type="button" data-delete-report="' + escapeHTML(report.id) + '">Excluir</button></div></details>';
  }).join('');
}

async function storeReport(output, kind, button) {
  const data = kind === 'week'
    ? { items: snapshotItems(output.items, output.sources) }
    : (() => {
      const chosen = new Set([...$('draft-result').querySelectorAll('input:checked')].map((input) => input.value));
      return {
        audience: output.audience,
        items: snapshotItems(output.items.filter(({ text }) => chosen.has(text)), output.sources),
        finalText: $('draft-text').value.trim(),
      };
    })();
  if (!data.items.length) {
    showToast('Selecione ao menos um item para salvar', 'unsure');
    return;
  }
  await persistReport(output, kind, data, button, kind === 'week' ? 'Resumo salvo' : 'Rascunho salvo');
}

async function persistReport(output, kind, data, button, message) {
  const report = { id: output.id, kind, periodStart: output.start, periodEnd: output.end, createdOn: today, data };
  button.disabled = true;
  try {
    await saveReport(report);
    reports = [report, ...(reports ?? []).filter(({ id }) => id !== report.id)];
    renderSavedReports();
    button.textContent = 'Salvo';
    showToast(message);
  } catch (error) {
    button.disabled = false;
    showToast(error.message ?? 'Não foi possível salvar.', 'error');
  }
}

function renderWeekSummary(target, items, sources) {
  target.innerHTML = '<div class="intel-group"><ul class="week-highlights">' + items.map(({ text, sources: ids }) =>
    '<li><p>' + escapeHTML(text) + '</p><div class="source-list">' + evidenceButtons(sources, ids) + '</div></li>',
  ).join('') + '</ul></div><button class="button button-secondary" id="save-week" type="button">Salvar resumo</button>';
}

function draftText() {
  const items = [...$('draft-result').querySelectorAll('input:checked')];
  $('draft-text').value = sectionOrder.map((section) => {
    const selected = items.filter((input) => input.dataset.section === section);
    return selected.length ? section + '\n' + selected.map((input) => '• ' + input.value).join('\n') : '';
  }).filter(Boolean).join('\n\n');
}

function renderDraft(target, items, sources) {
  target.innerHTML = '<div class="draft-items">' + items.map((item) =>
    '<div><label class="draft-choice"><input type="checkbox" checked data-section="' + escapeHTML(item.section) + '" value="' + escapeHTML(item.text) + '"><span>' + escapeHTML(item.text) + '</span></label>'
      + '<div class="source-list">' + evidenceButtons(sources, item.sources) + '</div></div>',
  ).join('') + '</div><label class="draft-label" for="draft-text">Versão para compartilhar</label><textarea id="draft-text" rows="7"></textarea>'
    + '<div class="saved-report-actions"><button class="button button-secondary" id="copy-draft" type="button">Copiar texto</button>'
    + '<button class="button button-secondary" id="save-draft" type="button">Salvar rascunho</button></div>';
  draftText();
}

async function generateWeekly(mode) {
  const isDraft = mode === 'draft';
  const { start, end } = visibleWeek();
  const person = isDraft ? $('draft-audience').selectedOptions[0].dataset.person : '';
  const sources = weeklyEvidence(start, end, person);
  if (!sources.length) {
    if (person) statusMessage($('draft-result'), 'Nenhum registro desta semana cita ' + person + '.');
    return;
  }
  const controller = new AbortController();
  if (isDraft) draftJob = controller;
  else weekJob = controller;
  const target = $(isDraft ? 'draft-result' : 'week-summary');
  renderWeek();
  statusMessage(target, isDraft ? 'Preparando o rascunho…' : 'Analisando os registros da semana…', 'busy');
  try {
    const memory = await relevantMemory(sources.map(({ text }) => text), end, controller.signal);
    const result = await runIntelligence(mode, { start, end, audience: $('draft-audience').value, records: sourcePayload(sources), ...withMemory(memory) }, controller.signal);
    if (controller.signal.aborted) return;
    const items = citedItems(result, sources);
    const output = { id: newId(), start, end, items, sources, audience: $('draft-audience').value };
    if (!items.length) {
      statusMessage(target, isDraft ? 'A IA não encontrou fatos com fonte nesta semana.' : 'Nenhum acontecimento relevante encontrado nos registros desta semana.');
    } else if (isDraft) {
      draftOutput = output;
      renderDraft(target, items, sources);
    } else {
      weekOutput = output;
      renderWeekSummary(target, items, sources);
    }
  } catch (error) {
    if (!controller.signal.aborted) statusMessage(target, error.message, 'error');
  } finally {
    if (!controller.signal.aborted) {
      if (isDraft) draftJob = undefined;
      else weekJob = undefined;
      renderWeek();
    }
  }
}

function chosenPeriod() {
  return reviewPeriod($('review-period').value, today, { start: $('review-start').value, end: $('review-end').value });
}

function clearReviewOutput() {
  reviewJob?.abort();
  reviewJob = undefined;
  reviewOutput = undefined;
  $('generate-review').disabled = false;
  $('review-result').replaceChildren();
}

function changeReviewPeriod() {
  const custom = $('review-period').value === 'custom';
  if (custom && !$('review-start').value && !$('review-end').value) {
    const { start, end } = reviewPeriod('this-month', today);
    $('review-start').value = start;
    $('review-end').value = end;
  }
  $('review-custom').hidden = !custom;
  clearReviewOutput();
}

function omittedMessage(omitted) {
  if (!omitted) return '';
  return omitted === 1 ? ' 1 registro ficou fora pelo limite de tamanho do pedido.'
    : ' ' + omitted + ' registros ficaram fora pelo limite de tamanho do pedido.';
}

function renderReview({ start, end, items, sources, omitted }) {
  const missing = reviewSections.filter((section) => !items.some((item) => item.section === section));
  $('review-result').innerHTML = '<p class="intel-message">' + escapeHTML(rangeLabel(start, end) + ' · ' + sources.length + (sources.length === 1 ? ' registro analisado.' : ' registros analisados.')
      + omittedMessage(omitted) + (missing.length ? ' Sem registros que sustentem: ' + missing.join(', ') + '.' : '')) + '</p>'
    + reviewSections.filter((section) => !missing.includes(section)).map((section) => '<h3 class="intel-subheading">' + section + '</h3><div class="draft-items">'
      + items.map((item, index) => item.section !== section ? '' : '<div><label class="draft-choice"><input type="checkbox" checked value="' + index + '"><span>' + escapeHTML(item.text) + '</span></label>'
        + '<div class="source-list">' + evidenceButtons(sources, item.sources) + '</div></div>').join('') + '</div>').join('')
    + '<label class="draft-label" for="review-text">Texto da revisão, em Markdown</label><textarea id="review-text" rows="12"></textarea>'
    + '<div class="saved-report-actions"><button class="button button-secondary" id="copy-review" type="button">Copiar Markdown</button>'
    + '<button class="button button-secondary" id="save-review" type="button">Salvar revisão</button></div>';
  $('review-text').value = reviewMarkdown(items);
}

async function generateReview() {
  clearReviewOutput();
  const target = $('review-result');
  const period = chosenPeriod();
  if (!period) {
    statusMessage(target, 'Escolha uma data inicial até hoje e uma data final igual ou posterior a ela.', 'error');
    $('review-start').focus();
    return;
  }
  const { start, end } = period;
  const controller = new AbortController();
  reviewJob = controller;
  $('generate-review').disabled = true;
  statusMessage(target, 'Lendo os registros do período…', 'busy');
  try {
    // Os resumos semanais salvos indicam os registros que têm prioridade na seleção.
    const saved = reports ?? await loadReports();
    if (controller.signal.aborted) return;
    const { records: sources, omitted } = selectRecords(sourceCatalog(start, end, true), saved, period);
    if (!sources.length) {
      statusMessage(target, 'Nenhum registro em ' + rangeLabel(start, end) + '.');
      return;
    }
    const result = await runIntelligence('review', reviewContext(period, sources), controller.signal);
    if (controller.signal.aborted) return;
    const items = reviewItems(result, sources);
    if (!items.length) {
      statusMessage(target, 'Os registros deste período ainda não sustentam uma revisão. Anote entregas, decisões e resultados e gere novamente.' + omittedMessage(omitted));
      return;
    }
    reviewOutput = { id: newId(), start, end, items, sources, omitted };
    renderReview(reviewOutput);
  } catch (error) {
    if (!controller.signal.aborted) statusMessage(target, error.message, 'error');
  } finally {
    if (reviewJob === controller) {
      reviewJob = undefined;
      $('generate-review').disabled = false;
    }
  }
}

function reviewEdited() {
  $('save-review').disabled = false;
  $('save-review').textContent = 'Salvar revisão';
}

function toggleReviewItem(input) {
  const item = reviewOutput.items[Number(input.value)];
  const field = $('review-text');
  // Uma linha editada continua no texto ao desmarcar: marcar de novo sem mexer nele não pode repetir o item.
  const text = !input.checked ? withoutItem(field.value, item)
    : input.dataset.kept === field.value ? field.value : withItem(field.value, item);
  delete input.dataset.kept;
  if (text === null) {
    input.dataset.kept = field.value;
    showToast('Este item foi editado. Apague-o também no texto da revisão.', 'unsure');
  } else field.value = text;
  reviewEdited();
}

async function storeReview(button) {
  const items = [...$('review-result').querySelectorAll('input:checked')].map((input) => reviewOutput.items[Number(input.value)]);
  const finalText = $('review-text').value.trim();
  if (!items.length || !finalText) {
    showToast(items.length ? 'Escreva o texto da revisão para salvar' : 'Selecione ao menos um item para salvar', 'unsure');
    return;
  }
  await persistReport(reviewOutput, 'draft', { audience: reviewAudience, items: snapshotItems(items, reviewOutput.sources), finalText }, button, 'Revisão salva');
}

function scanCandidates(date, notes) {
  const words = terms(notes);
  const pending = Object.entries(days).filter(([key]) => key <= date).sort(([a], [b]) => b.localeCompare(a))
    .flatMap(([key, day]) => day.tasks.filter(isPending).map((task) => ({ key, task, score: relevance(task, words) })))
    .sort((a, b) => b.score - a.score || Number(b.key === date) - Number(a.key === date)
      || Number(b.task.status !== 'open') - Number(a.task.status !== 'open'))
    .slice(0, 24);
  const doneToday = (days[date]?.tasks ?? [])
    .filter((task) => task.status === 'done')
    .slice(0, 10)
    .map((task) => ({ key: date, task, score: 0 }));
  return [...pending, ...doneToday];
}

function clearScan() {
  scanJob?.abort();
  scanJob = undefined;
  proposals = [];
  $('ai-updates').hidden = true;
  $('ai-updates-summary').hidden = true;
  $('dismiss-all-proposals').hidden = true;
  $('ai-scan-result').replaceChildren();
  document.dispatchEvent(new Event('rastro:proposals'));
  $('scan-notes').disabled = false;
  $('scan-action').textContent = 'Analisar anotações';
}

const cleanNoteTitle = (name = '') => String(name ?? '')
  .replace(/[\\/:*?"<>|#^[\]\n]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .replace(/\.md$/iu, '')
  .replace(/^[.\s]+/, '')
  .trim();
const utf8Encoder = new TextEncoder();
const CONTEXT_SOFT_LIMIT = 45_000;

function noteDestination(note) {
  if (note.action === 'append') return (note.targetPath || note.targetName || '').replace(/\.md$/i, '').replaceAll('/', ' / ');
  return (note.folder ? note.folder.replaceAll('/', ' / ') + ' / ' : 'Raiz · ') + note.title;
}

function proposalBadge(proposal) {
  if (proposal.kind === 'note') {
    return proposal.note.action === 'create'
      ? { tone: 'create', label: 'Nova nota' }
      : { tone: 'open', label: 'Acrescentar na nota' };
  }
  if (proposal.kind === 'update') {
    if (proposal.update.to === 'done') return { tone: 'done', label: 'Concluir tarefa' };
    return { tone: 'open', label: proposal.update.from === 'waiting' ? 'Resposta recebida' : 'Bloqueio resolvido' };
  }
  if (proposal.create.status === 'waiting') return { tone: 'waiting', label: 'Nova tarefa · Aguardando' };
  if (proposal.create.status === 'blocked') return { tone: 'blocked', label: 'Novo bloqueio' };
  return { tone: 'create', label: 'Nova tarefa' };
}

function proposalMeta(proposal) {
  if (proposal.kind === 'note') {
    return '<pre class="proposal-note-preview">' + escapeHTML(proposal.note.content) + '</pre>';
  }
  if (proposal.kind === 'update') {
    const items = ['<span>' + escapeHTML(statusLabels[proposal.update.from] + ' → ' + statusLabels[proposal.update.to]) + '</span>'];
    return '<div class="proposal-meta">' + items.join('') + '</div>'
      + (proposal.reason ? '<p class="proposal-followup">' + escapeHTML(proposal.reason) + '</p>' : '')
      + (proposal.create ? '<p class="proposal-followup">+ Acompanhamento: ' + escapeHTML(proposal.create.title) + '</p>' : '');
  }
  const { status, person, date, reminder, reason } = proposal.create;
  const items = [];
  if (status === 'waiting' && person) items.push('<span>Aguardando ' + escapeHTML(person) + '</span>');
  else if (person) items.push('<span>' + escapeHTML(person) + '</span>');
  if (status === 'waiting' || status === 'blocked') {
    if (date && date > activeDate) items.push('<span>' + (status === 'waiting' ? 'Cobrar' : 'Retomar') + ' em ' + escapeHTML(shortDate(date)) + '</span>');
  } else {
    const dayLabel = date === today ? 'Hoje' : date === shiftDate(today, 1) ? 'Amanhã' : shortDate(date);
    items.push('<span>' + escapeHTML(dayLabel) + '</span>');
    if (reminder) items.push('<span>Lembrete</span>');
  }
  return (items.length ? '<div class="proposal-meta">' + items.join('') + '</div>' : '')
    + (status === 'blocked' && reason ? '<p class="proposal-reason">Motivo: ' + escapeHTML(reason) + '</p>' : '');
}

function proposalAcceptLabel(proposal) {
  if (proposal.kind === 'note') return icon('plus') + (proposal.note.action === 'create' ? ' Criar nota' : ' Acrescentar');
  if (proposal.kind === 'create') return icon('plus') + (proposal.create.status === 'blocked' ? ' Criar bloqueio' : ' Criar tarefa');
  if (proposal.create) return icon('check') + ' Aplicar';
  return icon('check') + (proposal.update.to === 'done' ? ' Concluir' : ' Desbloquear');
}

function renderProposals() {
  $('ai-updates').hidden = !proposals.length;
  $('ai-updates-summary').hidden = !proposals.length;
  $('ai-updates-summary').textContent = proposals.length === 1 ? '1 sugestão para confirmar' : proposals.length + ' sugestões para confirmar';
  $('dismiss-all-proposals').hidden = proposals.length < 2;
  $('ai-scan-result').innerHTML = proposals.map((proposal, index) => {
    const badge = proposalBadge(proposal);
    const title = proposal.kind === 'update'
      ? reviewTitle(proposal.update)
      : proposal.kind === 'note'
        ? noteDestination(proposal.note)
        : proposal.create.title;
    const disabled = proposal.busy ? ' disabled' : '';
    return '<article class="ai-proposal" data-kind="' + escapeHTML(proposal.kind) + '">'
      + '<div class="proposal-body">'
      + '<small class="proposal-badge" data-tone="' + escapeHTML(badge.tone) + '">' + escapeHTML(badge.label) + '</small>'
      + '<h3>' + escapeHTML(title) + '</h3>'
      + proposalMeta(proposal)
      + '<blockquote>' + escapeHTML(proposal.evidence.text) + '</blockquote>'
      + (proposal.error ? '<p class="intel-message" data-state="error">' + escapeHTML(proposal.error) + '</p>' : '')
      + '</div>'
      + '<div class="proposal-actions">'
      + '<button type="button" class="button button-new" data-proposal-accept="' + index + '"' + disabled + '>' + proposalAcceptLabel(proposal) + '</button>'
      + '<button type="button" class="button button-secondary" data-proposal-edit="' + index + '"' + disabled + '>Editar</button>'
      + '<button type="button" class="button button-quiet" data-proposal-dismiss="' + index + '" aria-label="Dispensar sugestão"' + disabled + '>Dispensar</button>'
      + '</div></article>';
  }).join('');
  document.dispatchEvent(new Event('rastro:proposals'));
}

export async function scanNotes({ quiet = false } = {}) {
  clearScan();
  const date = activeDate;
  const notes = activeDay().notes.slice(-3500);
  const candidates = scanCandidates(date, notes);
  const target = $('ai-scan-result');
  if (!notes.trim()) {
    if (quiet) return;
    $('ai-updates').hidden = false;
    statusMessage(target, 'Escreva uma anotação para identificar novas tarefas ou atualizações.');
    return;
  }
  const controller = new AbortController();
  scanJob = controller;
  $('scan-notes').disabled = true;
  $('scan-action').textContent = 'Analisando…';
  if (!quiet) {
    $('ai-updates').hidden = false;
    statusMessage(target, 'Analisando anotações em busca de tarefas e atualizações…', 'busy');
  }
  try {
    const tasks = candidates.map(({ key, task }, index) => ({
      id: 'T' + (index + 1), date: key, title: task.title, status: task.status, project: task.project,
      category: task.category, person: task.person, reason: task.blockerReason, source: task.source?.text.slice(0, 260),
    }));
    const updates = candidates.map(({ key, task }) => ({
      id: task.id, key, from: task.status, title: task.title, date, project: task.project, category: task.category, person: task.person, reviewOn: task.reviewOn, reason: task.blockerReason,
    }));
    const pending = candidates.filter(({ task }) => isPending(task)).map(({ task }) => task);
    const [history, memory] = await Promise.all([
      relatedHistory(days, date, pending, notes, controller.signal),
      relevantMemory([...noteChunks(notes), ...pending.map(taskText)], date, controller.signal),
    ]);
    const rawCatalog = notesBridge?.catalog?.(notes) ?? null;
    const allCatalogFolders = [...(rawCatalog?.folders ?? [])];
    const catalogMap = new Map();
    const noteCatalog = rawCatalog ? {
      folders: [...allCatalogFolders],
      notes: (rawCatalog.notes ?? []).map((note, index) => {
        const shortId = 'N' + (index + 1);
        const cleanPath = String(note.path ?? '');
        const slash = cleanPath.lastIndexOf('/');
        const folder = slash === -1 ? '' : cleanPath.slice(0, slash);
        const name = (slash === -1 ? cleanPath : cleanPath.slice(slash + 1)).replace(/\.md$/i, '');
        catalogMap.set(shortId, { id: note.id, path: cleanPath, name, folder });
        return { id: shortId, path: cleanPath, tags: [...(note.tags ?? [])] };
      }),
      tags: [...(rawCatalog.tags ?? [])],
    } : null;
    const payload = {
      date,
      calendar: calendarFrom(date),
      notes,
      tasks,
      history,
      ...withMemory(memory),
      ...withFeedback('resolve'),
      ...(noteCatalog ? { noteCatalog } : {}),
    };
    const payloadBytes = () => utf8Encoder.encode(JSON.stringify(payload)).length;
    if (noteCatalog) {
      while (payloadBytes() > CONTEXT_SOFT_LIMIT && noteCatalog.notes.length) {
        const removed = noteCatalog.notes.pop();
        catalogMap.delete(removed.id);
      }
      while (payloadBytes() > CONTEXT_SOFT_LIMIT && noteCatalog.tags.length) {
        noteCatalog.tags.pop();
      }
      while (payloadBytes() > CONTEXT_SOFT_LIMIT && noteCatalog.folders.length) {
        noteCatalog.folders.pop();
      }
    }
    const result = await runIntelligence('resolve', payload, controller.signal);
    const dismissed = dismissedKeys('resolve');
    if (controller.signal.aborted) return;
    const seen = new Set();
    const proposedTitles = new Set();
    for (const match of result.matches ?? []) {
      const update = updates[tasks.findIndex(({ id }) => id === match.taskId)];
      const evidence = findEvidence(notes, match.evidence);
      if (!update || seen.has(match.taskId) || !evidence) continue;
      const task = currentTask(update);
      if (!task || !isPending(task) || !validResolution(task, { ...match, evidence }, notes)) continue;
      const key = signalKey('resolve', 'update', update.id, match.status, evidence);
      if (dismissed.has(key)) continue;
      seen.add(match.taskId);
      const next = match.nextTask.trim().slice(0, 100);
      const create = next && !hasTask(days, date, next) && !proposedTitles.has(titleKey(next));
      if (create) proposedTitles.add(titleKey(next));
      proposals.push({
        kind: 'update',
        key,
        heading: 'Revisar atualização',
        reason: match.remainingAction ? 'Ação liberada · ' + match.remainingAction : '',
        evidence: { date, text: evidence },
        update: { ...update, to: match.status },
        create: create ? { title: next, status: 'open', reason: '', date, person: '', reminder: false } : null,
        error: '',
      });
    }
    for (const item of result.newTasks ?? []) {
      const title = item.title.trim().slice(0, 100);
      const evidence = findEvidence(notes, item.evidence);
      if (!title || !evidence) continue;
      const person = item.person.trim().slice(0, 60);
      const status = item.status === 'waiting' && !person ? 'open' : item.status;
      const reason = status === 'blocked' ? item.reason.trim().slice(0, 160) : '';
      const hasDateEvidence = Boolean(item.dateEvidence.trim() && findEvidence(notes, item.dateEvidence));
      const targetDate = hasDateEvidence && validKey(item.date) ? item.date : date;
      const storageDate = (status === 'waiting' || status === 'blocked') ? date : targetDate;
      const key = signalKey('resolve', 'create', title, evidence);
      if (hasTask(days, storageDate, title) || proposedTitles.has(titleKey(title)) || dismissed.has(key)) continue;
      const reminder = Boolean(item.reminder) || ((status === 'waiting' || status === 'blocked') && targetDate > date);
      proposedTitles.add(titleKey(title));
      proposals.push({
        kind: 'create',
        key,
        heading: 'Revisar nova tarefa',
        reason: '',
        evidence: { date, text: evidence },
        update: null,
        create: { title, status, reason, date: targetDate, person, reminder },
        error: '',
      });
    }
    const seenNotes = new Set();
    for (const item of (noteCatalog ? (result.noteSuggestions ?? []).slice(0, 3) : [])) {
      const action = item?.action;
      if (action !== 'create' && action !== 'append') continue;
      const evidence = findEvidence(notes, item.evidence);
      const content = String(item.content ?? '').trim().slice(0, 4000);
      if (!evidence || !content) continue;
      if (action === 'append') {
        const target = catalogMap.get(item.noteId);
        if (!target) continue;
        if (notesBridge?.hasAppliedSuggestion?.({ action: 'append', noteId: target.id, content, date })) continue;
        const key = signalKey('resolve', 'note', 'append', target.id, evidence);
        const batchKey = signalKey('resolve', 'note', 'append', target.id, content);
        if (seenNotes.has(key) || seenNotes.has(batchKey) || dismissed.has(key)) continue;
        seenNotes.add(key);
        seenNotes.add(batchKey);
        proposals.push({
          kind: 'note',
          key,
          heading: 'Revisar sugestão de nota',
          reason: '',
          evidence: { date, text: evidence },
          update: null,
          create: null,
          note: {
            action: 'append',
            noteId: target.id,
            targetPath: target.path,
            targetName: target.name,
            folder: '',
            title: '',
            content,
            catalogFolders: allCatalogFolders,
          },
          busy: false,
          error: '',
        });
      } else {
        const title = cleanNoteTitle(item.title).slice(0, 100).trim();
        if (!title) continue;
        const folder = allCatalogFolders.includes(item.folder) ? item.folder : '';
        if (notesBridge?.hasAppliedSuggestion?.({ action: 'create', folder, title, content, date })) continue;
        const key = signalKey('resolve', 'note', 'create', title, evidence);
        const batchKey = signalKey('resolve', 'note', 'create', (folder ? folder + '/' : '') + title, content);
        if (seenNotes.has(key) || seenNotes.has(batchKey) || dismissed.has(key)) continue;
        seenNotes.add(key);
        seenNotes.add(batchKey);
        proposals.push({
          kind: 'note',
          key,
          heading: 'Revisar sugestão de nota',
          reason: '',
          evidence: { date, text: evidence },
          update: null,
          create: null,
          note: {
            action: 'create',
            noteId: '',
            targetPath: '',
            targetName: '',
            folder,
            title,
            content,
            catalogFolders: allCatalogFolders,
          },
          busy: false,
          error: '',
        });
      }
    }
    if (proposals.length) renderProposals();
    else if (!quiet) statusMessage(target, noteCatalog ? 'Nenhuma sugestão de tarefa, atualização ou nota encontrada nas anotações.' : 'Nenhuma tarefa nova ou atualização encontrada nas anotações.');
    await signalReturn(date, notes, controller.signal);
  } catch (error) {
    if (!quiet && !controller.signal.aborted) statusMessage(target, error.message, 'error');
  } finally {
    if (!controller.signal.aborted) {
      scanJob = undefined;
      $('scan-notes').disabled = false;
      $('scan-action').textContent = 'Analisar anotações';
    }
  }
}

/** Dias sem novidade a partir dos quais uma linha do tempo que volta às anotações vira aviso do Bico. */
const QUIET_DAYS = 14;

/** Avisa o Bico quando as anotações do dia se aproximam de uma linha do tempo parada há semanas. */
async function signalReturn(date, notes, signal) {
  const quietSince = shiftDate(date, -QUIET_DAYS);
  const idle = (await loadSubjects()).filter((subject) => subject.status === 'active' && subject.kind !== 'person'
    && (subject.timeline.at(-1)?.on ?? subject.updatedOn) < quietSince);
  const [closest] = await nearestSubjects(noteChunks(notes).map((text) => ({ date, text })), idle, { limit: 1, signal });
  if (signal.aborted) return;
  document.dispatchEvent(new CustomEvent('rastro:subject-returned', { detail: closest
    ? { date, id: closest.subject.id, name: closest.subject.name, last: closest.subject.timeline.at(-1)?.on ?? closest.subject.updatedOn }
    : null }));
}

function proposalUpdate(update) {
  const isDone = update.to === 'done';
  return '<div class="action-item"><label class="action-choice"><input type="checkbox" id="accept-update" checked> Atualizar tarefa existente</label>'
    + '<p>' + escapeHTML(reviewTitle(update)) + '</p><label for="proposed-status">Novo status</label><div class="select-field"><select id="proposed-status">'
    + '<option value="done"' + (isDone ? ' selected' : '') + '>Concluída</option>'
    + '<option value="open"' + (!isDone ? ' selected' : '') + '>Em aberto</option></select></div>'
    + '<div id="proposed-done-fields"' + (isDone ? '' : ' hidden') + '>'
    + '<label for="proposed-completion-note">Anotação de conclusão <span>(opcional)</span></label>'
    + '<textarea id="proposed-completion-note" rows="2" maxlength="500" placeholder="O que foi entregue ou decidido?"' + (isDone ? '' : ' disabled') + '></textarea>'
    + '</div></div>';
}

function folderOptions(folders, current) {
  const list = [...new Set([...(folders ?? []), ...(current ? [current] : [])].filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  return '<option value=""' + (!current ? ' selected' : '') + '>Raiz do acervo</option>'
    + list.map((folder) => '<option value="' + escapeHTML(folder) + '"' + (folder === current ? ' selected' : '') + '>'
      + escapeHTML(folder.replaceAll('/', ' / ')) + '</option>').join('');
}

function targetNoteOptions(vaultNotes, currentId) {
  return vaultNotes.map((item) => '<option value="' + escapeHTML(item.id) + '"' + (item.id === currentId ? ' selected' : '') + '>'
    + escapeHTML(item.path.replace(/\.md$/i, '').replaceAll('/', ' / ')) + '</option>').join('');
}

function proposalNote(note) {
  const vaultNotes = notesBridge?.listNotes?.() ?? [];
  const hasVaultNotes = vaultNotes.length > 0;
  const action = note.action === 'append' && hasVaultNotes ? 'append' : 'create';
  const isCreate = action === 'create';
  const allFolders = [...new Set([...(note.catalogFolders ?? []), ...vaultNotes.map((item) => item.folder).filter(Boolean)])];
  return '<div class="action-item">'
    + '<label for="proposed-note-action">Ação</label>'
    + '<div class="select-field"><select id="proposed-note-action">'
    + '<option value="create"' + (isCreate ? ' selected' : '') + '>Criar nova nota</option>'
    + '<option value="append"' + (!isCreate ? ' selected' : '') + (hasVaultNotes ? '' : ' disabled') + '>Acrescentar em nota existente</option>'
    + '</select></div>'
    + '<div id="proposed-note-create-fields"' + (isCreate ? '' : ' hidden') + '>'
    + '<label for="proposed-note-folder">Pasta</label>'
    + '<div class="select-field"><select id="proposed-note-folder"' + (isCreate ? '' : ' disabled') + '>' + folderOptions(allFolders, note.folder) + '</select></div>'
    + '<label for="proposed-note-title">Título</label>'
    + '<input id="proposed-note-title" maxlength="100" required' + (isCreate ? '' : ' disabled') + ' value="' + escapeHTML((note.title ?? '').trim().slice(0, 100)) + '">'
    + '</div>'
    + '<div id="proposed-note-append-fields"' + (!isCreate ? '' : ' hidden') + '>'
    + '<label for="proposed-note-target">Nota</label>'
    + '<div class="select-field"><select id="proposed-note-target"' + (!isCreate && hasVaultNotes ? '' : ' disabled') + '>' + targetNoteOptions(vaultNotes, note.noteId) + '</select></div>'
    + '</div>'
    + '<label for="proposed-note-content">Conteúdo em Markdown</label>'
    + '<textarea id="proposed-note-content" rows="6" maxlength="4000" required>' + escapeHTML((note.content ?? '').slice(0, 4000)) + '</textarea>'
    + '</div>';
}

function proposalCreate(create, optional, showStatus = false) {
  const status = create.status ?? 'open';
  const dateLabelText = status === 'waiting' ? 'Cobrar em' : status === 'blocked' ? 'Retomar em' : 'Data';
  const personLabelText = status === 'waiting' ? 'Aguardando quem?' : 'Pessoa relacionada';
  return '<div class="action-item">'
    + (optional ? '<label class="action-choice"><input type="checkbox" id="accept-create" checked> Registrar acompanhamento</label>' : '')
    + '<label for="proposed-title">Tarefa</label><input id="proposed-title" maxlength="100" required value="' + escapeHTML(create.title.trim().slice(0, 100)) + '">'
    + (showStatus ? '<label for="proposed-task-status">Status</label><div class="select-field"><select id="proposed-task-status">'
      + '<option value="open"' + (status === 'open' ? ' selected' : '') + '>Em aberto</option>'
      + '<option value="waiting"' + (status === 'waiting' ? ' selected' : '') + '>Aguardando</option>'
      + '<option value="blocked"' + (status === 'blocked' ? ' selected' : '') + '>Bloqueada</option></select></div>'
      + '<div id="proposed-blocked-fields"' + (status === 'blocked' ? '' : ' hidden') + '><label for="proposed-reason">Motivo do bloqueio <span>(opcional)</span></label>'
      + '<input id="proposed-reason" maxlength="160" value="' + escapeHTML((create.reason ?? '').trim().slice(0, 160)) + '"></div>' : '')
    + '<div class="action-fields"><div><label for="proposed-person" id="proposed-person-label">' + personLabelText + '</label><input id="proposed-person" maxlength="60"' + (status === 'waiting' ? ' required' : '') + ' value="' + escapeHTML((create.person ?? '').trim().slice(0, 60)) + '"></div>'
    + '<div><label for="proposed-date" id="proposed-date-label">' + dateLabelText + '</label><input type="date" id="proposed-date" required min="' + firstDate + '" max="' + lastDate + '" value="' + (validKey(create.date) ? create.date : activeDate) + '"></div></div>'
    + '<label class="action-choice reminder-choice" for="proposed-reminder"><input type="checkbox" id="proposed-reminder"' + (create.reminder ? ' checked' : '') + '> Lembrar nesta data no Rastro</label>'
    + '</div>';
}

function reviewActions(plan) {
  actionPlan = plan;
  $('ai-action-title').textContent = plan.heading;
  $('ai-action-error').replaceChildren();
  $('ai-action-content').innerHTML =
    (plan.evidence ? '<blockquote class="action-evidence">' + escapeHTML(plan.evidence.text) + '</blockquote>' : '')
    + (plan.reason ? '<p class="dialog-description">' + escapeHTML(plan.reason) + '</p>' : '')
    + (plan.kind === 'note' && plan.note ? proposalNote(plan.note) : '')
    + (plan.update ? proposalUpdate(plan.update) : '')
    + (plan.create ? proposalCreate(plan.create, Boolean(plan.update), !plan.update) : '');
  $('save-ai-actions').disabled = false;
  $('save-ai-actions').textContent = plan.kind === 'note'
    ? ($('proposed-note-action')?.value === 'append' ? 'Acrescentar na nota' : 'Criar nota')
    : plan.update ? 'Aplicar ações' : 'Criar tarefa';
  updateActionFields();
  $('ai-action-dialog').showModal();
  ($('proposed-title') ?? $('proposed-status') ?? $('proposed-note-action')).focus();
}

function updateActionFields() {
  if (actionPlan?.kind === 'note') {
    const action = $('proposed-note-action')?.value ?? 'create';
    const isCreate = action === 'create';
    const createFields = $('proposed-note-create-fields');
    const appendFields = $('proposed-note-append-fields');
    if (createFields) createFields.hidden = !isCreate;
    if (appendFields) appendFields.hidden = isCreate;
    if ($('proposed-note-folder')) $('proposed-note-folder').disabled = !isCreate;
    if ($('proposed-note-title')) $('proposed-note-title').disabled = !isCreate;
    const target = $('proposed-note-target');
    if (target) target.disabled = isCreate || !target.options.length;
    $('save-ai-actions').disabled = !isCreate && !target?.options.length;
    $('save-ai-actions').textContent = isCreate ? 'Criar nota' : 'Acrescentar na nota';
    return;
  }
  if ($('accept-update')) {
    const updateChecked = $('accept-update').checked;
    $('proposed-status').disabled = !updateChecked;
    const doneFields = $('proposed-done-fields');
    const doneNote = $('proposed-completion-note');
    if (doneFields && doneNote) {
      const showDone = $('proposed-status').value === 'done';
      doneFields.hidden = !updateChecked || !showDone;
      doneNote.disabled = !updateChecked || !showDone;
    }
  }
  if ($('accept-create')) {
    for (const id of ['proposed-title', 'proposed-task-status', 'proposed-reason', 'proposed-person', 'proposed-date', 'proposed-reminder']) {
      if ($(id)) $(id).disabled = !$('accept-create').checked;
    }
  }
  const statusSelect = $('proposed-task-status');
  if (statusSelect) {
    const status = statusSelect.value;
    $('proposed-blocked-fields').hidden = status !== 'blocked';
    $('proposed-person').required = status === 'waiting' && !$('proposed-person').disabled;
    $('proposed-person-label').textContent = status === 'waiting' ? 'Aguardando quem?' : 'Pessoa relacionada';
    $('proposed-date-label').textContent = status === 'waiting' ? 'Cobrar em' : status === 'blocked' ? 'Retomar em' : 'Data';
  }
  $('save-ai-actions').disabled = !['proposed-status', 'proposed-title']
    .some((id) => $(id) && !$(id).disabled);
}

function commitProposal({ update, create, evidence, sourceTask }) {
  const existing = update && currentTask(update);
  if (evidence && !days[evidence.date]?.notes.includes(evidence.text)) {
    return { ok: false, error: 'O trecho da anotação mudou. Analise novamente antes de aplicar.' };
  }
  if ((update && !existing) || (sourceTask && !currentTask(sourceTask))) {
    return { ok: false, error: 'A tarefa de origem mudou. Analise novamente antes de aplicar.' };
  }
  let targetDay = null;
  let createdTask = null;
  if (create) {
    const title = create.title.trim().slice(0, 100);
    const status = create.status ?? 'open';
    const person = (create.person ?? '').trim().slice(0, 60);
    const reason = (create.reason ?? '').trim().slice(0, 160);
    const date = create.date;
    if (!title || !validKey(date)) {
      return { ok: false, error: 'Informe o nome da tarefa e uma data válida.' };
    }
    if (status === 'waiting' && !person) {
      return { ok: false, error: 'Informe quem você está aguardando.' };
    }
    targetDay = (status === 'waiting' || status === 'blocked') ? (evidence?.date ?? activeDate) : date;
    if (hasTask(days, targetDay, title)) {
      return { ok: false, error: 'Esta tarefa já está registrada.' };
    }
    const { project, subject } = evidence ? notesScope(evidence.date, evidence.text) : { project: null, subject: null };
    const task = newTask(title, (subject ?? '').slice(0, 48));
    if (person) task.person = person;
    if (evidence) task.source = evidence;
    if (project) task.project = project;
    if (status === 'blocked') setTaskStatus(task, 'blocked', targetDay, reason);
    else if (status === 'waiting') setTaskStatus(task, 'waiting', targetDay);
    if ((status === 'waiting' || status === 'blocked') && (date > targetDay || create.reminder)) {
      scheduleReview(task, date, targetDay);
    } else if (status === 'open' && create.reminder) {
      scheduleReview(task, date, activeDate);
    }
    (days[targetDay] ??= { notes: '', tasks: [] }).tasks.push(task);
    createdTask = { task, status, date, reminder: Boolean(create.reminder) };
  }
  if (existing) setTaskStatus(existing, update.to, update.date, '', update.to === 'done' ? update.completionNote : undefined);
  if (!createdTask && !existing) return { ok: false, error: 'Nenhuma ação selecionada.' };
  updateDiary();
  let message = 'Tarefa atualizada';
  if (createdTask && existing) message = 'Tarefa atualizada e acompanhamento criado';
  else if (createdTask) {
    const label = createdTask.status === 'blocked' ? 'Bloqueio registrado'
      : createdTask.status === 'waiting' ? 'Espera registrada'
      : createdTask.reminder ? 'Lembrete criado' : 'Tarefa criada';
    message = label + (targetDay !== activeDate ? ' em ' + shortDate(targetDay) : '');
  }
  return { ok: true, message };
}

/** Uma sugestão de análise em uma linha, como a IA recebe no retorno: ação, título, status, pessoa e data. */
function describeProposal({ kind, update, create, note }) {
  if (kind === 'note' && note) {
    const dest = noteDestination(note);
    const preview = note.content.replace(/\s+/gu, ' ').trim().slice(0, 80);
    return (note.action === 'create' ? 'Nova nota: ' : 'Acrescentar na nota: ') + dest + (preview ? ' · ' + preview : '');
  }
  const parts = [];
  if (update) parts.push(statusLabels[update.to] + ': ' + update.title);
  if (create) {
    parts.push((update ? 'Acompanhamento' : 'Nova tarefa') + ' (' + statusLabels[create.status ?? 'open'] + '): ' + create.title.trim()
      + (create.person?.trim() ? ' · ' + create.person.trim() : '') + (create.date ? ' · ' + create.date : ''));
  }
  return parts.join(' + ') || 'Nenhuma ação';
}

function finishProposal(plan, message, toastAction = null) {
  proposals = proposals.filter((item) => item !== plan);
  renderProposals();
  ($('ai-scan-result').querySelector('[data-proposal-accept]') ?? $('scan-notes')).focus();
  showToast(message, 'ok', toastAction);
}

async function acceptProposal(index) {
  const plan = proposals[index];
  if (!plan || plan.busy) return;
  if (plan.kind === 'note') {
    if (plan.evidence && !days[plan.evidence.date]?.notes.includes(plan.evidence.text)) {
      plan.error = 'O trecho da anotação mudou. Analise novamente antes de aplicar.';
      renderProposals();
      return;
    }
    if (!notesBridge?.applySuggestion) {
      plan.error = 'O acervo de Notas não está aberto.';
      renderProposals();
      return;
    }
    const { action, noteId, folder, title, content } = plan.note;
    const date = plan.evidence?.date ?? activeDate;
    plan.busy = true;
    plan.error = '';
    renderProposals();
    try {
      const result = await notesBridge.applySuggestion({
        action,
        noteId,
        folder,
        title,
        content,
        date,
        shortDateLabel: shortDate(date),
      });
      const message = result.created ? 'Nota criada' : 'Conteúdo acrescentado à nota';
      const toastAction = { label: 'Abrir nota', run: () => notesBridge?.openById?.(result.id) };
      if (proposals.includes(plan)) finishProposal(plan, message, toastAction);
      else showToast(message, 'ok', toastAction);
    } catch (error) {
      plan.busy = false;
      plan.error = error?.message ?? 'Não foi possível salvar a nota.';
      if (proposals.includes(plan)) renderProposals();
    }
    return;
  }
  const result = commitProposal({ update: plan.update, create: plan.create, evidence: plan.evidence });
  if (!result.ok) {
    plan.error = result.error;
    renderProposals();
    return;
  }
  finishProposal(plan, result.message);
}

async function applyActions(event) {
  event.preventDefault();
  if (actionPlan?.kind === 'note') {
    if ($('save-ai-actions').disabled) return;
    const { evidence, note } = actionPlan;
    if (evidence && !days[evidence.date]?.notes.includes(evidence.text)) {
      statusMessage($('ai-action-error'), 'O trecho da anotação mudou. Analise novamente antes de aplicar.', 'error');
      return;
    }
    const action = $('proposed-note-action').value === 'append' ? 'append' : 'create';
    const content = $('proposed-note-content').value.trim().slice(0, 4000);
    if (!content) {
      statusMessage($('ai-action-error'), 'O conteúdo da nota não pode ficar vazio.', 'error');
      $('proposed-note-content').focus();
      return;
    }
    const vaultNotes = notesBridge?.listNotes?.() ?? [];
    const folder = action === 'create' ? $('proposed-note-folder').value : '';
    const title = action === 'create' ? cleanNoteTitle($('proposed-note-title').value).slice(0, 100).trim() : '';
    const noteId = action === 'append' ? $('proposed-note-target').value : '';
    const target = action === 'append' ? vaultNotes.find((item) => item.id === noteId) : null;
    if (action === 'create' && !title) {
      statusMessage($('ai-action-error'), 'Informe um título válido para a nova nota.', 'error');
      $('proposed-note-title').focus();
      return;
    }
    if (action === 'append' && !target) {
      statusMessage($('ai-action-error'), 'Selecione uma nota existente para acrescentar o conteúdo.', 'error');
      $('proposed-note-target').focus();
      return;
    }
    if (!notesBridge?.applySuggestion) {
      statusMessage($('ai-action-error'), 'O acervo de Notas não está aberto.', 'error');
      return;
    }
    const date = evidence?.date ?? activeDate;
    $('save-ai-actions').disabled = true;
    $('ai-action-error').replaceChildren();
    try {
      const result = await notesBridge.applySuggestion({
        action,
        noteId,
        folder,
        title,
        content,
        date,
        shortDateLabel: shortDate(date),
      });
      $('ai-action-dialog').close();
      if (actionPlan.key) {
        const suggested = describeProposal(actionPlan);
        const final = describeProposal({
          kind: 'note',
          note: {
            ...note,
            action,
            noteId,
            targetPath: target?.path ?? '',
            targetName: target?.name ?? '',
            folder,
            title,
            content,
          },
        });
        if (final !== suggested) {
          recordSignal({
            on: today,
            mode: 'resolve',
            action: 'edited',
            key: actionPlan.key,
            suggested,
            final,
            ...(evidence ? { sources: [{ date: evidence.date, quote: evidence.text }] } : {}),
          });
        }
      }
      const message = result.created ? 'Nota criada' : 'Conteúdo acrescentado à nota';
      const toastAction = { label: 'Abrir nota', run: () => notesBridge?.openById?.(result.id) };
      if (evidence && proposals.includes(actionPlan)) finishProposal(actionPlan, message, toastAction);
      else showToast(message, 'ok', toastAction);
    } catch (error) {
      updateActionFields();
      statusMessage($('ai-action-error'), error?.message ?? 'Não foi possível salvar a nota.', 'error');
    }
    return;
  }
  const { update, create, evidence, sourceTask } = actionPlan;
  const shouldUpdate = Boolean(update && $('accept-update')?.checked);
  const shouldCreate = Boolean(create && !$('proposed-title').disabled);
  const nextStatus = $('proposed-status')?.value;
  const completionNote = shouldUpdate && nextStatus === 'done' ? ($('proposed-completion-note')?.value ?? '') : undefined;
  const result = commitProposal({
    update: shouldUpdate ? { ...update, to: nextStatus, completionNote } : null,
    create: shouldCreate ? {
      title: $('proposed-title').value,
      status: $('proposed-task-status')?.value ?? create.status ?? 'open',
      reason: $('proposed-reason')?.value ?? '',
      person: $('proposed-person').value,
      date: $('proposed-date').value,
      reminder: Boolean($('proposed-reminder')?.checked),
    } : null,
    evidence,
    sourceTask,
  });
  if (!result.ok) {
    statusMessage($('ai-action-error'), result.error, 'error');
    return;
  }
  $('ai-action-dialog').close();
  if (actionPlan.key) {
    const suggested = describeProposal(actionPlan);
    const final = describeProposal({ update: shouldUpdate ? { ...update, to: nextStatus } : null, create: shouldCreate ? {
      title: $('proposed-title').value, status: $('proposed-task-status')?.value ?? create.status, person: $('proposed-person').value, date: $('proposed-date').value,
    } : null });
    if (final !== suggested) {
      recordSignal({
        on: today,
        mode: 'resolve',
        action: 'edited',
        key: actionPlan.key,
        suggested,
        final,
        ...(evidence ? { sources: [{ date: evidence.date, quote: evidence.text }] } : {}),
      });
    }
  }
  if (evidence) finishProposal(actionPlan, result.message);
  else showToast(result.message);
}

/** Applies a record confirmed in the quick capture window. Returns an error message or ''. */
export function applyCapture({ reference, note, create }) {
  if (!validKey(reference) || (!note && !create)) return 'Registro inválido. Prepare o registro novamente.';
  if (create) {
    const title = create.title.trim().slice(0, 100);
    if (!title || !validKey(create.date)) return 'Informe o nome da tarefa e uma data válida.';
    if (hasTask(days, create.date, title)) {
      return 'Esta tarefa já está registrada.';
    }
    const task = newTask(title, '');
    const person = create.person.trim().slice(0, 60);
    if (person) task.person = person;
    if (note) task.source = { date: reference, text: note };
    if (create.reminder) scheduleReview(task, create.date, reference);
    (days[create.date] ??= { notes: '', tasks: [] }).tasks.push(task);
  }
  if (note) appendNote(reference, note.slice(0, 1600));
  updateDiary();
  return '';
}

function openUnblock(id) {
  const entry = Object.entries(days).flatMap(([date, day]) => day.tasks.map((task) => ({ date, task })))
    .find(({ task }) => task.id === id);
  if (!entry || !isPending(entry.task)) return;
  const { task, date } = entry;
  unblockRequest = { task, reference: activeDate, sourceTask: {
    id, key: date, date: activeDate, title: task.title, from: task.status, project: task.project, category: task.category, person: task.person,
    reviewOn: task.reviewOn, reason: task.blockerReason,
  } };
  $('unblock-task').textContent = entry.task.title;
  $('unblock-question').textContent = entry.task.deferrals >= 3
    ? 'Essa tarefa já foi adiada ' + entry.task.deferrals + ' vezes. O que está impedindo o avanço?'
    : 'O que está impedindo o avanço?';
  $('unblock-reply').value = entry.task.blockerReason ?? '';
  $('unblock-status').replaceChildren();
  $('unblock-dialog').showModal();
  $('unblock-reply').focus();
}

async function submitUnblock(event) {
  event.preventDefault();
  const reply = $('unblock-reply').value.trim();
  if (!reply) return;
  const { task, reference, sourceTask } = unblockRequest;
  const target = $('unblock-status');
  const dialog = $('unblock-dialog');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  dialog.addEventListener('close', cancel, { once: true });
  $('send-unblock').disabled = true;
  statusMessage(target, 'Buscando um próximo passo…', 'busy');
  try {
    const memory = await relevantMemory([taskText(task), reply], reference, controller.signal);
    const result = await runIntelligence('unblock', {
      reference, calendar: calendarFrom(reference).slice(1),
      task: { title: task.title, reason: task.blockerReason, deferrals: task.deferrals ?? 0 }, reply, ...withMemory(memory),
    }, controller.signal);
    if (controller.signal.aborted) return;
    if (hasTask(days, reference, result.nextTask)) {
      statusMessage(target, 'Esta tarefa já está registrada.');
      return;
    }
    if (!result.nextTask.trim()) {
      statusMessage(target, 'Descreva o que está impedindo a tarefa para sugerir um próximo passo.');
      return;
    }
    dialog.removeEventListener('close', cancel);
    dialog.close();
    reviewActions({ heading: 'Revisar próximo passo', sourceTask, reason: result.reason, create: { title: result.nextTask, date: reference, person: '' } });
  } catch (error) {
    if (!controller.signal.aborted) statusMessage(target, error.message, 'error');
  } finally {
    dialog.removeEventListener('close', cancel);
    $('send-unblock').disabled = false;
  }
}

$('go-intelligence').addEventListener('click', openIntelligence);
$('previous-week').addEventListener('click', () => changeWeek(-1));
$('next-week').addEventListener('click', () => changeWeek(1));
$('generate-week').addEventListener('click', () => generateWeekly('week'));
$('generate-draft').addEventListener('click', () => generateWeekly('draft'));
/** Opens the week's draft for a 1:1, limited to records that cite the person. */
export function prepareOneOnOne(person) {
  openIntelligence();
  const audience = $('draft-audience');
  audience.querySelector('[data-person]')?.remove();
  const option = new Option('Reunião 1:1 com ' + person);
  option.dataset.person = person;
  audience.add(option);
  audience.value = option.value;
  audience.dispatchEvent(new Event('change'));
  void generateWeekly('draft');
  $('draft-result').scrollIntoView({ block: 'nearest' });
}

$('draft-audience').addEventListener('change', () => {
  draftJob?.abort();
  draftJob = undefined;
  $('draft-result').replaceChildren();
  renderWeek();
});
$('draft-result').addEventListener('change', (event) => {
  if (event.target.matches('input[type="checkbox"]')) draftText();
  if ($('save-draft')) {
    $('save-draft').disabled = false;
    $('save-draft').textContent = 'Salvar rascunho';
  }
});
$('draft-result').addEventListener('input', (event) => {
  if (event.target.id !== 'draft-text' || !$('save-draft')) return;
  $('save-draft').disabled = false;
  $('save-draft').textContent = 'Salvar rascunho';
});
$('week-summary').addEventListener('click', (event) => {
  const button = event.target.closest('#save-week');
  if (button && weekOutput) void storeReport(weekOutput, 'week', button);
});
async function onSavedReport(event) {
  const copy = event.target.closest('[data-copy-report]');
  const remove = event.target.closest('[data-delete-report]');
  if (copy) {
    const report = reports.find(({ id }) => id === copy.dataset.copyReport);
    try {
      await navigator.clipboard.writeText(reportText(report));
      showToast('Texto copiado');
    } catch {
      showToast('Não foi possível copiar o texto', 'error');
    }
  }
  if (!remove) return;
  if (remove.dataset.confirm !== 'true') {
    remove.dataset.confirm = 'true';
    remove.textContent = 'Confirmar exclusão';
    return;
  }
  const review = isReview(reports.find(({ id }) => id === remove.dataset.deleteReport));
  remove.disabled = true;
  try {
    await deleteReport(remove.dataset.deleteReport);
    reports = reports.filter(({ id }) => id !== remove.dataset.deleteReport);
    renderSavedReports();
    $(review ? 'review-heading' : 'week-heading').focus();
    showToast(review ? 'Revisão excluída' : 'Resumo excluído');
  } catch (error) {
    remove.disabled = false;
    showToast(error.message ?? 'Não foi possível excluir.', 'error');
  }
}
$('saved-reports').addEventListener('click', onSavedReport);
$('saved-reviews').addEventListener('click', onSavedReport);
async function copyField(field) {
  try {
    await navigator.clipboard.writeText(field.value);
    showToast('Texto copiado');
  } catch {
    field.focus();
    field.select();
    showToast('Texto selecionado para copiar');
  }
}

$('review-period').addEventListener('change', changeReviewPeriod);
for (const id of ['review-start', 'review-end']) $(id).addEventListener('change', clearReviewOutput);
$('generate-review').addEventListener('click', generateReview);
$('review-result').addEventListener('change', (event) => {
  if (event.target.matches('input[type="checkbox"]')) toggleReviewItem(event.target);
});
$('review-result').addEventListener('input', (event) => {
  if (event.target.id === 'review-text') reviewEdited();
});
$('review-result').addEventListener('click', (event) => {
  const save = event.target.closest('#save-review');
  if (save) void storeReview(save);
  else if (event.target.closest('#copy-review')) void copyField($('review-text'));
});
$('draft-result').addEventListener('click', async (event) => {
  const save = event.target.closest('#save-draft');
  if (save && draftOutput) {
    void storeReport(draftOutput, 'draft', save);
    return;
  }
  if (!event.target.closest('#copy-draft')) return;
  await copyField($('draft-text'));
});
$('diary-chat-form').addEventListener('submit', askDiary);
$('diary-question').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  $('diary-chat-form').requestSubmit();
});
$('new-chat').addEventListener('click', () => {
  conversation.length = 0;
  $('diary-conversation').replaceChildren();
  $('chat-intro').hidden = false;
  $('new-chat').hidden = true;
  $('diary-question').focus();
});
$('chat-intro-mascot').innerHTML = mascotSVG({ state: 'rest', size: 36 });
$('chat-intro').addEventListener('click', (event) => {
  const suggestion = event.target.closest('button');
  if (!suggestion) return;
  $('diary-question').value = suggestion.textContent;
  $('diary-chat-form').requestSubmit();
});
$('open-closing').addEventListener('click', () => openClosing(proposals));
$('scan-notes').addEventListener('click', () => scanNotes());
$('dismiss-all-proposals').addEventListener('click', () => {
  proposals = [];
  renderProposals();
  $('scan-notes').focus();
});
$('ai-scan-result').addEventListener('click', (event) => {
  const accept = event.target.closest('[data-proposal-accept]');
  if (accept) {
    void acceptProposal(Number(accept.dataset.proposalAccept));
    return;
  }
  const edit = event.target.closest('[data-proposal-edit]');
  if (edit) {
    const plan = proposals[Number(edit.dataset.proposalEdit)];
    if (plan && !plan.busy) reviewActions(plan);
    return;
  }
  const dismiss = event.target.closest('[data-proposal-dismiss]');
  if (dismiss) {
    const index = Number(dismiss.dataset.proposalDismiss);
    if (!proposals[index] || proposals[index].busy) return;
    const [plan] = proposals.splice(index, 1);
    recordSignal({
      on: today, mode: 'resolve', action: 'dismissed', key: plan.key, suggested: describeProposal(plan) + ' · Trecho: ' + plan.evidence.text,
      sources: [{ date: plan.evidence.date, quote: plan.evidence.text }],
    });
    renderProposals();
    ($('ai-scan-result').querySelector('[data-proposal-accept]') ?? $('scan-notes')).focus();
  }
});
$('ai-action-content').addEventListener('change', updateActionFields);
$('ai-action-form').addEventListener('submit', applyActions);
$('unblock-form').addEventListener('submit', submitUnblock);
$('assistant-content').addEventListener('click', (event) => {
  const button = event.target.closest('[data-unblock]');
  if (button) openUnblock(button.dataset.unblock);
});
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-evidence-date]');
  if (!button) return;
  const { evidenceDate, evidenceTask, evidenceQuote } = button.dataset;
  if (evidenceDate !== activeDate || $('diary-view').hidden) navigate(evidenceDate);
  const task = evidenceTask && $('task-list').querySelector('[data-id="' + CSS.escape(evidenceTask) + '"] .task-edit');
  if (task) {
    task.focus();
    return;
  }
  const notes = $('notes');
  notes.focus();
  if (evidenceQuote) {
    const start = notes.value.indexOf(evidenceQuote);
    if (start !== -1) notes.setSelectionRange(start, start + evidenceQuote.length);
  }
});
function resetAnalysis() {
  clearScan();
}

document.addEventListener('rastro:notes', resetAnalysis);
document.addEventListener('rastro:day', resetAnalysis);
document.addEventListener('rastro:change', () => {
  if (proposals.length) {
    proposals = proposals.filter((proposal) => {
      if (proposal.kind === 'note') return true;
      return proposal.update
        ? currentTask(proposal.update)
        : !hasTask(days, (proposal.create.status === 'waiting' || proposal.create.status === 'blocked') ? activeDate : proposal.create.date, proposal.create.title);
    });
    for (const proposal of proposals) {
      if (proposal.update && proposal.create && hasTask(days, activeDate, proposal.create.title)) proposal.create = null;
    }
    renderProposals();
  }
  if (!$('intelligence-view').hidden) renderWeek();
});
document.addEventListener('rastro:synced', ({ detail }) => {
  if (!detail.reports || !reports) return;
  reports = undefined;
  if (!$('intelligence-view').hidden) void openReports();
});
