import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { KeyRound, Plug, Library, ShieldCheck, Trash2, Save, Plus, Play, BadgeCheck, Terminal } from 'lucide-react';
import { call, inForge } from '../api';
import type { CartridgeIndexEntry, ElementBinding, FinalizeResult, SecretMetadata, WorkspaceState } from '../types';
import { Banner, CodeLine, CopyButton, Pill } from '../components/ui';
import { asset } from '../theme/fonts';
import { agentConfigs, mcpBuildPrompt } from '../prompts';

interface Props {
  state: WorkspaceState;
  refresh: () => void;
  onPlay: (cartridgeId: string) => void;
}

const iconProps = { size: 20, color: 'var(--accent-clay)' } as const;
// Mirrors PROVIDER_CAPABILITY in src/vault/secretVault.ts (that module is server-only).
const PROVIDERS: Array<{ id: string; label: string; powers: string | null }> = [
  { id: 'gemini', label: 'Gemini', powers: 'AI' },
  { id: 'openai', label: 'OpenAI', powers: 'AI' },
  { id: 'elevenlabs', label: 'ElevenLabs', powers: 'Voice' },
  { id: 'tripo', label: 'Tripo3D', powers: '3D' },
  { id: 'meshy', label: 'Meshy', powers: '3D' },
  { id: 'custom', label: 'Custom', powers: null },
];
const POWERS_TEXT: Record<string, string> = { AI: 'colleague dialogue and grading', Voice: 'colleague voices', '3D': '3D model generation' };
const powersOf = (provider: string) => PROVIDERS.find((p) => p.id === provider)?.powers ?? null;
const ELEMENT_LABELS: Record<string, string> = {
  npc_dialogue: 'Colleague dialogue',
  evaluator: 'Scorecard grading',
  character_voice: 'Colleague voice',
  asset_3d: '3D model generation',
};
// Mirrors aliasOf in src/vault/secretVault.ts BUILT_IN_SLOTS (that module is server-only).
const ALIASES: Record<string, string> = { KEY_NPC_FAST: 'KEY_1', KEY_EVALUATOR: 'KEY_2' };
const VAR_RE = /^[A-Z][A-Z0-9_]{2,40}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,59}$/;

function PanelHead({ icon, title, desc, right }: { icon: ReactNode; title: string; desc?: string; right?: ReactNode }) {
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {icon}
          <h4 style={{ fontSize: 19, fontWeight: 800 }}>{title}</h4>
        </div>
        {right}
      </div>
      {desc && <p className="panel-desc">{desc}</p>}
    </>
  );
}

type Catalog = {
  rooms?: Array<{ id: string; label: string; anchors: string[] }>;
  props?: Array<{ id: string; label: string; placement: string; screen: boolean; standIn: boolean; status?: string }>;
  characters?: Array<{ id: string; label: string; dress?: string; status?: string }>;
};

export function CatalogVaultView({ state, refresh, onPlay }: Props) {
  return (
    <div className="page-container" id="vault-page">
      <h1 className="page-title">Catalog &amp; Vault</h1>
      <VaultPanel initial={state.vault.availableKeys} initialElements={state.vault.elements ?? []} onChanged={refresh} />
      <McpPanel state={state} />
      <CatalogPanel cartridges={state.cartridges} onPlay={onPlay} refresh={refresh} />
    </div>
  );
}

