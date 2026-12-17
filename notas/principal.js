import { isTauri } from '@tauri-apps/api/core';
import { localDate } from './acervo.js';
import { openVault } from './acervo-aberto.js';
import { createMap, dayLabel } from './mapa.js';
import { escapeHTML, highlightSource, openTasks, plainText, renderMarkdown, toggleTask } from './markdown.js';
import { buildIndex, fold, folderOf, isDay, layout, nameOf, resolver } from './vetores.js';

import markup from './painel.html?raw';
import css from './estilo.css?inline';

const host = document.getElementById('notes-view');
const root = host.attachShadow({ mode: 'open' });
root.innerHTML = `<style>${css}</style>${markup}`;
const $ = (selector) => root.querySelector(selector);
const storage = await (isTauri() ? import('./pasta.js') : import('./exemplo.js'));
const COLLAPSED = 'rastro.notas.recolhidas';
const app = $('#app');
const tree = $('#tree');
const panel = $('#note-panel');
const narrow = () => host.clientWidth <= 760;
const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' });
const longDate = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });

const vault = openVault(storage, {
  onStatus: showStatus,
  onFailure(message) { reopen(); refresh(); toast(message); },
  onConflict: keepBoth,
});
const collapsed = new Set(JSON.parse(localStorage.getItem(COLLAPSED) ?? 'null') ?? (storage.isSample ? ['Decisões', 'Estudos', 'Pesquisa', 'Pessoas'] : []));
let index = buildIndex([]);
let openId = null;
let showingTasks = false;
let writing = false;

const find = (id) => vault.notes.find((note) => note.id === id);
const titleOf = (note) => {
  if (!isDay(note)) return nameOf(note.path);
  const name = nameOf(note.path);
  return `${weekday.format(new Date(name + 'T12:00')).replace('.', '')}, ${dayLabel(name)}`;
};
const inside = (folder, path) => path.startsWith(folder + '/');

/* Persistência e índice */

function showStatus(state, message = '') {
  app.classList.toggle('is-unsaved', state === 'error');
  $('#save-status').textContent = { saving: 'Salvando…', saved: 'Salvo', error: 'Não salvo' }[state];
  $('#save-status').title = message;
  $('#retry-save').hidden = state !== 'error';
  if (state === 'error') toast(message);
}

/** A mesma nota mudou aqui e fora do Rastro: a da pasta fica no lugar e a daqui vira uma cópia. */
function keepBoth(mine) {
  const open = mine.find((note) => note.id === openId);
  for (const { path, text, created } of mine) {
    const copy = { id: crypto.randomUUID(), path: uniquePath(path.replace(/\.md$/i, '') + ' (cópia do Rastro)'), text, created };
    vault.notes.push(copy);
    if (open?.path === path) openId = copy.id;
  }
  void vault.persist();
  // Quem está digitando continua na cópia, no mesmo ponto.
  const caret = root.activeElement?.matches('.source textarea') ? root.activeElement?.selectionStart : null;
  refresh();
  if (open && caret !== null) {
    const field = panel.querySelector('.source textarea');
    field?.focus();
    field?.setSelectionRange(caret, caret);
  }
  toast(mine.length === 1 ? `“${nameOf(mine[0].path)}” também mudou fora do Rastro. Sua versão foi salva em uma cópia.` : `${mine.length} notas também mudaram fora do Rastro. Suas versões foram salvas em cópias.`);
}

const saveCollapsed = () => localStorage.setItem(COLLAPSED, JSON.stringify([...collapsed]));

let typing;
let indexTime = 0;
/** Recalcula ligações, semelhanças e posições depois de qualquer mudança no acervo. */
function reindex() {
  clearTimeout(typing);
  const began = performance.now();
  index = buildIndex(vault.notes);
  map.setData(vault.notes, index, layout(vault.notes, index, map.positions));
  refreshTimeline();
  indexTime = performance.now() - began;
  $('#task-count').textContent = vault.notes.reduce((sum, note) => sum + openTasks(note.text).length, 0) || '';
}

/**
 * Aplica e grava uma mudança que pode ser desfeita pelo aviso. `operations` repete no disco as mudanças de lugar.
 * Desfazer só reverte o que esta mudança tocou: o que foi escrito depois dela permanece.
 */
function change(message, apply, operations = []) {
  const before = new Map(vault.notes.map((note) => [note, { path: note.path, text: note.text }]));
  const beforeFolders = new Set(vault.folders);
  const wasOpen = openId;
  void vault.persist();
  apply();
  const after = new Map(vault.notes.map((note) => [note, { path: note.path, text: note.text }]));
  void vault.persist(operations);
  refresh();
  toast(message, () => {
    const back = operations.map((operation) => ({
      move: { kind: 'move', from: operation.to, to: operation.from },
      trash: { kind: 'restore', path: operation.path, undoes: operation },
    })[operation.kind]).filter(Boolean).reverse();
    for (const [note, old] of before) {
      const current = after.get(note);
      if (!current) { vault.notes.push(note); continue; }
      if (current.path !== old.path && note.path === current.path) note.path = old.path;
      if (current.text !== old.text && note.text === current.text) note.text = old.text;
    }
    for (const [note, made] of after) {
      if (before.has(note) || note.text !== made.text || !vault.notes.includes(note)) continue;
      vault.notes = vault.notes.filter((other) => other !== note);
      back.push({ kind: 'trash', path: note.path });
    }
    vault.folders = beforeFolders;
    if (!find(openId)) openId = wasOpen;
    void vault.persist(back);
    refresh();
  });
}

function refresh() {
  reindex();
  renderTree();
  renderNote();
  map.select(showingTasks ? null : openId);
}

