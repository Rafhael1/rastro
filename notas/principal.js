import { isTauri } from '@tauri-apps/api/core';
import {
  classificationOptions, days as diaryDays, editTask, hasRecord as diaryHasRecord, isPending, knownProjects, navigate as navigateDiary,
  newTask, setTaskStatus, shortDate, showWorkspace, statusLabels, today as diaryToday, updateDiary,
} from '../app.js';
import { runIntelligence } from '../src/desktop';
import { matchesWords, matchExcerpt, searchWords } from '../diary-search.js';
import { localDate } from './acervo.js';
import { openVault } from './acervo-aberto.js';
import { blockCompletions, knownName, noteFilters, renderBlock } from './blocos.js';
import { addConversation, sentItem } from './conversas.js';
import { createMap, dayLabel } from './mapa.js';
import { escapeHTML, highlightSource, openTasks, plainText, renderMarkdown, taskLine, toggleTask } from './markdown.js';
import { prepareRewrite, restoreBlocks, REWRITE_ACTIONS, rewriteChanges, rewriteProblem } from './reescrita.js';
import { applySuggestionInVault, buildNoteCatalog, cleanName, hasAppliedSuggestion } from './sugestoes.js';
import { buildIndex, fold, folderOf, isDateName, isDay, layout, nameOf, resolver } from './vetores.js';

import markup from './painel.html?raw';
import css from './estilo.css?inline';

const host = document.getElementById('notes-view');
const root = host.attachShadow({ mode: 'open' });
root.innerHTML = `<style>${css}</style>${markup}`;
const $ = (selector) => root.querySelector(selector);
const storage = await (isTauri() ? import('./pasta.js') : import('./navegador.js'));
const COLLAPSED = 'rastro.notas.recolhidas';
const app = $('#app');
const tree = $('#tree');
const panel = $('#note-panel');
const narrow = () => host.clientWidth <= 760;
const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' });
const longDate = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });

const vault = openVault({
  load: storage.load,
  async apply(operation) {
    const result = await storage.apply(operation);
    document.dispatchEvent(new Event('rastro:saved'));
    return result;
  },
}, {
  onStatus: showStatus,
  onFailure(message) { reopen(); refresh(); toast(message); },
  onConflict: keepBoth,
});
const DIARY_GROUP = '@diario';
const collapsed = new Set(JSON.parse(localStorage.getItem(COLLAPSED) ?? 'null') ?? [DIARY_GROUP]);
let projected = [];
let index = buildIndex([]);
let openId = null;
let showingTasks = false;
let writing = false;

function buildProjectedDays() {
  return Object.keys(diaryDays).sort().reverse()
    .filter((date) => diaryHasRecord(diaryDays[date], diaryDays[date].notes.trim()))
    .map((date) => {
      const day = diaryDays[date];
      const activeTasks = day.tasks.filter((task) => task.status !== 'moved');
      const taskLines = activeTasks.map((task) => [task.title, task.project, task.category, task.person].filter(Boolean).join(' '));
      const decisionLines = (day.closing ?? []).filter((entry) => entry.kind === 'decision').map((entry) => entry.text);
      return {
        id: 'diary:' + date,
        diary: true,
        date,
        isToday: date === diaryToday,
        path: `Diário/${date}.md`,
        created: date,
        dayNotes: day.notes,
        dayTasks: activeTasks,
        text: [day.notes, ...taskLines, ...decisionLines].filter(Boolean).join('\n'),
      };
    });
}

const allNotes = () => [...vault.notes, ...projected];
const find = (id) => allNotes().find((note) => note.id === id);
const titleOf = (note) => {
  if (!isDay(note)) return nameOf(note.path);
  const name = note.date ?? nameOf(note.path);
  const base = `${weekday.format(new Date(name + 'T12:00')).replace('.', '')}, ${dayLabel(name)}`;
  return name === diaryToday ? `Hoje · ${base}` : base;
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
  projected = buildProjectedDays();
  const items = allNotes();
  index = buildIndex(items);
  map.setData(items, index, layout(items, index, map.positions));
  refreshTimeline();
  indexTime = performance.now() - began;
  $('#task-count').textContent = vault.notes.reduce((sum, note) => sum + openTasks(note.text).length, 0) || '';
  const empty = items.length === 0;
  $('#map-empty').hidden = !empty;
  $('#map-hint').hidden = empty;
  document.dispatchEvent(new Event('rastro:notes-catalog'));
}

/**
 * Aplica e grava uma mudança que pode ser desfeita pelo aviso. `operations` repete no disco as mudanças de lugar.
 * Desfazer só reverte o que esta mudança tocou: o que foi escrito depois dela permanece. `undone` roda no fim,
 * para mudanças que também passaram pelo diário.
 */
function change(message, apply, operations = [], undone) {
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
    undone?.();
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
      vault.notes.push({ id: crypto.randomUUID(), path: unique, text, created: isDateName(unique) ? nameOf(unique) : date });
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
  const diaryOpen = !collapsed.has(DIARY_GROUP);
  const diaryBranch = projected.length ? `<li role="treeitem" tabindex="-1" aria-expanded="${diaryOpen}" aria-label="Diário" data-key="d:${DIARY_GROUP}">
    <div class="row is-folder is-diary-group" style="--depth:0"><svg class="chevron"><use href="#i-chevron"/></svg><span class="name">Diário</span></div>
    ${diaryOpen ? `<ul role="group">${projected.map((note) => `<li role="treeitem" tabindex="-1" aria-selected="${note.id === openId && !showingTasks}" aria-label="${escapeHTML(titleOf(note))}" data-key="n:${note.id}">
      <div class="row is-note is-diary-day" style="--depth:1" title="${escapeHTML(note.date)}"><span class="name">${escapeHTML(titleOf(note))}</span></div></li>`).join('')}</ul>` : ''}</li>` : '';
  const scroll = tree.scrollTop;
  tree.innerHTML = (diaryBranch + branch('', 0)) || '<li class="empty">O acervo está vazio. Crie uma nota ou importe uma pasta de arquivos .md.</li>';
  tree.scrollTop = scroll;
  const items = [...tree.querySelectorAll('[role=treeitem]')];
  const target = items.find((item) => item.dataset.key === focusKey);
  (target ?? items.find((item) => item.ariaSelected === 'true') ?? items[0])?.setAttribute('tabindex', '0');
  target?.focus();
}

