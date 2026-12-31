import { isEmptyDay } from '../backup.js';
import { mayCloseNotes } from './notes';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';

type DateKey = string;
type Attachment = { name: string; type: string; data: string };
type Task = {
  id: string;
  title: string;
  category: string;
  project?: string;
  status: 'open' | 'waiting' | 'blocked' | 'done' | 'moved';
  completedOn?: DateKey | null;
  blockedOn?: DateKey | null;
  unblockedOn?: DateKey | null;
  blockerReason?: string | null;
  completionNote?: string | null;
  reviewOn?: DateKey | null;
  deferrals?: number | null;
  movedTo?: DateKey | null;
  source?: { date: DateKey; text: string } | null;
  question?: string | null;
  person?: string | null;
  history?: { on: DateKey; kind: 'status' | 'review' | 'moved'; from?: string; to?: string }[];
  attachments?: Attachment[];
};

export type Diary = Record<DateKey, {
  notes: string;
  tasks: Task[];
  attachments?: Attachment[];
  closing?: { kind: 'decision' | 'task' | 'blocker'; text: string; context?: string; revisitOn?: DateKey }[];
}>;

type SaveStatus = 'loading' | 'saving' | 'saved' | 'error';

const menuBarKey = 'rastro.barraDeMenus';

export function keepsInMenuBar() {
  return localStorage.getItem(menuBarKey) === 'sim';
}

export function setKeepsInMenuBar(keep: boolean) {
  if (keep) localStorage.setItem(menuBarKey, 'sim');
  else localStorage.removeItem(menuBarKey);
}

export type SyncStatus = { available: boolean; key: string | null; syncedAt: number | null; pending: number };
type SyncOutcome = { status: SyncStatus; changes: { dates: string[]; reports: boolean } };
type SyncCommand = 'sync_now' | 'enable_sync' | 'join_sync' | 'rotate_sync_key';

let runSync: ((command: SyncCommand, args?: Record<string, unknown>) => Promise<SyncStatus>) | undefined;

/** Runs a sync command after saving and reloads the days it changed. */
export function synchronize(command: SyncCommand = 'sync_now', args?: Record<string, unknown>) {
  if (!runSync) throw new Error('O diário ainda não foi aberto.');
  return runSync(command, args);
}

export function initializeStorage(diary: Diary, showStatus: (status: SaveStatus) => void) {
  const saved = new Map<string, string>();
  let inFlight: Promise<void> | undefined;
  // Saves wait while a sync runs, so they never overwrite a merged day before it is reloaded.
  let syncing: Promise<unknown> | undefined;
  /** Days a sync changed while the editor had unsaved edits: the version those edits started from. */
  const pendingBases = new Map<string, string>();

  function loadEntries(entries: Diary) {
    Object.assign(diary, entries);
    for (const [date, entry] of Object.entries(entries)) {
      saved.set(date, JSON.stringify(entry));
    }
  }

  async function writeChanges() {
    while (true) {
      await syncing;
      const changes = new Map<string, string>();
      for (const [date, entry] of Object.entries(diary)) {
        const previous = saved.get(date);
        if (previous === undefined && !entry.notes && !entry.tasks.length && !entry.closing && !entry.attachments?.length) continue;
        const snapshot = JSON.stringify(entry);
        if (snapshot !== previous) changes.set(date, snapshot);
      }
      if (!changes.size) return;
      showStatus('saving');
      const bases = [...changes.keys()].filter((date) => pendingBases.has(date));
      const merged = await invoke<Diary>('save_diary', {
        changes: Object.fromEntries([...changes].map(([date, snapshot]) => [date, JSON.parse(snapshot)])),
        bases: Object.fromEntries(bases.map((date) => [date, JSON.parse(pendingBases.get(date)!)])),
      });
      for (const [date, snapshot] of changes) {
        saved.set(date, snapshot);
        pendingBases.delete(date);
      }
      const shown = [];
      for (const [date, day] of Object.entries(merged)) {
        if (JSON.stringify(diary[date]) === changes.get(date)) {
          diary[date] = day;
          saved.set(date, JSON.stringify(day));
          shown.push(date);
        } else {
          // Typed during this save: the next save merges again from what was sent.
          pendingBases.set(date, changes.get(date)!);
        }
      }
      if (shown.length) document.dispatchEvent(new CustomEvent('rastro:synced', { detail: { dates: shown, reports: false } }));
    }
  }

  function flush() {
    inFlight ??= writeChanges().then(
      () => {
        showStatus('saved');
        document.dispatchEvent(new Event('rastro:saved'));
      },
      (error: unknown) => {
        showStatus('error');
        throw error;
      },
    ).finally(() => { inFlight = undefined; });
    return inFlight;
  }

  async function reload({ dates, reports }: SyncOutcome['changes']) {
    if (!dates.length && !reports) return;
    const entries = await invoke<Diary>('load_diary');
    for (const date of dates) {
      const unsaved = JSON.stringify(diary[date]) !== saved.get(date);
      // Edits typed during the sync stay in the editor and are merged on the next save.
      if (unsaved) pendingBases.set(date, pendingBases.get(date) ?? saved.get(date) ?? 'null');
      else diary[date] = entries[date];
      saved.set(date, JSON.stringify(entries[date]));
    }
    document.dispatchEvent(new CustomEvent('rastro:synced', { detail: { dates, reports } }));
  }

  runSync = async (command, args) => {
    await flush();
    const run = invoke<SyncOutcome>(command, args).then(async (outcome) => {
      await reload(outcome.changes);
      return outcome.status;
    });
    syncing = run.catch(() => undefined);
    try {
      return await run;
    } catch (error) {
      throw new Error(typeof error === 'string' ? error : 'Não foi possível sincronizar.', { cause: error });
    } finally {
      syncing = undefined;
    }
  };

  return {
    async load() {
      showStatus('loading');
      loadEntries(await invoke<Diary>('load_diary'));
      const window = getCurrentWindow();
      const quit = async () => {
        if (!await mayCloseNotes()) return;
        try {
          await flush();
          await invoke('quit_app');
        } catch {
          showStatus('error');
        }
      };
      await window.onCloseRequested(async (event) => {
        event.preventDefault();
        if (!keepsInMenuBar()) return quit();
        try {
          await flush();
          await window.hide();
        } catch {
          showStatus('error');
        }
      });
      await listen('rastro:quit', quit);
      showStatus('saved');
    },
    /** Se um backup pode entrar: nenhum registro, resumo salvo ou linha do tempo. */
    async canImport() {
      return Object.values(diary).every(isEmptyDay) && !(await loadReports()).length && !(await loadSubjects()).length;
    },
    /** O Rust valida o arquivo e importa tudo ou nada. */
    async importFile(file: File) {
      const content = await file.text();
      await flush();
      try {
        await invoke('import_diary', { content });
      } catch (error) {
        throw new Error(typeof error === 'string' ? error : 'Não foi possível importar o arquivo.', { cause: error });
      }
      loadEntries(await invoke<Diary>('load_diary'));
      document.dispatchEvent(new Event('rastro:saved'));
    },
    flush,
  };
}

