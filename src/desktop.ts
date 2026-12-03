import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';

type DateKey = string;
type Attachment = { name: string; type: string; data: string };
type Task = {
  id: string;
  title: string;
  category: string;
  project?: string;
  status: 'open' | 'blocked' | 'done' | 'moved';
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
  attachments?: Attachment[];
};

export type Diary = Record<DateKey, {
  notes: string;
  tasks: Task[];
  attachments?: Attachment[];
  closing?: { kind: 'decision' | 'task' | 'blocker'; text: string }[];
}>;

type SaveStatus = 'loading' | 'saving' | 'saved' | 'error';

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
      await window.onCloseRequested(async (event) => {
        event.preventDefault();
        try {
          await flush();
          await window.destroy();
        } catch {
          showStatus('error');
        }
      });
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