function VaultPanel({ initial, initialElements, onChanged }: { initial: SecretMetadata[]; initialElements: ElementBinding[]; onChanged: () => void }) {
  const [keys, setKeys] = useState<SecretMetadata[]>(initial);
  const [elements, setElements] = useState<ElementBinding[]>(initialElements);
  const [values, setValues] = useState<Record<string, string>>({});
  const [models, setModels] = useState<Record<string, string>>({});
  // Per variable, so one request finishing does not re-enable another row's controls.
  const [busy, setBusy] = useState<Record<string, true>>({});
  const startBusy = (id: string) => setBusy((b) => ({ ...b, [id]: true }));
  const endBusy = (id: string) =>
    setBusy((b) => {
      const next = { ...b };
      delete next[id];
      return next;
    });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'warn' | 'info'; text: string } | null>(null);
  const [draft, setDraft] = useState({ varName: '', provider: 'gemini', traits: '', value: '', model: '' });

  useEffect(() => setKeys(initial), [initial]);
  useEffect(() => setElements(initialElements), [initialElements]);
  const reload = async () => {
    const v = await call<{ availableKeys: SecretMetadata[]; elements?: ElementBinding[] }>('listVault');
    setKeys(v.availableKeys);
    if (v.elements) setElements(v.elements);
    onChanged();
  };

  async function save(varName: string, value: string, provider?: string, traits?: string, model?: string): Promise<boolean> {
    setMsg(null);
    if (value.trim().length < 8) {
      setMsg({ kind: 'warn', text: 'A secret value must be at least 8 characters.' });
      return false;
    }
    if (model && !MODEL_RE.test(model.trim())) {
      setMsg({ kind: 'warn', text: 'A model id uses 2-60 letters, digits, dots, dashes, underscores or colons.' });
      return false;
    }
    startBusy(varName);
    try {
      await call('saveVaultSecret', { varName, value, provider, traits, model: model?.trim() || undefined });
      setValues((v) => ({ ...v, [varName]: '' }));
      setMsg({ kind: 'ok', text: `${varName} saved encrypted. Its value will never be shown again, here or to any AI.` });
      await reload().catch(() => {});
      return true;
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
      return false;
    } finally {
      endBusy(varName);
    }
  }
  async function pinModel(varName: string) {
    const model = (models[varName] ?? '').trim();
    if (model && !MODEL_RE.test(model)) {
      setMsg({ kind: 'warn', text: 'A model id uses 2-60 letters, digits, dots, dashes, underscores or colons.' });
      return;
    }
    startBusy(varName);
    setMsg(null);
    try {
      const r = await call<{ varName: string; model: string }>('setVaultModel', { varName, model });
      setModels((m) => ({ ...m, [varName]: '' }));
      setMsg({ kind: 'ok', text: model ? `${varName} now uses model ${r.model}.` : `${varName} picks its model automatically again.` });
      await reload().catch(() => {});
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      endBusy(varName);
    }
  }
  async function remove(varName: string) {
    startBusy(varName);
    setMsg(null);
    try {
      await call('deleteVaultSecret', { varName });
      setMsg({ kind: 'info', text: `${varName} override removed. CareerForge falls back to the Forge environment variable or the scripted colleague replies.` });
      await reload();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      endBusy(varName);
    }
  }

  const newName = draft.varName.trim().toUpperCase();
  // Adding an existing name would replace its key and could silently change its provider.
  const nameTaken = keys.some((k) => k.varName === newName);
  return (
    <div className="panel" id="vault-panel">
      <PanelHead icon={<KeyRound {...iconProps} />} title="Secret variable vault" desc="Add API keys by name for each element: AI (Gemini, OpenAI), voice (ElevenLabs) and 3D (Tripo3D, Meshy). Agents bind elements to these names, with fallbacks. Keys are stored with Forge encrypted storage and used only on the server. Only Jira admins can change them." right={<span className="status-chip safe" id="vault-badge"><ShieldCheck size={12} style={{ verticalAlign: -2 }} /> AI sees variable name &amp; traits ONLY</span>} />
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      {!inForge && <Banner kind="info">The vault works inside Jira. In preview mode every colleague uses scripted replies.</Banner>}
      {elements.length > 0 && (
        <div className="vault-elements" id="vault-elements" aria-label="Which keys power which element">
          {elements.map((el) => (
            <div className="vault-element" key={el.element}>
              <strong>{ELEMENT_LABELS[el.element] ?? el.element}</strong>
              <span className="text-tertiary">{el.providers.map((p) => PROVIDERS.find((x) => x.id === p)?.label ?? p).join(' or ')}</span>
              <div className="inline" style={{ gap: 4, flexWrap: 'wrap' }}>
                {el.configured.map((v) => (
                  <span key={v} className="status-chip safe mono">{v}</span>
                ))}
                {!el.configured.length && <span className="status-chip">No key yet</span>}
              </div>
              <code className="vault-element-fields">{el.fields}</code>
            </div>
          ))}
        </div>
      )}
      {keys.map((k) => {
        // Alias rows share their canonical key: edit, pin and remove only on that row.
        const aliasOf = ALIASES[k.varName];
        return (
          <div className="setting-row vault-row" key={k.varName}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="inline" style={{ gap: 8 }}>
                <span className="label mono">{k.varName}</span>
                <span className="roadmap-chip">{PROVIDERS.find((p) => p.id === k.provider)?.label ?? k.provider}</span>
                {powersOf(k.provider) && <span className="roadmap-chip">{powersOf(k.provider)}</span>}
                {k.configured ? <span className="status-chip safe">Configured</span> : <span className="status-chip">Not set</span>}
                {aliasOf && <span className="status-chip">same key as {aliasOf}</span>}
              </div>
              <div className="desc">
                {k.traits.join(' · ') || 'no traits'}
                {k.model && k.model !== 'n/a' ? ` · model ${k.model}` : ''}
                {!powersOf(k.provider) ? ' · stored only, no built-in element calls this key' : ''}
              </div>
              {powersOf(k.provider) && !aliasOf && (
                <details className="vault-model">
                  <summary>Model</summary>
                  <div className="inline" style={{ gap: 6, marginTop: 6 }}>
                    <label className="sr-only" htmlFor={`model-${k.varName}`}>Model for {k.varName}</label>
                    <input id={`model-${k.varName}`} className="input" type="text" spellCheck={false} value={models[k.varName] ?? ''} onChange={(e) => setModels((m) => ({ ...m, [k.varName]: e.target.value.slice(0, 60) }))} placeholder="Empty = pick automatically" disabled={!inForge} />
                    <button className="btn-outlined" style={{ padding: '6px 10px', fontSize: 12.5 }} disabled={!inForge || !!busy[k.varName]} onClick={() => pinModel(k.varName)}>
                      {(models[k.varName] ?? '').trim() ? 'Pin model' : 'Use automatic'}
                    </button>
                  </div>
                </details>
              )}
            </div>
            {!aliasOf && (
              <div className="inline vault-input">
                <label className="sr-only" htmlFor={`secret-${k.varName}`}>New value for {k.varName}</label>
                <input id={`secret-${k.varName}`} className="input" type="password" autoComplete="new-password" spellCheck={false} value={values[k.varName] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [k.varName]: e.target.value }))} placeholder={k.configured ? 'Leave empty to keep the saved key' : 'Paste key'} disabled={!inForge} />
                <button className="btn-clay" style={{ padding: '7px 12px', fontSize: 13 }} disabled={!inForge || !!busy[k.varName] || !(values[k.varName] ?? '').trim()} onClick={() => save(k.varName, values[k.varName] ?? '')}>
                  <Save size={14} /> Save
                </button>
                {k.configured && (
                  <button className="btn-outlined" style={{ padding: '7px 10px', fontSize: 13 }} disabled={!inForge || !!busy[k.varName]} onClick={() => remove(k.varName)} aria-label={`Remove ${k.varName} override`} title="Remove the vault override">
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}

      <h4 className="section-title" style={{ fontSize: 16 }}>Add a variable</h4>
      <div className="vault-new">
        <div className="field">
          <label htmlFor="new-var">Variable name</label>
          <input id="new-var" type="text" value={draft.varName} onChange={(e) => setDraft({ ...draft, varName: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '') })} placeholder="KEY_SUPPORT_COACH" />
        </div>
        <div className="field">
          <label htmlFor="new-provider">Provider</label>
          <select id="new-provider" value={draft.provider} onChange={(e) => setDraft({ ...draft, provider: e.target.value, model: powersOf(e.target.value) ? draft.model : '' })}>
            {PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} · {p.powers ? POWERS_TEXT[p.powers] : 'stored only'}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="new-model">Model (optional)</label>
          <input id="new-model" type="text" spellCheck={false} value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value.slice(0, 60) })} placeholder={powersOf(draft.provider) ? 'Empty = pick automatically' : 'Not used'} disabled={!powersOf(draft.provider)} />
        </div>
        <div className="field">
          <label htmlFor="new-traits">Traits (comma-separated)</label>
          <input id="new-traits" type="text" value={draft.traits} onChange={(e) => setDraft({ ...draft, traits: e.target.value.slice(0, 120) })} placeholder="npc_dialogue, low_latency" />
        </div>
        <div className="field">
          <label htmlFor="new-value">Secret value</label>
          <input id="new-value" type="password" autoComplete="new-password" spellCheck={false} value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} placeholder="Paste key" />
        </div>
      </div>
      <div className="inline">
        <button
          className="btn-clay"
          disabled={!inForge || nameTaken || !VAR_RE.test(newName) || draft.value.trim().length < 8 || !!busy[newName]}
          onClick={async () => {
            // Keep what the admin typed if the save failed, so they can correct and retry.
            if (await save(newName, draft.value, draft.provider, draft.traits, draft.model)) setDraft({ varName: '', provider: 'gemini', traits: '', value: '', model: '' });
          }}
        >
          <Plus size={14} /> Add variable
        </button>
        <span className="hint">
          {nameTaken && `${newName} already exists. Paste the new value in its row above. To change its provider, remove it and add it again.`}
          {!nameTaken && powersOf(draft.provider) === 'AI' && `Agents can bind it as secretRef or in fallbackSecretRefs: "${newName || 'KEY_NAME'}". The chain is secretRef, its KEY_1/KEY_2 partner, then each fallback, on HTTP 429/503 or timeouts.`}
          {!nameTaken && powersOf(draft.provider) === 'Voice' && `Agents can bind it as ttsSecretRef or in ttsFallbackSecretRefs: "${newName || 'KEY_NAME'}". Browser speech is the last fallback.`}
          {!nameTaken && powersOf(draft.provider) === '3D' && `Agents can pass it as secretRef to generate-realistic-3d-asset: "${newName || 'KEY_NAME'}".`}
          {!nameTaken && !powersOf(draft.provider) && 'Custom keys are stored encrypted but no built-in element calls them.'}
        </span>
      </div>
    </div>
  );
}

