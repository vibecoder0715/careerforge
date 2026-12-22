import { randomBytes } from 'node:crypto';
import { kvs } from '@forge/kvs';

// Thin storage port. Production uses Forge KVS (site-scoped; secrets via kvs.setSecret, which is
// encrypted at rest). Unit tests and local scripts swap in MemoryStore with setStore().

export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  getSecret<T>(key: string): Promise<T | undefined>;
  setSecret<T>(key: string, value: T): Promise<void>;
  deleteSecret(key: string): Promise<void>;
}

class ForgeKvsStore implements KeyValueStore {
  get<T>(key: string) {
    return kvs.get<T>(key);
  }
  set<T>(key: string, value: T) {
    return kvs.set<T>(key, value);
  }
  delete(key: string) {
    return kvs.delete(key);
  }
  getSecret<T>(key: string) {
    return kvs.getSecret<T>(key);
  }
  setSecret<T>(key: string, value: T) {
    return kvs.setSecret<T>(key, value);
  }
  deleteSecret(key: string) {
    return kvs.deleteSecret(key);
  }
}

export class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, unknown>();
  readonly secrets = new Map<string, unknown>();
  async get<T>(key: string) {
    return structuredClone(this.data.get(key)) as T | undefined;
  }
  async set<T>(key: string, value: T) {
    this.data.set(key, structuredClone(value));
  }
  async delete(key: string) {
    this.data.delete(key);
  }
  async getSecret<T>(key: string) {
    return structuredClone(this.secrets.get(key)) as T | undefined;
  }
  async setSecret<T>(key: string, value: T) {
    this.secrets.set(key, structuredClone(value));
  }
  async deleteSecret(key: string) {
    this.secrets.delete(key);
  }
}

let active: KeyValueStore = new ForgeKvsStore();

export function store(): KeyValueStore {
  return active;
}
export function setStore(s: KeyValueStore): void {
  active = s;
}

// Forge KVS values are capped (~240 KB). Large blobs are split into chunks.
const CHUNK = 180_000;
export async function setLarge(key: string, text: string): Promise<void> {
  const parts = Math.max(1, Math.ceil(text.length / CHUNK));
  for (let i = 0; i < parts; i++) await active.set(`${key}#${i}`, text.slice(i * CHUNK, (i + 1) * CHUNK));
  await active.set(key, { chunks: parts });
}
export async function getLarge(key: string): Promise<string | undefined> {
  const meta = await active.get<{ chunks: number }>(key);
  if (!meta?.chunks) return undefined;
  let out = '';
  for (let i = 0; i < meta.chunks; i++) out += (await active.get<string>(`${key}#${i}`)) ?? '';
  return out;
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${randomBytes(5).toString('hex')}`;
}
