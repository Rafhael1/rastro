import '@fontsource-variable/dm-sans/wght.css';
import '@fontsource-variable/geist/wght.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '../styles.css';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { runIntelligence } from './desktop';

type RecordResult = {
  note: string; task: string; person: string; date: string; dateEvidence: string; kind: string; question: string;
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const window = getCurrentWindow();
const captureForm = $<HTMLFormElement>('capture-form');
const reviewForm = $<HTMLFormElement>('capture-review');
const input = $<HTMLTextAreaElement>('capture-input');
const status = $<HTMLElement>('capture-status');
const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'long' });
let reference = '';
let job: AbortController | undefined;

document.documentElement.dataset.palette = localStorage.getItem('rastro.paleta') ?? 'terracota';

function dateKey(date: Date) {
  return [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function calendarFrom(start: Date) {
  return Array.from({ length: 8 }, (_, offset) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset);
    return { date: dateKey(date), day: weekday.format(date) };
  });
}

function showStatus(message: string, state = '') {
  status.textContent = message;
  status.dataset.state = state;
}

function reset() {
  job?.abort();
  job = undefined;
  captureForm.reset();
  reviewForm.hidden = true;
  captureForm.hidden = false;
  $<HTMLButtonElement>('capture-prepare').disabled = false;
  input.readOnly = false;
  showStatus('');
}

async function hide() {
  reset();
  await window.hide();
}

function syncFields() {
  const note = $<HTMLInputElement>('capture-accept-note').checked;
  const task = $<HTMLInputElement>('capture-accept-task').checked;
  $<HTMLTextAreaElement>('capture-note').disabled = !note;
  for (const id of ['capture-task', 'capture-person', 'capture-date', 'capture-reminder']) {
    $<HTMLInputElement>(id).disabled = !task;
  }
  $<HTMLInputElement>('capture-task').required = task;
  $<HTMLInputElement>('capture-date').required = task;
  $<HTMLButtonElement>('capture-save').disabled = !note && !task;
}

function review(result: RecordResult, text: string) {
  const note = result.note.trim();
  const task = result.task.trim();
  const dateEvidence = result.dateEvidence.trim();
  $<HTMLElement>('capture-note-fields').hidden = !note;
  $<HTMLInputElement>('capture-accept-note').checked = Boolean(note);
  $<HTMLElement>('capture-note-label').textContent = 'Anotação de ' + reference.split('-').reverse().slice(0, 2).join('/');
  $<HTMLTextAreaElement>('capture-note').value = note.slice(0, 1600);
  $<HTMLElement>('capture-task-fields').hidden = !task;
  $<HTMLInputElement>('capture-accept-task').checked = Boolean(task);
  $<HTMLInputElement>('capture-task').value = task.slice(0, 100);
  $<HTMLInputElement>('capture-person').value = result.person.trim().slice(0, 60);
  $<HTMLInputElement>('capture-date').value = dateEvidence && text.includes(dateEvidence) ? result.date : reference;
  $<HTMLInputElement>('capture-reminder').checked = result.kind === 'reminder';
  syncFields();
  captureForm.hidden = true;
  reviewForm.hidden = false;
  showStatus('');
  (note ? $<HTMLTextAreaElement>('capture-note') : $<HTMLInputElement>('capture-task')).focus();
}

captureForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || job) return;
  const today = new Date();
  reference = dateKey(today);
  const controller = new AbortController();
  job = controller;
  input.readOnly = true;
  $<HTMLButtonElement>('capture-prepare').disabled = true;
  showStatus('Preparando o registro…', 'busy');
  try {
    const result = await runIntelligence('record', { text, reference, calendar: calendarFrom(today) }, controller.signal) as RecordResult;
    const question = result.question.trim();
    if (question || (!result.note.trim() && !result.task.trim())) {
      showStatus(question || 'Conte o que aconteceu ou o que você quer acompanhar.');
      return;
    }
    review(result, text);
  } catch (error) {
    if (!controller.signal.aborted) showStatus((error as Error).message, 'error');
  } finally {
    if (job === controller) {
      job = undefined;
      input.readOnly = false;
      $<HTMLButtonElement>('capture-prepare').disabled = false;
    }
  }
});

input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    captureForm.requestSubmit();
  }
});

reviewForm.addEventListener('change', syncFields);
reviewForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const note = $<HTMLTextAreaElement>('capture-note');
  const withTask = $<HTMLInputElement>('capture-accept-task').checked && !$<HTMLElement>('capture-task-fields').hidden;
  const payload = {
    reference,
    note: note.disabled || $<HTMLElement>('capture-note-fields').hidden ? '' : note.value.trim(),
    create: withTask ? {
      title: $<HTMLInputElement>('capture-task').value,
      person: $<HTMLInputElement>('capture-person').value,
      date: $<HTMLInputElement>('capture-date').value,
      reminder: $<HTMLInputElement>('capture-reminder').checked,
    } : null,
  };
  if (!payload.note && !payload.create) {
    showStatus('Escolha a anotação ou a tarefa para salvar.', 'error');
    return;
  }
  $<HTMLButtonElement>('capture-save').disabled = true;
  showStatus('Salvando…', 'busy');
  void emitTo('main', 'rastro:capture', payload);
});

void listen<string>('rastro:capture-result', ({ payload: error }) => {
  if (error) {
    $<HTMLButtonElement>('capture-save').disabled = false;
    showStatus(error, 'error');
    return;
  }
  void hide();
});

$<HTMLButtonElement>('capture-back').addEventListener('click', () => {
  reviewForm.hidden = true;
  captureForm.hidden = false;
  showStatus('');
  input.focus();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') void hide();
});
void window.onCloseRequested((event) => {
  event.preventDefault();
  void hide();
});
void window.onFocusChanged(({ payload: focused }) => {
  if (!focused) return;
  document.documentElement.dataset.palette = localStorage.getItem('rastro.paleta') ?? 'terracota';
  if (!captureForm.hidden) input.focus();
});