function McpPanel({ state }: { state: WorkspaceState }) {
  const url = state.mcp.url;
  const agents = agentConfigs(url);
  return (
    <div className="panel" id="mcp-panel">
      <PanelHead icon={<Plug {...iconProps} />} title="Connect your coding agent (MCP)" desc="Your agent builds simulations through 10 CareerForge tools. It only ever receives aliased Jira context, contracts and variable names." />
      <CodeLine label="MCP server URL" text={url} />
      {!state.mcp.appId && <p className="hint">The real URL appears here after "forge deploy". It uses the UUID from app.id in manifest.yml.</p>}
      <ol className="cf-steps">
        <li>In Atlassian Administration, open Apps, then Sites, your site, Connected apps, CareerForge, and turn on its tools for external clients.</li>
        <li>Add the server to your agent with one of the configs below, then sign in with your Atlassian account when the browser opens.</li>
        <li>Give the agent the open-source skills pack: start with skills/intake-router/SKILL.md. It loads only the contracts it needs.</li>
        <li>Paste the build prompt. Progress and the 5 gates show up in Execution Feed.</li>
      </ol>
      {agents.map((a) => (
        <div className="setting-row agent-row" key={a.id}>
          <div className="inline" style={{ gap: 12, minWidth: 0, flex: 1 }}>
            {a.logo ? <img className="agent-logo" src={asset(a.logo)} alt="" /> : <span className="agent-logo agent-logo-fallback" aria-hidden><Terminal size={18} /></span>}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="label">{a.name}</div>
              <div className="desc">{a.where}</div>
              <details>
                <summary style={{ fontSize: 12 }}>Show config</summary>
                <div className="prompt-box">{a.snippet}</div>
              </details>
            </div>
          </div>
          <CopyButton text={a.snippet} label="Copy config" variant="outlined" />
        </div>
      ))}
      <div className="row-card" style={{ marginTop: 12 }}>
        <div>
          <strong>Build prompt</strong>
          <p>Works the same in every agent above. It tells the agent which tools to call and in what order.</p>
        </div>
        <CopyButton text={mcpBuildPrompt({ mcpUrl: url, projectKey: state.projectKey, draftId: state.latestDraftId })} label="Copy prompt" />
      </div>
    </div>
  );
}

