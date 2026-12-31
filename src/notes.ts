import { connectNotes, setNavigation, showWorkspace } from '../app.js';

let editor: Promise<typeof import('../notas/principal.js')> | undefined;

function loadEditor() {
  return editor ??= import('../notas/principal.js').then((mod) => {
    connectNotes({
      suggest: mod.suggestVaultNotes,
      find: mod.findVaultNote,
      openOrCreate: mod.openOrCreateVaultNote,
      openById: mod.openVaultNoteById,
      openConversation: mod.openConversation,
      search: mod.searchVaultNotes,
      catalog: mod.catalogVaultNotes,
      listNotes: mod.listVaultNotes,
      hasAppliedSuggestion: mod.hasAppliedNoteSuggestion,
      applySuggestion: mod.applyNoteSuggestion,
    });
    return mod;
  });
}

function openNotes() {
  setNavigation(false);
  showWorkspace('notes');
  void loadEditor();
}

export function enableNotes() {
  const button = document.querySelector<HTMLButtonElement>('#open-notes')!;
  button.hidden = false;
  button.onclick = openNotes;
}

export async function startNotes() {
  await loadEditor();
}

export async function mayCloseNotes() {
  return !editor || (await editor).mayClose(openNotes);
}

export async function flushNotes() {
  if (editor) await (await editor).flushNotes();
}

export async function refreshNotes() {
  if (editor) await (await editor).reload();
}
