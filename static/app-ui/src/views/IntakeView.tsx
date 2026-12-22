import { useEffect, useMemo, useRef, useState } from 'react';
import { Database, ShieldCheck, Copy, ArrowRight, Upload, Mic, MicOff, Link2, Hammer, Play, CheckCircle2, CircleHelp, X, FileText, ChevronDown } from 'lucide-react';
import { isWhitelistedEmbed } from '@shared/osContract';
import { call, copyText, inForge } from '../api';
import type { FinalizeResult, OsSkin, ScrubView, WorkspaceState } from '../types';
import type { Page } from '../components/Sidebar';
import { Banner, Modal, Pill, Slideshow } from '../components/ui';
import { mcpBuildPrompt } from '../prompts';
import { startListening, speechRecognitionSupported, type Listener } from '../engine3d/voice';

const HOME_SLIDES = ['images/slide-1.jpg', 'images/slide-2.jpg', 'images/slide-3.jpg', 'images/slide-4.jpg', 'images/slide-5.jpg'];
const SKINS: Array<{ id: OsSkin; title: string; desc: string }> = [
  { id: 'windows', title: 'Windows', desc: 'Taskbar, Start menu and snap-style windows.' },
  { id: 'macos', title: 'macOS', desc: 'Menu bar, dock and traffic-light windows.' },
  { id: 'ubuntu', title: 'Ubuntu', desc: 'GNOME top bar, side dock and Activities.' },
];
const MAX_SOP_CHARS = 12_000;

interface Props {
  state: WorkspaceState;
  refresh: () => void;
  navigate: (p: Page) => void;
  scrub: ScrubView | null;
  setScrub: (s: ScrubView | null) => void;
  onPlay: (cartridgeId: string) => void;
}

interface Sop { name: string; text: string }

