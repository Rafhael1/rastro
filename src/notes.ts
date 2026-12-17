import { setNavigation, showWorkspace } from '../app.js';

let editor: Promise<typeof import('../notas/principal.js')> | undefined;

function openNotes() {
  setNavigation(false);
  showWorkspace('notes');
  editor ??= import('../notas/principal.js');
}

export function enableNotes() {
  const button = document.querySelector<HTMLButtonElement>('#open-notes')!;
  button.hidden = false;
  button.onclick = openNotes;
}

export async function mayCloseNotes() {
  return !editor || (await editor).mayClose(openNotes);
}
