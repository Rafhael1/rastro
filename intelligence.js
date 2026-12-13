import { buildDiarySearch } from './diary-search.js';
import {
  $, activeDate, activeDay, appendNote, dateFromKey, dateKey, dateLabel, days, escapeHTML, firstDate, icon,
  isPending, lastDate, navigate, newId, newTask, pendingReview, scheduleReview, setNavigation, setTaskStatus, shiftDate, shortDate,
  showToast, showWorkspace, today, updateDiary,
} from './app.js';
import { mascotSVG } from './mascot-art.js';
import { deleteReport, loadReports, runIntelligence as invokeIntelligence, saveReport } from './src/desktop';

/** Executa um modo de IA e avisa o Bico enquanto ele "pensa". */
async function runIntelligence(...args) {
  document.dispatchEvent(new CustomEvent('rastro:thinking', { detail: true }));
  try {
    return await invokeIntelligence(...args);
  } finally {
    document.dispatchEvent(new CustomEvent('rastro:thinking', { detail: false }));
  }
}

const sectionOrder = ['Acontecimentos', 'Entregas', 'Decisões', 'Bloqueios', 'Próximos passos'];
let weekStart;
let weekJob;
let draftJob;
let chatJob;
let scanJob;
let proposals = [];
let actionPlan;
let unblockRequest;
let workJob;
let recordPlan;
let reports;
let weekOutput;
let draftOutput;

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
  const thinking = state === 'busy' ? mascotSVG({ state: 'think', size: 14, head: true }) : '';
  target.innerHTML = '<p class="intel-message" data-state="' + state + '">' + thinking + escapeHTML(message) + '</p>';
}

function sourceCatalog(start = firstDate, end = lastDate, forChat = false) {
  const sources = [];
  const seen = new Set();
  function add(date, eventDate, section, text, quote = '', taskId = '') {
    const signature = JSON.stringify([eventDate, section, text, taskId]);
    if (eventDate < start || eventDate > end || seen.has(signature)) return;
    seen.add(signature);
    sources.push({ id: 'R' + (sources.length + 1), date, eventDate, section, text, quote, taskId: forChat ? taskId : undefined });
  }
  for (const [date, day] of Object.entries(days).sort(([a], [b]) => a.localeCompare(b))) {
    for (const paragraph of day.notes.split(/\n+/u)) {
      const chunks = forChat ? paragraph.match(/.{1,600}(?:\s+|$)|.{1,600}/gu) ?? [] : [paragraph.slice(0, 460)];
      for (const chunk of chunks) {
        const quote = chunk.trim();
        if (quote) add(date, date, 'Acontecimentos', quote, quote);
      }
    }
    for (const item of day.closing ?? []) {
      if (item.kind === 'decision') add(date, date, 'Decisões', item.text + (item.context ? ' · Por quê: ' + item.context : ''), item.text);
    }
    for (const task of day.tasks) {
      const reference = forChat ? date : task.source?.date ?? date;
      const quote = task.source?.text ?? '';
      const context = (task.person ? ' · Pessoa relacionada: ' + task.person : '')
        + (forChat && task.project ? ' · Projeto: ' + task.project : '')
        + (forChat && task.category ? ' · Assunto: ' + task.category : '');
      if (task.status === 'moved') {
        if (forChat) add(date, date, 'Reprogramações', task.title + context + ' · Reprogramada para ' + task.movedTo, quote, task.id);
        continue;
      }
      if (task.status === 'done') add(reference, task.completedOn ?? date, 'Entregas', 'Concluída: ' + task.title + context, quote, task.id);
      if (task.blockedOn || task.status === 'blocked') {
        const reason = task.blockerReason ? ' · Motivo: ' + task.blockerReason : '';
        const review = task.reviewOn ? ' · Retomar em ' + task.reviewOn : '';
        const blockedDate = task.blockedOn ?? date;
        const resolved = task.unblockedOn ? ' · Resolvida em ' + task.unblockedOn : '';
        if (task.status === 'blocked' && blockedDate < start && today >= start && today <= end) {
          add(reference, today, 'Bloqueios', 'Continua bloqueada: ' + task.title + context + reason + review, quote, task.id);
        } else {
          add(reference, blockedDate, 'Bloqueios', 'Bloqueio registrado: ' + task.title + context + reason + review + resolved, quote, task.id);
        }
      }
      if (task.status === 'open') {
        const review = task.reviewOn ? ' · Retomar em ' + task.reviewOn : '';
        add(reference, task.unblockedOn ?? date, 'Próximos passos', (task.unblockedOn ? 'Desbloqueada, em aberto: ' : 'Em aberto: ') + task.title + context + review, quote, task.id);
      }
      if (task.status === 'waiting') {
        const review = task.reviewOn ? ' · Cobrar em ' + task.reviewOn : '';
        add(reference, date, 'Próximos passos', 'Aguardando resposta: ' + task.title + context + review, quote, task.id);
      }
    }
  }
  return sources.sort((a, b) => b.eventDate.localeCompare(a.eventDate));
}

