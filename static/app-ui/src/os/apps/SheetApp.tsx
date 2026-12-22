import { useEffect, useMemo, useRef, useState } from 'react';
import { Save, Download, Plus, Sigma } from 'lucide-react';
import { useSim } from '../vfsStore';
import { basename, type AppProps } from './common';

// ── CSV ──────────────────────────────────────────────────────────────────────────────────────────
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.length ? rows : [['']];
}
export const toCsv = (rows: string[][]) => rows.map((r) => r.map((c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n');

// ── Formula engine (safe recursive descent, no eval) ────────────────────────────────────────────
type Val = number | string | boolean;
const colName = (i: number) => String.fromCharCode(65 + i);
const parseRef = (ref: string) => {
  const m = /^([A-Z])(\d+)$/.exec(ref.toUpperCase());
  return m ? { c: m[1]!.charCodeAt(0) - 65, r: Number(m[2]) - 1 } : null;
};

class FormulaError extends Error {}

export function evaluateSheet(raw: string[][]): Val[][] {
  const cache = new Map<string, Val>();
  const visiting = new Set<string>();
  const cellValue = (r: number, c: number): Val => {
    const key = `${r}:${c}`;
    if (cache.has(key)) return cache.get(key)!;
    if (visiting.has(key)) throw new FormulaError('#CYCLE');
    visiting.add(key);
    const src = raw[r]?.[c] ?? '';
    let v: Val;
    try {
      v = src.startsWith('=') ? evalFormula(src.slice(1)) : src.trim() !== '' && Number.isFinite(Number(src.replace(/,/g, ''))) && !/[a-z]/i.test(src) ? Number(src.replace(/,/g, '')) : src;
    } finally {
      visiting.delete(key);
    }
    cache.set(key, v);
    return v;
  };
  const evalFormula = (f: string): Val => {
    const toks = f.match(/\s*(>=|<=|<>|[A-Z]\d+:[A-Z]\d+|[A-Z]+\(|[A-Z]\d+|\d+(?:\.\d+)?|"[^"]*"|[-+*/(),<>=&])/gi)?.map((t) => t.trim()) ?? [];
    if (toks.join('').replace(/\s/g, '') !== f.replace(/\s/g, '')) throw new FormulaError('#ERR');
    let i = 0;
    let suppress = 0; // > 0 while parsing an IF branch that is not taken
    const peek = () => toks[i];
    const next = () => toks[i++];
    const fail = (code: string): never => {
      throw new FormulaError(code);
    };
    const safe = (f: () => Val): Val => {
      try {
        return f();
      } catch (e) {
        if (e instanceof FormulaError) return 0;
        throw e;
      }
    };
    const num = (v: Val) => {
      if (typeof v === 'number') return v;
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (v === '') return 0;
      const n = Number(String(v).replace(/,/g, ''));
      if (!Number.isFinite(n)) return suppress ? 0 : fail('#VALUE');
      return n;
    };
    const skipped = (): Val => {
      suppress++;
      try {
        return comparison();
      } finally {
        suppress--;
      }
    };
    const range = (t: string): Val[] => {
      const [a, b] = t.split(':').map(parseRef);
      if (!a || !b) throw new FormulaError('#REF');
      const out: Val[] = [];
      const rMax = Math.min(Math.max(a.r, b.r), raw.length - 1);
      const cMax = Math.min(Math.max(a.c, b.c), 25);
      for (let r = Math.min(a.r, b.r); r <= rMax; r++) for (let c = Math.min(a.c, b.c); c <= cMax; c++) out.push(suppress ? safe(() => cellValue(r, c)) : cellValue(r, c));
      return out;
    };
    const args = (): Val[][] => {
      const list: Val[][] = [];
      if (peek() === ')') {
        next();
        return list;
      }
      for (;;) {
        const t = peek();
        if (t && /^[A-Z]\d+:[A-Z]\d+$/i.test(t)) {
          next();
          list.push(range(t.toUpperCase()));
        } else list.push([comparison()]);
        const sep = next();
        if (sep === ')') return list;
        if (sep !== ',') throw new FormulaError('#ERR');
      }
    };
    const primary = (): Val => {
      const t = next();
      if (t === undefined) throw new FormulaError('#ERR');
      if (t === '(') {
        const v = comparison();
        if (next() !== ')') throw new FormulaError('#ERR');
        return v;
      }
      if (t === '-') return -num(primary());
      if (t === '+') return num(primary());
      if (/^\d/.test(t)) return Number(t);
      if (t.startsWith('"')) return t.slice(1, -1);
      if (/^[A-Z]\d+$/i.test(t)) {
        const ref = parseRef(t)!;
        return suppress ? safe(() => cellValue(ref.r, ref.c)) : cellValue(ref.r, ref.c);
      }
      if (/^IF\($/i.test(t)) {
        const cond = comparison();
        if (next() !== ',') fail('#ERR');
        const taken = !!cond && cond !== 0 && cond !== '0';
        const yes = taken ? comparison() : skipped();
        let no: Val = false;
        if (peek() === ',') {
          next();
          no = taken ? skipped() : comparison();
        }
        if (next() !== ')') fail('#ERR');
        return taken ? yes : no;
      }
      if (/^[A-Z]+\($/i.test(t)) {
        const fn = t.slice(0, -1).toUpperCase();
        const a = args();
        const flat = a.flat().filter((v) => v !== '' && !(typeof v === 'string' && !Number.isFinite(Number(v))));
        const nums = flat.map(num);
        switch (fn) {
          case 'SUM': return nums.reduce((s, n) => s + n, 0);
          case 'AVERAGE': if (!nums.length) return suppress ? 0 : fail('#DIV/0'); return nums.reduce((s, n) => s + n, 0) / nums.length;
          case 'MIN': return nums.length ? Math.min(...nums) : 0;
          case 'MAX': return nums.length ? Math.max(...nums) : 0;
          case 'COUNT': return nums.length;
          case 'ABS': return Math.abs(num(a[0]?.[0] ?? 0));
          case 'ROUND': { const d = num(a[1]?.[0] ?? 0); const p = 10 ** d; return Math.round(num(a[0]?.[0] ?? 0) * p) / p; }
          case 'IF': return a[0]?.[0] ? (a[1]?.[0] ?? true) : (a[2]?.[0] ?? false);
          default: throw new FormulaError('#NAME?');
        }
      }
      throw new FormulaError('#ERR');
    };
    const term = (): Val => {
      let v = primary();
      while (peek() === '*' || peek() === '/') {
        const op = next();
        const r = num(primary());
        if (op === '/' && r === 0) {
          if (suppress) {
            // Keep consuming the term; returning here left `*`/`/` tokens unparsed.
            v = 0;
            continue;
          }
          fail('#DIV/0');
        }
        v = op === '*' ? num(v) * r : num(v) / r;
      }
      return v;
    };
    const additive = (): Val => {
      let v = term();
      while (peek() === '+' || peek() === '-' || peek() === '&') {
        const op = next();
        const r = term();
        v = op === '&' ? `${v}${r}` : op === '+' ? num(v) + num(r) : num(v) - num(r);
      }
      return v;
    };
    const comparison = (): Val => {
      const l = additive();
      const op = peek();
      if (op && ['>', '<', '>=', '<=', '=', '<>'].includes(op)) {
        next();
        const r = additive();
        // Text compares case-insensitively, as in Excel / Google Sheets.
        const [a, b] = typeof l === 'number' || typeof r === 'number' ? [num(l), num(r)] : [String(l).toLowerCase(), String(r).toLowerCase()];
        return op === '>' ? a > b : op === '<' ? a < b : op === '>=' ? a >= b : op === '<=' ? a <= b : op === '=' ? a === b : a !== b;
      }
      return l;
    };
    const v = comparison();
    if (i < toks.length) throw new FormulaError('#ERR');
    return typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v;
  };
  return raw.map((row, r) =>
    row.map((_c, c) => {
      try {
        return cellValue(r, c);
      } catch (e) {
        return e instanceof FormulaError ? e.message : '#ERR';
      }
    }),
  );
}

export function SheetApp({ store, arg, argNonce, setTitle }: AppProps) {
  const files = useSim(store, (s) => s.files);
  const sheets = useMemo(() => Object.values(files).filter((f) => /\.csv$/i.test(f.path)), [files]);
  const [path, setPath] = useState<string | undefined>(arg ?? sheets[0]?.path);
  const file = path ? files[path] : undefined;
  const [grid, setGrid] = useState<string[][]>(() => parseCsv(file?.content ?? ''));
  const gridRef = useRef(grid);
  gridRef.current = grid;
  // Unsaved grids per path, so switching sheets does not discard edits.
  const drafts = useRef<Record<string, string[][]>>({});
  const [sel, setSel] = useState<{ r: number; c: number }>({ r: 1, c: 0 });
  const [note, setNote] = useState('');
  const values = useMemo(() => evaluateSheet(grid), [grid]);
  const cols = Math.max(...grid.map((r) => r.length), 1);

  const synced = useRef(file?.content ?? '');
  useEffect(() => {
    if (arg) setPath(arg);
  }, [arg, argNonce]);
  useEffect(() => {
    synced.current = path ? files[path]?.content ?? '' : '';
    setGrid((path ? drafts.current[path] : undefined) ?? parseCsv(synced.current));
    if (path) setTitle(`Sheet — ${basename(path)}`);
    // Runs before the next path loads, while synced.current still holds this path's content.
    return () => {
      if (!path) return;
      if (toCsv(gridRef.current) !== toCsv(parseCsv(synced.current))) drafts.current[path] = gridRef.current;
      else delete drafts.current[path];
    };
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  // Reload when another app rewrote the file, unless the grid has unsaved edits.
  const external = file?.content;
  useEffect(() => {
    if (external === undefined || external === synced.current) return;
    // The updater may run after synced.current is reassigned below, so compare against a copy.
    const prev = synced.current;
    setGrid((g) => (toCsv(g) === toCsv(parseCsv(prev)) ? parseCsv(external) : g));
    synced.current = external;
  }, [external]);

  const setCell = (r: number, c: number, v: string) =>
    setGrid((g) => {
      const next = g.map((row) => [...row]);
      while (next.length <= r) next.push([]);
      while (next[r]!.length <= c) next[r]!.push('');
      next[r]![c] = v;
      return next;
    });
  const save = () => {
    if (!path) return;
    const csv = toCsv(grid);
    const original = files[path]?.content ?? '';
    const r = store.saveFile(path, csv === toCsv(parseCsv(original)) ? original : csv, 'text/csv');
    if (r.ok) delete drafts.current[path];
    setNote(r.ok ? `Saved ${basename(path)}` : r.error ?? 'Save failed');
    setTimeout(() => setNote(''), 2500);
  };
  const saveCopy = () => {
    if (!path) return;
    const stem = basename(path).replace(/\.csv$/i, '');
    let target = `${store.home}/Documents/${stem}-copy.csv`;
    for (let n = 2; files[target]; n++) target = `${store.home}/Documents/${stem}-copy-${n}.csv`;
    const r = store.saveFile(target, toCsv(grid), 'text/csv');
    if (r.ok) setPath(target);
    setNote(r.ok ? `Saved a copy to ${target}` : r.error ?? 'Save failed');
    setTimeout(() => setNote(''), 2500);
  };
  const exportCsv = () => {
    if (!file) return;
    const blob = new Blob([toCsv(values.map((r) => r.map(String)))], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = basename(path ?? 'sheet.csv');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const createSheet = () => {
    let target = `${store.home}/Documents/sheet.csv`;
    for (let n = 2; files[target]; n++) target = `${store.home}/Documents/sheet-${n}.csv`;
    const r = store.saveFile(target, 'Column A,Column B\n,', 'text/csv');
    if (!r.ok) {
      setNote(r.error ?? 'Could not create sheet');
      setTimeout(() => setNote(''), 2500);
      return;
    }
    setPath(target);
    setNote(`Created ${basename(target)}`);
    setTimeout(() => setNote(''), 2500);
  };
  const raw = grid[sel.r]?.[sel.c] ?? '';

  return (
    <div className="app-sheet" onKeyDown={(e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
      }
    }}>
      <div className="sheet-toolbar">
        <select value={path ?? ''} onChange={(e) => setPath(e.target.value)}>
          {sheets.map((s) => (
            <option key={s.path} value={s.path}>{basename(s.path)}</option>
          ))}
        </select>
        <span className="sheet-cellname">{colName(sel.c)}{sel.r + 1}</span>
        <Sigma size={14} />
        <input className="sheet-formula" value={raw} onChange={(e) => setCell(sel.r, sel.c, e.target.value)} placeholder="Value or formula, e.g. =SUM(B2:B4)" disabled={!file?.editable} />
        <button className="os-btn" onClick={() => setGrid((g) => [...g, Array(cols).fill('')])} disabled={!file?.editable}>
          <Plus size={14} /> Row
        </button>
        <button className="os-btn" onClick={() => setGrid((g) => g.map((r) => [...r, '']))} disabled={!file?.editable || cols >= 26}>
          <Plus size={14} /> Col
        </button>
        <button className="os-btn" onClick={exportCsv} disabled={!file}>
          <Download size={14} /> CSV
        </button>
        {file && !file.editable ? (
          <button className="os-btn primary" onClick={saveCopy}>
            <Save size={14} /> Save a copy
          </button>
        ) : (
          <button className="os-btn primary" onClick={save} disabled={!file?.editable}>
            <Save size={14} /> Save
          </button>
        )}
      </div>
      {note && <div className="os-note ok">{note}</div>}
      <div className="sheet-grid-wrap">
        {!file ? (
          <div className="app-empty" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            <p>No spreadsheets in this simulation yet.</p>
            <button className="os-btn primary" onClick={createSheet}>
              <Plus size={14} /> Create new sheet
            </button>
          </div>
        ) : (
        <table className="sheet-grid">
          <thead>
            <tr>
              <th />
              {Array.from({ length: cols }, (_, c) => <th key={c}>{colName(c)}</th>)}
            </tr>
          </thead>
          <tbody>
            {grid.map((row, r) => (
              <tr key={r}>
                <th>{r + 1}</th>
                {Array.from({ length: cols }, (_, c) => {
                  const active = sel.r === r && sel.c === c;
                  const v = values[r]?.[c];
                  const isErr = typeof v === 'string' && v.startsWith('#');
                  return (
                    <td key={c} className={`${active ? 'active' : ''} ${r === 0 ? 'header' : ''} ${isErr ? 'err' : ''} ${typeof v === 'number' ? 'num' : ''}`} onClick={() => setSel({ r, c })}>
                      {active && file?.editable ? (
                        <input autoFocus value={row[c] ?? ''} onChange={(e) => setCell(r, c, e.target.value)} onKeyDown={(e) => {
                          if (e.key === 'Enter') setSel({ r: Math.min(r + 1, grid.length - 1), c });
                          if (e.key === 'Tab' && (e.shiftKey ? c > 0 : c < cols - 1)) {
                            e.preventDefault();
                            setSel({ r, c: c + (e.shiftKey ? -1 : 1) });
                          }
                        }} />
                      ) : (
                        String(v ?? '')
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        )}
      </div>
    </div>
  );
}