/** Home + Intake: hero with the 3 primary actions, Jira picker, supplements, clarification cards, compile. */
export function IntakeView({ state, refresh, navigate, scrub, setScrub, onPlay }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'warn' | 'info'; text: string } | null>(null);
  const [promptModal, setPromptModal] = useState<string | null>(null);
  const [projects, setProjects] = useState<Array<{ key: string; name: string }> | null>(null);
  const [projectKey, setProjectKey] = useState<string>(state.projectKey ?? '');
  const [issues, setIssues] = useState<Array<{ key: string; summary: string; type?: string; status?: string }>>([]);
  const [loadingIssues, setLoadingIssues] = useState(false);
  const [picked, setPicked] = useState<string[]>(state.issueKey ? [state.issueKey] : []);
  const [sops, setSops] = useState<Sop[]>([]);
  const [embedUrl, setEmbedUrl] = useState('');
  const [layman, setLayman] = useState('');
  const [interim, setInterim] = useState('');
  const [listening, setListening] = useState(false);
  const listener = useRef<Listener | null>(null);
  const [dragOver, setDragOver] = useState(false);
  // Clarification answers (4-item sufficiency checklist).
  const [roleTitle, setRoleTitle] = useState('');
  const [skin, setSkin] = useState<OsSkin | null>(null);
  const [leadRole, setLeadRole] = useState('');
  const [domainPack, setDomainPack] = useState('');
  const [includePitch, setIncludePitch] = useState(false);
  const [compiled, setCompiled] = useState<FinalizeResult | null>(null);

  useEffect(() => () => listener.current?.stop(), []);

  useEffect(() => {
    if (!inForge) return;
    call<Array<{ key: string; name: string }>>('listProjects').then(setProjects).catch(() => setProjects([]));
  }, []);

  useEffect(() => {
    if (!inForge || !projectKey) {
      setIssues([]);
      setLoadingIssues(false);
      return;
    }
    let live = true;
    setLoadingIssues(true);
    call<typeof issues>('listIssues', { projectKey })
      .then((r) => live && setIssues(r))
      .catch(() => live && setIssues([]))
      .finally(() => live && setLoadingIssues(false));
    return () => {
      live = false;
    };
  }, [projectKey]);

  useEffect(() => {
    if (!scrub) return;
    setRoleTitle((r) => r || scrub.workflowIR.extractedRoleHint || '');
    setDomainPack((d) => d || scrub.workflowIR.suggestedDomain || 'custom');
  }, [scrub]);

  const supplementalText = useMemo(() => {
    const parts = sops.map((s) => `# SOP: ${s.name}\n${s.text}`);
    if (layman.trim()) parts.push(`# Trainer request\n${layman.trim()}`);
    return parts.join('\n\n').slice(0, MAX_SOP_CHARS * 2);
  }, [sops, layman]);

  const embedOk = !embedUrl.trim() || isWhitelistedEmbed(embedUrl.trim());

  async function run(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  const afterScrub = (r: ScrubView) => {
    setScrub(r);
    setCompiled(null);
    setSkin(null);
    setRoleTitle(r.workflowIR.extractedRoleHint || '');
    setDomainPack(r.workflowIR.suggestedDomain || 'custom');
    setMsg({ kind: 'ok', text: `Extracted ${r.workflowIR.steps.length} workflow steps and aliased ${r.telemetry.entitiesAliased} sensitive values. The AI context is ${r.telemetry.savingsPct}% smaller than the raw Jira data.` });
    refresh();
  };

  const loadSample = () => run('sample', async () => afterScrub(await call<ScrubView>('seedSampleWorkspace', { supplementalText })));
  const runScrub = () =>
    run('scrub', async () => {
      if (!projectKey && !picked.length) {
        // Nothing picked yet: take the user to the picker instead of showing an error.
        const picker = document.getElementById('jira-picker');
        picker?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        document.getElementById('project-select')?.focus({ preventScroll: true });
        if (!inForge) throw new Error('Pick a Jira project (and optionally issues) inside Jira, or load the sample workspace.');
        return;
      }
      afterScrub(await call<ScrubView>('runScrubPreview', { projectKey: projectKey || undefined, issueKeys: picked.join(','), supplementalText }));
    });
  const copyPrompt = async () => {
    const text = mcpBuildPrompt({ mcpUrl: state.mcp.url, projectKey: projectKey || state.projectKey, issueKeys: picked, draftId: scrub?.draftId ?? state.latestDraftId, layman });
    await copyText(text);
    setPromptModal(text);
  };

  async function addFiles(files: FileList | File[]) {
    const incoming = Array.from(files);
    const out: Sop[] = [];
    const rejected: string[] = [];
    for (const f of incoming.slice(0, 5)) {
      if (!/\.(md|markdown|txt)$/i.test(f.name) || f.size > 256_000) {
        rejected.push(f.name);
        continue;
      }
      out.push({ name: f.name.slice(0, 80), text: (await f.text()).slice(0, MAX_SOP_CHARS) });
    }
    const combined = [...sops.filter((x) => !out.some((o) => o.name === x.name)), ...out];
    const overCap = incoming.length > 5 || combined.length > 5;
    setSops(combined.slice(0, 5));
    if (rejected.length && overCap) setMsg({ kind: 'warn', text: `Skipped ${rejected.join(', ')} (.md/.txt <= 250 KB only) and kept the 5-file SOP limit.` });
    else if (rejected.length) setMsg({ kind: 'warn', text: `Skipped ${rejected.join(', ')}. Only .md and .txt files up to 250 KB are read.` });
    else if (overCap) setMsg({ kind: 'warn', text: 'Kept the first 5 SOP files (5-file limit).' });
  }

  function toggleMic() {
    if (listening) {
      listener.current?.stop();
      listener.current = null;
      setListening(false);
      setInterim('');
      return;
    }
    const base = layman.trim();
    listener.current = startListening({
      onText: (finalText, partial) => {
        setLayman([base, finalText].filter(Boolean).join(' '));
        setInterim(partial);
      },
      onError: (m) => {
        setMsg({ kind: 'warn', text: m });
        setListening(false);
      },
      onEnd: () => setListening(false),
    });
    setListening(!!listener.current);
  }

  // 4-item sufficiency checklist (skills/intake-router): Role, OS skin, >=3 Gherkin tasks, >=1 colleague.
  const ir = scrub?.workflowIR;
  const workSteps = ir ? ir.steps.filter((s) => !/epic/i.test(s.type ?? '')).length || ir.steps.length : 0;
  const plannedTasks = Math.min(workSteps, 6) + 1 + (includePitch || (embedUrl && embedOk) ? 1 : 0);
  const people = ir ? ir.stakeholders.filter((s) => s.startsWith('[PERSON_')).length : 0;
  const checklist = ir
    ? [
        { id: 'role', ok: !!roleTitle.trim(), label: 'Role', detail: roleTitle.trim() || 'Missing' },
        { id: 'skin', ok: !!skin, label: 'OS skin', detail: skin ? SKINS.find((s) => s.id === skin)!.title : 'Not chosen yet' },
        { id: 'tasks', ok: workSteps >= 2 && plannedTasks >= 3, label: '3+ Gherkin tasks', detail: `${plannedTasks} planned from ${workSteps} Jira steps` },
        { id: 'people', ok: people > 0 || !!leadRole.trim(), label: '1+ colleague', detail: people > 0 ? `${people} aliased stakeholder${people === 1 ? '' : 's'}` : leadRole.trim() || 'No stakeholder found' },
      ]
    : [];
  const ready = checklist.length > 0 && checklist.every((c) => c.ok) && embedOk;

  const compile = () =>
    run('compile', async () => {
      if (!scrub) throw new Error('Run the PII scrub first.');
      const res = await call<FinalizeResult>('quickCompile', { draftId: scrub.draftId, domainPack, skin, roleTitle: roleTitle.trim(), embedUrl: embedUrl.trim() || undefined, includePitch, leadRole: leadRole.trim() || undefined });
      setCompiled(res);
      refresh();
      if (res.status === 'PASS') setMsg({ kind: 'ok', text: 'All 5 verification gates passed. Your simulation is ready to play.' });
      else setMsg({ kind: 'error', text: `Verification found ${res.errorCount} problem(s). Details are below and in the Execution Feed.` });
    });

  return (
    <div className="home-page-container" id="intake-page">
      <Slideshow slides={HOME_SLIDES} opacity={0.3} className="home-slideshow" />
      <div className="home-centered intake-centered">
      <div className="hero intake-hero">
        <h1 className="hero-headline">
          Turn Jira workflows into
          <br />
          safe 3D simulations.
        </h1>
        <p className="hero-motto">Forge any career simulations, for businesses.</p>
        <div className="hero-actions">
          <button type="button" className="btn-clay pill-primary" id="load-sample" onClick={loadSample} disabled={!!busy}>
            <Database size={15} />
            <span>{busy === 'sample' ? 'Loading sample…' : 'Load Sample Enterprise Workspace'}</span>
            <ArrowRight size={15} />
          </button>
          <button type="button" className="btn-outlined pill-secondary" id="run-scrub" onClick={runScrub} disabled={!!busy}>
            <ShieldCheck size={16} color="var(--text-primary)" />
            <span>{busy === 'scrub' ? 'Scrubbing…' : 'Run PII Scrub & Extract'}</span>
          </button>
          <button type="button" className="btn-outlined pill-secondary" id="copy-mcp-prompt" onClick={copyPrompt}>
            <Copy size={16} color="var(--text-primary)" />
            <span>Copy MCP Build Prompt</span>
          </button>
        </div>
        {!inForge && <p className="hero-note">Preview mode: Jira, the PII scrubber and the compiler run inside Jira. The bundled samples are playable under Simulations.</p>}
        <button type="button" className="hero-scroll btn-text" onClick={() => document.getElementById('jira-picker')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
          Or pick your own Jira work <ChevronDown size={14} />
        </button>
      </div>
      </div>

      <div className="page-container intake-body">
        {busy === 'sample' || busy === 'scrub' ? <Banner kind="info">{busy === 'sample' ? 'Building the sample ACME workspace and aliasing every name, client and key…' : 'Reading Jira and aliasing every name, client and key…'}</Banner> : null}
        {msg && (
          <Banner kind={msg.kind}>
            {msg.text}
            {scrub && msg.kind === 'ok' && !compiled && (
              <button className="btn-text" style={{ marginLeft: 8 }} onClick={() => navigate('privacy')}>
                See what the AI receives <ArrowRight size={13} />
              </button>
            )}
          </Banner>
        )}

        <div className="intake-grid">
          <section className="panel" id="jira-picker" aria-labelledby="picker-title">
            <h4 id="picker-title">1. Choose the Jira work</h4>
            <p className="panel-desc">Pick the project and the issues that describe the job. Linked work is added through the Teamwork Graph when available.</p>
            <div className="field">
              <label htmlFor="project-select">Project</label>
              <select id="project-select" className="input" style={{ width: '100%' }} value={projectKey} onChange={(e) => (setProjectKey(e.target.value), setPicked([]))} disabled={!inForge}>
                <option value="">{projects === null && inForge ? 'Loading projects…' : 'Select a project'}</option>
                {(projects ?? []).map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name} ({p.key})
                  </option>
                ))}
              </select>
            </div>
            {projectKey && (
              <div className="issue-list" role="group" aria-label="Issues to include">
                {loadingIssues ? <p className="text-tertiary">Loading issues…</p> : issues.length === 0 ? <p className="text-tertiary">No open issues found. The whole project will be read.</p> : null}
                {issues.map((i) => (
                  <label key={i.key} className={`issue-row ${picked.includes(i.key) ? 'picked' : ''}`}>
                    <input type="checkbox" checked={picked.includes(i.key)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, i.key].slice(0, 25) : p.filter((k) => k !== i.key)))} />
                    <span className="issue-key">{i.key}</span>
                    <span className="issue-summary">{i.summary}</span>
                    {i.type && <span className="roadmap-chip">{i.type}</span>}
                  </label>
                ))}
              </div>
            )}
            <p className="text-tertiary" style={{ marginTop: 8 }}>{picked.length ? `${picked.length} issue(s) selected.` : 'No issues selected: up to 25 recent issues are read.'}</p>
          </section>

          <section className="panel" aria-labelledby="supp-title">
            <h4 id="supp-title">2. Add context (optional)</h4>
            <p className="panel-desc">Company SOPs, a pitch deck link, or the job in your own words. Everything is scrubbed before any AI sees it.</p>
            <div
              className={`dropzone ${dragOver ? 'over' : ''}`}
              onDragOver={(e) => (e.preventDefault(), setDragOver(true))}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                void addFiles(e.dataTransfer.files);
              }}
            >
              <Upload size={18} />
              <span>Drop SOP files here (.md, .txt)</span>
              <label className="btn-outlined" style={{ padding: '5px 12px', fontSize: 12.5 }}>
                Browse
                <input type="file" accept=".md,.markdown,.txt,text/plain,text/markdown" multiple hidden onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ''; }} />
              </label>
            </div>
            {sops.length > 0 && (
              <div className="inline" style={{ marginTop: 8 }}>
                {sops.map((s) => (
                  <span key={s.name} className="roadmap-chip file-chip">
                    <FileText size={12} /> {s.name} · {s.text.length.toLocaleString()} chars
                    <button aria-label={`Remove ${s.name}`} onClick={() => setSops((x) => x.filter((y) => y.name !== s.name))}>
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="field" style={{ marginTop: 12 }}>
              <label htmlFor="embed-url">
                <Link2 size={13} style={{ verticalAlign: -2 }} /> Canva or PowerPoint share link
              </label>
              <input id="embed-url" type="url" value={embedUrl} onChange={(e) => setEmbedUrl(e.target.value)} placeholder="https://www.canva.com/design/…/view?embed" />
              <span className="hint">{embedUrl.trim() ? (embedOk ? 'Accepted: this deck will play in the in-sim Presenter.' : 'Only canva.com, docs.google.com and view.officeapps.live.com links can be embedded.') : 'Leave empty to use slides generated from the Jira steps.'}</span>
            </div>
            <div className="field">
              <label htmlFor="layman">Describe the job in your own words</label>
              <div className="mic-row">
                <textarea id="layman" value={layman + (interim ? ` ${interim}` : '')} onChange={(e) => setLayman(e.target.value.slice(0, 2000))} placeholder="Example: A first-day sales intern who updates the CRM, replies to a client email and pitches to the sales director." style={{ minHeight: 70, fontFamily: 'var(--font-sans)', fontSize: 13 }} />
                <button type="button" className={listening ? 'btn-clay' : 'btn-outlined'} onClick={toggleMic} disabled={!speechRecognitionSupported()} aria-pressed={listening} title={speechRecognitionSupported() ? 'Speak instead of typing' : 'Speech input is not available in this browser'}>
                  {listening ? <MicOff size={16} /> : <Mic size={16} />}
                  <span>{listening ? 'Stop' : 'Speak'}</span>
                </button>
              </div>
            </div>
          </section>
        </div>

        {scrub && (
          <section className="panel" id="clarify" aria-labelledby="clarify-title">
            <div className="inline" style={{ justifyContent: 'space-between' }}>
              <h4 id="clarify-title">3. A few quick questions</h4>
              <span className="text-tertiary">Draft {scrub.draftId}</span>
            </div>
            <p className="panel-desc">The router checks four things before building: role, OS skin, at least three tasks and at least one colleague.</p>
            <div className="check-grid">
              {checklist.map((c) => (
                <div key={c.id} className={`check-card ${c.ok ? 'ok' : 'ask'}`}>
                  {c.ok ? <CheckCircle2 size={18} color="var(--status-safe-border)" /> : <CircleHelp size={18} color="var(--status-warning-border)" />}
                  <div>
                    <strong>{c.label}</strong>
                    <div className="text-tertiary">{c.detail}</div>
                  </div>
                </div>
              ))}
            </div>

            <div className="clarify-cards">
              <div className="clarify-card">
                <label htmlFor="role-title" className="clarify-q">What job is the trainee practising?</label>
                <input id="role-title" className="input" style={{ width: '100%' }} value={roleTitle} onChange={(e) => setRoleTitle(e.target.value.slice(0, 40))} placeholder="Sales Intern" />
              </div>
              <div className="clarify-card">
                <span className="clarify-q" id="skin-q">Which computer will they use?</span>
                <div className="radio-card-group" role="radiogroup" aria-labelledby="skin-q" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                  {SKINS.map((o) => (
                    <div key={o.id} className={`radio-card ${skin === o.id ? 'selected' : ''}`} id={`skin-${o.id}`} role="radio" aria-checked={skin === o.id} tabIndex={0} onClick={() => setSkin(o.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setSkin(o.id))}>
                      <div className="radio-card-title">{o.title}</div>
                      <div className="radio-card-desc">{o.desc}</div>
                    </div>
                  ))}
                </div>
              </div>
              {people === 0 && (
                <div className="clarify-card">
                  <label htmlFor="lead-role" className="clarify-q">No colleague was found in Jira. Who reviews the trainee's work?</label>
                  <input id="lead-role" className="input" style={{ width: '100%' }} value={leadRole} onChange={(e) => setLeadRole(e.target.value.slice(0, 40))} placeholder="Team Lead" />
                </div>
              )}
              {workSteps < 2 && (
                <div className="clarify-card">
                  <span className="clarify-q">Only {workSteps} Jira step found. Select at least two issues (stories or tasks), or add an SOP, then scrub again.</span>
                </div>
              )}
              <div className="clarify-card two-col">
                <div className="field" style={{ margin: 0 }}>
                  <label htmlFor="domain-pack">Occupation template</label>
                  <select id="domain-pack" className="input" style={{ width: '100%' }} value={domainPack} onChange={(e) => setDomainPack(e.target.value)}>
                    {state.domains.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                    <option value="custom">Custom (no template)</option>
                  </select>
                  <span className="hint">Suggested from your Jira text: {scrub.workflowIR.suggestedDomain}</span>
                </div>
                <label className="inline" style={{ gap: 8, fontSize: 13, fontWeight: 700 }}>
                  <input type="checkbox" checked={includePitch || (!!embedUrl.trim() && embedOk)} disabled={!!embedUrl.trim() && embedOk} onChange={(e) => setIncludePitch(e.target.checked)} />
                  Include a live pitch with camera and mic
                </label>
              </div>
            </div>

            <div className="inline" style={{ marginTop: 14 }}>
              <button className="btn-clay" id="compile-btn" onClick={compile} disabled={!ready || !!busy}>
                <Hammer size={15} /> {busy === 'compile' ? 'Building and verifying…' : 'Build simulation'}
              </button>
              {!ready && <span className="text-tertiary">Answer the questions above to continue.</span>}
              <span className="text-tertiary">Or copy the MCP prompt and let your own agent build it.</span>
            </div>

            {compiled?.status === 'PASS' && (
              <div className="row-card" style={{ marginTop: 14 }}>
                <div>
                  <strong>Ready: 5 of 5 gates passed</strong>
                  <p>
                    Brain-to-3D probe: {compiled.verificationSummary.probe.connectivityMode.replace(/_/g, ' ')}
                    {compiled.verificationSummary.probe.model ? ` (${compiled.verificationSummary.probe.model})` : ''}.
                  </p>
                </div>
                <button className="btn-clay" onClick={() => onPlay(compiled.cartridgeId)}>
                  <Play size={15} /> Play now
                </button>
              </div>
            )}
            {compiled?.status === 'FAILED' && (
              <details open style={{ marginTop: 12 }}>
                <summary>{compiled.errorCount} verification problem(s)</summary>
                {compiled.errors.slice(0, 12).map((e, i) => (
                  <div key={i} className="details-body" style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                    <Pill kind="critical" label={e.gate.replace(/_/g, ' ')} />
                    <span>
                      <code>{e.path}</code> {e.fix}
                    </span>
                  </div>
                ))}
              </details>
            )}
          </section>
        )}
      </div>

      {promptModal && (
        <Modal
          id="prompt-guide"
          title="MCP build prompt copied"
          onClose={() => setPromptModal(null)}
          wide
          actions={
            <>
              <button className="btn-outlined" onClick={() => (setPromptModal(null), navigate('vault'))}>
                Connection guide
              </button>
              <button className="btn-clay" autoFocus onClick={() => setPromptModal(null)}>
                Got it
              </button>
            </>
          }
        >
          <ol style={{ paddingLeft: 18, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
            <li>Connect your agent to {state.mcp.url} (Catalog &amp; Vault shows the exact config).</li>
            <li>Paste the prompt and send it. The agent only receives aliased context and variable names.</li>
            <li>Watch each tool call and the 5 verification gates in Execution Feed.</li>
          </ol>
          <details>
            <summary style={{ fontSize: 12 }}>Show prompt</summary>
            <div className="prompt-box">{promptModal}</div>
          </details>
        </Modal>
      )}
    </div>
  );
}