let searchDiary;
const conversation = [];
function invalidateSearch() {
  searchDiary = undefined;
}
document.addEventListener('rastro:change', invalidateSearch);
document.addEventListener('rastro:notes', invalidateSearch);

async function askDiary(event) {
  event.preventDefault();
  const input = $('diary-question');
  const question = input.value.trim();
  if (!question || $('ask-diary').disabled) return;
  searchDiary ??= buildDiarySearch(sourceCatalog(firstDate, lastDate, true));
  const sources = searchDiary(question, conversation.at(-1)?.question);
  const turn = document.createElement('article');
  const heading = document.createElement('strong');
  heading.textContent = question;
  const reply = document.createElement('div');
  const says = document.createElement('div');
  says.className = 'bico-says';
  says.innerHTML = mascotSVG({ state: 'rest', size: 18, head: true });
  says.append(reply);
  turn.append(heading, says);
  $('diary-conversation').append(turn);
  $('chat-intro').hidden = true;
  input.value = '';
  $('ask-diary').disabled = true;
  statusMessage(reply, 'Consultando o diário…', 'busy');
  try {
    if (sources.length) {
      const result = await runIntelligence('ask', {
        question, today, history: conversation.slice(-4), records: sourcePayload(sources),
      });
      const citations = evidenceButtons(sources, [...new Set(result.sources)], true);
      if (citations && result.answer.trim()) {
        reply.innerHTML = formatChatAnswer(result.answer) + '<div class="source-list">' + citations + '</div>';
        conversation.push({ question, answer: result.answer.slice(0, 800) });
        return;
      }
    }
    statusMessage(reply, 'O diário ainda não tem trechos suficientes para responder a essa pergunta.');
  } catch (error) {
    statusMessage(reply, error.message, 'error');
    if (!input.value) input.value = question;
  } finally {
    $('ask-diary').disabled = false;
    turn.scrollIntoView({ block: 'nearest' });
  }
}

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
      + '>' + icon(source.taskId ? 'tasks' : 'book') + (showId ? escapeHTML(source.id) + ' · ' : '') + escapeHTML(shortDate(source.date)) + '</button>',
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

