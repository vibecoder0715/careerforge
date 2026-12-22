import { useEffect, useMemo, useRef, useState } from 'react';
import { Save, Eye, Pencil, Bold, Heading2, List, CheckSquare, Lock, Copy } from 'lucide-react';
import { useSim } from '../vfsStore';
import { basename, type AppProps } from './common';

function renderMarkdown(md: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (s: string) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*([^*]+)\*/g, '<em>$1</em>');
  const out: string[] = [];
  let inList = false;
  for (const line of md.split('\n')) {
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    const li = /^\s*[-*]\s+(\[( |x)\]\s+)?(.*)$/.exec(line);
    if (!li && inList) {
      out.push('</ul>');
      inList = false;
    }
    if (h) out.push(`<h${h[1]!.length + 1}>${inline(h[2]!)}</h${h[1]!.length + 1}>`);
    else if (li) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${li[1] ? (li[2] === 'x' ? '☑ ' : '☐ ') : ''}${inline(li[3]!)}</li>`);
    } else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (inList) out.push('</ul>');
  return out.join('');
}

export function DocsEditor({ store, arg, argNonce, open, setTitle }: AppProps) {
  const files = useSim(store, (s) => s.files);
  const docs = useMemo(() => Object.values(files).map((f, i) => ({ f, i })).filter(({ f }) => !/\.csv$/i.test(f.path)).sort((a, b) => a.f.path.localeCompare(b.f.path) || a.i - b.i).map(({ f }) => f), [files]);
  const [path, setPath] = useState<string | undefined>(arg ?? docs.find((d) => d.editable)?.path);
  const file = path ? files[path] : undefined;
  const [text, setText] = useState(file?.content ?? '');
  const textRef = useRef(text);
  textRef.current = text;
  // Unsaved edits per path, so switching documents does not discard them.
  const drafts = useRef<Record<string, string>>({});
  const [preview, setPreview] = useState(false);
  const [note, setNote] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const synced = useRef(file?.content ?? '');
  const dirty = !!file && text !== file.content;

  useEffect(() => {
    if (arg) setPath(arg);
  }, [arg, argNonce]);
  useEffect(() => {
    synced.current = path ? files[path]?.content ?? '' : '';
    setText((path ? drafts.current[path] : undefined) ?? synced.current);
    if (path) setTitle(`Docs — ${basename(path)}`);
    // Runs before the next path loads, while synced.current still holds this path's content.
    return () => {
      if (!path) return;
      if (textRef.current !== synced.current) drafts.current[path] = textRef.current;
      else delete drafts.current[path];
    };
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  // Another app (e.g. Terminal `echo >>`) changed the open file: reload it unless there are local edits.
  const external = file?.content;
  useEffect(() => {
    if (external === undefined || external === synced.current) return;
    // The updater may run after synced.current is reassigned below, so compare against a copy.
    const prev = synced.current;
    setText((t) => (t === prev ? external : t));
    synced.current = external;
  }, [external]);

  const flash = (kind: 'ok' | 'warn', t: string) => {
    setNote({ kind, text: t });
    setTimeout(() => setNote(null), 2600);
  };
  const save = () => {
    if (!path) return;
    const r = store.saveFile(path, text);
    if (r.ok) delete drafts.current[path];
    flash(r.ok ? 'ok' : 'warn', r.ok ? `Saved ${basename(path)}` : r.error ?? 'Save failed');
  };
  const saveAs = () => {
    if (!path) return;
    const name = basename(path);
    const ext = /\.\w+$/.exec(name)?.[0] ?? '';
    const stem = ext ? name.slice(0, -ext.length) : name;
    let target = `${store.home}/Documents/${stem}-copy${ext}`;
    for (let n = 2; files[target]; n++) target = `${store.home}/Documents/${stem}-copy-${n}${ext}`;
    const r = store.saveFile(target, text);
    if (!r.ok) return flash('warn', r.error ?? 'Save failed');
    setPath(target);
    flash('ok', `Saved a copy to ${target}`);
  };
  const insert = (before: string, after = '') => {
    const ta = ref.current;
    if (!ta || !file?.editable) return;
    const { selectionStart: s, selectionEnd: e } = ta;
    const next = text.slice(0, s) + before + text.slice(s, e) + after + text.slice(e);
    setText(next);
    requestAnimationFrame(() => {
      ta.focus();
      ta.selectionStart = ta.selectionEnd = s + before.length + (e - s);
    });
  };

  return (
    <div className="app-docs" onKeyDown={(e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
      }
    }}>
      <aside className="app-sidebar-pane">
        {docs.map((d) => (
          <button key={d.path} className={`pane-item ${d.path === path ? 'active' : ''}`} onClick={() => setPath(d.path)} title={d.path}>
            {d.editable ? null : <Lock size={11} />} {basename(d.path)}
          </button>
        ))}
        <button className="pane-item subtle" onClick={() => open('explorer')}>Browse all files…</button>
      </aside>
      <section className="docs-main">
        <div className="docs-toolbar">
          <button className="os-icon-btn" title="Bold" onClick={() => insert('**', '**')} disabled={!file?.editable}>
            <Bold size={14} />
          </button>
          <button className="os-icon-btn" title="Heading" onClick={() => insert('\n## ')} disabled={!file?.editable}>
            <Heading2 size={14} />
          </button>
          <button className="os-icon-btn" title="Bullet" onClick={() => insert('\n- ')} disabled={!file?.editable}>
            <List size={14} />
          </button>
          <button className="os-icon-btn" title="Checkbox" onClick={() => insert('\n- [ ] ')} disabled={!file?.editable}>
            <CheckSquare size={14} />
          </button>
          <span className="docs-path">{path ?? 'No document'}{dirty ? ' •' : ''}</span>
          <button className="os-btn" onClick={() => setPreview((p) => !p)}>
            {preview ? <Pencil size={14} /> : <Eye size={14} />} {preview ? 'Edit' : 'Preview'}
          </button>
          {file?.editable ? (
            <button className="os-btn primary" onClick={save} disabled={!path}>
              <Save size={14} /> Save
            </button>
          ) : (
            <button className="os-btn" onClick={saveAs} disabled={!path}>
              <Copy size={14} /> Save a copy
            </button>
          )}
        </div>
        {note && <div className={`os-note ${note.kind}`}>{note.text}</div>}
        {!file ? (
          <p className="app-empty">Open a document from the list.</p>
        ) : preview || /\.json$/i.test(file.path) && !file.editable ? (
          /\.json$/i.test(file.path) ? <pre className="docs-pre">{text}</pre> : <div className="docs-preview" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />
        ) : (
          <textarea ref={ref} className="docs-text" value={text} readOnly={!file.editable} onChange={(e) => setText(e.target.value)} spellCheck />
        )}
      </section>
    </div>
  );
}