type Tab = 'templates' | 'rooms' | 'characters' | 'props' | 'skins';
const SKIN_CARDS = [
  { id: 'windows', title: 'Windows', desc: 'Centered taskbar, Start menu, Mica windows.' },
  { id: 'macos', title: 'macOS', desc: 'Menu bar, dock with badges, traffic lights.' },
  { id: 'ubuntu', title: 'Ubuntu', desc: 'GNOME top bar, side dock, Activities grid.' },
];

function CatalogPanel({ cartridges, onPlay, refresh }: { cartridges: CartridgeIndexEntry[]; onPlay: (id: string) => void; refresh: () => void }) {
  const [tab, setTab] = useState<Tab>('templates');
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  // Per template, so one verification finishing does not re-enable another that is still running.
  const [verifying, setVerifying] = useState<Record<string, true>>({});
  const [results, setResults] = useState<Record<string, FinalizeResult | { status: 'ERROR'; message: string }>>({});

  useEffect(() => {
    call<Catalog>('getCatalog').then(setCatalog).catch(() => setCatalog({}));
  }, []);

  // A wrong response shape must render an empty tab, never crash the app.
  const rooms = Array.isArray(catalog?.rooms) ? catalog.rooms : [];
  const characters = Array.isArray(catalog?.characters) ? catalog.characters : [];
  const props = Array.isArray(catalog?.props) ? catalog.props : [];

  const templates = cartridges.filter((c) => c.origin === 'template');
  async function verify(id: string) {
    setVerifying((v) => ({ ...v, [id]: true }));
    try {
      const r = await call<FinalizeResult>('verifyCartridge', { cartridgeId: id });
      setResults((x) => ({ ...x, [id]: r }));
      refresh();
    } catch (e) {
      setResults((x) => ({ ...x, [id]: { status: 'ERROR', message: (e as Error).message } }));
    } finally {
      setVerifying((v) => {
        const next = { ...v };
        delete next[id];
        return next;
      });
    }
  }

  const tabs: Array<{ id: Tab; label: string; n?: number }> = [
    { id: 'templates', label: 'Templates', n: templates.length },
    { id: 'rooms', label: 'Rooms', n: catalog ? rooms.length : undefined },
    { id: 'characters', label: 'Characters', n: catalog ? characters.length : undefined },
    { id: 'props', label: 'Props', n: catalog ? props.length : undefined },
    { id: 'skins', label: 'OS skins', n: 3 },
  ];
  // WAI-ARIA tabs: arrows (wrapping), Home and End move selection and focus together.
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = tabs.findIndex((t) => t.id === tab);
    const last = tabs.length - 1;
    const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
    if (next < 0) return;
    e.preventDefault();
    const id = tabs[next]!.id;
    setTab(id);
    document.getElementById(`cat-tab-${id}`)?.focus();
  }

  return (
    <div className="panel" id="catalog-panel">
      <PanelHead icon={<Library {...iconProps} />} title="Workspace catalog" desc="Everything a cartridge can use. Agents pick from these ids; nothing is generated as primitive boxes." />
      <div className="segmented" role="tablist" aria-label="Catalog sections" style={{ marginBottom: 14 }} onKeyDown={onTabKey}>
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={`cat-tab-${t.id}`} aria-controls="cat-panel" aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
            {t.label}
            {t.n !== undefined ? ` (${t.n})` : ''}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="cat-panel" className="cat-panel" aria-labelledby={`cat-tab-${tab}`} tabIndex={0}>
        {tab === 'templates' && (
          <div className="catalog-grid">
            {templates.map((t) => {
              const r = results[t.id];
              return (
                <div key={t.id} className="catalog-card">
                  <div className="inline" style={{ gap: 6, marginBottom: 6 }}>
                    <span className="roadmap-chip">{t.domainPack}</span>
                    <span className="roadmap-chip">{t.skin}</span>
                    {t.gradingMode === 'SUPPORTIVE_PERMISSIVE' && <span className="roadmap-chip">supportive</span>}
                  </div>
                  <strong className="catalog-title">{t.title}</strong>
                  <p className="text-tertiary">{t.roomGlbId.replace(/_v\d+$/, '').replace(/_/g, ' ')}</p>
                  {r && (
                    <div style={{ marginTop: 6 }}>
                      {r.status === 'PASS' && <Pill kind="pass" label={`5/5 gates · ${r.verificationSummary.probe.connectivityMode.replace(/_/g, ' ')}`} />}
                      {r.status === 'FAILED' && <Pill kind="fail" label={`${r.errorCount} error(s)`} />}
                      {r.status === 'ERROR' && <span className="text-tertiary">{r.message}</span>}
                    </div>
                  )}
                  <div className="inline" style={{ marginTop: 10 }}>
                    <button className="btn-outlined" style={{ padding: '6px 12px', fontSize: 12.5 }} onClick={() => verify(t.id)} disabled={!!verifying[t.id] || !inForge} title={inForge ? 'Run the 5 verification gates' : 'Verification runs inside Jira'}>
                      <BadgeCheck size={14} /> {verifying[t.id] ? 'Verifying…' : 'Verify'}
                    </button>
                    <button className="btn-clay" style={{ padding: '6px 12px', fontSize: 12.5 }} onClick={() => onPlay(t.id)}>
                      <Play size={14} /> Play
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {tab === 'rooms' && (
          <div className="catalog-grid">
            {rooms.map((r) => (
              <div key={r.id} className="catalog-card">
                <strong className="catalog-title">{r.label}</strong>
                <p className="text-tertiary mono">{r.id}</p>
                <p className="text-tertiary">{Array.isArray(r.anchors) ? r.anchors.length : 0} character anchors</p>
              </div>
            ))}
          </div>
        )}
        {tab === 'characters' && (
          <div className="catalog-grid">
            {characters.map((c) => (
              <div key={c.id} className="catalog-card">
                <strong className="catalog-title">{c.label}</strong>
                <p className="text-tertiary mono">{c.id}</p>
                <div className="inline" style={{ gap: 6 }}>
                  {c.dress && <span className="roadmap-chip">{c.dress}</span>}
                  {c.status && <span className="roadmap-chip">{c.status.toLowerCase()}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
        {tab === 'props' && (
          <div className="catalog-grid">
            {props.map((p) => (
              <div key={p.id} className="catalog-card">
                <strong className="catalog-title">{p.label}</strong>
                <p className="text-tertiary mono">{p.id}</p>
                <div className="inline" style={{ gap: 6 }}>
                  <span className="roadmap-chip">{p.placement}</span>
                  {p.screen && <span className="roadmap-chip">live screen</span>}
                  {p.standIn && <span className="roadmap-chip">stand-in model</span>}
                  {p.status && <span className="roadmap-chip">{p.status.toLowerCase()}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
        {tab === 'skins' && (
          <div className="catalog-grid">
            {SKIN_CARDS.map((s) => (
              <div key={s.id} className="catalog-card">
                <div className={`skin-swatch skin-${s.id}`} aria-hidden>
                  <span />
                </div>
                <strong className="catalog-title">{s.title}</strong>
                <p className="text-tertiary">{s.desc}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
