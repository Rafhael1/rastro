/*
 * Aprendizado com o retorno: o Rastro guarda, só neste dispositivo, as sugestões de IA que o usuário
 * dispensou ou corrigiu. Os sinais são gravados sem confirmação por serem de baixo risco: não entram no
 * diário, não sincronizam e podem ser apagados em Configurações → Aprendizado da IA.
 *
 * Signal { on, mode: 'resolve' | 'remember' | 'consolidate', action: 'dismissed' | 'edited' | 'accepted', key, suggested,
 *   final?, sources?: [{ date, quote }], tasks? }
 * `key` identifica a sugestão para não exibi-la de novo depois de dispensada. `sources` são os trechos do diário
 * citados no sinal: quando um deles some do diário, o sinal deixa de ir à IA. `accepted` só marca as tarefas
 * (`tasks`, títulos normalizados) de um bloqueio recorrente já tratado, e não vai à IA.
 */
import { $, days } from './app.js';
import { excerptsOf } from './semantic.js';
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

/** Se o trecho ainda está no diário daquela data. */
const present = ({ date, quote }) => Boolean(days[date]) && excerptsOf({ [date]: days[date] }).some(({ text }) => fold(text).includes(fold(quote)));

/** Títulos normalizados das tarefas de bloqueios recorrentes já tratados na revisão da memória. */
export function handledTasks() {
  return new Set(read().filter(({ mode, action }) => mode === 'consolidate' && action === 'accepted').flatMap(({ tasks }) => tasks ?? []));
}

/** Retorno recente de um modo, no formato enviado à IA. Sinais com trechos apagados do diário não vão. Vazio quando não há sinais. */
export function withFeedback(mode) {
  const feedback = read().filter((signal) => signal.mode === mode && signal.action !== 'accepted' && (signal.sources ?? []).every(present)).slice(-SENT)
    .map(({ action, suggested, final }) => (final ? { action, suggested, final } : { action, suggested }));
  return feedback.length ? { feedback } : {};
}

// Configurações → Aprendizado da IA

const summary = $('feedback-summary');
const clear = $('clear-feedback');

function renderSummary() {
  const signals = read();
  const dismissed = signals.filter(({ action }) => action === 'dismissed').length;
  const edited = signals.filter(({ action }) => action === 'edited').length;
  summary.textContent = !dismissed && !edited ? 'Nenhuma sugestão dispensada ou corrigida ainda.'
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
