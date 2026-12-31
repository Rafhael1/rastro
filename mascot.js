import { $, activeDate, escapeHTML, icon, shortDate, showWorkspace, setNavigation } from './app.js';
import { mascotSVG } from './mascot-art.js';
import { createStage } from './mascot-stage.js';

/** Linha do tempo parada há semanas que voltou nas anotações do dia aberto. */
let returned = null;
/** Se faz uma semana ou mais desde a última revisão da memória. */
let reviewDue = false;

/**
 * Leitura do Bico para o dia aberto. O próprio achado vira o título: um aviso vago e repetido
 * ensina a pessoa a ignorar o Bico.
 */
export function readBico() {
  const signals = [];
  const hasNotes = Boolean(document.querySelector('#ai-scan-result [data-kind="note"]'));
  const hasTasks = Boolean(document.querySelector('#ai-scan-result .ai-proposal:not([data-kind="note"])'));
  if (document.querySelector('#ai-scan-result [data-proposal-accept]')) {
    signals.push({ action: 'updates', text: 'Revisar sugestões das anotações', headline: 'Sugestões nas anotações' });
  }
  if (returned && returned.date === activeDate) {
    signals.push({
      action: 'timeline', id: returned.id, headline: `${returned.name} voltou`,
      text: `Abrir a linha do tempo, parada desde ${shortDate(returned.last)}`,
    });
  }
  if (reviewDue) {
    signals.push({ action: 'review', headline: 'Revisar a memória', text: 'Revisar resumos, duplicados e bloqueios recorrentes' });
  }
  if (!signals.length) return { signals, state: 'rest', title: 'Bico', message: 'Pergunte sobre decisões, tarefas e anotações do diário.' };
  const [first] = signals;
  const others = signals.length - 1;
  const updatesMessage = hasNotes && hasTasks
    ? 'Encontrei tarefas, atualizações e sugestões de nota nas anotações.'
    : hasNotes
      ? 'Encontrei sugestões de nota com evidência nas anotações.'
      : 'Encontrei tarefas e atualizações com evidência nas anotações.';
  const message = first.action === 'timeline'
    ? 'Um assunto parado há semanas apareceu nas anotações de hoje.'
    : first.action === 'review'
      ? 'Faz uma semana que a memória não é revisada. Nada é enviado à IA até você pedir.'
      : updatesMessage;
  return {
    signals, state: 'found', title: first.headline,
    message: others ? `${message} Tenho mais ${others === 1 ? '1 ponto' : `${others} pontos`} para você conferir.` : message,
  };
}

/* “Mostrar o Bico” é uma preferência deste dispositivo, como a paleta. Desligada, só o personagem some. */
const visibility = $('show-bico');
const visibilityKey = 'rastro.bico';
try {
  visibility.checked = localStorage.getItem(visibilityKey) !== 'off';
} catch {
  $('bico-status').textContent = 'Não foi possível carregar a preferência do Bico.';
}

let reading = { signals: [], state: 'rest', title: 'Abrindo o diário…', message: '' };
const modKey = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
let thinking = 0;
let moment = null;
let momentTimer;
let shownState = '';
/** Bico grande da tela Hoje. Só existe depois que o diário abre: se o app falhar ao abrir, ele fica de fora. */
let stage = null;

function currentState() {
  return moment ?? (thinking ? 'think' : reading.state);
}

function renderTrigger() {
  const state = currentState();
  const count = reading.signals.length;
  const label = !count && !thinking ? 'Perguntar ao diário' : `${visibility.checked ? 'Bico: ' : ''}${thinking ? 'pensando' : reading.title}${count ? `. ${count} ${count === 1 ? 'aviso' : 'avisos'}` : ''}`;
  const trigger = $('bico-trigger');
  trigger.setAttribute('aria-label', label);
  trigger.title = `${label} (${modKey}K)`;
  if (state !== shownState) {
    shownState = state;
    $('bico-avatar').innerHTML = mascotSVG({ state, size: 28, head: true });
    stage?.show(state);
  }
  $('day-bico-line').textContent = thinking ? 'Pensando…' : reading.message;
  $('bico-title').textContent = thinking ? 'Pensando…' : count ? reading.title : 'Perguntar';
  $('bico-badge').hidden = !count;
  $('bico-badge').textContent = count > 9 ? '9+' : String(count);
}

function renderPanel() {
  $('bico-panel-mascot').innerHTML = mascotSVG({ state: reading.state, size: 52 });
  $('bico-panel-title').textContent = reading.state === 'rest' && !visibility.checked ? 'Perguntar ao diário' : reading.title;
  $('bico-panel-message').textContent = reading.message;
  $('bico-signals').innerHTML = reading.signals.map((signal, index) => `
    <li><button type="button" data-signal="${index}">${icon(signal.action === 'updates' ? 'return' : 'history')}<span>${escapeHTML(signal.text)}</span></button></li>`).join('');
  $('bico-signals').hidden = !reading.signals.length;
  $('bico-quiet').hidden = reading.signals.length > 0;
}

