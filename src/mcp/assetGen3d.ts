// Optional secret-keyed realistic GLB generator (Tripo3D or Meshy). The prompt is PII-scrubbed
// first, the key is resolved server-side from the Vault by secretRef, and generated assets are
// registered in KVS (gen3d:registry). READY assets pass Gate 2 and stream to the browser through
// the fetchGeneratedAsset resolver (base64 chunks -> blob), so no extra CSP egress is needed.

import { randomBytes } from 'node:crypto';
import { allSlots, getSlot, pinnedModel, resolveSecret } from '../vault/secretVault';
import { scrubFreeText } from '../privacy/piiScrubber';
import { redactSecrets } from '../shared/secretPatterns';
import { store } from '../storage/store';
import { generatedRegistry, isUsableGenerated, type GeneratedAsset } from '../catalog/glbCatalog';

// Tripo v2 (/v2/openapi/task) shut down on 2026-10-31; v3 has one endpoint per capability.
const TRIPO = 'https://openapi.tripo3d.ai/v3';
const TRIPO_DEFAULT_MODEL = 'v3.1-20260211';
const MESHY = 'https://api.meshy.ai/openapi/v2/text-to-3d';
// Meshy deletes task outputs 3 days after the task finishes; keep an hour of margin.
const MESHY_OUTPUT_TTL_MS = 3 * 24 * 3_600_000 - 3_600_000;
export const MAX_GLB_BYTES = 9 * 1024 * 1024;
const GLB_CACHE_TTL_MS = 120_000;
const MAX_GLB_CACHE_ENTRIES = 2;
const glbChunkCache = new Map<string, { buf: Buffer; at: number }>();

export function clearGlbChunkCacheForTests(): void {
  glbChunkCache.clear();
}

async function saveRegistry(list: GeneratedAsset[]): Promise<GeneratedAsset[]> {
  const kept = list.slice(0, 40);
  await store().set('gen3d:registry', kept);
  return kept;
}

/** Applies per-asset patches onto a fresh read, so tasks registered meanwhile are never dropped. */
async function patchRegistry(patches: Map<string, Partial<GeneratedAsset>>): Promise<GeneratedAsset[]> {
  const fresh = await generatedRegistry();
  return saveRegistry(fresh.map((x) => (patches.has(x.glbModelId) ? { ...x, ...patches.get(x.glbModelId) } : x)));
}

/** Restricts GLB downloads to HTTPS URLs on the exact provider hosts declared in manifest.yml. */
export function isAllowedDownloadUrl(rawUrl: string | undefined, provider: 'tripo' | 'meshy'): boolean {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    if (provider === 'meshy') return h === 'assets.meshy.ai' || h === 'api.meshy.ai';
    return h === 'tripo3d.ai' || h.endsWith('.tripo3d.ai') || h === 'tripo3d.com' || h.endsWith('.tripo3d.com');
  } catch {
    return false;
  }
}

async function createTask(provider: 'tripo' | 'meshy', key: string, prompt: string, model?: string): Promise<string> {
  if (provider === 'tripo') {
    const res = await fetch(`${TRIPO}/generation/text-to-model`, { method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, model: model ?? TRIPO_DEFAULT_MODEL }), signal: AbortSignal.timeout(15000) });
    const body = (await res.json().catch(() => ({}))) as { code?: number; data?: { task_id?: string } };
    if (!res.ok || !body.data?.task_id) throw new Error(`Tripo task create failed (HTTP ${res.status})`);
    return body.data.task_id;
  }
  const res = await fetch(MESHY, { method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'preview', prompt, art_style: 'realistic', should_remesh: true }), signal: AbortSignal.timeout(15000) });
  const body = (await res.json().catch(() => ({}))) as { result?: string };
  if (!res.ok || !body.result) throw new Error(`Meshy task create failed (HTTP ${res.status})`);
  return body.result;
}