type IntelligenceMode = 'resolve' | 'ask' | 'record' | 'plan' | 'unblock' | 'week' | 'draft' | 'remember' | 'consolidate' | 'review' | 'rewrite';

export async function runIntelligence(mode: IntelligenceMode, context: Record<string, unknown>, signal?: AbortSignal) {
  signal?.throwIfAborted();
  try {
    const result = await invoke('run_intelligence', { mode, context });
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'Não foi possível executar a ação de IA.', { cause: error });
  }
}

/** Mesmo modelo e dimensões de EMBEDDING_MODEL e EMBEDDING_DIMENSIONS em intelligence.rs. */
export const embeddingDestination = 'à OpenAI';

export async function embeddingProfile() {
  return { model: 'text-embedding-3-small@512', threshold: 0.4 };
}

export async function embedTexts(texts: string[], signal?: AbortSignal) {
  signal?.throwIfAborted();
  try {
    const vectors = await invoke<number[][]>('embed_texts', { texts });
    signal?.throwIfAborted();
    return vectors;
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'Não foi possível indexar os trechos.', { cause: error });
  }
}

/** Abre o diálogo do sistema para salvar um arquivo de texto. Devolve `false` se o usuário cancelar. */
export async function saveFile(name: string, text: string) {
  try {
    return await invoke<boolean>('save_file', { name, text });
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'Não foi possível salvar o arquivo.', { cause: error });
  }
}

export type Report = {
  id: string;
  kind: 'week' | 'draft';
  periodStart: DateKey;
  periodEnd: DateKey;
  createdOn: DateKey;
  data: {
    audience?: string;
    items: { text: string; section?: string; sources: { date: DateKey; text: string; quote: string; taskId?: string }[] }[];
    finalText?: string;
  };
};

export function loadReports() {
  return invoke<Report[]>('load_reports');
}

export function saveReport(report: Report) {
  return invoke<void>('save_report', { report });
}

export function deleteReport(id: string) {
  return invoke<void>('delete_report', { id });
}

export type SubjectSource = { date: DateKey; quote: string; taskId?: string };

export type Subject = {
  id: string;
  name: string;
  aliases: string[];
  status: 'active' | 'archived';
  /** Ausente nos assuntos. Uma pessoa tem `kind: 'person'` e, opcionalmente, um papel. */
  kind?: 'person';
  role?: string;
  createdOn: DateKey;
  updatedOn: DateKey;
  summary?: { text: string; asOf: DateKey; sources: SubjectSource[] };
  timeline: { id: string; on: DateKey; text: string; sources: SubjectSource[] }[];
};

export function loadSubjects() {
  return invoke<Subject[]>('load_subjects');
}

export function saveSubjects(subjects: Subject[]) {
  return invoke<void>('save_subjects', { subjects });
}

export function onWindowFocus(listener: () => void) {
  return getCurrentWindow().onFocusChanged(({ payload: focused }) => {
    if (focused) listener();
  });
}

export function getSyncStatus() {
  return invoke<SyncStatus>('get_sync_status');
}

export async function leaveSync(command: 'disconnect_sync' | 'delete_cloud_data') {
  try {
    return await invoke<SyncStatus>(command);
  } catch (error) {
    throw new Error(typeof error === 'string' ? error : 'Não foi possível concluir a ação.', { cause: error });
  }
}
