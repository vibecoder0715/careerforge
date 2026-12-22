import { useMemo, useState } from 'react';
import { Folder, FileText, FileSpreadsheet, FileJson, FilePlus, Pencil, Trash2, Lock, ChevronRight } from 'lucide-react';
import { useSim } from '../vfsStore';
import { appForPath, basename, dirname, type AppProps } from './common';

const iconFor = (path: string) => (/\.csv$/i.test(path) ? <FileSpreadsheet size={15} /> : /\.json$/i.test(path) ? <FileJson size={15} /> : <FileText size={15} />);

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
  const entries = useMemo(() => {
    const subdirs = folders.filter((f) => dirname(f) === cwd && f !== cwd);
    const here = Object.values(files).map((f, i) => ({ f, i })).filter(({ f }) => dirname(f.path) === cwd).sort((a, b) => a.f.path.localeCompare(b.f.path) || a.i - b.i).map(({ f }) => f);
    return { subdirs, here };
  }, [folders, files, cwd]);
  const crumbs = cwd.split('/').filter(Boolean);

  const notify = (t: string) => {
    setMsg(t);
    setTimeout(() => setMsg(''), 2600);
  };
  const create = () => {
    const name = window.prompt('New file name (e.g. notes.md or data.csv)', 'notes.md');
    if (!name || !/^[\w.\- ]{1,60}$/.test(name)) return name && notify('Use letters, numbers, dots, dashes or spaces.');
    const path = `${cwd === '/' ? '' : cwd}/${name}`;
    if (files[path]) return notify('That file already exists.');
    store.saveFile(path, '');
    open(appForPath(path), path);
  };
  const rename = (path: string) => {
    const name = window.prompt('Rename to', basename(path));
    if (!name || name === basename(path)) return;
    if (!/^[\w.\- ]{1,60}$/.test(name) || name.startsWith('.')) return notify('Use letters, numbers, dots, dashes or spaces.');
    const r = store.renameFile(path, `${dirname(path) === '/' ? '' : dirname(path)}/${name}`);
    if (!r.ok) notify(r.error ?? 'Rename failed');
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
          <button className="os-btn" onClick={create}>
            <FilePlus size={14} /> New file
          </button>
        </div>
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
                      <button className="os-icon-btn" title="Rename" onClick={() => rename(f.path)}>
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