async function pollTask(provider: 'tripo' | 'meshy', key: string, taskId: string, timeoutMs = 8000): Promise<{ status: GeneratedAsset['status']; url?: string; expiresAt?: number }> {
  const url = provider === 'tripo' ? `${TRIPO}/tasks/${encodeURIComponent(taskId)}` : `${MESHY}/${encodeURIComponent(taskId)}`;
  const res = await fetch(url, { redirect: 'error', headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return { status: 'PENDING' };
  }
  if (provider === 'tripo') {
    const b = (await res.json()) as { data?: { status?: string; output?: { model_url?: string }; files_expired?: boolean; files_expire_at?: string } };
    const s = b.data?.status;
    if (s === 'success') {
      if (b.data?.files_expired === true || !b.data?.output?.model_url) return { status: 'FAILED' };
      const exp = Date.parse(String(b.data?.files_expire_at ?? ''));
      return { status: 'READY', url: b.data.output.model_url, ...(Number.isFinite(exp) ? { expiresAt: exp } : {}) };
    }
    if (s === 'failed' || s === 'cancelled' || s === 'banned' || s === 'expired') return { status: 'FAILED' };
    return { status: 'PENDING' };
  }
  const b = (await res.json()) as { status?: string; model_urls?: { glb?: string } };
  if (b.status === 'SUCCEEDED') return { status: 'READY', url: b.model_urls?.glb };
  if (b.status === 'FAILED' || b.status === 'CANCELED' || b.status === 'EXPIRED') return { status: 'FAILED' };
  return { status: 'PENDING' };
}

export async function generateRealistic3dAsset(input: { prompt: string; secretRef: string; category: string }) {
  const category = String(input.category).toLowerCase() === 'character' ? 'character' : 'prop';
  const secretRef = String(input.secretRef ?? '').trim();
  const slot = await getSlot(secretRef);
  // Any tripo or meshy variable works (built-in or one an admin added), whatever its traits.
  if (!slot || (slot.provider !== 'tripo' && slot.provider !== 'meshy')) {
    const fit = (await allSlots()).filter((s) => s.provider === 'tripo' || s.provider === 'meshy').map((s) => s.varName);
    return { status: 'INVALID_SECRET_REF', fix: `Use a tripo or meshy Vault variable: ${fit.join(', ') || 'KEY_3D_TRIPO, KEY_3D_MESHY'}.` };
  }
  const secret = await resolveSecret(secretRef);
  if (!secret) return { status: 'NOT_CONFIGURED', fix: `${secretRef} has no value. A Jira admin can add it in CareerForge Studio > Catalog & Vault. Keep using a bundled catalog stand-in meanwhile.` };
  const cleanedPrompt = scrubFreeText(String(input.prompt ?? '')).trim();
  if (cleanedPrompt.length < 3) return { status: 'INVALID_PROMPT', fix: 'Describe the 3D prop or character in at least 3 characters.' };
  const prompt = `Realistic, photographic, game-ready ${category === 'character' ? 'human character, neutral A-pose' : 'workplace prop'}: ${cleanedPrompt.slice(0, 500)}`;
  const provider = slot.provider;
  try {
    const taskId = await createTask(provider, secret.value, prompt, await pinnedModel(secretRef));
    const id = randomBytes(4).toString('hex');
    const asset: GeneratedAsset = { assetId: `gen_${id}`, glbModelId: `gen_${category}_${id}`, category, provider, secretRef, status: 'PENDING', taskId, promptAlias: prompt.slice(0, 160), createdAt: Date.now(), updatedAt: Date.now() };
    // Register the paid task before anything else can time out; generation takes minutes, so
    // list-realistic-glb-catalog refreshes it later instead of this invocation waiting (25 s limit).
    // Fresh read right before the write (task creation above can take seconds).
    await saveRegistry([asset, ...(await generatedRegistry())]);
    return {
      status: asset.status,
      glbModelId: asset.glbModelId,
      category,
      provider,
      note: 'Generation takes a few minutes. Call list-realistic-glb-catalog later; use glbModelId once its status is READY and keep a bundled stand-in until then.',
    };
  } catch (e) {
    return { status: 'FAILED', error: redactSecrets(String((e as Error)?.message ?? e), [secret.value]) };
  }
}

/** Refresh PENDING entries (called from list-realistic-glb-catalog). */
export async function refreshPendingAssets(): Promise<GeneratedAsset[]> {
  const list = await generatedRegistry();
  const pending = list.filter((x) => x.status === 'PENDING' && Date.now() - x.createdAt < 3_600_000).slice(0, 3);
  if (!pending.length) return list;
  const updates = new Map<string, Partial<GeneratedAsset>>();
  // Parallel, short polls: this runs inside catalog listings and must stay well under 25 s.
  await Promise.allSettled(
    pending.map(async (a) => {
      // Poll with the key that created the task (a task id is only valid for its own account).
      const ref = a.secretRef && (await getSlot(a.secretRef))?.provider === a.provider ? a.secretRef : a.provider === 'tripo' ? 'KEY_3D_TRIPO' : 'KEY_3D_MESHY';
      const secret = await resolveSecret(ref);
      if (!secret) return;
      const r = await pollTask(a.provider, secret.value, a.taskId, 4000);
      if (r.status === a.status) return;
      const now = Date.now();
      const expiresAt = r.expiresAt ?? (r.status === 'READY' && a.provider === 'meshy' ? now + MESHY_OUTPUT_TTL_MS : undefined);
      updates.set(a.glbModelId, { status: r.status, remoteUrl: r.url, updatedAt: now, ...(expiresAt ? { expiresAt } : {}) });
    }),
  );
  if (!updates.size) return list;
  // Only entries still PENDING take a poll result, so a concurrent READY/FAILED write is not undone.
  const fresh = await generatedRegistry();
  return saveRegistry(fresh.map((x) => (x.status === 'PENDING' && updates.has(x.glbModelId) ? { ...x, ...updates.get(x.glbModelId) } : x)));
}

async function markFailed(a: GeneratedAsset, reason: string, sizeBytes?: number): Promise<{ error: string }> {
  await patchRegistry(new Map([[a.glbModelId, { status: 'FAILED', failureReason: reason, updatedAt: Date.now(), ...(sizeBytes ? { sizeBytes } : {}) }]]));
  return { error: reason };
}

/** Reads a response body, stopping as soon as it exceeds max bytes (returns null then). */
async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > max ? null : buf;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts, total);
}

