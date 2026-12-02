import { invoke } from '@tauri-apps/api/core';

type Profile = { model: string; models: string[]; hasKey: boolean };

const trigger = document.querySelector<HTMLButtonElement>('#open-settings')!;
const dialog = document.querySelector<HTMLDialogElement>('#settings-dialog')!;
const form = document.querySelector<HTMLFormElement>('#settings-form')!;
const fields = document.querySelector<HTMLFieldSetElement>('#settings-fields')!;
const model = document.querySelector<HTMLSelectElement>('#openai-model')!;
const key = document.querySelector<HTMLInputElement>('#openai-key')!;
const close = document.querySelector<HTMLButtonElement>('#close-settings')!;
const remove = document.querySelector<HTMLButtonElement>('#remove-openai-key')!;
const test = document.querySelector<HTMLButtonElement>('#test-openai')!;
const status = document.querySelector<HTMLElement>('#settings-status')!;
const keyStatus = document.querySelector<HTMLElement>('#openai-key-status')!;
let busy = false;
let loaded = false;

function showStatus(message: string, state = '') {
  status.textContent = message;
  status.dataset.state = state;
}

function render(profile: Profile) {
  model.replaceChildren(...profile.models.map((id) => new Option(id, id)));
  model.value = profile.model;
  key.value = '';
  key.placeholder = profile.hasKey ? 'Cole uma nova chave para substituir' : 'sk-proj-…';
  keyStatus.textContent = profile.hasKey ? 'Chave salva no dispositivo.' : 'Adicione uma chave para usar os recursos de IA.';
  remove.hidden = !profile.hasKey;
}

function draft() {
  return { model: model.value, apiKey: key.value.trim() || null };
}

async function perform(message: string, action: () => Promise<void>) {
  busy = true;
  fields.disabled = true;
  close.disabled = true;
  showStatus(message, 'busy');
  try {
    await action();
  } catch (error) {
    showStatus(typeof error === 'string' ? error : 'Não foi possível concluir a ação.', 'error');
  } finally {
    busy = false;
    fields.disabled = !loaded;
    close.disabled = false;
  }
}

form.hidden = false;
trigger.addEventListener('click', () => {
  loaded = false;
  void perform('Carregando perfil da OpenAI…', async () => {
    render(await invoke<Profile>('get_openai_profile'));
    loaded = true;
    showStatus('');
  });
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void perform('Salvando…', async () => {
    render(await invoke<Profile>('save_openai_profile', draft()));
    showStatus('Configurações salvas.');
  });
});

test.addEventListener('click', () => {
  void perform('Testando conexão com a OpenAI…', async () => {
    await invoke('test_openai_connection', draft());
    showStatus('Conexão confirmada para o modelo selecionado.');
  });
});

remove.addEventListener('click', () => {
  void perform('Removendo chave…', async () => {
    render(await invoke<Profile>('remove_openai_key'));
    showStatus('Chave removida deste dispositivo.');
  });
});

form.addEventListener('input', () => showStatus(''));
dialog.addEventListener('cancel', (event) => {
  if (busy) event.preventDefault();
});
dialog.addEventListener('close', () => {
  key.value = '';
});