let toastTimer;
function toast(message, undo) {
  const box = $('#toast');
  box.hidden = false;
  box.querySelector('span').textContent = message;
  const button = box.querySelector('button');
  button.hidden = !undo;
  button.onclick = () => { box.hidden = true; undo(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 7000);
}

/* Arquivos e pastas */

function uniquePath(path, except) {
  const taken = new Set(vault.notes.filter((note) => note.id !== except).map((note) => fold(note.path)));
  const base = path.replace(/\.md$/i, '');
  let candidate = base + '.md';
  for (let n = 2; taken.has(fold(candidate)); n += 1) candidate = `${base} ${n}.md`;
  return candidate;
}

/** Caracteres que quebram nomes de arquivo ou a sintaxe `[[nota]]`. */
const cleanName = (name) => name.replace(/[\\/:*?"<>|#^[\]\n]/g, ' ').replace(/\s+/g, ' ').replace(/^\.+/, '').trim();
const join = (folder, name) => folder ? `${folder}/${name}` : name;

/** Muda caminhos e reescreve as ligações que apontavam para as notas movidas. */
function relocate(paths) {
  const resolve = resolver(vault.notes);
  for (const note of vault.notes) {
    note.text = note.text.replace(/\[\[([^\]|#\n]+)((?:#[^\]|\n]*)?(?:\|[^\]\n]+)?)\]\]/g, (whole, target, rest) => {
      const found = resolve(target.trim());
      const path = found && paths.get(found.id);
      if (!path) return whole;
      return `[[${target.includes('/') ? path.replace(/\.md$/, '') : nameOf(path)}${rest}]]`;
    });
  }
  for (const note of vault.notes) if (paths.has(note.id)) note.path = paths.get(note.id);
}

function createNote(path, text = '', { title = false } = {}) {
  const note = { id: crypto.randomUUID(), path: uniquePath(path), text, created: localDate() };
  vault.notes.push(note);
  expandTo(folderOf(note.path));
  writing = true;
  void vault.persist();
  reindex();
  openNote(note.id, { keepMode: true });
  const field = title ? panel.querySelector('textarea.title') : panel.querySelector('.source textarea');
  field?.focus();
  if (title) field?.select();
  return note;
}

function expandTo(folder) {
  for (let path = folder; path; path = folderOf(path)) collapsed.delete(path);
}

function moveItem(item, destination) {
  if (item.folder !== undefined) {
    const name = item.folder.slice(item.folder.lastIndexOf('/') + 1);
    const target = join(destination, name);
    if (target === item.folder || destination === item.folder || inside(item.folder, destination)) return;
    if (allFolders().some((folder) => fold(folder) === fold(target))) {
      toast(`Já existe uma pasta “${name}” nesse lugar. Renomeie uma delas antes de mover.`);
      return;
    }
    change(`Pasta “${name}” movida.`, () => renameFolder(item.folder, target), [{ kind: 'move', from: item.folder, to: target }]);
  } else {
    const note = find(item.note);
    if (folderOf(note.path) === destination) return;
    const path = uniquePath(join(destination, nameOf(note.path)), note.id);
    change(`“${titleOf(note)}” movida para ${destination || 'a raiz do acervo'}.`, () => {
      const from = folderOf(note.path);
      if (from) vault.folders.add(from);
      relocate(new Map([[note.id, path]]));
    }, [{ kind: 'move', from: note.path, to: path }]);
  }
  expandTo(destination);
  renderTree();
}

function renameFolder(from, to) {
  const swap = (path) => to + path.slice(from.length);
  relocate(new Map(vault.notes.filter((note) => inside(from, note.path)).map((note) => [note.id, swap(note.path)])));
  vault.folders = new Set([...vault.folders].map((folder) => folder === from || inside(from, folder) ? swap(folder) : folder));
  vault.folders.add(to);
  for (const folder of [...collapsed]) if (folder === from || inside(from, folder)) { collapsed.delete(folder); collapsed.add(swap(folder)); }
}

function renameNote(note, value) {
  const name = cleanName(value);
  if (!name || name === nameOf(note.path)) return false;
  const path = uniquePath(join(folderOf(note.path), name), note.id);
  change(`Renomeada para “${name}”. As ligações foram atualizadas.`, () => relocate(new Map([[note.id, path]])), [{ kind: 'move', from: note.path, to: path }]);
  return true;
}

function removeItem(item) {
  if (item.folder !== undefined) {
    const count = vault.notes.filter((note) => inside(item.folder, note.path)).length;
    change(count ? `Pasta excluída com ${count} ${count === 1 ? 'nota' : 'notas'}.` : 'Pasta excluída.', () => {
      vault.notes = vault.notes.filter((note) => !inside(item.folder, note.path));
      vault.folders = new Set([...vault.folders].filter((folder) => folder !== item.folder && !inside(item.folder, folder)));
      if (!find(openId)) openId = null;
    }, [{ kind: 'trash', path: item.folder }]);
  } else {
    const note = find(item.note);
    change(`“${titleOf(note)}” excluída.`, () => {
      if (folderOf(note.path)) vault.folders.add(folderOf(note.path));
      vault.notes = vault.notes.filter((other) => other !== note);
      if (openId === note.id) openId = null;
    }, [{ kind: 'trash', path: note.path }]);
  }
}

function download(note) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([note.text], { type: 'text/markdown' }));
  link.download = nameOf(note.path) + '.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function importFiles(list, folder = '') {
  const files = [...list].filter((file) => /\.(md|markdown)$/i.test(file.name) && !/(^|\/)\./.test(file.webkitRelativePath));
  if (!files.length) {
    toast('Nenhum arquivo .md encontrado. Escolha arquivos Markdown ou uma pasta que os contenha.');
    return;
  }
  const read = await Promise.all(files.map(async (file) => ({ text: await file.text(), path: join(folder, file.webkitRelativePath || file.name), date: localDate(new Date(file.lastModified)) })));
  change(`${read.length} ${read.length === 1 ? 'nota importada' : 'notas importadas'}.`, () => {
    for (const { text, path, date } of read) {
      const unique = uniquePath(path.replace(/\.markdown$/i, ''));
      vault.notes.push({ id: crypto.randomUUID(), path: unique, text, created: isDay({ path: unique }) ? nameOf(unique) : date });
    }
  });
  map.fit();
}

/* Árvore */

function allFolders() {
  const all = new Set();
  for (const start of [...vault.folders, ...vault.notes.map((note) => folderOf(note.path))]) for (let path = start; path; path = folderOf(path)) all.add(path);
  return [...all].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

function renderTree(focusKey = root.activeElement?.closest('#tree [role=treeitem]')?.dataset.key) {
  const known = allFolders();
  const branch = (folder, depth) => {
    const children = known.filter((path) => folderOf(path) === folder).map((path) => {
      const open = !collapsed.has(path);
      const name = path.slice(path.lastIndexOf('/') + 1);
      return `<li role="treeitem" tabindex="-1" aria-expanded="${open}" aria-label="${escapeHTML(name)}" data-key="${escapeHTML('f:' + path)}">
        <div class="row is-folder" style="--depth:${depth}" draggable="true"><svg class="chevron"><use href="#i-chevron"/></svg><span class="name">${escapeHTML(name)}</span>${more(name)}</div>
        ${open ? `<ul role="group">${branch(path, depth + 1)}</ul>` : ''}</li>`;
    });
    const own = vault.notes.filter((note) => folderOf(note.path) === folder)
      .sort((a, b) => isDay(a) && isDay(b) ? b.path.localeCompare(a.path) : nameOf(a.path).localeCompare(nameOf(b.path), 'pt-BR', { numeric: true }));
    return children.join('') + own.map((note) => `<li role="treeitem" tabindex="-1" aria-selected="${note.id === openId && !showingTasks}" aria-label="${escapeHTML(titleOf(note))}" data-key="n:${note.id}">
      <div class="row is-note" style="--depth:${depth}" draggable="true" title="${escapeHTML(note.path)}"><span class="name">${escapeHTML(titleOf(note))}</span>${more(titleOf(note))}</div></li>`).join('');
  };
  const more = (name) => `<button type="button" class="row-more" tabindex="-1" aria-label="Opções de ${escapeHTML(name)}"><svg><use href="#i-more"/></svg></button>`;
  const scroll = tree.scrollTop;
  tree.innerHTML = branch('', 0) || '<li class="empty">O acervo está vazio. Crie uma nota ou importe uma pasta de arquivos .md.</li>';
  tree.scrollTop = scroll;
  const items = [...tree.querySelectorAll('[role=treeitem]')];
  const target = items.find((item) => item.dataset.key === focusKey);
  (target ?? items.find((item) => item.ariaSelected === 'true') ?? items[0])?.setAttribute('tabindex', '0');
  target?.focus();
}

const itemOf = (element) => {
  const key = element?.closest('[role=treeitem]')?.dataset.key;
  return key && (key.startsWith('f:') ? { folder: key.slice(2) } : { note: key.slice(2) });
};

function toggleFolder(folder, key) {
  if (!collapsed.delete(folder)) collapsed.add(folder);
  saveCollapsed();
  renderTree(key);
}

tree.addEventListener('click', (event) => {
  const item = itemOf(event.target);
  if (!item || event.target.closest('input')) return;
  const more = event.target.closest('.row-more');
  if (more) itemMenu(item, more);
  else if (item.folder !== undefined) toggleFolder(item.folder, 'f:' + item.folder);
  else { openNote(item.note); closeTree(); }
});

tree.addEventListener('contextmenu', (event) => {
  const item = itemOf(event.target);
  if (!item) return;
  event.preventDefault();
  itemMenu(item, event.target.closest('.row').querySelector('.row-more'));
});

tree.addEventListener('keydown', (event) => {
  if (event.target.closest('input')) return;
  const current = event.target.closest('[role=treeitem]');
  if (!current || event.metaKey || event.ctrlKey || event.target.closest('.row-more')) return;
  const items = [...tree.querySelectorAll('[role=treeitem]')];
  const at = items.indexOf(current);
  const item = itemOf(current);
  const focus = (next) => { if (!next) return; current.tabIndex = -1; next.tabIndex = 0; next.focus(); };
  const open = current.getAttribute('aria-expanded');
  if (event.key === 'ArrowDown') focus(items[at + 1]);
  else if (event.key === 'ArrowUp') focus(items[at - 1]);
  else if (event.key === 'Home') focus(items[0]);
  else if (event.key === 'End') focus(items.at(-1));
  else if (event.key === 'ArrowRight') { if (open === 'false') toggleFolder(item.folder, current.dataset.key); else if (open) focus(current.querySelector('[role=treeitem]')); }
  else if (event.key === 'ArrowLeft') { if (open === 'true') toggleFolder(item.folder, current.dataset.key); else focus(current.parentElement.closest('[role=treeitem]')); }
  else if (event.key === 'Enter' || event.key === ' ') { if (item.folder !== undefined) toggleFolder(item.folder, current.dataset.key); else openNote(item.note); }
  else if (event.key === 'F2') startRename(item);
  else if (event.key === 'Delete' || event.key === 'Backspace') removeItem(item);
  else if (event.key === 'ContextMenu') itemMenu(item, current.querySelector('.row-more'));
  else return;
  event.preventDefault();
});

// Passar pela árvore acende no mapa a nota ou a pasta inteira.
const markItem = (event) => {
  const item = itemOf(event.target);
  map.mark(!item ? null : item.folder !== undefined ? new Set(vault.notes.filter((note) => inside(item.folder, note.path)).map((note) => note.id)) : new Set([item.note, ...vault.notes.filter((note) => index.linked(note.id, item.note)).map((note) => note.id)]));
};
tree.addEventListener('mouseover', markItem);
tree.addEventListener('mouseleave', () => map.mark(null));

let dragged = null;
const dropRow = (event) => {
  const item = itemOf(event.target);
  const folder = !item ? '' : item.folder ?? folderOf(find(item.note).path);
  return { folder, row: [...tree.querySelectorAll('.is-folder')].find((row) => itemOf(row).folder === folder) };
};
const clearDrop = () => tree.querySelector('.is-drop')?.classList.remove('is-drop');
tree.addEventListener('dragstart', (event) => { dragged = itemOf(event.target); event.dataTransfer.setData('text/plain', event.target.textContent.trim()); event.dataTransfer.effectAllowed = 'move'; });
tree.addEventListener('dragover', (event) => { event.preventDefault(); clearDrop(); dropRow(event).row?.classList.add('is-drop'); });
tree.addEventListener('dragleave', clearDrop);
tree.addEventListener('dragend', () => { dragged = null; clearDrop(); });
tree.addEventListener('drop', (event) => {
  event.preventDefault();
  const { folder } = dropRow(event);
  clearDrop();
  if (event.dataTransfer.files.length) importFiles(event.dataTransfer.files, folder);
  else if (dragged) moveItem(dragged, folder);
  dragged = null;
});

function startRename(item) {
  const key = item.folder !== undefined ? 'f:' + item.folder : 'n:' + item.note;
  const row = [...tree.querySelectorAll('[role=treeitem]')].find((element) => element.dataset.key === key)?.querySelector('.row');
  if (!row) return;
  const path = item.folder ?? find(item.note).path;
  const old = item.folder !== undefined ? path.slice(path.lastIndexOf('/') + 1) : nameOf(path);
  const input = document.createElement('input');
  input.value = old;
  input.setAttribute('aria-label', 'Novo nome');
  row.draggable = false;
  row.querySelector('.name').replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (apply) => {
    if (done) return;
    done = true;
    const name = cleanName(input.value);
    if (!apply || !name || name === old) { renderTree(key); return; }
    if (item.note) { renameNote(find(item.note), name); renderTree(key); return; }
    const target = join(folderOf(path), name);
    if (allFolders().some((folder) => folder !== path && fold(folder) === fold(target))) {
      renderTree(key);
      toast(`Já existe uma pasta “${name}” nesse lugar. Escolha outro nome.`);
      return;
    }
    change(`Pasta renomeada para “${name}”.`, () => renameFolder(path, target), [{ kind: 'move', from: path, to: target }]);
    renderTree('f:' + target);
  };
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Enter') finish(true);
    if (event.key === 'Escape') finish(false);
  });
}

function showMenu(anchor, entries) {
  const menu = $('#menu');
  menu.replaceChildren(...entries.map(([label, action]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.textContent = label;
    button.onclick = () => { menu.hidePopover(); action(); };
    return button;
  }));
  menu.showPopover();
  const box = anchor.getBoundingClientRect();
  menu.style.left = Math.min(box.left, innerWidth - menu.offsetWidth - 8) + 'px';
  menu.style.top = Math.min(box.bottom + 4, innerHeight - menu.offsetHeight - 8) + 'px';
  menu.firstElementChild.focus();
}
$('#menu').addEventListener('keydown', (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const buttons = [...event.currentTarget.children];
  buttons.at((buttons.indexOf(root.activeElement) + step) % buttons.length).focus();
});

function itemMenu(item, anchor) {
  const isFolder = item.folder !== undefined;
  showMenu(anchor, [
    ...(isFolder ? [['Nova nota aqui', () => createNote(join(item.folder, 'Sem título'), '', { title: true })], ['Nova pasta aqui', () => createFolder(item.folder)]] : []),
    ['Renomear', () => startRename(item)],
    ['Mover para…', () => askMove(item)],
    ...(isFolder || !storage.isSample ? [] : [['Baixar .md', () => download(find(item.note))]]),
    [isFolder ? 'Excluir pasta' : 'Excluir nota', () => removeItem(item)],
  ]);
}

function askMove(item) {
  const dialog = $('#move');
  const options = allFolders().filter((folder) => item.folder === undefined || (folder !== item.folder && !inside(item.folder, folder)));
  $('#move-title').textContent = `Mover “${item.folder !== undefined ? item.folder.slice(item.folder.lastIndexOf('/') + 1) : titleOf(find(item.note))}”`;
  $('#move-folder').innerHTML = ['', ...options].map((folder) => `<option value="${escapeHTML(folder)}">${escapeHTML(folder || 'Raiz do acervo')}</option>`).join('');
  $('#move-folder').value = folderOf(item.folder ?? find(item.note).path);
  dialog.returnValue = '';
  dialog.onclose = () => { if (dialog.returnValue === 'move') moveItem(item, $('#move-folder').value); };
  dialog.showModal();
}

function createFolder(parent = '') {
  const known = new Set(allFolders().map(fold));
  let path = join(parent, 'Nova pasta');
  for (let n = 2; known.has(fold(path)); n += 1) path = join(parent, `Nova pasta ${n}`);
  vault.folders.add(path);
  expandTo(parent);
  void vault.persist([{ kind: 'folder', path }]);
  renderTree();
  startRename({ folder: path });
}

/* Nota */

function openNote(id, { keepMode = false } = {}) {
  if (!find(id)) return;
  if (!keepMode) writing = !find(id).text.trim();
  openId = id;
  showingTasks = false;
  expandTo(folderOf(find(id).path));
  if (narrow() || app.dataset.view === 'map') setView(narrow() ? 'note' : 'split');
  renderTree();
  tree.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  renderNote();
  panel.scrollTop = 0;
  map.select(id);
  map.reveal(id);
}

const excerpt = (line) => plainText(line).replace(/\s+/g, ' ').trim();

function connections(note) {
  const entry = (other, detail, action) => `<li><button type="button" class="go" data-open="${other.id}"><b>${escapeHTML(titleOf(other))}</b><span>${detail}</span></button>${action ?? ''}</li>`;
  const cited = [...index.backlinks.get(note.id)].map(find).sort((a, b) => b.created.localeCompare(a.created));
  const citing = cited.map((other) => {
    const line = other.text.split('\n').find((text) => [...text.matchAll(/\[\[([^\]|#]+)/g)].some((match) => index.resolve(match[1].trim())?.id === note.id)) ?? '';
    return entry(other, escapeHTML(excerpt(line)));
  });
  const similar = index.similar.get(note.id).filter(({ id }) => !index.linked(note.id, id)).slice(0, 4)
    .map(({ id, words }) => entry(find(id), 'Em comum: ' + escapeHTML(words.join(', ')), `<button type="button" class="plain" data-link="${id}" aria-label="Ligar a ${escapeHTML(titleOf(find(id)))}">Ligar</button>`));
  const loose = isDay(note) ? [] : vault.notes.filter((other) => other !== note && !index.links.get(other.id).has(note.id) && mention(other.text, nameOf(note.path)))
    .map((other) => entry(other, escapeHTML(excerpt(other.text.split('\n').find((line) => mention(line, nameOf(note.path))) ?? '')), `<button type="button" class="plain" data-mention="${other.id}" aria-label="Transformar em ligação a menção em ${escapeHTML(titleOf(other))}">Ligar</button>`));
  return `<section class="connections" aria-label="Conexões">
    <h2>Citam esta nota</h2>${citing.length ? `<ul>${citing.join('')}</ul>` : `<p>Nenhuma nota cita esta ainda. Escreva [[${escapeHTML(nameOf(note.path))}]] em outra nota para ligá-las.</p>`}
    ${loose.length ? `<h2>Mencionam sem ligar</h2><ul>${loose.join('')}</ul>` : ''}
    ${similar.length ? `<h2>Falam de algo parecido</h2><ul>${similar.join('')}</ul>` : ''}
  </section>`;
}

/** Posição da primeira menção ao nome fora de ligações e de código. */
function mention(text, name) {
  if (name.length < 4) return null;
  const masked = text.replace(/\[\[[^\]\n]*\]\]|```[\s\S]*?(?:```|$)|`[^`\n]*`/g, (part) => ' '.repeat(part.length));
  return masked.match(new RegExp(`(?<![\\p{L}\\d])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'iu'));
}

function renderNote() {
  if (showingTasks) { renderTasks(); return; }
  const note = find(openId);
  if (!note) {
    panel.innerHTML = '<div class="note"><h1 class="title">Nenhuma nota aberta</h1><div class="prose"><p>Escolha uma nota no mapa ou na árvore, ou crie uma em Nova nota.</p></div></div>';
    return;
  }
  localStorage.setItem(OPEN, note.path);
  const folder = folderOf(note.path);
  panel.innerHTML = `<article class="note">
    <div class="note-top"><span class="where">${escapeHTML(folder.replaceAll('/', ' / ') || 'Raiz do acervo')}</span>
      <div class="segmented" role="group" aria-label="Modo da nota"><button type="button" data-mode="read" aria-pressed="${!writing}">Ler</button><button type="button" data-mode="write" aria-pressed="${writing}" title="Alternar com ${shortcut('E')}">Escrever</button></div></div>
    ${isDay(note) ? `<h1 class="title">${longDate.format(new Date(nameOf(note.path) + 'T12:00')).replace(/^./, (char) => char.toUpperCase())}</h1>` : `<h1 class="sr-title"><textarea class="title" rows="1" aria-label="Nome da nota" spellcheck="false">${escapeHTML(nameOf(note.path))}</textarea></h1>`}
    ${writing ? '<div class="source"><pre aria-hidden="true"></pre><textarea aria-label="Texto da nota em Markdown" spellcheck="true"></textarea></div>'
    : `<div class="prose">${renderMarkdown(note.text, index.resolve) || '<p class="empty">Esta nota está vazia. Mude para Escrever para começar.</p>'}</div>`}
    <div id="connections">${connections(note)}</div></article>`;
  if (writing) startEditor(note);
  const title = panel.querySelector('textarea.title');
  title?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); title.blur(); panel.querySelector('.source textarea')?.focus(); }
    if (event.key === 'Escape') { title.value = nameOf(note.path); title.blur(); }
  });
  title?.addEventListener('change', () => { if (!renameNote(note, title.value)) title.value = nameOf(note.path); });
}

