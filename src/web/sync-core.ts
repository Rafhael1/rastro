// Chave, cifra e mesclagem da sincronização, no mesmo formato de src-tauri/src/sync.rs.
// Um dispositivo web e um desktop usam a mesma chave RSTR-… e abrem os registros um do outro.
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const PREFIX = 'RSTR';
const KEY_BYTES = 20;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const NOTES_SEPARATOR = '\n\n— Anotações mescladas de dois dispositivos —\n';
const DAMAGED = 'Um registro sincronizado não pôde ser aberto com esta chave. Confira a chave usada.';

const utf8 = new TextEncoder();

// ---------------------------------------------------------------- codificação

function base32(bytes: Uint8Array) {
  let bits = 0, value = 0, output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return bits ? output + BASE32[(value << (5 - bits)) & 31] : output;
}

function fromBase32(text: string) {
  if (text.length * 5 !== KEY_BYTES * 8) return undefined;
  const bytes = new Uint8Array(KEY_BYTES);
  let bits = 0, value = 0, index = 0;
  for (const char of text) {
    const digit = BASE32.indexOf(char);
    if (digit < 0) return undefined;
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bytes[index++] = (value >>> (bits - 8)) & 255;
      bits -= 8;
    }
  }
  return bytes;
}

export function toBase64(bytes: Uint8Array) {
  let binary = '';
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(text: string) {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

// ---------------------------------------------------------------- chave e cifra

/** `RSTR-XXXX-…`: 160 bits em base32, em grupos de quatro caracteres. */
export function formatKey(bytes: Uint8Array) {
  return [PREFIX, ...base32(bytes).match(/.{1,4}/g)!].join('-');
}

export function newKey() {
  return formatKey(crypto.getRandomValues(new Uint8Array(KEY_BYTES)));
}

export function parseKey(key: string) {
  const compact = key.replace(/[\s-]/g, '').toUpperCase();
  if (!compact.startsWith(PREFIX)) throw new Error('A chave de sincronização começa com RSTR-.');
  const bytes = fromBase32(compact.slice(PREFIX.length));
  if (!bytes) throw new Error('Chave de sincronização inválida. Confira os caracteres digitados.');
  return bytes;
}

export type Keys = { vaultId: string; authToken: string; encryption: Uint8Array };

/** HKDF-SHA256 com o sal `rastro-sync-v1`: identificador do cofre, token e chave de cifra. */
export async function deriveKeys(key: string, salt = 'rastro-sync-v1'): Promise<Keys> {
  const secret = await crypto.subtle.importKey('raw', parseKey(key), 'HKDF', false, ['deriveBits']);
  const expand = async (info: string, bytes: number) => new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8.encode(salt), info: utf8.encode(info) }, secret, bytes * 8));
  const [vault, auth, encryption] = await Promise.all([expand('vault', 16), expand('auth', 32), expand('encrypt', 32)]);
  return { vaultId: hex(vault), authToken: hex(auth), encryption };
}

/** O contexto autenticado impede trocar um registro cifrado por outro do mesmo cofre. */
const context = (keys: Keys, kind: string, id: string) => utf8.encode(`${keys.vaultId}|${kind}|${id}`);

export function encrypt(keys: Keys, kind: string, id: string, plaintext: string) {
  const nonce = crypto.getRandomValues(new Uint8Array(24));
  const sealed = xchacha20poly1305(keys.encryption, nonce, context(keys, kind, id)).encrypt(utf8.encode(plaintext));
  return { nonce: toBase64(nonce), payload: toBase64(sealed) };
}

export function decrypt(keys: Keys, kind: string, id: string, nonce: string, payload: string): Json {
  try {
    const nonceBytes = fromBase64(nonce);
    if (nonceBytes.length !== 24) throw new Error();
    const opened = xchacha20poly1305(keys.encryption, nonceBytes, context(keys, kind, id)).decrypt(fromBase64(payload));
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(opened));
  } catch {
    throw new Error(DAMAGED);
  }
}

// ---------------------------------------------------------------- mesclagem

/** JSON com as chaves ordenadas, para comparar valores como o serde_json::Value do Rust. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item ?? null)).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

const field = (value: Json, name: string): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? value[name] ?? null : null;

/** Lado que mudou em relação à base, ou `undefined` quando os dois mudaram de forma diferente. */
function pick(base: Json | undefined, local: Json, remote: Json) {
  if (same(local, remote) || (base !== undefined && same(base, local))) return remote;
  if (base !== undefined && same(base, remote)) return local;
  return undefined;
}

function mergeNotes(base: Json | undefined, local: Json, remote: Json): Json {
  const chosen = pick(base, local, remote);
  if (chosen !== undefined) return chosen;
  const [mine, theirs] = [typeof local === 'string' ? local : '', typeof remote === 'string' ? remote : ''];
  if (!mine) return remote;
  if (!theirs) return local;
  return theirs + NOTES_SEPARATOR + mine;
}

function mergeAttachments(base: Json | undefined, local: Json, remote: Json): Json {
  const chosen = pick(base, local, remote);
  if (chosen !== undefined) return chosen;
  const merged = Array.isArray(remote) ? [...remote] : [];
  for (const item of Array.isArray(local) ? local : []) {
    if (!merged.some((existing) => same(existing, item))) merged.push(item);
  }
  return merged;
}

function tasksById(value: Json | undefined) {
  const tasks = new Map<string, Json>();
  for (const task of Array.isArray(value) ? value : []) {
    const id = field(task, 'id');
    if (typeof id === 'string') tasks.set(id, task);
  }
  return tasks;
}

/** Mescla tarefas pelo ID. A ordem remota vem primeiro e as novas deste dispositivo depois. */
function mergeTasks(base: Json | undefined, local: Json, remote: Json): Json {
  const baseTasks = tasksById(base);
  const localTasks = tasksById(local);
  const remoteIds = new Set(tasksById(remote).keys());
  const merged: Json[] = [];
  for (const task of Array.isArray(remote) ? remote : []) {
    const id = String(field(task, 'id') ?? '');
    const [mine, original] = [localTasks.get(id), baseTasks.get(id)];
    // Mudou nos dois lados: a versão remota prevalece.
    if (mine !== undefined) merged.push(pick(original, mine, task) ?? task);
    // Excluída aqui e intocada lá: a exclusão vale.
    else if (original === undefined || !same(original, task)) merged.push(task);
  }
  for (const task of Array.isArray(local) ? local : []) {
    const id = String(field(task, 'id') ?? '');
    if (remoteIds.has(id)) continue;
    const original = baseTasks.get(id);
    // Excluída lá e intocada aqui: a exclusão vale.
    if (original === undefined || !same(original, task)) merged.push(task);
  }
  return merged;
}

export function mergeDay(base: Json | undefined, local: Json, remote: Json): Json {
  const parts = (name: string) =>
    [base === undefined ? undefined : field(base, name), field(local, name), field(remote, name)] as const;
  const [baseClosing, localClosing, remoteClosing] = parts('closing');
  const closing = pick(baseClosing, localClosing, remoteClosing) ?? remoteClosing;
  const day: { [key: string]: Json } = {
    notes: mergeNotes(...parts('notes')),
    attachments: mergeAttachments(...parts('attachments')),
    tasks: mergeTasks(...parts('tasks')),
  };
  if (closing !== null) day.closing = closing;
  return day;
}
