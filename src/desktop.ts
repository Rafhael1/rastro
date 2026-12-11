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

export function initializeStorage(diary: Diary, showStatus: (status: SaveStatus) => void) {
  const saved = new Map<string, string>();
  let inFlight: Promise<void> | undefined;

  function loadEntries(entries: Diary) {
    Object.assign(diary, entries);
    for (const [date, entry] of Object.entries(entries)) {
      saved.set(date, JSON.stringify(entry));
    }
  }

  async function writeChanges() {
    while (true) {
      const changes = new Map<string, string>();
      for (const [date, entry] of Object.entries(diary)) {
        const previous = saved.get(date);
        if (previous === undefined && !entry.notes && !entry.tasks.length && !entry.closing && !entry.attachments?.length) continue;
        const snapshot = JSON.stringify(entry);
        if (snapshot !== previous) changes.set(date, snapshot);
      }
      if (!changes.size) return;
      showStatus('saving');
      await invoke('save_diary', {
        changes: Object.fromEntries([...changes].map(([date, snapshot]) => [date, JSON.parse(snapshot)])),
      });
      for (const [date, snapshot] of changes) saved.set(date, snapshot);
    }
  }

  function flush() {
    inFlight ??= writeChanges().then(
      () => showStatus('saved'),
      (error: unknown) => {
        showStatus('error');
        throw error;
      },
    ).finally(() => { inFlight = undefined; });
    return inFlight;
  }

  return {
    async load() {
      showStatus('loading');
      loadEntries(await invoke<Diary>('load_diary'));
      const window = getCurrentWindow();
      const quit = async () => {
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
    async importFile(file: File) {
      const entries: unknown = JSON.parse(await file.text());
      await flush();
      await invoke('import_diary', { entries });
      loadEntries(await invoke<Diary>('load_diary'));
    },
    flush,
  };
}

type IntelligenceMode = 'resolve' | 'ask' | 'capture' | 'record' | 'plan' | 'unblock' | 'week' | 'draft';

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