function refresh() {
  reading = readBico();
  renderTrigger();
  if (!$('bico-panel').hidden) renderPanel();
}

function setOpen(open, focus = 'first') {
  $('bico-panel').hidden = !open;
  $('bico-trigger').setAttribute('aria-expanded', String(open));
  if (open) {
    renderPanel();
    // Em telas de toque, focar o campo abriria o teclado sem a pessoa pedir.
    const typing = focus === 'ask' || (!reading.signals.length && !matchMedia('(pointer: coarse)').matches);
    (typing ? $('bico-question') : $('bico-signals').querySelector('button') ?? $('bico-panel')).focus();
  }
}

/** Reação curta ao toque, sem trocar o humor. */
function poke() {
  const svg = $('bico-avatar').querySelector('svg');
  if (!svg || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  svg.classList.remove('is-poked');
  void svg.getBoundingClientRect();
  svg.classList.add('is-poked');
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
  review() {
    document.dispatchEvent(new Event('rastro:open-review'));
  },
};

/** Leva a pergunta ao chat do diário e a envia: o toque em Perguntar é a ação explícita. */
function ask(question) {
  $('go-intelligence').click();
  setNavigation(false);
  const field = $('diary-question');
  if (!question) {
    field.focus();
    return;
  }
  field.value = question;
  $('diary-chat-form').requestSubmit();
  field.focus();
}

$('bico-trigger').addEventListener('click', () => {
  const opening = $('bico-panel').hidden;
  if (opening) {
    poke();
    stage?.show(currentState());
  }
  setOpen(opening);
});
$('bico-ask').addEventListener('submit', (event) => {
  event.preventDefault();
  const question = $('bico-question').value.trim();
  $('bico-question').value = '';
  setOpen(false);
  ask(question);
});
document.querySelectorAll('#bico-panel kbd[data-mod]').forEach((key) => {
  if (modKey === '⌘') key.textContent = '⌘';
});
document.addEventListener('keydown', (event) => {
  if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
  // Em Notas, o mesmo atalho abre a busca das notas.
  if (document.querySelector('dialog[open]') || !$('notes-view').hidden) return;
  event.preventDefault();
  setOpen(true, 'ask');
});
$('bico-panel').addEventListener('click', (event) => {
  const button = event.target.closest('[data-signal]');
  if (!button) return;
  const signal = reading.signals[Number(button.dataset.signal)];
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
document.addEventListener('rastro:day', () => {
  stage = createStage($('day-bico'));
  stage.show(currentState());
  stage.setVisible(visibility.checked);
}, { once: true });
document.addEventListener('rastro:proposals', refresh);
document.addEventListener('rastro:review-due', ({ detail }) => {
  reviewDue = detail;
  refresh();
});
document.addEventListener('rastro:subject-returned', ({ detail }) => {
  returned = detail;
  refresh();
});
document.addEventListener('rastro:thinking', ({ detail }) => {
  thinking = Math.max(0, thinking + (detail ? 1 : -1));
  renderTrigger();
});
/** Reações passageiras disparadas pelos avisos do app (por exemplo, comemorar o fechamento). */
let lastCelebration = 0;
document.addEventListener('rastro:moment', ({ detail }) => {
  if (!['celebrate', 'ok', 'unsure'].includes(detail)) return;
  // Comemora pouco: no máximo uma vez a cada 20 segundos, para a festa continuar significando algo.
  if (detail === 'celebrate') {
    if (Date.now() - lastCelebration < 20_000) return;
    lastCelebration = Date.now();
  }
  clearTimeout(momentTimer);
  moment = detail;
  shownState = ''; // Refaz a reação mesmo quando o humor se repete.
  renderTrigger();
  momentTimer = setTimeout(() => {
    moment = null;
    renderTrigger();
  }, detail === 'celebrate' ? 3200 : 1800);
});

$('color-palette').addEventListener('change', () => stage?.paint());

function applyVisibility() {
  document.documentElement.dataset.bico = visibility.checked ? 'on' : 'off';
  stage?.setVisible(visibility.checked);
  renderTrigger();
}
applyVisibility();
visibility.addEventListener('change', () => {
  try {
    localStorage.setItem(visibilityKey, visibility.checked ? 'on' : 'off');
    $('bico-status').textContent = '';
  } catch {
    visibility.checked = !visibility.checked;
    $('bico-status').textContent = 'Não foi possível salvar a preferência. Tente novamente.';
  }
  applyVisibility();
});
