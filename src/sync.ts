import { disableNotesSync, enableNotesSync, syncNotes } from './notes-sync';
import { syncSubjects } from './subjects-sync';
import { getSyncStatus, leaveSync, onWindowFocus, synchronize, type SyncStatus } from './desktop';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const panel = $('sync-settings');
const off = $('sync-off');
const on = $('sync-on');
const unavailable = $('sync-unavailable');
const keyField = $<HTMLTextAreaElement>('sync-key');
const keyInput = $<HTMLInputElement>('sync-key-input');
const summary = $('sync-summary');
const status = $('sync-status');
const removeCloud = $<HTMLButtonElement>('delete-cloud-data');
const rotate = $<HTMLButtonElement>('rotate-sync-key');
const notes = $<HTMLInputElement>('sync-notes');
const buttons = [...panel.querySelectorAll<HTMLButtonElement>('button'), keyInput, notes];
/** Waits after a save so typing produces one sync, not one per pause. */
const afterSaveDelay = 30_000;

let current: SyncStatus | undefined;
let busy = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function showStatus(message: string, state = '') {
  status.textContent = message;
  status.dataset.state = state;
}

function describe({ syncedAt, pending }: SyncStatus) {
  const when = syncedAt
    ? `Última sincronização: ${new Date(syncedAt * 1000).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.`
    : 'Ainda não sincronizado.';
  return pending ? `${when} ${pending} ${pending === 1 ? 'registro aguarda' : 'registros aguardam'} envio.` : when;
}

function render(next: SyncStatus) {
  current = next;
  panel.hidden = false;
  unavailable.hidden = next.available;
  off.hidden = !next.available || !!next.key;
  on.hidden = !next.available || !next.key;
  keyField.value = next.key ?? '';
  summary.textContent = next.key ? describe(next) : '';
  delete removeCloud.dataset.confirm;
  removeCloud.textContent = 'Apagar dados da nuvem';
  delete rotate.dataset.confirm;
  rotate.textContent = 'Trocar chave';
}

async function perform(message: string, action: () => Promise<SyncStatus>, done = '') {
  if (busy) return;
  busy = true;
  buttons.forEach((button) => (button.disabled = true));
  showStatus(message, 'busy');
  try {
    const next = await action();
    render(next);
    if (!next.key) disableNotesSync();
    if (next.key) await syncSubjects(next.key);
    const conflicts = next.key && await syncNotes(next.key);
    showStatus(conflicts ? 'Notas sincronizadas. As edições simultâneas foram preservadas em notas com “conflito” no nome.' : done);
  } catch (error) {
    render(await getSyncStatus());
    showStatus(error instanceof Error ? error.message : 'Não foi possível concluir a ação.', 'error');
  } finally {
    busy = false;
    buttons.forEach((button) => (button.disabled = false));
  }
}

/** Automatic syncs report errors only in Settings, where the user can retry. */
function syncInBackground() {
  clearTimeout(timer);
  if (!current?.available || !current.key || busy) return;
  void perform('Sincronizando…', () => synchronize());
}

$('enable-sync').addEventListener('click', () => {
  void perform('Ativando e enviando o diário cifrado…', () => synchronize('enable_sync'),
    'Sincronização ativada. Copie a chave para conectar outro computador.');
});

$('join-sync-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const key = keyInput.value.trim();
  void perform('Conectando e recebendo o diário…', () => synchronize('join_sync', { key }), 'Computador conectado.').then(() => {
    if (current?.key) keyInput.value = '';
  });
});

notes.addEventListener('change', () => {
  if (!notes.checked) {
    disableNotesSync();
    showStatus('Sincronização de Notas desativada neste dispositivo.');
    return;
  }
  void perform('Sincronizando notas…', async () => {
    try {
      await enableNotesSync();
    } catch (error) {
      disableNotesSync();
      throw error;
    }
    return synchronize();
  }, 'Notas sincronizadas.');
});

$('sync-now').addEventListener('click', () => {
  void perform('Sincronizando…', () => synchronize(), 'Sincronização concluída.');
});

$('copy-sync-key').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(keyField.value);
    showStatus('Chave copiada.');
  } catch {
    keyField.select();
    showStatus('Não foi possível copiar. Selecione a chave e copie manualmente.', 'error');
  }
});

$('disconnect-sync').addEventListener('click', () => {
  void perform('Desconectando…', () => leaveSync('disconnect_sync'),
    'Computador desconectado. O diário continua neste dispositivo e na nuvem.');
});

rotate.addEventListener('click', () => {
  if (rotate.dataset.confirm !== 'true') {
    rotate.dataset.confirm = 'true';
    rotate.textContent = 'Confirmar troca de chave';
    showStatus('A chave atual deixará de funcionar. Os outros computadores precisarão da nova chave.', 'error');
    return;
  }
  void perform('Trocando a chave e reenviando o diário…', () => synchronize('rotate_sync_key'),
    'Chave trocada. Informe a nova chave nos computadores que devem continuar sincronizando.');
});

removeCloud.addEventListener('click', () => {
  if (removeCloud.dataset.confirm !== 'true') {
    removeCloud.dataset.confirm = 'true';
    removeCloud.textContent = 'Confirmar: apagar da nuvem';
    showStatus('Os outros computadores deixarão de sincronizar. O diário local não é apagado.', 'error');
    return;
  }
  void perform('Apagando dados da nuvem…', () => leaveSync('delete_cloud_data'), 'Dados da nuvem apagados.');
});

export async function startSync() {
  try {
    render(await getSyncStatus());
  } catch (error) {
    panel.hidden = false;
    showStatus(typeof error === 'string' ? error : 'Não foi possível ler a sincronização.', 'error');
    return;
  }
  syncInBackground();
  document.addEventListener('rastro:saved', () => {
    if (!current?.key || busy) return;
    clearTimeout(timer);
    timer = setTimeout(syncInBackground, afterSaveDelay);
  });
  await onWindowFocus(syncInBackground);
}
