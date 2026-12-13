import { $, classificationKey, days, escapeHTML, icon, navigate, today } from './app.js';
import { dayOverview } from './briefing.js';
import { mascotSVG } from './mascot-art.js';

/*
 * Bico no topo do app: mostra o humor calculado a partir do diário e abre "O que o Bico notou".
 * Tudo é local; nenhuma leitura envia dados à IA.
 */

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** Leitura do Bico a partir das retomadas, bloqueios, cobranças e decisões. Função pura sobre o diário carregado. */
export function readBico(hour = new Date().getHours()) {
  const { scheduled, overdue, carried, waiting, blocked, revisit } = dayOverview();
  const signals = [];
  if (overdue) {
    signals.push({ tone: 'alert', action: 'review', text: overdue === 1 ? 'Uma retomada passou da data combinada.' : `${overdue} retomadas passaram da data combinada.` });
  }
  for (const { key, age, task } of blocked.filter(({ age }) => age >= 5).slice(0, 2)) {
    signals.push({ tone: 'alert', action: 'task', date: key, id: task.id, text: `“${task.title}” está bloqueada há ${age} dias.` });
  }
  if (scheduled) signals.push({ tone: 'found', action: 'review', text: `${plural(scheduled, 'retomada marcada', 'retomadas marcadas')} para hoje.` });
  for (const { task } of waiting.slice(0, 3)) {
    signals.push({ tone: 'found', action: 'person', person: task.person, text: `Cobrar ${task.person}: ${task.title}` });
  }
  if (revisit.length) {
    signals.push({ tone: 'found', action: 'decisions', text: revisit.length === 1 ? 'Uma decisão pede revisão.' : `${revisit.length} decisões pedem revisão.` });
  }
  if (carried) signals.push({ tone: 'found', action: 'review', text: `${plural(carried, 'tarefa em aberto', 'tarefas em aberto')} de dias anteriores.` });

  const day = days[today];
  const hasRecords = Boolean(day?.notes.trim() || day?.tasks.length);
  if (hasRecords && !day.closing && hour >= 17) {
    signals.push({ tone: 'found', action: 'closing', text: 'O dia já rendeu. Que tal fechar e escolher o que guardar?' });
  }

  const alerts = signals.filter(({ tone }) => tone === 'alert').length;
  if (alerts) {
    return { signals, state: 'alert', title: overdue ? 'Tem retomada atrasada' : 'Um bloqueio está parado',
      message: 'Vale olhar primeiro o que está esperando há mais tempo.' };
  }
  if (signals.length) {
    return { signals, state: 'found', title: signals.length === 1 ? 'Achei uma coisa para retomar' : `Achei ${signals.length} coisas para retomar`,
      message: 'Separei o que pede atenção hoje.' };
  }
  if (day?.closing) return { signals, state: 'ok', title: 'Dia fechado', message: 'Amanhã eu mostro o que retomar.' };
  if (hour >= 22 || hour < 6) return { signals, state: 'sleep', title: 'Fora do expediente', message: 'Descanse. O rastro fica guardado aqui.' };
  return { signals, state: 'rest', title: 'Tudo em dia', message: 'Nada pedindo atenção agora. Escreva o que acontecer.' };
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
  const label = `Bico: ${thinking ? 'pensando' : reading.title}${count ? `. ${count} ${count === 1 ? 'aviso' : 'avisos'}` : ''}`;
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
    <li class="tone-${signal.tone}"><button type="button" data-signal="${index}">${icon(signal.tone === 'alert' ? 'clock' : 'return')}<span>${escapeHTML(signal.text)}</span></button></li>`).join('')
    || '<li class="bico-quiet">Nada pedindo atenção agora.</li>';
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

function openReview() {
  navigate(today);
  $('review-panel').open = true;
  $('assistant-heading').focus();
}

const actions = {
  review: openReview,
  closing() {
    navigate(today);
    $('open-closing').click();
  },
  task({ date, id }) {
    navigate(date);
    $('task-list').querySelector(`[data-id="${CSS.escape(id)}"] .task-edit`)?.focus();
  },
  person({ person }) {
    $('go-people').click();
    const filter = $('person-filter');
    filter.value = classificationKey(person);
    filter.dispatchEvent(new Event('change'));
    filter.focus();
  },
  decisions() {
    $('go-people').click();
    $('decisions-heading').focus();
  },
  chat() {
    navigate(today);
    $('work-assistant').open = true;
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
document.addEventListener('rastro:change', refresh);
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
