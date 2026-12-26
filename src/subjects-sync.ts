import { isTauri, invoke } from '@tauri-apps/api/core';
import { hash } from '../notas/mesclar.js';
import { mergeSubjects, sameSubjects } from '../subjects.js';
import { loadSubjects, saveSubjects, type Subject } from './desktop';
import type { Json } from './web/sync-core';

/** Última versão compartilhada, base da mesclagem. Vale só para a chave que a gerou. */
const baseKey = 'rastro.assuntos.base';

type Cloud = { rev: number; value: { subjects: Subject[] } | null };

async function read(key: string): Promise<Cloud> {
  if (isTauri()) return invoke<Cloud>('sync_subjects');
  return (await import('./web/sync-engine')).cloudSubjects.read(key) as Promise<Cloud>;
}

async function write(key: string, rev: number, subjects: Subject[]) {
  const value = { subjects } as unknown as Json;
  if (isTauri()) return invoke<number>('sync_subjects', { update: [rev, value] });
  return (await import('./web/sync-engine')).cloudSubjects.write(key, rev, value);
}

/** Recebe, mescla e envia o acervo de assuntos. Roda depois de cada sincronização do diário. */
export async function syncSubjects(key: string) {
  const scope = await hash(key);
  const stored: { scope: string; subjects: Subject[] } | null = JSON.parse(localStorage.getItem(baseKey) ?? 'null');
  const base = stored?.scope === scope ? stored.subjects : null;
  const local = await loadSubjects();
  const { rev, value } = await read(key);
  const remote = value?.subjects ?? [];
  if (!value && base?.length) throw Error('As linhas do tempo remotas não estão disponíveis. Confira a chave de sincronização.');
  const result: Subject[] = mergeSubjects(base, local, remote);
  if (!sameSubjects(result, remote)) await write(key, rev, result);
  if (!sameSubjects(result, local)) await saveSubjects(result);
  localStorage.setItem(baseKey, JSON.stringify({ scope, subjects: result }));
}