/** Streams a READY generated GLB to the browser as base64 chunks (backend egress only). */
export async function fetchGeneratedAssetChunk(glbModelId: string, chunk: number): Promise<{ base64: string; chunks: number } | { error: string }> {
  const a = (await generatedRegistry()).find((x) => x.glbModelId === glbModelId && x.status === 'READY' && x.remoteUrl);
  if (!a?.remoteUrl) return { error: 'Asset not ready' };
  const expired = 'The provider has deleted this generated model (download links expire). Generate it again or use a bundled stand-in.';
  if (!isUsableGenerated(a)) return markFailed(a, expired);
  if (!isAllowedDownloadUrl(a.remoteUrl, a.provider)) return markFailed(a, 'Untrusted asset download host rejected.');

  const size = 3_000_000;
  const serveBuffer = (buf: Buffer) => {
    const chunks = Math.max(1, Math.ceil(buf.length / size));
    const rawIdx = Number.isFinite(chunk) ? Math.floor(chunk) : 0;
    const i = Math.max(0, Math.min(chunks - 1, rawIdx));
    return { base64: buf.subarray(i * size, (i + 1) * size).toString('base64'), chunks };
  };
  const cached = glbChunkCache.get(glbModelId);
  if (cached && Date.now() - cached.at < GLB_CACHE_TTL_MS) return serveBuffer(cached.buf);

  let res: Response;
  try {
    res = await fetch(a.remoteUrl, { redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (res.status === 403 && a.provider === 'tripo') {
      // Tripo returns short-lived signed links: ask the task for a fresh one and retry once.
      await res.body?.cancel().catch(() => undefined);
      const ref = a.secretRef && (await getSlot(a.secretRef))?.provider === 'tripo' ? a.secretRef : 'KEY_3D_TRIPO';
      const secret = await resolveSecret(ref);
      const fresh = secret ? await pollTask('tripo', secret.value, a.taskId, 4000).catch(() => null) : null;
      if (fresh?.status === 'READY' && isAllowedDownloadUrl(fresh.url, 'tripo')) {
        await patchRegistry(new Map([[a.glbModelId, { remoteUrl: fresh.url, updatedAt: Date.now(), ...(fresh.expiresAt ? { expiresAt: fresh.expiresAt } : {}) }]]));
        res = await fetch(fresh.url!, { redirect: 'error', signal: AbortSignal.timeout(15000) });
      }
    }
  } catch (e) {
    return { error: redactSecrets(`Download failed: ${(e as Error)?.message ?? e}`) };
  }
  if (res.status === 403 || res.status === 404 || res.status === 410) {
    await res.body?.cancel().catch(() => undefined);
    return markFailed(a, `${expired} (HTTP ${res.status})`);
  }
  if (!res.ok) return { error: `Download failed (${res.status})` };
  const tooLarge = (n?: number) => `Generated model is ${n ? `${(n / 1024 / 1024).toFixed(1)} MB` : 'larger than the limit'}; the limit is ${MAX_GLB_BYTES / 1024 / 1024} MB. Generate a simpler model or use a bundled stand-in.`;
  const declared = Number(res.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > MAX_GLB_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    return markFailed(a, tooLarge(declared), declared);
  }
  let buf: Buffer | null;
  try {
    buf = await readCapped(res, MAX_GLB_BYTES);
  } catch (e) {
    return { error: redactSecrets(`Download failed: ${(e as Error)?.message ?? e}`) };
  }
  if (!buf) return markFailed(a, tooLarge());
  if (a.sizeBytes !== buf.length) await patchRegistry(new Map([[a.glbModelId, { sizeBytes: buf.length }]]));
  if (glbChunkCache.size >= MAX_GLB_CACHE_ENTRIES) glbChunkCache.delete(glbChunkCache.keys().next().value!);
  glbChunkCache.set(glbModelId, { buf, at: Date.now() });
  return serveBuffer(buf);
}
