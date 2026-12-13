// Perfil da OpenAI na versão web: modelo e chave ficam no localStorage deste navegador.
import { loadProfile, models, requestOpenAI, saveProfile, type Profile } from './runtime';

const view = document.querySelector<HTMLElement>('#settings-view')!;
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

function showStatus(message: string, state = '') {
  status.textContent = message;
  status.dataset.state = state;
}

function render(profile: Profile) {
  model.value = profile.model;
  key.value = '';
  key.placeholder = profile.apiKey ? 'Cole uma nova chave para substituir' : 'sk-proj-…';
  keyStatus.textContent = profile.apiKey ? 'Chave salva neste navegador.' : 'Adicione uma chave para usar os recursos de IA.';
  remove.hidden = !profile.apiKey;
  save.disabled = true;
}

function draft(): Profile {
  return { model: model.value, apiKey: key.value.trim() || loadProfile().apiKey };
}

async function perform(message: string, action: () => Promise<void>) {
  fields.disabled = true;
  showStatus(message, 'busy');
  try {
    await action();
  } catch (error) {
    showStatus(error instanceof Error ? error.message : 'Não foi possível concluir a ação.', 'error');
  } finally {
    fields.disabled = false;
  }
}

function setEditing(editing: boolean) {
  form.hidden = !editing;
  access.hidden = editing;
  manage.setAttribute('aria-expanded', String(editing));
}

function closeEditor() {
  key.value = '';
  setEditing(false);
  showStatus('');
}

model.replaceChildren(...models.map((id) => new Option(id, id)));
document.querySelector('#openai-access-note')!.textContent = 'A chave fica salva apenas neste navegador.';
document.querySelector<HTMLElement>('#openai-settings')!.hidden = false;

manage.addEventListener('click', () => {
  render(loadProfile());
  setEditing(true);
  model.focus();
});
view.addEventListener('rastro:settings-close', closeEditor);
close.addEventListener('click', () => {
  closeEditor();
  manage.focus();
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (save.disabled || fields.disabled) return;
  saveProfile(draft());
  render(loadProfile());
  showStatus('Configurações salvas.');
});

test.addEventListener('click', () => {
  void perform('Testando conexão com a OpenAI…', async () => {
    const result = await requestOpenAI(draft(), {
      input: 'Retorne um objeto JSON com ok igual a true.',
      max_output_tokens: 512,
      text: { format: { type: 'json_schema', name: 'connection_test', strict: true, schema: {
        type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false,
      } } },
    });
    if (result.ok !== true) throw new Error('O modelo retornou uma resposta inesperada no teste.');
    showStatus('Conexão confirmada para o modelo selecionado.');
  });
});

remove.addEventListener('click', () => {
  saveProfile({ model: loadProfile().model, apiKey: null });
  render(loadProfile());
  showStatus('Chave removida deste navegador.');
});

function updateDraft() {
  save.disabled = model.value === loadProfile().model && !key.value.trim();
  showStatus('');
}

model.addEventListener('change', updateDraft);
key.addEventListener('input', updateDraft);