function renderSavedReports() {
  const saved = (reports ?? []).filter(({ periodStart }) => periodStart === weekStart);
  $('saved-reports-section').hidden = !saved.length;
  $('saved-reports').innerHTML = saved.map((report) => {
    const title = report.kind === 'week' ? 'Resumo semanal' : 'Rascunho · ' + (report.data.audience ?? '');
    return '<details class="timeline-day saved-report"><summary class="disclosure"><span>' + escapeHTML(title) + '</span><small>Salvo em ' + shortDate(report.createdOn) + '</small>'
      + '<svg class="disclosure-chevron" aria-hidden="true"><use href="#right"/></svg></summary>'
      + '<ul>' + report.data.items.map((item) => {
        const sources = item.sources.map((source, index) => ({ ...source, id: 'S' + (index + 1) }));
        return '<li>' + (item.section ? '<small>' + escapeHTML(item.section) + '</small>' : '') + '<p>' + escapeHTML(item.text) + '</p>'
          + '<div class="source-list">' + evidenceButtons(sources, sources.map(({ id }) => id)) + '</div></li>';
      }).join('') + '</ul>'
      + (report.data.finalText ? '<p class="saved-report-text">' + escapeHTML(report.data.finalText) + '</p>' : '')
      + '<div class="saved-report-actions"><button class="button button-secondary" type="button" data-copy-report="' + escapeHTML(report.id) + '">Copiar texto</button>'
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
    showToast('Selecione ao menos um item para salvar');
    return;
  }
  const report = { id: output.id, kind, periodStart: output.start, periodEnd: output.end, createdOn: today, data };
  button.disabled = true;
  try {
    await saveReport(report);
    reports = [report, ...(reports ?? []).filter(({ id }) => id !== report.id)];
    renderSavedReports();
    button.textContent = 'Salvo';
    showToast(kind === 'week' ? 'Resumo salvo' : 'Rascunho salvo');
  } catch (error) {
    button.disabled = false;
    showToast(error.message ?? 'Não foi possível salvar.', 'alert');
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
    const result = await runIntelligence(mode, { start, end, audience: $('draft-audience').value, records: sourcePayload(sources) }, controller.signal);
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

async function submitConversation(event) {
  event.preventDefault();
  const text = $('intel-input').value.trim();
  if (!text) return;
  const target = $('intel-answer');
  const controller = new AbortController();
  chatJob = controller;
  $('send-intel').disabled = true;
  statusMessage(target, 'Identificando a tarefa e a data…', 'busy');
  try {
    const result = await runIntelligence('capture', { text, reference: today, calendar: calendarFrom(today) }, controller.signal);
    if (controller.signal.aborted) return;
    if (!result.title.trim()) {
      statusMessage(target, result.question || 'Qual tarefa você quer registrar?');
      return;
    }
    statusMessage(target, 'Revise a tarefa e a data antes de salvar.');
    reviewActions({
      heading: 'Confirmar tarefa',
      create: { title: result.title, date: result.date, person: result.person },
      origin: target,
    });
  } catch (error) {
    if (!controller.signal.aborted) statusMessage(target, error.message, 'error');
  } finally {
    if (chatJob === controller) {
      chatJob = undefined;
      $('send-intel').disabled = false;
    }
  }
}

function dayPlanSources(date) {
  const scheduled = pendingReview(date);
  const scheduledIds = new Set(scheduled.map(({ task }) => task.id));
  const current = days[date].tasks.filter((task) => isPending(task) && !scheduledIds.has(task.id)
    && (!task.reviewOn || task.reviewOn <= date)).map((task) => ({ key: date, task }));
  const sources = [...scheduled.filter(({ task }) => task.reviewOn), ...current, ...scheduled.filter(({ task }) => !task.reviewOn)]
    .slice(0, 12).map(({ key, task }) => ({
      date: key, eventDate: key, section: task.status === 'blocked' ? 'Bloqueios' : 'Próximos passos',
      text: [task.title, task.status === 'waiting' ? 'Aguardando ' + task.person : task.person,
        task.status === 'blocked' && task.blockerReason, task.reviewOn && 'Retomada em ' + task.reviewOn]
        .filter(Boolean).join(' · ').slice(0, 460),
      quote: '', taskId: task.id,
    }));

  for (let key = date, offset = 0; key >= firstDate && offset < 7; key = shiftDate(key, -1), offset += 1) {
    const day = days[key];
    if (!day) continue;
    for (const item of (day.closing ?? []).filter(({ kind }) => kind === 'decision').slice(-2)) {
      sources.push({ date: key, eventDate: key, section: 'Decisões', text: item.text.slice(0, 460), quote: item.text });
    }
    for (const line of day.notes.split(/\n+/u).map((line) => line.trim().slice(0, 460)).filter(Boolean).slice(-3)) {
      sources.push({ date: key, eventDate: key, section: 'Acontecimentos', text: line, quote: line });
    }
  }
  return sources.slice(0, 24).map((source, index) => ({ ...source, id: 'R' + (index + 1) }));
}

async function runWorkAssistant(mode) {
  if (workJob) return;
  const input = $('work-assistant-input');
  const text = input.value.trim();
  if (mode === 'record' && !text) return;
  const target = $('work-assistant-result');
  const reference = activeDate;
  const sources = mode === 'plan' ? dayPlanSources(reference) : [];
  recordPlan = undefined;
  if (mode === 'plan' && !sources.length) {
    statusMessage(target, 'Registre uma anotação ou tarefa para receber sugestões.');
    return;
  }

  const controller = new AbortController();
  workJob = controller;
  input.readOnly = true;
  $('prepare-record').disabled = true;
  $('suggest-next').disabled = true;
  statusMessage(target, mode === 'record' ? 'Preparando o registro…' : 'Revendo as pendências e anotações recentes…', 'busy');
  try {
    const context = mode === 'record'
      ? { text, reference, calendar: calendarFrom(reference) }
      : { reference, records: sourcePayload(sources) };
    const result = await runIntelligence(mode, context, controller.signal);
    if (controller.signal.aborted) return;
    if (mode === 'record') {
      const note = result.note.trim();
      const task = result.task.trim();
      const question = result.question.trim();
      if (question || (!note && !task)) {
        statusMessage(target, question || 'Conte o que aconteceu ou o que você quer acompanhar.');
        return;
      }
      const dateEvidence = result.dateEvidence.trim();
      const date = dateEvidence && text.includes(dateEvidence) ? result.date : reference;
      recordPlan = {
        heading: 'Revisar registro',
        note, reference, origin: target,
        create: task ? { title: task, date, person: result.person, reminder: result.kind === 'reminder' } : null,
      };
      statusMessage(target, 'O registro está pronto para revisão.');
      const review = document.createElement('button');
      review.type = 'button';
      review.className = 'button button-new';
      review.textContent = 'Revisar registro';
      review.addEventListener('click', () => reviewActions(recordPlan));
      target.append(review);
    } else {
      const items = citedItems(result, sources);
      if (!items.length) {
        statusMessage(target, 'Os registros disponíveis ainda não indicam um próximo passo concreto.');
        return;
      }
      target.innerHTML = '<div class="intel-group"><ul>' + items.map(({ text, reason, sources: ids }) =>
        '<li><h3>' + escapeHTML(text) + '</h3><p>' + escapeHTML(reason) + '</p><div class="source-list" aria-label="Fontes">'
        + evidenceButtons(sources, ids) + '</div></li>',
      ).join('') + '</ul></div>';
    }
  } catch (error) {
    if (!controller.signal.aborted) statusMessage(target, error.message, 'error');
  } finally {
    workJob = undefined;
    input.readOnly = false;
    $('prepare-record').disabled = false;
    $('suggest-next').disabled = false;
  }
}

function scanCandidates(date) {
  return Object.entries(days).filter(([key]) => key <= date).sort(([a], [b]) => b.localeCompare(a))
    .flatMap(([key, day]) => day.tasks.filter(isPending).map((task) => ({ key, task })))
    .sort((a, b) => Number(b.task.status === 'blocked') - Number(a.task.status === 'blocked')).slice(0, 24);
}

function clearScan() {
  scanJob?.abort();
  scanJob = undefined;
  proposals = [];
  $('ai-updates').hidden = true;
  $('ai-scan-result').replaceChildren();
  $('scan-notes').disabled = false;
  $('scan-action').textContent = 'Analisar anotações';
}

function renderProposals() {
  $('ai-updates').hidden = !proposals.length;
  $('ai-scan-result').innerHTML = proposals.map((proposal, index) =>
    '<article class="ai-proposal"><div><small>' + (proposal.update.to === 'done' ? 'Conclusão sugerida' : proposal.update.from === 'waiting' ? 'Resposta recebida' : 'Bloqueio resolvido') + '</small>'
      + '<h3>' + escapeHTML(proposal.update.title) + '</h3><blockquote>' + escapeHTML(proposal.evidence.text) + '</blockquote>'
      + (proposal.create ? '<p>Próximo passo sugerido · ' + escapeHTML(proposal.create.title) + '</p>' : '')
      + '</div><button type="button" class="button button-new" data-proposal="' + index + '">Revisar ações</button></article>',
  ).join('');
}

export async function scanNotes({ quiet = false } = {}) {
  clearScan();
  const date = activeDate;
  const notes = activeDay().notes.slice(-3500);
  const candidates = scanCandidates(date);
  const target = $('ai-scan-result');
  if (!notes.trim() || !candidates.length) {
    if (quiet) return;
    $('ai-updates').hidden = false;
    statusMessage(target, 'Escreva uma anotação e mantenha pelo menos uma pendência para relacionar.');
    return;
  }
  const controller = new AbortController();
  scanJob = controller;
  $('scan-notes').disabled = true;
  $('scan-action').textContent = 'Analisando…';
  if (!quiet) {
    $('ai-updates').hidden = false;
    statusMessage(target, 'Procurando atualizações nas pendências…', 'busy');
  }
  try {
    const tasks = candidates.map(({ task }, index) => ({
      id: 'T' + (index + 1), title: task.title, status: task.status, person: task.person, reason: task.blockerReason, source: task.source?.text,
    }));
    const result = await runIntelligence('resolve', { date, notes, tasks }, controller.signal);
    if (controller.signal.aborted) return;
    const seen = new Set();
    for (const match of result.matches) {
      const candidate = candidates[tasks.findIndex(({ id }) => id === match.taskId)];
      const evidence = match.evidence.trim();
      if (!candidate || seen.has(match.taskId) || !evidence || !notes.includes(evidence)) continue;
      const { key, task } = candidate;
      if (task.status === match.status || !isPending(task) || task.source?.text.includes(evidence)) continue;
      seen.add(match.taskId);
      proposals.push({
        heading: 'Revisar atualização',
        evidence: { date, text: evidence },
        update: { id: task.id, key, from: task.status, to: match.status, title: task.title, date },
        create: match.nextTask.trim() && !equivalentTitle(match.nextTask, task.title)
          ? { title: match.nextTask, date, person: '' } : null,
      });
    }
    if (proposals.length) renderProposals();
    else if (!quiet) statusMessage(target, 'Nenhuma atualização explícita encontrada nas anotações.');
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

function proposalUpdate(update) {
  return '<div class="action-item"><label class="action-choice"><input type="checkbox" id="accept-update" checked> Atualizar tarefa existente</label>'
    + '<p>' + escapeHTML(update.title) + '</p><label for="proposed-status">Novo status</label><div class="select-field"><select id="proposed-status">'
    + '<option value="done"' + (update.to === 'done' ? ' selected' : '') + '>Concluída</option>'
    + '<option value="open"' + (update.to === 'open' ? ' selected' : '') + '>Em aberto</option></select></div></div>';
}

function proposalCreate(create, optional, followUp = false) {
  return '<div class="action-item">'
    + (optional ? '<label class="action-choice"><input type="checkbox" id="accept-create" checked> Registrar acompanhamento</label>' : '')
    + '<label for="proposed-title">Tarefa</label><input id="proposed-title" maxlength="100" required value="' + escapeHTML(create.title.trim().slice(0, 100)) + '">'
    + '<div class="action-fields"><div><label for="proposed-person">Pessoa relacionada</label><input id="proposed-person" maxlength="60" value="' + escapeHTML(create.person.trim().slice(0, 60)) + '"></div>'
    + '<div><label for="proposed-date">Data</label><input type="date" id="proposed-date" required min="' + firstDate + '" max="' + lastDate + '" value="' + (validKey(create.date) ? create.date : '') + '"></div></div>'
    + (followUp ? '<label class="action-choice reminder-choice" for="proposed-reminder"><input type="checkbox" id="proposed-reminder"' + (create.reminder ? ' checked' : '') + '> Lembrar nesta data no Rastro</label>' : '')
    + '</div>';
}

function proposalNote(plan) {
  return '<div class="action-item">'
    + (plan.create ? '<label class="action-choice"><input type="checkbox" id="accept-note" checked> Guardar anotação</label>' : '')
    + '<label for="proposed-note">Anotação de ' + escapeHTML(shortDate(plan.reference)) + '</label>'
    + '<textarea id="proposed-note" rows="4" maxlength="1600" required>' + escapeHTML(plan.note.slice(0, 1600)) + '</textarea></div>';
}

function reviewActions(plan) {
  actionPlan = plan;
  $('ai-action-title').textContent = plan.heading;
  $('ai-action-error').replaceChildren();
  $('ai-action-content').innerHTML =
    (plan.evidence ? '<blockquote class="action-evidence">' + escapeHTML(plan.evidence.text) + '</blockquote>' : '')
    + (plan.reason ? '<p class="dialog-description">' + escapeHTML(plan.reason) + '</p>' : '')
    + (plan.update ? proposalUpdate(plan.update) : '')
    + (plan.note ? proposalNote(plan) : '')
    + (plan.create ? proposalCreate(plan.create, Boolean(plan.update || plan.note), Boolean(plan.reference)) : '');
  $('save-ai-actions').disabled = false;
  $('save-ai-actions').textContent = plan.reference ? 'Salvar registro' : 'Aplicar ações';
  $('ai-action-dialog').showModal();
  ($('proposed-note') ?? $('proposed-title') ?? $('proposed-status')).focus();
}

function updateActionFields() {
  if ($('accept-update')) $('proposed-status').disabled = !$('accept-update').checked;
  if ($('accept-note')) $('proposed-note').disabled = !$('accept-note').checked;
  if ($('accept-create')) {
    for (const id of ['proposed-title', 'proposed-person', 'proposed-date', 'proposed-reminder']) {
      if ($(id)) $(id).disabled = !$('accept-create').checked;
    }
  }
  $('save-ai-actions').disabled = !['proposed-status', 'proposed-title', 'proposed-note']
    .some((id) => $(id) && !$(id).disabled);
}

function equivalentTitle(a, b) {
  return a.trim().toLocaleLowerCase('pt-BR') === b.trim().toLocaleLowerCase('pt-BR');
}

function applyActions(event) {
  event.preventDefault();
  const { update, create, evidence, origin, reference } = actionPlan;
  const shouldNote = Boolean($('proposed-note') && !$('proposed-note').disabled);
  const note = shouldNote ? $('proposed-note').value.trim() : '';
  const shouldUpdate = Boolean(update && $('accept-update').checked);
  const shouldCreate = Boolean(create && !$('proposed-title').disabled);
  const existing = shouldUpdate ? days[update.key]?.tasks.find(({ id }) => id === update.id) : null;
  const date = shouldCreate ? $('proposed-date').value : null;
  const title = shouldCreate ? $('proposed-title').value.trim() : '';
  const report = (message) => statusMessage($('ai-action-error'), message, 'error');
  if (reference && reference !== activeDate) {
    report('A data do diário mudou. Prepare o registro novamente.');
    return;
  }
  if (shouldNote && !note) {
    report('Escreva o texto da anotação.');
    return;
  }
  if (evidence && !days[evidence.date]?.notes.includes(evidence.text)) {
    report('O trecho da anotação mudou. Analise novamente antes de aplicar.');
    return;
  }
  if (shouldUpdate && (!existing || existing.status !== update.from || existing.title !== update.title)) {
    report('A tarefa de origem mudou. Analise novamente antes de aplicar.');
    return;
  }
  if (shouldCreate && (!title || !validKey(date))) {
    report('Informe o nome da tarefa e uma data válida.');
    return;
  }
  if (shouldCreate && days[date]?.tasks.some((task) => task.status !== 'moved' && equivalentTitle(task.title, title))) {
    report('Já existe uma tarefa com esse nome nessa data.');
    return;
  }
  if (shouldCreate) {
    const task = newTask(title, '');
    const person = $('proposed-person').value.trim();
    if (person) task.person = person;
    if (evidence) task.source = evidence;
    if (note) task.source = { date: reference, text: note };
    if ($('proposed-reminder')?.checked) scheduleReview(task, date, reference);
    (days[date] ??= { notes: '', tasks: [] }).tasks.push(task);
  }
  if (existing) setTaskStatus(existing, $('proposed-status').value, update.date);
  if (shouldCreate || shouldUpdate || shouldNote) {
    $('ai-action-dialog').close();
    updateDiary(note);
    if (evidence) {
      proposals = proposals.filter((item) => item !== actionPlan);
      renderProposals();
      $('scan-notes').focus();
    }
    let message = 'Tarefa atualizada';
    if (shouldCreate) {
      const label = $('proposed-reminder')?.checked ? 'Lembrete' : 'Tarefa';
      message = (note ? 'Anotação salva · ' : '') + label + ' em ' + shortDate(date);
    } else if (note) message = 'Anotação salva';
    if (reference) {
      recordPlan = undefined;
      $('work-assistant-input').value = '';
      $('work-assistant-input').focus();
    }
    if (origin) statusMessage(origin, message);
    showToast(message);
  }
}

/** Applies a record confirmed in the quick capture window. Returns an error message or ''. */
export function applyCapture({ reference, note, create }) {
  if (!validKey(reference) || (!note && !create)) return 'Registro inválido. Prepare o registro novamente.';
  if (create) {
    const title = create.title.trim().slice(0, 100);
    if (!title || !validKey(create.date)) return 'Informe o nome da tarefa e uma data válida.';
    if (days[create.date]?.tasks.some((task) => task.status !== 'moved' && equivalentTitle(task.title, title))) {
      return 'Já existe uma tarefa com esse nome nessa data.';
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
  unblockRequest = { ...entry, reference: activeDate };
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
  const { task, reference } = unblockRequest;
  const target = $('unblock-status');
  const dialog = $('unblock-dialog');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  dialog.addEventListener('close', cancel, { once: true });
  $('send-unblock').disabled = true;
  statusMessage(target, 'Buscando um próximo passo…', 'busy');
  try {
    const result = await runIntelligence('unblock', {
      reference, calendar: calendarFrom(reference).slice(1),
      task: { title: task.title, reason: task.blockerReason, deferrals: task.deferrals ?? 0 }, reply,
    }, controller.signal);
    if (controller.signal.aborted) return;
    if (!result.nextTask.trim()) {
      statusMessage(target, 'Descreva o que está impedindo a tarefa para sugerir um próximo passo.');
      return;
    }
    dialog.removeEventListener('close', cancel);
    dialog.close();
    reviewActions({ heading: 'Revisar próximo passo', reason: result.reason, create: { title: result.nextTask, date: result.date, person: '' } });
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
$('saved-reports').addEventListener('click', async (event) => {
  const copy = event.target.closest('[data-copy-report]');
  const remove = event.target.closest('[data-delete-report]');
  if (copy) {
    const report = reports.find(({ id }) => id === copy.dataset.copyReport);
    try {
      await navigator.clipboard.writeText(reportText(report));
      showToast('Texto copiado');
    } catch {
      showToast('Não foi possível copiar o texto', 'alert');
    }
  }
  if (!remove) return;
  if (remove.dataset.confirm !== 'true') {
    remove.dataset.confirm = 'true';
    remove.textContent = 'Confirmar exclusão';
    return;
  }
  remove.disabled = true;
  try {
    await deleteReport(remove.dataset.deleteReport);
    reports = reports.filter(({ id }) => id !== remove.dataset.deleteReport);
    renderSavedReports();
    $('week-heading').focus();
    showToast('Resumo excluído');
  } catch (error) {
    remove.disabled = false;
    showToast(error.message ?? 'Não foi possível excluir.', 'alert');
  }
});
$('draft-result').addEventListener('click', async (event) => {
  const save = event.target.closest('#save-draft');
  if (save && draftOutput) {
    void storeReport(draftOutput, 'draft', save);
    return;
  }
  if (!event.target.closest('#copy-draft')) return;
  const field = $('draft-text');
  try {
    await navigator.clipboard.writeText(field.value);
    showToast('Texto copiado');
  } catch {
    field.focus();
    field.select();
    showToast('Texto selecionado para copiar');
  }
});
$('diary-chat-form').addEventListener('submit', askDiary);
$('chat-intro-mascot').innerHTML = mascotSVG({ state: 'rest', size: 30 });
$('chat-intro').addEventListener('click', (event) => {
  const suggestion = event.target.closest('button');
  if (!suggestion) return;
  $('diary-question').value = suggestion.textContent;
  $('diary-chat-form').requestSubmit();
});
$('open-diary-chat').addEventListener('click', () => {
  navigate(activeDate);
  $('work-assistant').open = true;
  $('diary-question').focus();
});
$('intel-form').addEventListener('submit', submitConversation);
$('work-assistant-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void runWorkAssistant('record');
});
$('suggest-next').addEventListener('click', () => runWorkAssistant('plan'));
$('work-assistant-input').addEventListener('input', () => {
  if (!recordPlan) return;
  recordPlan = undefined;
  $('work-assistant-result').replaceChildren();
});
$('scan-notes').addEventListener('click', () => scanNotes());
$('ai-scan-result').addEventListener('click', (event) => {
  const button = event.target.closest('[data-proposal]');
  if (button) reviewActions(proposals[Number(button.dataset.proposal)]);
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
document.addEventListener('rastro:notes', clearScan);
document.addEventListener('rastro:day', () => {
  clearScan();
  workJob?.abort();
  recordPlan = undefined;
  $('work-assistant-result').replaceChildren();
  if (chatJob && $('intelligence-view').hidden) {
    chatJob.abort();
    $('intel-answer').replaceChildren();
  }
});
document.addEventListener('rastro:change', () => {
  if (!$('intelligence-view').hidden) renderWeek();
});
document.addEventListener('rastro:synced', ({ detail }) => {
  if (!detail.reports || !reports) return;
  reports = undefined;
  if (!$('intelligence-view').hidden) void openReports();
});
