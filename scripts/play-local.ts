// Loopback player with genuine live AI brain: either server-side API keys (`local`) or
// authenticated Atlassian Forge MCP OAuth (`forge`). Zero scripted fallbacks.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import { SimulationCartridgeSchema } from '../src/types/cartridge';
import { MemoryStore, setStore } from '../src/storage/store';
import { saveVaultSecret } from '../src/vault/secretVault';
import { npcRespond } from '../src/runtime/npcBridge';
import { evaluateAttempt } from '../src/runtime/aiEvaluator';
import { redactSecrets } from '../src/shared/secretPatterns';

const port = 5194;
const host = '127.0.0.1:' + port;
const root = resolve('static/app-ui/dist');
const mode = process.argv[2];
const types: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.json': 'application/json',
};
const turn = z.object({ npcId: z.string().max(60), spokenText: z.string(), mood: z.string(), action: z.string(), source: z.literal('llm'), model: z.string().optional() });

async function main() {
  await stat(resolve(root, 'index.html'));
  if (!['local', 'forge'].includes(mode)) throw Error('Choose local or forge (live AI is required).');
  process.env.CAREERFORGE_ALLOW_KEYPOOL = '0';
  const memory = new MemoryStore();
  setStore(memory);
  const bridge = new Client({ name: 'careerforge-player', version: '1.0.0' });
  let ref = '';
  if (mode === 'local') {
    // Pin the provider server-side. An imported file must never choose an environment variable.
    const openai = process.env.CF_OPENAI_KEY || process.env.OPENAI_API_KEY;
    const key = openai || process.env.CF_GEMINI_KEY || process.env.GEMINI_API_KEY;
    if (!key) throw Error('Set CF_OPENAI_KEY / OPENAI_API_KEY or CF_GEMINI_KEY / GEMINI_API_KEY in the server environment first.');
    ref = 'KEY_LOCAL_PLAYER';
    await saveVaultSecret({ varName: ref, provider: openai ? 'openai' : 'gemini', value: key });
  }
  if (mode === 'forge') {
    await bridge.connect(new StdioClientTransport({
      command: process.execPath, args: [resolve('node_modules/mcp-remote/dist/proxy.js'), 'https://mcp.atlassian.com/forge/3a01916a-9a4e-4d18-9431-8e5bca70c416'],
    }));
    const response = await bridge.listTools();
    if (!['play-colleague', 'grade-practice'].every(name => response.tools.some(t => t.name === name))) {
      await bridge.close();
      throw Error('This installation does not expose play-colleague and grade-practice. Check the release and MCP permissions.');
    }
  }
  let running = 0;
  const server = createServer(async (req, res) => {
    const send = (code: number, data: unknown) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    if (req.headers.host !== host) return send(403, {});
    if (req.method === 'GET') {
      try {
        const path = decodeURIComponent((req.url || '/').split('?')[0]);
        const file = resolve(root, '.' + (path === '/' ? '/index.html' : path));
        if (!file.startsWith(root + sep) || !types[extname(file)]) return send(404, {});
        const bytes = await readFile(file);
        res.writeHead(200, { 'Content-Type': types[extname(file)], 'X-Content-Type-Options': 'nosniff' });
        res.end(bytes);
      } catch { send(404, {}); }
      return;
    }
    if (req.method !== 'POST' || req.url !== '/api/practice' ||
        req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json') return send(403, {});
    if (running >= 3) return send(429, { error: 'Too many simultaneous AI requests. Wait a moment.' });
    running++;
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const part of req) {
        bytes += part.length;
        if (bytes > 1600000) return send(413, { error: 'Evidence payload exceeded 1.6 MB.' });
        chunks.push(part);
      }
      const { op, payload, cartridge } = JSON.parse(Buffer.concat(chunks).toString());
      const c = SimulationCartridgeSchema.parse(cartridge);
      const npcId = String(payload?.npcId ?? '');
      const userText = String(payload?.userText ?? '').slice(0, 1200);
      if (mode === 'forge') {
        if (op === 'evaluateAttempt') {
          const evidenceJson = JSON.stringify({
            stateMap: payload.stateMap,
            eventLog: payload.eventLog,
            dialogue: payload.dialogue,
            mailSent: payload.mailSent,
            ticketComments: payload.ticketComments,
            durationSec: payload.durationSec,
            transcript: payload.transcript,
          });
          const grade = await bridge.callTool({ name: 'grade-practice', arguments: { cartridgeId: c.id, evidenceJson } });
          const body = Array.isArray(grade.content) && grade.content.find(x => x.type === 'text')?.text;
          const card = (grade.structuredContent ?? (body ? JSON.parse(body) : null)) as Record<string, any> | null;
          if (card?.status === 'FAILED' && Array.isArray(card.errors) && card.errors[0]?.fix) {
            return send(502, { error: String(card.errors[0].fix) });
          }
          if (grade.isError || card?.cartridgeId !== c.id || !card?.layer1) return send(502, { error: 'Forge AI evaluator returned an error.' });
          return send(200, card);
        }
        if (op !== 'npcRespond') return send(400, { error: 'Unsupported practice op.' });
        const contextJson = JSON.stringify({
          history: payload.history,
          firedEvents: payload.firedEvents,
          currentMood: payload.currentMood,
          sceneFacts: payload.sceneFacts,
          progressFacts: payload.progressFacts,
          turnIndex: payload.turnIndex,
        });
        const r = await bridge.callTool({ name: 'play-colleague', arguments: { cartridgeId: c.id, npcId, userText, contextJson } });
        const text = Array.isArray(r.content) && r.content.find(x => x.type === 'text')?.text;
        const parsed = (r.structuredContent ?? (text ? JSON.parse(text) : null)) as Record<string, any> | null;
        if (parsed?.status === 'FAILED' && Array.isArray(parsed.errors) && parsed.errors[0]?.fix) {
          return send(502, { error: String(parsed.errors[0].fix) });
        }
        if (r.isError || !parsed) return send(502, { error: 'Forge colleague AI failed to respond.' });
        return send(200, turn.parse(parsed));
      }
      c.evaluatorConfig = { ...c.evaluatorConfig, secretRef: ref, fallbackSecretRefs: [] };
      c.inobCharacters = c.inobCharacters.map(n => ({ ...n, secretRef: ref, fallbackSecretRefs: [] }));
      if (op === 'npcRespond') {
        return send(200, await npcRespond({
          cartridge: c,
          npcId,
          userText,
          history: payload.history,
          firedEvents: payload.firedEvents,
          currentMood: payload.currentMood,
          sceneFacts: payload.sceneFacts,
          progressFacts: payload.progressFacts,
          turnIndex: payload.turnIndex,
        }));
      }
      if (op !== 'evaluateAttempt') return send(400, { error: 'Unsupported practice op.' });
      const card = await evaluateAttempt({
        practiceOnly: true,
        cartridge: c,
        stateMap: payload.stateMap,
        eventLog: payload.eventLog,
        dialogue: payload.dialogue,
        mailSent: payload.mailSent,
        ticketComments: payload.ticketComments,
        transcript: payload.transcript,
        durationSec: payload.durationSec,
      });
      await memory.delete('attempt:' + card.attemptId);
      return send(200, card);
    } catch (e) {
      const msg = redactSecrets(e instanceof Error ? e.message : 'Unable to process live AI request.').slice(0, 220);
      return send(502, { error: msg });
    }
    finally { running--; }
  });
  server.listen(port, '127.0.0.1', () => console.log('Open http://' + host + '/?brain=' + mode));
  process.once('SIGINT', () => { server.close(); void bridge.close(); });
}
main().catch(e => { console.error(e instanceof Error && /^(Set CF_|This installation|Choose )/.test(e.message) ? e.message : 'Player startup failed. Build the UI and check the selected connection.'); process.exitCode = 1; });