function setWriting(value) {
  if (!find(openId) || showingTasks || writing === value) return;
  writing = value;
  renderNote();
  if (writing) panel.querySelector('.source textarea').focus();
}

let saving;
function startEditor(note) {
  const field = panel.querySelector('.source textarea');
  const mirror = panel.querySelector('.source pre');
  const paint = () => { mirror.innerHTML = highlightSource(field.value); };
  field.value = note.text;
  paint();
  field.addEventListener('input', () => {
    note.text = field.value;
    paint();
    suggestLinks(field, mirror);
    clearTimeout(typing);
    showStatus('saving');
    // Em acervos grandes o mapa espera uma pausa maior, proporcional ao custo de recalcular.
    clearTimeout(saving);
    saving = setTimeout(() => void vault.persist(), 500);
    typing = setTimeout(() => {
      reindex();
      if (openId === note.id && !showingTasks) panel.querySelector('#connections').innerHTML = connections(note);
    }, Math.max(500, indexTime * 8));
  });
  field.addEventListener('keydown', (event) => {
    if (suggestKey(event)) return;
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || field.selectionStart !== field.selectionEnd) return;
    const start = field.value.lastIndexOf('\n', field.selectionStart - 1) + 1;
    const line = field.value.slice(start, field.selectionStart);
    const match = line.match(/^(\s*)([-*+]|(\d+)\.)(\s\[[ xX]\])?\s+(.*)$/);
    if (!match) return;
    event.preventDefault();
    if (!match[5].trim()) { field.setSelectionRange(start, field.selectionStart); insert(field, ''); return; }
    insert(field, `\n${match[1]}${match[3] ? Number(match[3]) + 1 + '.' : match[2]}${match[4] ? ' [ ]' : ''} `);
  });
  field.addEventListener('blur', () => setTimeout(() => { $('#suggest').hidden = true; }, 150));
}

