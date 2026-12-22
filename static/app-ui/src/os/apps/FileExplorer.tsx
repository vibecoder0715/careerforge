import { useEffect, useMemo, useRef, useState } from 'react';
import { Folder, FileText, FileSpreadsheet, FileJson, FilePlus, Pencil, Trash2, Lock, ChevronRight } from 'lucide-react';
import { useSim } from '../vfsStore';
import { appForPath, basename, dirname, type AppProps } from './common';

const iconFor = (path: string) => (/\.csv$/i.test(path) ? <FileSpreadsheet size={15} /> : /\.json$/i.test(path) ? <FileJson size={15} /> : <FileText size={15} />);
const NAME_RE = /^[\w.\- ]{1,60}$/;

export function FileExplorer({ store, open, setTitle }: AppProps) {
  const files = useSim(store, (s) => s.files);
  const folders = useMemo(() => {
    const set = new Set<string>([store.home]);
    for (const p of Object.keys(files)) {
      let d = dirname(p);
      while (d && d !== '/') {
        set.add(d);
        d = dirname(d);
      }
    }
    return [...set].sort();
  }, [files, store.home]);
  const [cwd, setCwd] = useState<string>(() => {
    const first = Object.keys(files)[0];
    return first ? dirname(first) : store.home;
  });
  const [msg, setMsg] = useState('');
  const [dialog, setDialog] = useState<{ mode: 'create'; value: string } | { mode: 'rename'; path: string; value: string } | null>(null);
  const msgTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (msgTimer.current) clearTimeout(msgTimer.current); }, []);

  const entries = useMemo(() => {
    const subdirs = folders.filter((f) => dirname(f) === cwd && f !== cwd);
    const here = Object.values(files).map((f, i) => ({ f, i })).filter(({ f }) => dirname(f.path) === cwd).sort((a, b) => a.f.path.localeCompare(b.f.path) || a.i - b.i).map(({ f }) => f);
    return { subdirs, here };
  }, [folders, files, cwd]);
  const crumbs = cwd.split('/').filter(Boolean);

  const notify = (t: string) => {
    setMsg(t);
    if (msgTimer.current) clearTimeout(msgTimer.current);
    msgTimer.current = setTimeout(() => setMsg(''), 2600);
  };
  const submitDialog = () => {
    if (!dialog) return;
    const name = dialog.value.trim();
    if (!name || name.startsWith('.') || !NAME_RE.test(name)) {
      return notify('Use 1-60 letters, numbers, dots, dashes or spaces (cannot start with a dot).');
    }
    if (dialog.mode === 'create') {
      const path = `${cwd === '/' ? '' : cwd}/${name}`;
      if (files[path]) return notify('That file already exists.');
      const r = store.saveFile(path, '');
      if (!r.ok) return notify(r.error ?? 'Create failed');
      setDialog(null);
      open(appForPath(path), path);
      return;
    }
    if (name === basename(dialog.path)) return setDialog(null);
    const target = `${dirname(dialog.path) === '/' ? '' : dirname(dialog.path)}/${name}`;
    const r = store.renameFile(dialog.path, target);
    if (!r.ok) return notify(r.error ?? 'Rename failed');
    setDialog(null);
  };
  const remove = (path: string) => {
    const r = store.deleteFile(path);
    if (!r.ok) notify(r.error ?? 'Delete failed');
  };

  return (
    <div className="app-explorer">
      <aside className="app-sidebar-pane">
        {folders.map((f) => (
          <button key={f} className={`pane-item ${cwd === f ? 'active' : ''}`} style={{ paddingLeft: 8 + Math.max(0, f.split('/').length - 2) * 10 }} onClick={() => (setCwd(f), setTitle(`Files — ${f}`))}>
            <Folder size={14} /> {basename(f) || '/'}
          </button>
        ))}
      </aside>
      <section className="explorer-main">
        <div className="explorer-toolbar">
          <div className="crumbs">
            <button onClick={() => setCwd('/')}>/</button>
            {crumbs.map((c, i) => (
              <span key={i}>
                <ChevronRight size={12} />
                <button onClick={() => setCwd('/' + crumbs.slice(0, i + 1).join('/'))}>{c}</button>
              </span>
            ))}
          </div>
          <button className="os-btn" onClick={() => setDialog({ mode: 'create', value: 'notes.md' })}>
            <FilePlus size={14} /> New file
          </button>
        </div>
        {dialog && (
          <form className="explorer-inline-form" onSubmit={(e) => (e.preventDefault(), submitDialog())}>
            <label htmlFor="explorer-name-input">{dialog.mode === 'create' ? 'New file:' : `Rename ${basename(dialog.path)}:`}</label>
            <input
              id="explorer-name-input"
              autoFocus
              value={dialog.value}
              onChange={(e) => setDialog((d) => (d ? { ...d, value: e.target.value } : null))}
              onKeyDown={(e) => e.key === 'Escape' && setDialog(null)}
              placeholder="notes.md"
            />
            <button type="submit" className="os-btn primary">{dialog.mode === 'create' ? 'Create' : 'Rename'}</button>
            <button type="button" className="os-btn" onClick={() => setDialog(null)}>Cancel</button>
          </form>
        )}
        {msg && <div className="os-note warn">{msg}</div>}
        <table className="explorer-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Size</th>
              <th>Modified</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {entries.subdirs.map((d) => (
              <tr key={d} onDoubleClick={() => setCwd(d)}>
                <td className="name">
                  <Folder size={15} /> {basename(d)}
                </td>
                <td>Folder</td>
                <td />
                <td />
                <td />
              </tr>
            ))}
            {entries.here.map((f) => (
              <tr key={f.path} onDoubleClick={() => open(appForPath(f.path), f.path)}>
                <td className="name">
                  {iconFor(f.path)} {basename(f.path)} {!f.editable && <Lock size={11} aria-label="read-only" />}
                </td>
                <td>{f.mimeType.replace('text/', '').replace('application/', '')}</td>
                <td>{Math.max(1, Math.ceil(f.content.length / 1024))} KB</td>
                <td>{f.savedAt ? new Date(f.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Seeded'}</td>
                <td className="row-actions">
                  <button className="os-icon-btn" title="Open" onClick={() => open(appForPath(f.path), f.path)}>
                    Open
                  </button>
                  {!f.seeded && (
                    <>
                      <button className="os-icon-btn" title="Rename" onClick={() => setDialog({ mode: 'rename', path: f.path, value: basename(f.path) })}>
                        <Pencil size={13} />
                      </button>
                      <button className="os-icon-btn" title="Delete" onClick={() => remove(f.path)}>
                        <Trash2 size={13} />
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {!entries.subdirs.length && !entries.here.length && (
              <tr>
                <td colSpan={5} className="app-empty">
                  This folder is empty.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