const itemOf = (element) => {
  const key = element?.closest('[role=treeitem]')?.dataset.key;
  if (!key) return null;
  if (key.startsWith('d:')) return { folder: key.slice(2), readonly: true };
  if (key.startsWith('f:')) return { folder: key.slice(2) };
  const noteId = key.slice(2);
  return { note: noteId, readonly: isDay(find(noteId)) };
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
  if (more && !item.readonly) itemMenu(item, more);
  else if (item.folder !== undefined) toggleFolder(item.folder, (item.readonly ? 'd:' : 'f:') + item.folder);
  else { openNote(item.note); closeTree(); }
});

tree.addEventListener('contextmenu', (event) => {
  const item = itemOf(event.target);
  if (!item || item.readonly) return;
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
  else if (item.readonly) return;
  else if (event.key === 'F2') startRename(item);
  else if (event.key === 'Delete' || event.key === 'Backspace') removeItem(item);
  else if (event.key === 'ContextMenu') itemMenu(item, current.querySelector('.row-more'));
  else return;
  event.preventDefault();
});

// Passar pela árvore acende no mapa a nota ou a pasta inteira.
const markItem = (event) => {
  const item = itemOf(event.target);
  const items = allNotes();
  map.mark(!item ? null
    : item.folder === DIARY_GROUP ? new Set(projected.map((note) => note.id))
    : item.folder !== undefined ? new Set(vault.notes.filter((note) => inside(item.folder, note.path)).map((note) => note.id))
    : new Set([item.note, ...items.filter((note) => index.linked(note.id, item.note)).map((note) => note.id)]));
};
tree.addEventListener('mouseover', markItem);
tree.addEventListener('mouseleave', () => map.mark(null));

let dragged = null;
const dropRow = (event) => {
  const item = itemOf(event.target);
  if (!item || item.readonly) return { folder: '', row: null };
  const folder = item.folder ?? folderOf(find(item.note).path);
  return { folder, row: [...tree.querySelectorAll('.is-folder:not(.is-diary-group)')].find((row) => itemOf(row).folder === folder) };
};
const clearDrop = () => tree.querySelector('.is-drop')?.classList.remove('is-drop');
tree.addEventListener('dragstart', (event) => {
  const item = itemOf(event.target);
  if (!item || item.readonly) { event.preventDefault(); return; }
  dragged = item;
  event.dataTransfer.setData('text/plain', event.target.textContent.trim());
  event.dataTransfer.effectAllowed = 'move';
});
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

function showMenu(anchor, entries, about = '') {
  const menu = $('#menu');
  menu.replaceChildren(...entries.map(([label, action]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.textContent = label;
    button.onclick = () => { menu.hidePopover(); action(); };
    return button;
  }));
  if (about) {
    menu.prepend(Object.assign(document.createElement('p'), { id: 'menu-about', textContent: about }));
    menu.setAttribute('aria-describedby', 'menu-about');
  } else menu.removeAttribute('aria-describedby');
  menu.showPopover();
  const box = anchor.getBoundingClientRect();
  menu.style.left = Math.min(box.left, innerWidth - menu.offsetWidth - 8) + 'px';
  menu.style.top = Math.min(box.bottom + 4, innerHeight - menu.offsetHeight - 8) + 'px';
  menu.querySelector('button').focus();
}
$('#menu').addEventListener('keydown', (event) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const buttons = [...event.currentTarget.querySelectorAll('button')];
  buttons.at((buttons.indexOf(root.activeElement) + step) % buttons.length).focus();
});

