import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
import '@fontsource-variable/literata/opsz.css';
import '../../styles.css';

/**
 * O diário vive inteiro no localStorage e cada aba guarda uma cópia em memória, então só uma aba
 * por navegador abre o Rastro. A trava dura enquanto a aba estiver aberta.
 */
function holdTab(options: LockOptions) {
  return new Promise<boolean>((resolve) => {
    void navigator.locks.request('rastro.aba', options, (lock) => {
      resolve(!!lock);
      return lock ? new Promise<never>(() => {}) : undefined;
    });
  });
}

async function waitForTab() {
  if (await holdTab({ ifAvailable: true })) return;
  const notice = document.createElement('dialog');
  notice.setAttribute('aria-labelledby', 'tab-lock-title');
  notice.innerHTML = `<div class="dialog-heading"><h2 id="tab-lock-title">O Rastro já está aberto em outra aba</h2></div>
    <p class="dialog-description">Continue na outra aba. Se fechá-la, o diário abre aqui automaticamente.</p>`;
  notice.addEventListener('cancel', (event) => event.preventDefault());
  document.body.append(notice);
  notice.showModal();
  await holdTab({});
  notice.remove();
}

await waitForTab();

const [{ startDiary }, , , { startSync }] = await Promise.all([
  import('../../app.js'),
  import('../../people.js'),
  import('../../mascot.js'),
  import('../sync'),
  import('./settings'),
]);

document.querySelector('#privacy-note span')!.textContent = 'Dados neste navegador. As ações de IA enviam trechos à OpenAI.';
document.querySelector('#import-file')!.firstChild!.textContent = 'Importar diário (JSON)';

const notesModule = await import('../notes');
notesModule.enableNotes();

void startDiary().then(() => {
  void notesModule.startNotes();
  return startSync();
});

if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js');
