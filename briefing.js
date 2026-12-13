import {
  $, activeDate, activeDay, dateFromKey, days, escapeHTML, pendingReview, shiftDate, shortDate, today,
} from './app.js';
import { mascotSVG } from './mascot-art.js';
import { decisionsToRevisit } from './people.js';

const dismissedKey = 'rastro.briefing.dispensado';

function daysSince(key) {
  return Math.round((dateFromKey(today) - dateFromKey(key)) / 86_400_000);
}

function lastDecisions() {
  for (let key = shiftDate(today, -1), offset = 0; offset < 7; key = shiftDate(key, -1), offset += 1) {
    const decisions = (days[key]?.closing ?? []).filter(({ kind }) => kind === 'decision');
    if (decisions.length) return { key, decisions: decisions.slice(-2) };
  }
  return null;
}

/** What the day starts with, from local records only. Shared by the card and by Bico. */
export function dayOverview() {
  const due = pendingReview(today);
  const blocked = Object.entries(days).filter(([key]) => key <= today)
    .flatMap(([key, day]) => day.tasks.filter((task) => task.status === 'blocked').map((task) => ({ key, since: task.blockedOn ?? key, task })))
    .sort((a, b) => a.since.localeCompare(b.since))
    .map((item) => ({ ...item, age: daysSince(item.since) }));
  return {
    due,
    scheduled: due.filter(({ task }) => task.reviewOn === today).length,
    overdue: due.filter(({ task }) => task.reviewOn && task.reviewOn < today).length,
    carried: due.filter(({ task }) => !task.reviewOn).length,
    waiting: due.filter(({ task }) => task.status === 'waiting'),
    blocked,
    revisit: decisionsToRevisit(today),
    decided: lastDecisions(),
  };
}

/** Collects what the day starts with, from local records only. */
export function briefingItems() {
  const { due, scheduled, overdue, carried, waiting, blocked, revisit, decided } = dayOverview();
  const items = [];
  if (scheduled) items.push(`${scheduled} ${scheduled === 1 ? 'retomada marcada' : 'retomadas marcadas'} para hoje`);
  if (overdue) items.push(`${overdue} ${overdue === 1 ? 'retomada atrasada' : 'retomadas atrasadas'}`);
  if (carried) items.push(`${carried} ${carried === 1 ? 'tarefa em aberto' : 'tarefas em aberto'} de dias anteriores`);
  for (const { task } of waiting.slice(0, 3)) items.push(`Cobrar ${task.person}: ${task.title}`);
  for (const { age, task } of blocked.slice(0, 3)) {
    items.push(`Bloqueada ${age ? `há ${age} ${age === 1 ? 'dia' : 'dias'}` : 'desde hoje'}: ${task.title}`);
  }
  for (const { date, decision } of revisit.slice(0, 2)) items.push(`Revisar decisão de ${shortDate(date)}: ${decision.text}`);
  for (const { text } of (decided?.decisions ?? []).filter(({ revisitOn }) => !revisitOn || revisitOn > today)) items.push(`Decisão de ${shortDate(decided.key)}: ${text}`);
  return { items, hasReviews: due.length > 0 };
}

function dismissedToday() {
  try {
    return localStorage.getItem(dismissedKey) === today;
  } catch {
    return false;
  }
}

function renderBriefing() {
  const card = $('briefing');
  const { items, hasReviews } = briefingItems();
  card.hidden = activeDate !== today || Boolean(activeDay().closing) || dismissedToday() || !items.length;
  if (card.hidden) return;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  $('briefing-mascot').innerHTML = mascotSVG({ state: 'ok', size: 30 });
  $('briefing-greeting').textContent = `${greeting}! Separei o que vale retomar hoje.`;
  $('briefing-list').innerHTML = items.map((item) => `<li>${escapeHTML(item)}</li>`).join('');
  $('briefing-review').hidden = !hasReviews;
}

$('dismiss-briefing').addEventListener('click', () => {
  try {
    localStorage.setItem(dismissedKey, today);
  } catch {
    // The card stays dismissed until the next render without the stored date.
  }
  $('briefing').hidden = true;
  $('notes').focus();
});
$('briefing-review').addEventListener('click', () => {
  $('review-panel').open = true;
  $('assistant-heading').focus();
});
$('briefing-focus').addEventListener('click', () => {
  $('work-assistant').open = true;
  $('suggest-next').click();
  $('work-assistant-result').scrollIntoView({ block: 'nearest' });
});
document.addEventListener('rastro:day', renderBriefing);
document.addEventListener('rastro:change', renderBriefing);