function itemMenu(item, anchor) {
  const isFolder = item.folder !== undefined;
  showMenu(anchor, [
    ...(isFolder ? [['Nova nota aqui', () => createNote(join(item.folder, 'Sem título'), '', { title: true })], ['Nova pasta aqui', () => createFolder(item.folder)]] : []),
    ['Renomear', () => startRename(item)],
    ['Mover para…', () => askMove(item)],
    ...(isFolder || isTauri() ? [] : [['Baixar .md', () => download(find(item.note))]]),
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
  const target = find(id);
  if (!target) return;
  if (isDay(target)) writing = false;
  else if (!keepMode) writing = !target.text.trim();
  openId = id;
  showingTasks = false;
  if (isDay(target)) collapsed.delete(DIARY_GROUP);
  else expandTo(folderOf(target.path));
  if (narrow() || app.dataset.view === 'map') setView(narrow() ? 'note' : 'split');
  renderTree();
  tree.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  renderNote();
  panel.scrollTop = 0;
  map.select(id);
  map.reveal(id);
}

const excerpt = (line) => plainText(line).replace(/\s+/g, ' ').trim();

function openDiaryAt(date, taskId) {
  navigateDiary(date);
  const taskEdit = taskId && document.querySelector(`#task-list [data-id="${CSS.escape(taskId)}"] .task-edit`);
  (taskEdit || document.getElementById('notes'))?.focus();
}

function dayConnections(note) {
  const entry = (other, detail) => `<li><button type="button" class="go" data-open="${other.id}"><b>${escapeHTML(titleOf(other))}</b><span>${detail}</span></button></li>`;
  const tasks = note.dayTasks.map((task) => {
    const meta = [
      statusLabels[task.status],
      task.project,
      task.category,
      task.person && (task.status === 'waiting' ? 'Aguardando ' + task.person : task.person),
      isPending(task) && task.reviewOn && `${task.status === 'waiting' ? 'Cobrar' : 'Retomar'} em ${shortDate(task.reviewOn)}`,
    ].filter(Boolean).join(' · ');
    return `<li><button type="button" class="go" data-edit-day="${escapeHTML(note.date)}" data-task-id="${escapeHTML(task.id)}"><b>${escapeHTML(task.title)}</b><span>${escapeHTML(meta)}</span></button></li>`;
  });
  const linked = [...index.links.get(note.id)].map(find).filter((other) => other && !isDay(other))
    .map((other) => entry(other, escapeHTML(excerpt(other.text.split('\n').find((line) => excerpt(line)) ?? ''))));
  const cited = [...index.backlinks.get(note.id)].map(find).filter((other) => other && !isDay(other))
    .map((other) => entry(other, escapeHTML(excerpt(other.text.split('\n').find((text) => [...text.matchAll(/\[\[([^\]|#]+)/g)].some((match) => index.resolve(match[1].trim())?.id === note.id)) ?? ''))));
  const similar = index.similar.get(note.id).filter(({ id }) => !index.linked(note.id, id)).slice(0, 4)
    .map(({ id, words }) => entry(find(id), 'Em comum: ' + escapeHTML(words.join(', '))));
  return `<section class="connections" aria-label="Conexões">
    <h2>Tarefas do dia</h2>${tasks.length ? `<ul>${tasks.join('')}</ul>` : '<p>Nenhuma tarefa registrada neste dia.</p>'}
    ${linked.length ? `<h2>Notas ligadas a este dia</h2><ul>${linked.join('')}</ul>` : ''}
    ${cited.length ? `<h2>Citam este dia</h2><ul>${cited.join('')}</ul>` : ''}
    ${similar.length ? `<h2>Falam de algo parecido</h2><ul>${similar.join('')}</ul>` : ''}
  </section>`;
}

function matchingDiaryTasks(noteName) {
  const key = fold(noteName);
  if (!key) return [];
  const matches = [];
  for (const date of Object.keys(diaryDays).sort().reverse()) {
    for (const task of diaryDays[date].tasks) {
      if (task.status === 'moved' || blockTaskIds.has(task.id)) continue;
      if (fold(task.person ?? '') === key || fold(task.project ?? '') === key) matches.push({ date, task });
    }
  }
  return matches.slice(0, 12);
}

function connections(note) {
  if (isDay(note)) return dayConnections(note);
  const entry = (other, detail, action) => `<li><button type="button" class="go" data-open="${other.id}"><b>${escapeHTML(titleOf(other))}</b><span>${detail}</span></button>${action ?? ''}</li>`;
  const noteName = nameOf(note.path);
  const diaryCiting = projected.filter((day) => index.links.get(day.id).has(note.id) || mention(day.dayNotes, noteName))
    .map((day) => {
      const line = day.dayNotes.split('\n').find((text) =>
        [...text.matchAll(/\[\[([^\]|#]+)/g)].some((match) => index.resolve(match[1].trim())?.id === note.id) || mention(text, noteName)) ?? '';
      return entry(day, escapeHTML(excerpt(line) || 'Registro do dia'));
    });
  const tasks = matchingDiaryTasks(noteName).map(({ date, task }) => {
    const detail = `${statusLabels[task.status]} · ${date === diaryToday ? 'Hoje' : shortDate(date)}`;
    return `<li><button type="button" class="go" data-edit-day="${escapeHTML(date)}" data-task-id="${escapeHTML(task.id)}"><b>${escapeHTML(task.title)}</b><span>${escapeHTML(detail)}</span></button><button type="button" class="plain" data-edit-day="${escapeHTML(date)}" data-task-id="${escapeHTML(task.id)}">Abrir dia</button></li>`;
  });
  const cited = [...index.backlinks.get(note.id)].map(find).filter((other) => other && !isDay(other)).sort((a, b) => b.created.localeCompare(a.created));
  const citing = cited.map((other) => {
    const line = other.text.split('\n').find((text) => [...text.matchAll(/\[\[([^\]|#]+)/g)].some((match) => index.resolve(match[1].trim())?.id === note.id)) ?? '';
    return entry(other, escapeHTML(excerpt(line)));
  });
  const similar = index.similar.get(note.id).filter(({ id }) => !index.linked(note.id, id)).slice(0, 4)
    .map(({ id, words }) => {
      const target = find(id);
      const linkAction = isDay(target) ? '' : `<button type="button" class="plain" data-link="${id}" aria-label="Ligar a ${escapeHTML(titleOf(target))}">Ligar</button>`;
      return entry(target, 'Em comum: ' + escapeHTML(words.join(', ')), linkAction);
    });
  const loose = vault.notes.filter((other) => other !== note && !index.links.get(other.id).has(note.id) && mention(other.text, noteName))
    .map((other) => entry(other, escapeHTML(excerpt(other.text.split('\n').find((line) => mention(line, noteName)) ?? '')), `<button type="button" class="plain" data-mention="${other.id}" aria-label="Transformar em ligação a menção em ${escapeHTML(titleOf(other))}">Ligar</button>`));
  return `<section class="connections" aria-label="Conexões">
    ${diaryCiting.length ? `<h2>Citada no diário</h2><ul>${diaryCiting.join('')}</ul>` : ''}
    ${tasks.length ? `<h2>Tarefas</h2><ul>${tasks.join('')}</ul>` : ''}
    <h2>Citam esta nota</h2>${citing.length ? `<ul>${citing.join('')}</ul>` : `<p>Nenhuma nota cita esta ainda. Escreva [[${escapeHTML(noteName)}]] em outra nota ou em Hoje para ligá-las.</p>`}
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

/* Blocos vivos */

/** Tarefas que os blocos da nota em leitura já mostram, para **Conexões** não repeti-las. */
let blockTaskIds = new Set();

function liveBlocks() {
  let position = 0;
  return (lines) => {
    const { html, tasks } = renderBlock(lines, position, { days: diaryDays, today: diaryToday, shortDate, statusLabels });
    position += 1;
    for (const id of tasks) blockTaskIds.add(id);
    return html;
  };
}

/** Guarda o foco e o texto digitado nos blocos e devolve a função que os repõe quando a mesma nota é refeita. */
function rememberBlocks() {
  const { shown } = panel.dataset;
  const blockOf = (element) => element.closest('[data-block]').dataset.block;
  const drafts = [...panel.querySelectorAll('.block-add input')].filter((input) => input.value).map((input) => [blockOf(input), input.value]);
  const active = panel.contains(root.activeElement) && root.activeElement.closest('[data-block]') ? root.activeElement : null;
  const id = active?.closest('[data-id]')?.dataset.id;
  const place = active && { block: blockOf(active), field: id ? `[data-id="${CSS.escape(id)}"] ${active.localName}` : '.block-add input', caret: active.selectionStart };
  return () => {
    if (!shown || panel.dataset.shown !== shown) return;
    for (const [block, value] of drafts) {
      const input = panel.querySelector(`[data-block="${block}"] .block-add input`);
      if (input) input.value = value;
    }
    const field = place && (panel.querySelector(`[data-block="${place.block}"] ${place.field}`) ?? panel.querySelector(`[data-block="${place.block}"] .block-add input`));
    field?.focus({ preventScroll: true });
    if (field?.localName === 'input' && place.caret != null) field.setSelectionRange(place.caret, place.caret);
  };
}

const taskNames = (field) => classificationOptions(Object.values(diaryDays).flatMap((day) => day.tasks), field);

/** Nomes do diário sugeridos para o valor de um filtro. */
function diaryNames(field) {
  if (field === 'project') return knownProjects();
  return field === 'mention' ? [...knownProjects(), ...taskNames('person')] : taskNames(field);
}

function changeBlockTask(select) {
  const { date, id } = select.closest('[data-id]').dataset;
  const task = diaryDays[date]?.tasks.find((item) => item.id === id);
  if (!task) { refresh(); toast('Esta tarefa não está mais nesse dia. A lista foi atualizada.'); return; }
  const status = select.value;
  if (status === 'waiting' && !task.person) {
    // O formulário de Hoje pede a pessoa. Até lá, o status continua o mesmo.
    select.value = task.status;
    navigateDiary(date);
    editTask(task, 'task-person', 'waiting');
    return;
  }
  setTaskStatus(task, status, diaryToday);
  updateDiary();
  toast(`Status atualizado · ${statusLabels[status]}`);
}

/** Cria uma tarefa no diário de hoje com o projeto, a pessoa e o assunto dos filtros, usando os nomes já conhecidos. */
function addDiaryTask(title, filters) {
  const named = (field) => knownName(field, filters[field], taskNames(field)) ?? filters[field];
  const task = newTask(title, filters.category ? named('category') : '');
  if (filters.project) task.project = named('project');
  if (filters.person) task.person = named('person');
  (diaryDays[diaryToday] ??= { notes: '', tasks: [] }).tasks.push(task);
  updateDiary();
  return task;
}

function addBlockTask(form) {
  const input = form.querySelector('input');
  const title = input.value.trim();
  if (!title) { input.focus(); return; }
  input.value = '';
  addDiaryTask(title, JSON.parse(form.dataset.filters));
  toast('Tarefa adicionada a hoje.');
}

const itemTitle = (text) => excerpt(text).slice(0, 100).trim();

/** Botão de um `- [ ]` em aberto. Sem texto além de etiquetas e imagens, não há tarefa a criar. */
function diaryAction(id, { line, text }) {
  const title = itemTitle(text);
  return title && `<button type="button" class="plain to-diary" data-note="${id}" data-to-diary="${line}" aria-label="Levar para Hoje: ${escapeHTML(title)}">Levar para Hoje</button>`;
}

/** Leva um `- [ ]` da nota para o diário de hoje. A linha passa a ligar ao dia, para não contar como pendência duas vezes. */
function sendToDiary(id, line) {
  const note = find(id);
  const item = note && taskLine(note.text.split('\n')[line]);
  const title = item && itemTitle(item.text);
  if (!title) { refresh(); toast('Este item não está mais em aberto. A nota foi atualizada.'); return; }
  const date = diaryToday;
  const before = note.text;
  let task;
  let sent;
  change('Tarefa adicionada a hoje.', () => {
    note.text = sentItem(before, line, date, shortDate(date));
    task = addDiaryTask(title, noteFilters(before) ?? {});
    sent = JSON.stringify(task);
  }, [], () => {
    const tasks = diaryDays[date].tasks;
    const at = tasks.findIndex((other) => other.id === task.id);
    if (note.text !== before || (at !== -1 && JSON.stringify(tasks[at]) !== sent)) { toast('A tarefa continua em Hoje, porque algo mudou depois dela.'); return; }
    if (at === -1) return;
    tasks.splice(at, 1);
    updateDiary();
  });
  // Quem usa o teclado segue para o próximo item, ou para o começo da nota.
  const others = [...panel.querySelectorAll('.to-diary')];
  (others.find((button) => button.dataset.note === id && Number(button.dataset.toDiary) > line) ?? others[0] ?? panel.querySelector('button'))?.focus({ preventScroll: true });
}

function renderNote() {
  const restoreBlocks = rememberBlocks();
  blockTaskIds = new Set();
  panel.dataset.shown = '';
  if (showingTasks) { renderTasks(); return; }
  const note = find(openId);
  if (!note) {
    panel.innerHTML = '<div class="note"><h1 class="title">Nenhuma nota aberta</h1><div class="prose"><p>Escolha uma nota no mapa ou na árvore, ou crie uma em Nova nota.</p></div></div>';
    return;
  }
  localStorage.setItem(OPEN, note.path);
  if (isDay(note)) {
    const collision = vault.notes.find((other) => nameOf(other.path) === note.date);
    const formatted = longDate.format(new Date(note.date + 'T12:00'));
    const heading = note.date === diaryToday ? `Hoje · ${formatted}` : formatted.replace(/^./, (char) => char.toUpperCase());
    panel.innerHTML = `<article class="note">
      <div class="note-top"><span class="where">Diário · Somente leitura</span>
        <button type="button" class="primary" data-edit-day="${escapeHTML(note.date)}">Editar no Hoje</button></div>
      ${collision ? `<div class="day-collision"><span>Também existe a nota <strong>${escapeHTML(collision.path)}</strong> no acervo.</span><button type="button" class="plain" data-open="${collision.id}">Abrir nota</button></div>` : ''}
      <h1 class="title">${escapeHTML(heading)}</h1>
      <div class="prose">${renderMarkdown(note.dayNotes, index.resolve) || '<p class="empty">Sem anotações neste dia.</p>'}</div>
      <div id="connections">${connections(note)}</div></article>`;
    showImages('');
    return;
  }
  const folder = folderOf(note.path);
  panel.innerHTML = `<article class="note">
    <div class="note-top"><span class="where">${escapeHTML(folder.replaceAll('/', ' / ') || 'Raiz do acervo')}</span>
      ${writing ? '<button type="button" class="plain" data-insert-image>Inserir imagem</button><button type="button" class="plain" data-rewrite aria-haspopup="menu">Reescrever</button>' : ''}
      <div class="segmented" role="group" aria-label="Modo da nota"><button type="button" data-mode="read" aria-pressed="${!writing}">Ler</button><button type="button" data-mode="write" aria-pressed="${writing}" title="Alternar com ${shortcut('E')}">Escrever</button></div></div>
    <h1 class="sr-title"><textarea class="title" rows="1" aria-label="Nome da nota" spellcheck="false">${escapeHTML(nameOf(note.path))}</textarea></h1>
    ${writing ? '<div class="source"><pre aria-hidden="true"></pre><textarea aria-label="Texto da nota em Markdown" spellcheck="true"></textarea></div>'
    : `<div class="prose">${renderMarkdown(note.text, index.resolve, { renderBlock: liveBlocks(), taskAction: (item) => diaryAction(note.id, item) }) || '<p class="empty">Esta nota está vazia. Mude para Escrever para começar.</p>'}</div>`}
    <div id="connections">${connections(note)}</div></article>`;
  if (writing) startEditor(note);
  else {
    showImages(folderOf(note.path));
    panel.dataset.shown = note.id;
    restoreBlocks();
  }
  const title = panel.querySelector('textarea.title');
  title?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); title.blur(); panel.querySelector('.source textarea')?.focus(); }
    if (event.key === 'Escape') { title.value = nameOf(note.path); title.blur(); }
  });
  title?.addEventListener('change', () => { if (!renameNote(note, title.value)) title.value = nameOf(note.path); });
}

function setWriting(value) {
  const current = find(openId);
  if (!current || isDay(current) || showingTasks || writing === value) return;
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
    suggest(field, mirror);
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
  for (const type of ['paste', 'drop']) {
    field.addEventListener(type, (event) => {
      const files = [...(event.clipboardData ?? event.dataTransfer)?.files ?? []].filter((file) => file.type.startsWith('image/'));
      if (!files.length) return;
      event.preventDefault();
      if (type === 'drop') field.setSelectionRange(field.value.length, field.value.length);
      void addImages(note, files);
    });
  }
}

/* Imagens: arquivos ao lado da nota, citados como `![[nome.png]]`. Ficam só neste dispositivo. */
const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/svg+xml': 'svg' };
const MAX_IMAGE = 10 * 1024 * 1024;
const imageURLs = new Map();

/** Procura como o Obsidian: ao lado da nota, pelo caminho completo ou pelo nome em qualquer pasta. */
function findImage(target, folder) {
  const wanted = fold(target);
  return vault.images.find((path) => fold(path) === fold(join(folder, target)))
    ?? vault.images.find((path) => fold(path) === wanted)
    ?? vault.images.find((path) => fold(path.split('/').at(-1)) === wanted);
}

function showImages(folder) {
  for (const img of panel.querySelectorAll('img[data-image]')) {
    const path = findImage(img.dataset.image, folder);
    const missing = () => img.replaceWith(Object.assign(document.createElement('span'), {
      className: 'embed-missing', textContent: `Imagem não encontrada neste dispositivo: ${img.dataset.image}`,
    }));
    if (!path) { missing(); continue; }
    if (!imageURLs.has(path)) {
      const type = Object.keys(IMAGE_TYPES).find((key) => IMAGE_TYPES[key] === path.split('.').at(-1).toLowerCase().replace('jpeg', 'jpg'));
      imageURLs.set(path, storage.readImage(path).then((blob) => URL.createObjectURL(new Blob([blob], { type }))));
    }
    imageURLs.get(path).then((url) => { img.src = url; }, () => { imageURLs.delete(path); missing(); });
  }
}

function imageName(file, folder) {
  const extension = IMAGE_TYPES[file.type];
  const now = new Date();
  const pasted = !file.name || /^image\.\w+$/i.test(file.name);
  const base = pasted ? `Imagem ${localDate(now)} ${now.toTimeString().slice(0, 8).replaceAll(':', '')}`
    : cleanName(file.name.replace(/\.[^.]+$/, '')) || 'Imagem';
  // O nome é único no acervo, para `![[nome]]` não depender da pasta.
  const taken = new Set(vault.images.map((path) => fold(path.split('/').at(-1))));
  let name = `${base}.${extension}`;
  for (let n = 2; taken.has(fold(name)); n += 1) name = `${base} ${n}.${extension}`;
  return join(folder, name);
}

async function addImages(note, files) {
  const accepted = files.filter((file) => IMAGE_TYPES[file.type] && file.size <= MAX_IMAGE);
  if (accepted.length < files.length) toast('Use imagens PNG, JPG, GIF, WebP, AVIF, BMP ou SVG de até 10 MB.');
  if (!accepted.length) return;
  // A pasta da nota precisa existir antes, para a imagem não disputar o lugar com a fila.
  const failure = await vault.settle();
  if (failure) { toast(failure.message); return; }
  showStatus('saving');
  const embeds = [];
  try {
    for (const file of accepted) {
      const path = imageName(file, folderOf(note.path));
      const bytes = new Uint8Array(await file.arrayBuffer());
      let data = '';
      for (let i = 0; i < bytes.length; i += 0x8000) data += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      await storage.apply({ kind: 'image', path, data: btoa(data) });
      vault.addImage(path);
      embeds.push(`![[${path.split('/').at(-1)}]]`);
    }
  } catch (error) {
    toast(error.message);
  } finally {
    showStatus('saved');
  }
  if (!embeds.length) return;
  const field = panel.querySelector('.source textarea');
  const text = embeds.join('\n');
  if (field && openId === note.id) {
    const before = field.value.slice(0, field.selectionStart);
    insert(field, `${before && !before.endsWith('\n') ? '\n' : ''}${text}\n`);
  } else {
    note.text = `${note.text.replace(/\n*$/, '')}\n\n${text}\n`;
    void vault.persist();
  }
}

/** `execCommand` mantém o desfazer nativo do campo, que `value =` apagaria. */
function insert(field, text) {
  field.focus();
  document.execCommand(text ? 'insertText' : 'delete', false, text);
}

/* Reescrever com IA: só o trecho escolhido e o título são enviados, e nada muda na nota antes de Substituir. */

function rewriteMenu(anchor) {
  const field = panel.querySelector('.source textarea');
  const request = prepareRewrite(field.value, field.selectionStart, field.selectionEnd);
  const problem = rewriteProblem(request);
  if (problem) { toast(problem); return; }
  const rewrite = { ...request, noteId: openId, text: field.value };
  showMenu(anchor, REWRITE_ACTIONS.map((action) => [action.label, () => openRewrite(rewrite, action)]),
    `${request.selected ? 'Reescrever a seleção.' : 'Reescrever a nota inteira.'} Envia este texto à OpenAI.`);
}

function openRewrite(rewrite, action) {
  const dialog = $('#rewrite');
  const [status, after, changes, retry, apply] = ['status', 'after', 'changes', 'retry', 'apply'].map((name) => $('#rewrite-' + name));
  const controller = new AbortController();
  let proposal = '';
  $('#rewrite-title').textContent = `${action.label} · ${rewrite.selected ? 'seleção' : 'nota inteira'}`;
  $('#rewrite-before').textContent = rewrite.source;

  const generate = async () => {
    status.textContent = 'Reescrevendo…';
    after.textContent = '';
    after.setAttribute('aria-busy', 'true');
    changes.hidden = true;
    retry.disabled = apply.disabled = true;
    try {
      const answer = await runIntelligence('rewrite', { action: action.id, title: nameOf(find(rewrite.noteId).path), text: rewrite.sent }, controller.signal);
      if (controller.signal.aborted) return;
      proposal = restoreBlocks(answer.text, rewrite.blocks);
      after.textContent = proposal;
      const found = rewriteChanges(rewrite.source, proposal);
      changes.hidden = !found.length;
      changes.querySelector('ul').replaceChildren(...found.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
      apply.disabled = proposal === rewrite.source;
      status.textContent = apply.disabled ? 'A IA não sugeriu mudanças.' : 'Compare os textos. A nota só muda ao substituir.';
    } catch (error) {
      if (controller.signal.aborted) return;
      status.textContent = error.message;
    }
    after.removeAttribute('aria-busy');
    retry.disabled = false;
  };

  retry.onclick = generate;
  apply.onclick = () => {
    const field = panel.querySelector('.source textarea');
    if (!field || openId !== rewrite.noteId || field.value !== rewrite.text) {
      status.textContent = 'A nota mudou depois do pedido, e nada foi substituído. Descarte e peça de novo.';
      retry.disabled = apply.disabled = true;
      return;
    }
    dialog.close();
    replaceText(field, rewrite.start, rewrite.end, proposal);
    const replaced = field.value;
    toast('Texto substituído.', () => {
      if (!field.isConnected || field.value !== replaced) { toast('A nota mudou depois da troca. Use ' + shortcut('Z') + ' no texto para desfazer.'); return; }
      replaceText(field, rewrite.start, rewrite.start + proposal.length, rewrite.source);
    });
  };
  dialog.onclose = () => controller.abort();
  dialog.showModal();
  void generate();
}

function replaceText(field, start, end, text) {
  field.focus();
  field.setSelectionRange(start, end);
  insert(field, text);
  field.setSelectionRange(start, start + text.length);
  $('#suggest').hidden = true;
}

/** Opções para o texto antes do cursor: `[[nota`, `/bloco` ou o filtro de um bloco. */
function completions(before) {
  const link = before.match(/\[\[([^\]\n[]*)$/);
  if (!link) return blockCompletions(before, nameOf(find(openId).path), diaryNames);
  return {
    typed: link[1].length,
    options: vault.notes.filter((note) => note.id !== openId && fold(titleOf(note)).includes(fold(link[1]))).slice(0, 7)
      .map((note) => ({ label: titleOf(note), text: linkName(note) + ']]', closing: ']]' })),
  };
}

let suggestion = null;
function suggest(field, mirror) {
  const list = $('#suggest');
  const found = completions(field.value.slice(0, field.selectionStart));
  list.hidden = !found?.options.length;
  if (list.hidden) return;
  const { options, typed } = found;
  suggestion = { field, mirror, options, at: 0, typed };
  list.innerHTML = options.map(({ label }, i) => `<li role="option" aria-selected="${!i}" data-at="${i}">${escapeHTML(label)}</li>`).join('');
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
  const { field, mirror, options, at, typed } = suggestion;
  const { text, closing, block, back = 0 } = options[at];
  const end = field.selectionStart;
  const closed = closing && field.value.startsWith(closing, end) ? closing.length : 0;
  field.setSelectionRange(end - typed, end + closed);
  insert(field, text);
  $('#suggest').hidden = true;
  if (!block) return;
  field.setSelectionRange(field.selectionStart - back, field.selectionStart - back);
  if (back) suggest(field, mirror);
  toast(`Bloco inserido. Ele mostra os registros em Ler (${shortcut('E')}).`);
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
  if (!source || !target) return;
  if (isDay(source)) { toast('Abra o dia em Hoje para editar suas anotações.'); return; }
  if (index.links.get(from).has(to)) { toast(`“${titleOf(source)}” já cita “${titleOf(target)}”.`); return; }
  change(`“${titleOf(source)}” agora cita “${titleOf(target)}”.`, () => {
    const text = source.text.trimEnd();
    const last = text.slice(text.lastIndexOf('\n') + 1);
    source.text = /^Ver também \[\[/.test(last) ? `${text}, [[${linkName(target)}]]` : `${text}\n\nVer também [[${linkName(target)}]]`;
  });
}

function renderTasks() {
  const groups = vault.notes.map((note) => ({ note, tasks: openTasks(note.text) })).filter(({ tasks }) => tasks.length).sort((a, b) => b.note.created.localeCompare(a.note.created));
  panel.innerHTML = `<div class="note task-groups"><h1 class="title">Pendências</h1>${groups.length ? groups.map(({ note, tasks }) => `<section><h2><button type="button" data-open="${note.id}">${escapeHTML(titleOf(note))}</button></h2><ul>${tasks.map((task) => `<li class="task-line"><label><input type="checkbox" data-note="${note.id}" data-line="${task.line}"><span>${escapeHTML(excerpt(task.text))}</span></label>${diaryAction(note.id, task)}</li>`).join('')}</ul></section>`).join('')
    : '<p>Nada pendente. Escreva “- [ ]” em qualquer nota para criar uma tarefa.</p>'}</div>`;
}

panel.addEventListener('click', (event) => {
  const target = event.target.closest('button, a');
  if (!target) return;
  const { open, link, mention: from, mode, target: wiki, tag, editDay, taskId, toDiary } = target.dataset;
  if (isTauri() && target.matches('a[target=_blank]')) {
    // A janela do app não navega para fora.
    event.preventDefault();
    void navigator.clipboard.writeText(target.href).then(() => toast('Endereço copiado. Cole no navegador para abrir.'));
    return;
  }
  if (target.matches('[data-insert-image]')) { $('#image-file').click(); return; }
  if (target.matches('[data-rewrite]')) { rewriteMenu(target); return; }
  if (editDay) openDiaryAt(editDay, taskId);
  else if (toDiary) sendToDiary(target.dataset.note, Number(toDiary));
  else if (open) openNote(open);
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

panel.addEventListener('submit', (event) => {
  event.preventDefault();
  addBlockTask(event.target);
});

panel.addEventListener('change', (event) => {
  if (event.target.matches('.block-task select')) { changeBlockTask(event.target); return; }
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

function matchTagInNote(text, prefix, wanted) {
  const pattern = prefix === '##' ? /(?:^|[\s(])##([\p{L}\d_/-]+)/gu : /(?:^|[\s(])#([\p{L}\d_/-]+)/gu;
  return [...text.matchAll(pattern)].some((match) => fold(match[1]).startsWith(wanted));
}

function search() {
  const query = $('#query').value.trim();
  const tagMatch = query.match(/^(#{1,2})([^#].*)?$/u);
  const tag = tagMatch ? { prefix: tagMatch[1], term: fold(tagMatch[2] ?? '') } : null;
  const words = fold(query).split(/\s+/).filter(Boolean);
  const items = allNotes();
  const scored = items.map((note) => {
    if (tag) return { note, score: matchTagInNote(note.text, tag.prefix, tag.term) ? 1 : 0, text: '' };
    const name = fold(titleOf(note) + ' ' + nameOf(note.path));
    const body = fold(note.text);
    if (!words.every((word) => name.includes(word) || body.includes(word))) return { score: 0 };
    return { note, score: 1 + words.filter((word) => name.includes(word)).length * 3 };
  }).filter(({ score }) => score).sort((a, b) => b.score - a.score || b.note.created.localeCompare(a.note.created)).slice(0, 12);
  results = scored.map(({ note }) => ({ note }));
  const name = cleanName(query);
  if (name && !tag && !vault.notes.some((note) => fold(nameOf(note.path)) === fold(name))) results.push({ create: name });
  chosen = 0;
  const kindOf = (note) => isDay(note) ? 'Diário' : (folderOf(note.path) || 'Nota');
  $('#results').innerHTML = results.map(({ note, create }, i) => `<li role="option" id="result-${i}" data-at="${i}">${create ? `<b>Criar nota “${escapeHTML(create)}”</b>` : `<div class="result-head"><b>${escapeHTML(titleOf(note))}</b><small>${escapeHTML(kindOf(note))}</small></div><span>${snippet(note, words)}</span>`}</li>`).join('') || '<li>Nenhum resultado encontrado.</li>';
  map.mark(query && scored.length ? new Set(scored.map(({ note }) => note.id)) : null);
  choose(0);
}

function snippet(note, words) {
  const raw = isDay(note) ? (note.dayNotes || note.text) : note.text;
  const text = plainText(raw).replace(/\s+/g, ' ').trim();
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
$('#image-file').addEventListener('change', (event) => {
  const note = find(openId);
  const files = [...event.target.files];
  event.target.value = '';
  if (note && !isDay(note)) void addImages(note, files);
});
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
  dates = [...new Set(allNotes().map((note) => note.created))].sort();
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
$('#empty-new-note').addEventListener('click', () => $('#new-note').click());
$('#empty-import').addEventListener('click', () => $('#import-files').click());
$('#new-folder').addEventListener('click', () => createFolder());
$('#vault-menu').addEventListener('click', (event) => showMenu(event.currentTarget, [
  ['Importar arquivos .md', () => $('#import-files').click()],
  ...(!isTauri() ? [['Importar uma pasta', () => $('#import-folder').click()]] : [['Trocar a pasta das notas', chooseFolder]]),
]));
for (const input of [$('#import-files'), $('#import-folder')]) input.addEventListener('change', async () => { await importFiles(input.files); input.value = ''; });
$('#open-search').addEventListener('click', () => openSearch());

root.addEventListener('keydown', (event) => {
  if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || $('#rewrite').open) return;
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
  const items = allNotes();
  openId = (items.find((note) => note.path === path) ?? vault.notes[0] ?? projected[0])?.id ?? null;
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
  const selected = await storage.choose();
  if (selected && isTauri()) document.dispatchEvent(new Event('rastro:folder'));
  await show(selected);
}
$('#choose-folder').addEventListener('click', chooseFolder);
$('#retry-save').addEventListener('click', () => void vault.persist());

window.addEventListener('blur', () => { if (app.dataset.open) { clearTimeout(saving); void vault.persist(); } });
// Ao voltar, traz o que outro editor mudou na pasta.
window.addEventListener('focus', reload);
export async function reload() {
  if (!app.dataset.open) return;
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

let diaryDirty = false;
document.addEventListener('rastro:notes', () => { diaryDirty = true; });
document.addEventListener('rastro:change', () => {
  if (!app.dataset.open) return;
  if (host.hidden) { diaryDirty = true; return; }
  diaryDirty = false;
  refresh();
});

new MutationObserver(() => {
  if (host.hidden) {
    closeTree();
    if (app.dataset.open) void vault.persist();
  } else {
    if (diaryDirty && app.dataset.open) { diaryDirty = false; refresh(); }
    map.refresh();
    void reload();
  }
}).observe(host, { attributes: true, attributeFilter: ['hidden'] });

export function suggestVaultNotes(query = '') {
  if (!app.dataset.open) return [];
  const wanted = fold(query);
  return vault.notes
    .filter((note) => !wanted || fold(nameOf(note.path)).includes(wanted) || fold(folderOf(note.path)).includes(wanted))
    .slice(0, 7)
    .map((note) => ({ id: note.id, name: nameOf(note.path), folder: folderOf(note.path), linkText: linkName(note) }));
}

export function findVaultNote(target = '') {
  if (!app.dataset.open || !target.trim()) return null;
  const found = index.resolve(target.trim());
  if (!found || isDay(found)) return null;
  return { id: found.id, name: nameOf(found.path), folder: folderOf(found.path) };
}

export function openOrCreateVaultNote(target = '') {
  showWorkspace('notes');
  if (!app.dataset.open) return;
  const trimmed = target.trim();
  const found = index.resolve(trimmed);
  if (found && !isDay(found)) openNote(found.id);
  else if (trimmed) createNote(trimmed.includes('/') ? trimmed : cleanName(trimmed));
}

/** Abre a nota da pessoa em Escrever, com o cursor na conversa de hoje. Cria a nota e a conversa quando faltam. */
export function openConversation(person) {
  showWorkspace('notes');
  if (!app.dataset.open) return;
  // A tela acabou de reaparecer: atualiza agora, para a atualização pendente não tirar o cursor do lugar.
  if (diaryDirty) { diaryDirty = false; refresh(); }
  const name = cleanName(person);
  const found = index.resolve(name);
  const existing = found && !isDay(found) ? found : null;
  const { text, caret } = addConversation(existing?.text ?? '', person, diaryToday);
  const note = existing ?? createNote(name, text);
  if (!existing) toast('Nota criada. Combinados em “- [ ]” podem ir para Hoje no modo Ler.');
  else if (text !== note.text) change(`Conversa de hoje adicionada a “${nameOf(note.path)}”.`, () => { note.text = text; });
  writing = true;
  openNote(note.id, { keepMode: true });
  const field = panel.querySelector('.source textarea');
  field.setSelectionRange(caret, caret);
  field.focus();
}

export function openVaultNoteById(id) {
  showWorkspace('notes');
  if (app.dataset.open) openNote(id);
}

export function searchVaultNotes(rawQuery = '') {
  if (!app.dataset.open) return [];
  const query = rawQuery.trim();
  const tagMatch = query.match(/^(#{1,2})([^#\s]\S*)$/u);
  const tag = tagMatch ? { prefix: tagMatch[1], term: fold(tagMatch[2]) } : null;
  const words = searchWords(query);
  if (!words.length) {
    return [...vault.notes]
      .sort((a, b) => b.created.localeCompare(a.created))
      .slice(0, 6)
      .map((note) => ({ id: note.id, name: nameOf(note.path), folder: folderOf(note.path), excerpt: excerpt(note.text).slice(0, 100) }));
  }
  // O recorte mostra o que o nome da nota ainda não mostra.
  const shown = (note) => {
    const missing = words.filter((word) => !fold(nameOf(note.path)).includes(word));
    return missing.length ? missing : words;
  };
  return vault.notes.map((note) => {
    if (tag) return { note, score: matchTagInNote(note.text, tag.prefix, tag.term) ? 1 : 0 };
    const name = fold(nameOf(note.path) + ' ' + folderOf(note.path));
    if (!matchesWords(name + '\n' + note.text, words)) return { score: 0 };
    return { note, score: 1 + words.filter((word) => name.includes(word)).length * 3 };
  }).filter(({ score }) => score)
    .sort((a, b) => b.score - a.score || b.note.created.localeCompare(a.note.created))
    .slice(0, 10)
    .map(({ note }) => ({ id: note.id, name: nameOf(note.path), folder: folderOf(note.path), excerpt: matchExcerpt(excerpt(note.text), shown(note), 110) }));
}

export function catalogVaultNotes(notesText = '') {
  if (!app.dataset.open) return null;
  return buildNoteCatalog({ notes: vault.notes, folders: allFolders(), notesText });
}

export function listVaultNotes() {
  if (!app.dataset.open) return [];
  return vault.notes
    .filter((note) => !isDay(note))
    .map((note) => ({ id: note.id, path: note.path, name: nameOf(note.path), folder: folderOf(note.path) }))
    .sort((a, b) => a.path.localeCompare(b.path, 'pt-BR', { numeric: true }));
}

export function hasAppliedNoteSuggestion(suggestion) {
  if (!app.dataset.open) return false;
  return hasAppliedSuggestion(vault.notes, suggestion);
}

export async function applyNoteSuggestion(suggestion) {
  if (!app.dataset.open) throw new Error('O acervo de Notas não está aberto.');
  return applySuggestionInVault({
    vault,
    folders: allFolders(),
    uniquePath,
    expandTo,
    reindex,
    renderTree,
    onUpdated: (id) => { if (openId === id) renderNote(); },
  }, suggestion);
}

export async function flushNotes() {
  if (app.dataset.open) {
    const error = await vault.settle();
    if (error) throw error;
  }
}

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
