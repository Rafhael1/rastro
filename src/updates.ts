import { mayCloseNotes } from './notes';
import { getVersion } from '@tauri-apps/api/app';
import { relaunch } from '@tauri-apps/plugin-process';
import { check } from '@tauri-apps/plugin-updater';
import { flushDiary } from '../app.js';

export async function startUpdates() {
  const button = document.querySelector<HTMLButtonElement>('#check-update')!;
  const status = document.querySelector<HTMLElement>('#update-status')!;
  const dialog = document.querySelector<HTMLDialogElement>('#update-dialog')!;
  const progress = document.querySelector<HTMLElement>('#update-progress')!;
  const later = document.querySelector<HTMLButtonElement>('#later-update')!;
  const install = document.querySelector<HTMLButtonElement>('#install-update')!;

  const version = await getVersion();
  const sidebarVersion = document.querySelector<HTMLElement>('#sidebar-version')!;
  sidebarVersion.textContent = `v${version}`;
  sidebarVersion.hidden = false;
  document.querySelector('#installed-version')!.textContent = `Rastro ${version}`;
  document.querySelector<HTMLElement>('#updates')!.hidden = false;
  later.onclick = () => dialog.close();
  dialog.oncancel = (event) => {
    if (install.disabled) event.preventDefault();
  };

  button.onclick = async () => {
    button.disabled = true;
    status.textContent = 'Verificando atualizações…';
    let failure = 'Não foi possível verificar atualizações. Confira a conexão e tente novamente.';
    let update;
    try {
      update = await check({ timeout: 15000 });
      if (!update) {
        status.textContent = 'Você já usa a versão mais recente.';
        return;
      }
      status.textContent = `Versão ${update.version} disponível.`;
      dialog.querySelector('#update-title')!.textContent = `Atualizar para a versão ${update.version}?`;
      progress.textContent = 'O Rastro vai baixar a atualização, salvar o diário e reiniciar. Finalize a captura rápida antes de continuar.';
      dialog.showModal();
      const confirmed = await new Promise<boolean>((resolve) => {
        dialog.onclose = () => resolve(false);
        install.onclick = () => resolve(true);
      });
      if (!confirmed) return;

      later.disabled = install.disabled = true;
      failure = 'Falha ao baixar ou validar a atualização. Verifique a conexão e tente novamente.';
      progress.textContent = 'Baixando atualização…';
      let total = 0;
      let received = 0;
      await update.download((message) => {
        if (message.event === 'Started') total = message.data.contentLength ?? 0;
        if (message.event === 'Progress' && total) {
          received += message.data.chunkLength;
          progress.textContent = `Baixando atualização… ${Math.floor(received * 100 / total)}%`;
        }
      }, { timeout: 300000 });
      failure = 'Atualização interrompida. Salve o diário e tente novamente.';
      if (!await mayCloseNotes()) return;
      await flushDiary();
      progress.textContent = 'Instalando atualização…';
      failure = 'Não foi possível instalar. Confira as permissões do sistema e tente novamente.';
      await update.install();
      failure = 'Atualização instalada. Feche e abra o Rastro para concluir.';
      await relaunch();
    } catch {
      status.textContent = failure;
    } finally {
      dialog.close();
      later.disabled = install.disabled = button.disabled = false;
      await update?.close();
    }
  };
}
