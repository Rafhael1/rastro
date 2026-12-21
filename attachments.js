const maxBytes = 2 * 1024 * 1024;
const images = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp']);
const formatSize = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

export function validAttachments(files = []) {
  return Array.isArray(files) && files.every((file) =>
    typeof file?.name === 'string' && file.name.length > 0
    && typeof file.type === 'string' && typeof file.data === 'string'
    && file.data.length <= Math.ceil(maxBytes / 3) * 4
    && /^[A-Za-z0-9+/]*={0,2}$/.test(file.data) && file.data.length % 4 === 0
    && byteLength(file.data) <= maxBytes);
}

function byteLength(data) {
  return data.length / 4 * 3 - (data.endsWith('==') ? 2 : Number(data.endsWith('=')));
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve({
      name: file.name,
      type: file.type,
      data: reader.result.split(',', 2)[1],
    }));
    reader.addEventListener('error', () => reject(reader.error));
    reader.readAsDataURL(file);
  });
}

export function createAttachmentPreview(dialog) {
  const content = dialog.querySelector('.attachment-preview');
  const download = dialog.querySelector('[download]');
  const title = dialog.querySelector('h2');
  const summary = dialog.querySelector('.attachment-size');
  let urls = [];

  function urlFor(blob) {
    const url = URL.createObjectURL(blob);
    urls.push(url);
    return url;
  }

  dialog.addEventListener('close', () => {
    for (const url of urls) URL.revokeObjectURL(url);
    urls = [];
    download.removeAttribute('href');
    content.replaceChildren();
  });

  return (file) => {
    title.textContent = file.name;
    const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0));
    summary.textContent = bytes.length < 1024 ? `${bytes.length} B` : `${formatSize.format(bytes.length / 1024)} KB`;
    download.href = urlFor(new Blob([bytes], { type: 'application/octet-stream' }));
    download.download = file.name;

    let preview;
    if (images.has(file.type)) {
      preview = new Image();
      preview.alt = file.name;
      preview.addEventListener('error', () => {
        if (preview.parentNode === content) content.textContent = 'Não foi possível visualizar esta imagem.';
      });
      preview.src = urlFor(new Blob([bytes], { type: file.type }));
    } else if (file.type === 'application/pdf' && new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-') {
      preview = document.createElement('iframe');
      preview.title = `Prévia de ${file.name}`;
      preview.src = urlFor(new Blob([bytes], { type: 'application/pdf' }));
    } else if (file.type.startsWith('text/') || /\.(txt|md|csv|log|json)$/i.test(file.name)) {
      const limit = 64 * 1024;
      preview = document.createElement('pre');
      preview.textContent = new TextDecoder().decode(bytes.subarray(0, limit));
      if (bytes.length > limit) preview.append('\n\nPrévia limitada aos primeiros 64 KB.');
    } else {
      preview = document.createElement('p');
      preview.textContent = 'Use Baixar arquivo para abrir este formato.';
    }
    content.replaceChildren(preview);
    dialog.showModal();
  };
}

export function createAttachmentEditor(root, preview) {
  const picker = root.querySelector('[type=file]');
  const attach = root.querySelector('.attach-files');
  const status = root.querySelector('[role=status]');
  const list = root.querySelector('.attachment-list');
  let current;

  function render() {
    attach.disabled = current.pending;
    status.textContent = current.message;
    const rows = (current.record.attachments ?? []).map((file, index) => {
      const row = document.createElement('li');
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'attachment-name';
      open.textContent = file.name;
      open.setAttribute('aria-label', `Visualizar ${file.name}`);
      open.addEventListener('click', () => preview(file));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'icon-button';
      remove.setAttribute('aria-label', `Remover ${file.name}`);
      remove.title = 'Remover anexo';
      remove.innerHTML = '<svg aria-hidden="true"><use href="#close"/></svg>';
      remove.addEventListener('click', () => {
        const files = current.record.attachments.filter((_, position) => position !== index);
        if (files.length) current.record.attachments = files;
        else delete current.record.attachments;
        current.message = 'Anexo removido.';
        current.commit();
        render();
        (list.children[index]?.firstElementChild ?? list.lastElementChild?.firstElementChild ?? attach).focus();
      });
      row.append(open, remove);
      return row;
    });
    list.replaceChildren(...rows);
    list.hidden = !rows.length;
  }

  attach.addEventListener('click', () => picker.click());
  picker.addEventListener('change', async () => {
    const files = [...picker.files];
    picker.value = '';
    if (!files.length || current.pending) return;
    const session = current;
    if (files.some((file) => file.size > maxBytes)) {
      session.message = 'Selecione arquivos de até 2 MB cada.';
      render();
      return;
    }
    session.pending = true;
    attach.disabled = true;
    status.textContent = 'Lendo arquivos…';
    try {
      const added = await Promise.all(files.map(readFile));
      session.record.attachments = [...session.record.attachments ?? [], ...added];
      session.commit();
      session.message = added.length === 1 ? 'Anexo adicionado.' : 'Anexos adicionados.';
    } catch {
      session.message = 'Não foi possível anexar os arquivos. Tente novamente.';
    } finally {
      session.pending = false;
      if (session === current) render();
    }
  });

  const sessions = new WeakMap();
  return {
    show(record, commit) {
      if (!sessions.has(record)) sessions.set(record, { record, commit, pending: false, message: '' });
      const session = sessions.get(record);
      if (session === current) return;
      current = session;
      render();
    },
    get pending() { return current.pending; },
  };
}
