/*
 * Aprendizado com o retorno: o Rastro guarda, só neste dispositivo, as sugestões de IA que o usuário
 * dispensou ou corrigiu. Os sinais são gravados sem confirmação por serem de baixo risco: não entram no
 * diário, não sincronizam e podem ser apagados em Configurações → Aprendizado da IA.
 *
 * Signal { on, mode: 'resolve' | 'remember', action: 'dismissed' | 'edited', key, suggested, final? }
 * `key` identifica a sugestão para não exibi-la de novo depois de dispensada.
 */
import { $ } from './app.js';
import { fold } from './subjects.js';

const STORAGE = 'rastro.sinais';
const LIMIT = 200;
/** Sinais recentes enviados à IA por pedido. */
const SENT = 10;

function read() {
  const raw = localStorage.getItem(STORAGE);
  return raw ? JSON.parse(raw) : [];
}

const clip = (text, size = 200) => text.length > size ? text.slice(0, size - 1) + '…' : text;

/** Identificador estável de uma sugestão: as partes que a definem, sem acentos nem caixa. */
export const signalKey = (mode, ...parts) => [mode, ...parts.map((part) => fold(String(part ?? '')))].join('|');

/** Grava um sinal. Um sinal com a mesma chave substitui o anterior. */
export function recordSignal(signal) {
  const signals = read().filter(({ key }) => key !== signal.key);
  signals.push({
    ...signal,
    suggested: clip(signal.suggested),
    ...(signal.final ? { final: clip(signal.final) } : {}),
  });
  localStorage.setItem(STORAGE, JSON.stringify(signals.slice(-LIMIT)));
}

/** Chaves das sugestões dispensadas em um modo. */
export function dismissedKeys(mode) {
  return new Set(read().filter((signal) => signal.mode === mode && signal.action === 'dismissed').map(({ key }) => key));
}

/** Retorno recente de um modo, no formato enviado à IA. Vazio quando não há sinais. */
export function withFeedback(mode) {
  const feedback = read().filter((signal) => signal.mode === mode).slice(-SENT)
    .map(({ action, suggested, final }) => (final ? { action, suggested, final } : { action, suggested }));
  return feedback.length ? { feedback } : {};
}

// Configurações → Aprendizado da IA

const summary = $('feedback-summary');
const clear = $('clear-feedback');

function renderSummary() {
  const signals = read();
  const dismissed = signals.filter(({ action }) => action === 'dismissed').length;
  const edited = signals.length - dismissed;
  summary.textContent = !signals.length ? 'Nenhuma sugestão dispensada ou corrigida ainda.'
    : `${dismissed} ${dismissed === 1 ? 'sugestão dispensada' : 'sugestões dispensadas'} e ${edited} ${edited === 1 ? 'corrigida' : 'corrigidas'}.`;
  clear.hidden = !signals.length;
  clear.textContent = 'Limpar aprendizado';
  delete clear.dataset.confirm;
}

clear.addEventListener('click', () => {
  if (!clear.dataset.confirm) {
    clear.dataset.confirm = 'true';
    clear.textContent = 'Confirmar limpeza';
    return;
  }
  localStorage.removeItem(STORAGE);
  renderSummary();
  $('feedback-status').textContent = 'Aprendizado apagado neste dispositivo.';
});

$('open-settings').addEventListener('click', () => {
  $('feedback-status').textContent = '';
  renderSummary();
});
