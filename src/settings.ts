import { invoke } from '@tauri-apps/api/core';
import { keepsInMenuBar, setKeepsInMenuBar } from './desktop';

type Profile = { model: string; models: string[]; hasKey: boolean };

const view = document.querySelector<HTMLElement>('#settings-view')!;
const panel = document.querySelector<HTMLElement>('#openai-settings')!;
const access = document.querySelector<HTMLElement>('#openai-access')!;
const manage = document.querySelector<HTMLButtonElement>('#manage-openai')!;
const form = document.querySelector<HTMLFormElement>('#settings-form')!;
const fields = document.querySelector<HTMLFieldSetElement>('#settings-fields')!;
const model = document.querySelector<HTMLSelectElement>('#openai-model')!;
const key = document.querySelector<HTMLInputElement>('#openai-key')!;
const close = document.querySelector<HTMLButtonElement>('#close-openai')!;
const remove = document.querySelector<HTMLButtonElement>('#remove-openai-key')!;
const test = document.querySelector<HTMLButtonElement>('#test-openai')!;
const save = document.querySelector<HTMLButtonElement>('#save-openai')!;
const status = document.querySelector<HTMLElement>('#settings-status')!;
const keyStatus = document.querySelector<HTMLElement>('#openai-key-status')!;
let savedModel = '';
let opening = false;

function showStatus(message: string, state = '') {
  status.textContent = message;
  status.dataset.state = state;
}

function render(profile: Profile) {
  savedModel = profile.model;
  model.replaceChildren(...profile.models.map((id) => new Option(id, id)));
  model.value = profile.model;
  key.value = '';
  key.placeholder = profile.hasKey ? 'Cole uma nova chave para substituir' : 'sk-proj-…';
  keyStatus.textContent = profile.hasKey ? 'Chave salva no dispositivo.' : 'Adicione uma chave para usar os recursos de IA.';
  remove.hidden = !profile.hasKey;
  save.disabled = true;
}

function draft() {
  return { model: model.value, apiKey: key.value.trim() || null };
}

async function perform(message: string, action: () => Promise<void>) {
  manage.disabled = true;
  fields.disabled = true;
  showStatus(message, 'busy');
  try {
    await action();
  } catch (error) {
    showStatus(typeof error === 'string' ? error : 'Não foi possível concluir a ação.', 'error');
  } finally {
    manage.disabled = false;
    fields.disabled = false;
  }
}

function setEditing(editing: boolean) {
  form.hidden = !editing;
  access.hidden = editing;
  manage.setAttribute('aria-expanded', String(editing));
}

function closeEditor() {
  opening = false;
  key.value = '';
  setEditing(false);
  showStatus('');
}

panel.hidden = false;
manage.addEventListener('click', async () => {
  opening = true;
  await perform('Carregando perfil da OpenAI…', async () => {
    const profile = await invoke<Profile>('get_openai_profile');
    if (opening) {
      render(profile);
      setEditing(true);
    }
    showStatus('');
  });
  opening = false;
  if (!form.hidden) model.focus();
});

view.addEventListener('rastro:settings-close', closeEditor);
close.addEventListener('click', () => {
  closeEditor();
  manage.focus();
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (save.disabled || fields.disabled) return;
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
    showStatus('Chave removida do perfil da OpenAI.');
  });
});

function updateDraft() {
  save.disabled = model.value === savedModel && !key.value.trim();
  showStatus('');
}

model.addEventListener('change', updateDraft);
key.addEventListener('input', updateDraft);

const menuBar = document.querySelector<HTMLInputElement>('#keep-in-menu-bar')!;
const shortcutStatus = document.querySelector<HTMLElement>('#capture-shortcut-status')!;
document.querySelector<HTMLElement>('#menu-bar-settings')!.hidden = false;
menuBar.checked = keepsInMenuBar();
menuBar.addEventListener('change', () => setKeepsInMenuBar(menuBar.checked));
void invoke<boolean>('capture_shortcut_available').then((available) => {
  if (available) return;
  shortcutStatus.dataset.state = 'error';
  shortcutStatus.textContent = 'O atalho ⌘⇧Espaço está em uso por outro aplicativo. Use Captura rápida no ícone da barra de menus.';
});

const palettePicker = document.querySelector<HTMLSelectElement>('#color-palette')!;
const paletteStatus = document.querySelector<HTMLElement>('#palette-status')!;
function showPaletteIcon() {
  invoke('set_app_icon', { palette: palettePicker.value }).catch((error) => {
    paletteStatus.textContent = String(error);
  });
}
showPaletteIcon();
palettePicker.addEventListener('change', showPaletteIcon);