/** `execCommand` mantém o desfazer nativo do campo, que `value =` apagaria. */
function insert(field, text) {
  field.focus();
  document.execCommand(text ? 'insertText' : 'delete', false, text);
}

let suggestion = null;
function suggestLinks(field, mirror) {
  const list = $('#suggest');
  const before = field.value.slice(0, field.selectionStart);
  const match = before.match(/\[\[([^\]\n[]*)$/);
  const options = match && vault.notes.filter((note) => note.id !== openId && fold(titleOf(note)).includes(fold(match[1]))).slice(0, 7);
  list.hidden = !options?.length;
  if (list.hidden) return;
  suggestion = { field, options, at: 0, typed: match[1].length };
  list.innerHTML = options.map((note, i) => `<li role="option" aria-selected="${!i}" data-at="${i}">${escapeHTML(titleOf(note))}</li>`).join('');
  // O espelho tem o mesmo texto e a mesma métrica do campo, então serve para localizar o cursor.
  const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
  let left = field.selectionStart;
  let text = walker.nextNode();
  while (text && left > text.length) { left -= text.length; text = walker.nextNode(); }
  const range = document.createRange();
  range.setStart(text, left);
  const box = range.getBoundingClientRect();
  list.style.left = Math.min(box.left, innerWidth - list.offsetWidth - 8) + 'px';
  list.style.top = (box.bottom + list.offsetHeight + 8 > innerHeight ? box.top - list.offsetHeight - 4 : box.bottom + 4) + 'px';
}

function suggestKey(event) {
  const list = $('#suggest');
  if (list.hidden) return false;
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step) {
    suggestion.at = (suggestion.at + step + suggestion.options.length) % suggestion.options.length;
    [...list.children].forEach((item, i) => item.setAttribute('aria-selected', i === suggestion.at));
  } else if (event.key === 'Enter' || event.key === 'Tab') acceptSuggestion();
  else if (event.key === 'Escape') list.hidden = true;
  else return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

function acceptSuggestion() {
  const { field, options, at, typed } = suggestion;
  const end = field.selectionStart;
  const closed = field.value.startsWith(']]', end) ? 2 : 0;
  field.setSelectionRange(end - typed, end + closed);
  insert(field, linkName(options[at]) + ']]');
  $('#suggest').hidden = true;
}
$('#suggest').addEventListener('pointerdown', (event) => {
  event.preventDefault();
  const item = event.target.closest('li');
  if (item) { suggestion.at = Number(item.dataset.at); acceptSuggestion(); }
});

/** Nome curto quando ele basta, caminho quando há outra nota com o mesmo nome. */
const linkName = (note) => index.resolve(nameOf(note.path)) === note ? nameOf(note.path) : note.path.replace(/\.md$/i, '');

function linkNotes(from, to) {
  const source = find(from);
  const target = find(to);
  if (index.links.get(from).has(to)) { toast(`“${titleOf(source)}” já cita “${titleOf(target)}”.`); return; }
  change(`“${titleOf(source)}” agora cita “${titleOf(target)}”.`, () => {
    const text = source.text.trimEnd();
    const last = text.slice(text.lastIndexOf('\n') + 1);
    source.text = /^Ver também \[\[/.test(last) ? `${text}, [[${linkName(target)}]]` : `${text}\n\nVer também [[${linkName(target)}]]`;
  });
}

function renderTasks() {
  const groups = vault.notes.map((note) => ({ note, tasks: openTasks(note.text) })).filter(({ tasks }) => tasks.length).sort((a, b) => b.note.created.localeCompare(a.note.created));
  panel.innerHTML = `<div class="note task-groups"><h1 class="title">Pendências</h1>${groups.length ? groups.map(({ note, tasks }) => `<section><h2><button type="button" data-open="${note.id}">${escapeHTML(titleOf(note))}</button></h2><ul>${tasks.map((task) => `<li><label><input type="checkbox" data-note="${note.id}" data-line="${task.line}"><span>${escapeHTML(excerpt(task.text))}</span></label></li>`).join('')}</ul></section>`).join('')
    : '<p>Nada pendente. Escreva “- [ ]” em qualquer nota para criar uma tarefa.</p>'}</div>`;
}

panel.addEventListener('click', (event) => {
  const target = event.target.closest('button, a');
  if (!target) return;
  const { open, link, mention: from, mode, target: wiki, tag } = target.dataset;
  if (!storage.isSample && target.matches('a[target=_blank]')) {
    // A janela do app não navega para fora.
    event.preventDefault();
    void navigator.clipboard.writeText(target.href).then(() => toast('Endereço copiado. Cole no navegador para abrir.'));
    return;
  }
  if (open) openNote(open);
  else if (link) linkNotes(openId, link);
  else if (from) {
    const note = find(openId);
    const other = find(from);
    change(`“${titleOf(other)}” agora cita “${titleOf(note)}”.`, () => {
      const match = mention(other.text, nameOf(note.path));
      const label = match[0] === nameOf(note.path) && linkName(note) === match[0] ? '' : '|' + match[0];
      other.text = `${other.text.slice(0, match.index)}[[${linkName(note)}${label}]]${other.text.slice(match.index + match[0].length)}`;
    });
  } else if (mode) setWriting(mode === 'write');
  else if (tag) openSearch('#' + tag);
  else if (wiki !== undefined) {
    event.preventDefault();
    const found = index.resolve(wiki);
    if (found) openNote(found.id);
    else createNote(wiki.includes('/') ? wiki : join(folderOf(find(openId).path), cleanName(wiki)));
  }
});

panel.addEventListener('change', (event) => {
  const { line, note } = event.target.dataset;
  if (line === undefined) return;
  const owner = find(note ?? openId);
  const edit = () => { owner.text = toggleTask(owner.text, Number(line)); };
  if (note) change('Tarefa concluída.', edit);
  else { edit(); void vault.persist(); reindex(); }
});

panel.addEventListener('mouseover', (event) => {
  const entry = event.target.closest('[data-open], .wikilink');
  if (!entry || showingTasks) { map.mark(null); return; }
  const id = entry.dataset.open ?? index.resolve(entry.dataset.target)?.id;
  map.mark(id && openId ? new Set([id, openId]) : null);
});
panel.addEventListener('mouseleave', () => map.mark(null));

/* Busca */

let results = [];
let chosen = 0;
function openSearch(query = '') {
  $('#query').value = query;
  $('#search').showModal();
  search();
}

function search() {
  const query = $('#query').value.trim();
  const tag = query.startsWith('#') ? fold(query.slice(1)) : null;
  const words = fold(query).split(/\s+/).filter(Boolean);
  const scored = vault.notes.map((note) => {
    if (tag) return { note, score: [...note.text.matchAll(/(?:^|\s)#([\p{L}\d_/-]+)/gu)].some((match) => fold(match[1]).startsWith(tag)) ? 1 : 0, text: '' };
    const name = fold(titleOf(note) + ' ' + nameOf(note.path));
    const body = fold(note.text);
    if (!words.every((word) => name.includes(word) || body.includes(word))) return { score: 0 };
    return { note, score: 1 + words.filter((word) => name.includes(word)).length * 3 };
  }).filter(({ score }) => score).sort((a, b) => b.score - a.score || b.note.created.localeCompare(a.note.created)).slice(0, 12);
  results = scored.map(({ note }) => ({ note }));
  const name = cleanName(query);
  if (name && !tag && !vault.notes.some((note) => fold(nameOf(note.path)) === fold(name))) results.push({ create: name });
  chosen = 0;
  $('#results').innerHTML = results.map(({ note, create }, i) => `<li role="option" id="result-${i}" data-at="${i}">${create ? `<b>Criar nota “${escapeHTML(create)}”</b>` : `<b>${escapeHTML(titleOf(note))}</b><span>${snippet(note, words)}</span>`}</li>`).join('') || '<li>Nenhuma nota com essa etiqueta.</li>';
  map.mark(query && scored.length ? new Set(scored.map(({ note }) => note.id)) : null);
  choose(0);
}

function snippet(note, words) {
  const text = plainText(note.text).replace(/\s+/g, ' ').trim();
  // NFC em letra única mantém o mesmo tamanho ao retirar acentos, então a posição vale no original.
  const flat = fold(text);
  const found = words.map((word) => ({ at: flat.indexOf(word), size: word.length })).find(({ at }) => at >= 0);
  if (!found || flat.length !== text.length) return escapeHTML(text.slice(0, 110));
  const from = Math.max(0, found.at - 34);
  return `${from ? '…' : ''}${escapeHTML(text.slice(from, found.at))}<mark>${escapeHTML(text.slice(found.at, found.at + found.size))}</mark>${escapeHTML(text.slice(found.at + found.size, found.at + 90))}`;
}

function choose(at) {
  if (!results.length) return;
  chosen = (at + results.length) % results.length;
  [...$('#results').children].forEach((item, i) => item.setAttribute('aria-selected', i === chosen));
  $('#results').children[chosen].scrollIntoView({ block: 'nearest' });
  $('#query').setAttribute('aria-activedescendant', 'result-' + chosen);
}

function accept() {
  const result = results[chosen];
  if (!result) return;
  $('#search').close();
  if (result.create) createNote(join(find(openId) && !isDay(find(openId)) ? folderOf(find(openId).path) : '', result.create));
  else openNote(result.note.id);
}
$('#query').addEventListener('input', search);
$('#query').addEventListener('keydown', (event) => {
  if (event.key === 'ArrowDown') choose(chosen + 1);
  else if (event.key === 'ArrowUp') choose(chosen - 1);
  else if (event.key === 'Enter' && !event.isComposing) accept();
  else return;
  event.preventDefault();
});
$('#results').addEventListener('click', (event) => { const item = event.target.closest('[data-at]'); if (item) { chosen = Number(item.dataset.at); accept(); } });
$('#search').addEventListener('close', () => map.mark(null));
$('#search').addEventListener('click', (event) => { if (event.target === event.currentTarget) event.currentTarget.close(); });

/* Linha do tempo */

let dates = [];
let playing = null;
function refreshTimeline() {
  const range = $('#until');
  const atEnd = !dates.length || Number(range.value) === dates.length - 1;
  const current = dates[range.value];
  dates = [...new Set(vault.notes.map((note) => note.created))].sort();
  range.max = Math.max(0, dates.length - 1);
  range.disabled = $('#play').disabled = dates.length < 2;
  range.value = atEnd ? dates.length - 1 : dates.findLastIndex((date) => date <= current);
  showUntil();
}
function showUntil() {
  const date = dates[$('#until').value];
  $('#until-label').textContent = date ? `até ${dayLabel(date)}` : '';
  $('#until').setAttribute('aria-valuetext', date ? dayLabel(date) : '');
  map.setUntil(Number($('#until').value) >= dates.length - 1 ? '9999' : date);
}
function stop() {
  clearInterval(playing);
  playing = null;
  $('#play use').setAttribute('href', '#i-play');
  $('#play span').textContent = 'Refazer percurso';
}
$('#until').addEventListener('input', () => { if (playing) stop(); showUntil(); });
$('#play').addEventListener('click', () => {
  if (playing) { stop(); return; }
  $('#play use').setAttribute('href', '#i-stop');
  $('#play span').textContent = 'Parar';
  map.fit();
  $('#until').value = 0;
  showUntil();
  playing = setInterval(() => {
    $('#until').value = Number($('#until').value) + 1;
    showUntil();
    if (Number($('#until').value) >= dates.length - 1) stop();
  }, 420);
});

/* Estrutura geral */

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
function shortcut(key) { return isMac ? '⌘' + key : 'Ctrl+' + key; }
$('#search-key').textContent = shortcut('K');

function setView(view) {
  app.dataset.view = view;
  root.querySelectorAll('.bar .segmented button').forEach((button) => button.setAttribute('aria-pressed', button.dataset.view === view || (narrow() && view === 'split' && button.dataset.view === 'map')));
}
root.querySelector('.bar .segmented').addEventListener('click', (event) => { if (event.target.dataset.view) setView(event.target.dataset.view); });

function closeTree() { app.classList.remove('is-tree-open'); $('#toggle-tree').setAttribute('aria-expanded', 'false'); }
$('#toggle-tree').addEventListener('click', () => $('#toggle-tree').setAttribute('aria-expanded', app.classList.toggle('is-tree-open')));
$('#scrim').addEventListener('click', closeTree);

const map = createMap($('#map'), { onOpen: openNote, onLink: linkNotes });
$('#legend').addEventListener('change', (event) => { map.layers[event.target.dataset.layer] = event.target.checked; map.refresh(); });
$('#zoom-in').addEventListener('click', () => map.zoom(1.3));
$('#zoom-out').addEventListener('click', () => map.zoom(1 / 1.3));
$('#zoom-fit').addEventListener('click', () => map.fit());

$('#open-tasks').addEventListener('click', () => {
  showingTasks = true;
  if (narrow() || app.dataset.view === 'map') setView(narrow() ? 'note' : 'split');
  renderTree();
  renderNote();
  map.select(null);
  closeTree();
});
$('#new-note').addEventListener('click', () => { createNote(join(find(openId) && !isDay(find(openId)) ? folderOf(find(openId).path) : '', 'Sem título'), '', { title: true }); closeTree(); });
$('#new-folder').addEventListener('click', () => createFolder());
$('#vault-menu').addEventListener('click', (event) => showMenu(event.currentTarget, [
  ['Importar arquivos .md', () => $('#import-files').click()],
  ...(storage.isSample ? [['Importar uma pasta', () => $('#import-folder').click()]] : [['Trocar a pasta das notas', chooseFolder]]),
]));
for (const input of [$('#import-files'), $('#import-folder')]) input.addEventListener('change', async () => { await importFiles(input.files); input.value = ''; });
$('#open-search').addEventListener('click', () => openSearch());

root.addEventListener('keydown', (event) => {
  if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === 'k') { if (!$('#search').open) openSearch(); } else if (key === 'e') setWriting(!writing);
  else return;
  event.preventDefault();
});

new ResizeObserver(() => setView(app.dataset.view)).observe(host);

/* Abrir, acompanhar e fechar a pasta */

const OPEN = 'rastro.notas.aberta';
/** Reencontra a nota aberta pelo caminho, já que a leitura da pasta pode recriar as notas. */
function reopen() {
  const path = localStorage.getItem(OPEN);
  openId = (vault.notes.find((note) => note.path === path) ?? vault.notes.find((note) => note.path === `Diário/${localDate()}.md`)
    ?? vault.notes.filter(isDay).sort((a, b) => b.path.localeCompare(a.path))[0] ?? vault.notes[0])?.id ?? null;
}

async function show(opening) {
  const welcome = $('#welcome');
  try {
    const loaded = await opening;
    if (!loaded) { if (!app.dataset.open) welcome.hidden = false; return; }
    await vault.start(loaded);
    app.dataset.open = 'yes';
    welcome.hidden = true;
    $('#vault-name').textContent = loaded.name;
    $('#vault-name').title = loaded.location;
    showStatus('saved');
    showingTasks = false;
    writing = false;
    reopen();
    refresh();
    map.fit();
    if (loaded.skipped.length) toast(`${loaded.skipped.length === 1 ? 'Um item não pôde ser lido e ficou' : loaded.skipped.length + ' itens não puderam ser lidos e ficaram'} fora do mapa: ${loaded.skipped.slice(0, 3).join(', ')}.`);
  } catch (error) {
    if (app.dataset.open) { toast(error.message); return; }
    welcome.hidden = false;
    $('#welcome-error').hidden = false;
    $('#welcome-error').textContent = error.message;
  }
}

async function chooseFolder() {
  clearTimeout(saving);
  if (app.dataset.open && await vault.settle()) { toast('Há mudanças não salvas na pasta atual. Salve antes de trocar.'); return; }
  await show(storage.choose());
}
$('#choose-folder').addEventListener('click', chooseFolder);
$('#retry-save').addEventListener('click', () => void vault.persist());

window.addEventListener('blur', () => { if (app.dataset.open) { clearTimeout(saving); void vault.persist(); } });
// Ao voltar, traz o que outro editor mudou na pasta.
window.addEventListener('focus', reload);
async function reload() {
  if (host.hidden) return;
  if (!app.dataset.open || storage.isSample) return;
  const text = find(openId)?.text;
  const path = find(openId)?.path;
  if (!await vault.reload() || tree.querySelector('input')) return;
  if (!find(openId)) openId = null;
  reindex();
  renderTree();
  const field = panel.querySelector('.source textarea');
  if (!field || find(openId)?.path !== path || (find(openId).text !== text && find(openId).text !== field.value)) renderNote();
  else panel.querySelector('#connections').innerHTML = connections(find(openId));
  map.select(showingTasks ? null : openId);
}

new MutationObserver(() => {
  if (host.hidden) {
    closeTree();
    if (app.dataset.open) void vault.persist();
  } else {
    map.refresh();
    void reload();
  }
}).observe(host, { attributes: true, attributeFilter: ['hidden'] });

export async function mayClose(reveal) {
  clearTimeout(saving);
  const failure = app.dataset.open && await vault.settle();
  if (!failure) return true;
  await reveal();
  const dialog = $('#unsaved');
  $('#unsaved-reason').textContent = failure.message;
  dialog.returnValue = '';
  if (!dialog.open) dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'close'), { once: true }));
}

setView('split');
void show(storage.load());
