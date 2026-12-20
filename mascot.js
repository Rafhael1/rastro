import { $, activeDate, escapeHTML, icon, shortDate, showWorkspace, setNavigation } from './app.js';
import { mascotSVG } from './mascot-art.js';

/** Linha do tempo parada há semanas que voltou nas anotações do dia aberto. */
let returned = null;

export function readBico() {
  const signals = [];
  if (document.querySelector('#ai-scan-result [data-proposal-accept]')) {
    signals.push({ action: 'updates', text: 'Revisar sugestões das anotações' });
  }
  if (returned && returned.date === activeDate) {
    signals.push({ action: 'timeline', id: returned.id, text: `Esse assunto voltou: ${returned.name} (última vez em ${shortDate(returned.last)})` });
  }
  if (!signals.length) return { signals, state: 'rest', title: 'Bico', message: 'Consulte decisões, tarefas e anotações.' };
  return signals[0].action === 'timeline' && signals.length === 1
    ? { signals, state: 'found', title: 'Assunto de volta', message: 'Um assunto parado há semanas apareceu nas anotações de hoje.' }
    : { signals, state: 'found', title: 'Revisar anotações', message: 'Encontrei sugestões de tarefas e atualizações nas anotações.' };
}

let reading = { signals: [], state: 'rest', title: 'Abrindo o diário…', message: '' };
let thinking = 0;
let moment = null;
let momentTimer;
let shownState = '';

function currentState() {
  return moment ?? (thinking ? 'think' : reading.state);
}

function renderTrigger() {
  const state = currentState();
  const count = reading.signals.length;
  const label = !count && !thinking ? 'Bico' : `Bico: ${thinking ? 'pensando' : reading.title}${count ? `. ${count} ${count === 1 ? 'aviso' : 'avisos'}` : ''}`;
  const trigger = $('bico-trigger');
  trigger.setAttribute('aria-label', label);
  trigger.title = label;
  if (state !== shownState) {
    shownState = state;
    $('bico-avatar').innerHTML = mascotSVG({ state, size: 22 });
  }
  $('bico-title').textContent = thinking ? 'Pensando…' : reading.title;
  $('bico-badge').hidden = !count;
  $('bico-badge').textContent = count > 9 ? '9+' : String(count);
}

function renderPanel() {
  $('bico-panel-mascot').innerHTML = mascotSVG({ state: reading.state, size: 40 });
  $('bico-panel-title').textContent = reading.title;
  $('bico-panel-message').textContent = reading.message;
  $('bico-signals').innerHTML = reading.signals.map((signal, index) => `
    <li><button type="button" data-signal="${index}">${icon('return')}<span>${escapeHTML(signal.text)}</span></button></li>`).join('');
}

function refresh() {
  reading = readBico();
  renderTrigger();
  if (!$('bico-panel').hidden) renderPanel();
}

function setOpen(open) {
  $('bico-panel').hidden = !open;
  $('bico-trigger').setAttribute('aria-expanded', String(open));
  if (open) {
    renderPanel();
    $('bico-panel').querySelector('button')?.focus();
  }
}

const actions = {
  updates() {
    showWorkspace('diary');
    setNavigation(false);
    $('ai-scan-result').querySelector('button')?.focus();
  },
  timeline({ id }) {
    document.dispatchEvent(new CustomEvent('rastro:open-timeline', { detail: id }));
  },
  chat() {
    $('go-intelligence').click();
    $('diary-question').focus();
  },
};

$('bico-trigger').addEventListener('click', () => setOpen($('bico-panel').hidden));
$('bico-panel').addEventListener('click', (event) => {
  const button = event.target.closest('[data-signal], [data-bico]');
  if (!button) return;
  const signal = button.dataset.bico ? { action: button.dataset.bico } : reading.signals[Number(button.dataset.signal)];
  setOpen(false);
  actions[signal.action](signal);
});
document.addEventListener('click', (event) => {
  if (!$('bico-panel').hidden && !$('bico-companion').contains(event.target)) setOpen(false);
});
$('bico-companion').addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('bico-panel').hidden) {
    event.stopPropagation();
    setOpen(false);
    $('bico-trigger').focus();
  }
});

document.addEventListener('rastro:day', refresh);
document.addEventListener('rastro:proposals', refresh);
document.addEventListener('rastro:subject-returned', ({ detail }) => {
  returned = detail;
  refresh();
});
document.addEventListener('rastro:thinking', ({ detail }) => {
  thinking = Math.max(0, thinking + (detail ? 1 : -1));
  renderTrigger();
});
/** Reações passageiras disparadas pelos avisos do app (por exemplo, comemorar o fechamento). */
document.addEventListener('rastro:moment', ({ detail }) => {
  if (detail !== 'celebrate' && detail !== 'ok') return;
  clearTimeout(momentTimer);
  moment = detail;
  renderTrigger();
  momentTimer = setTimeout(() => {
    moment = null;
    renderTrigger();
  }, detail === 'celebrate' ? 3200 : 1800);
});
