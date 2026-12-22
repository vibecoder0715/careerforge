import { useEffect, useRef, useState } from 'react';
import { runLayer1, vfsBaseline } from '@shared/evaluation';
import type { SimStore } from '../vfsStore';
import { basename, dirname, type AppProps } from './common';

interface Line { text: string; kind: 'in' | 'out' | 'err' }

function normalize(cwd: string, raw: string, home = '/'): string {
  // Accept Windows-style paths and ~ so the same commands work on every skin.
  let p = raw.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '');
  if (p === '~' || p.startsWith('~/')) p = home + p.slice(1);
  const parts = (p.startsWith('/') ? p : `${cwd}/${p}`).split('/');
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return '/' + out.join('/');
}

function tokenize(input: string): string[] {
  // Quotes only group when paired, so "don't" keeps its apostrophe.
  return (input.match(/"[^"]*"|'[^']*'|>>|>|[^\s>]+/g) ?? []).map((t) => (/^(["']).*\1$/.test(t) && t.length >= 2 ? t.slice(1, -1) : t));
}

/** Not recorded as terminal:cmd_executed (cls is the Windows alias of clear). */
const META_COMMANDS = new Set(['run-check', 'help', 'history', 'clear', 'cls']);

/** Pure command interpreter over the shared VFS. Returns output lines and an exit code. */
export function runCommand(store: SimStore, cwd: string, input: string, history: string[]): { out: Line[]; exit: number; cwd: string; clear?: boolean } {
  const files = store.getState().files;
  const norm = (p: string) => normalize(cwd, p, store.home);
  const dirs = new Set<string>(['/', store.home]);
  for (const p of Object.keys(files)) for (let d = dirname(p); d !== '/'; d = dirname(d)) dirs.add(d);
  const out: Line[] = [];
  const say = (text: string) => out.push({ text, kind: 'out' });
  const err = (text: string) => out.push({ text, kind: 'err' });
  let [cmd = '', ...args] = tokenize(input.trim());
  cmd = ({ dir: 'ls', type: 'cat', cls: 'clear' } as Record<string, string>)[cmd.toLowerCase()] ?? cmd;
  const readable = (p: string) => files[norm(p)];
  const redirect = args.findIndex((a) => a === '>' || a === '>>');
  const target = redirect >= 0 ? args[redirect + 1] : undefined;
  const mode = redirect >= 0 ? args[redirect] : undefined;
  if (redirect >= 0 && !target) {
    err(`syntax error near unexpected token '${mode}'`);
    return { out, exit: 2, cwd };
  }
  if (redirect >= 0) args = args.slice(0, redirect);

  const writeOut = (text: string): number => {
    if (!target) {
      for (const l of text.split('\n')) say(l);
      return 0;
    }
    const path = norm(target);
    const prev = files[path]?.content ?? '';
    const r = store.saveFile(path, mode === '>>' ? (prev ? `${prev}\n${text}` : text) : text);
    if (!r.ok) {
      err(`${basename(path)}: ${r.error}`);
      return 1;
    }
    return 0;
  };

  switch (cmd) {
    case '':
      return { out, exit: 0, cwd };
    case 'help':
      say('Commands: ls [-l] [dir], cd <dir>, pwd, cat <file>, head [-n N] <file>, tail [-n N] <file>, grep [-i] [-n] <pattern> <file...>, wc [-l] <file>, echo <text> [> file | >> file], curl <url>, run-check, whoami, hostname, date, history, clear');
      return { out, exit: 0, cwd };
    case 'pwd':
      say(cwd);
      return { out, exit: 0, cwd };
    case 'whoami':
      say('trainee');
      return { out, exit: 0, cwd };
    case 'hostname':
      say(store.cartridge.osProfile.hostname);
      return { out, exit: 0, cwd };
    case 'date':
      say(new Date().toString());
      return { out, exit: 0, cwd };
    case 'history':
      history.forEach((h, i) => say(`${String(i + 1).padStart(4)}  ${h}`));
      return { out, exit: 0, cwd };
    case 'clear':
      return { out, exit: 0, cwd, clear: true };
    case 'cd': {
      const next = norm(args[0] ?? store.home);
      if (!dirs.has(next)) {
        err(`cd: ${args[0]}: No such directory`);
        return { out, exit: 1, cwd };
      }
      return { out, exit: 0, cwd: next };
    }
    case 'ls': {
      const long = args.includes('-l') || args.includes('-la');
      const dir = norm(args.find((a) => !a.startsWith('-')) ?? '.');
      if (!dirs.has(dir)) {
        err(`ls: cannot access '${dir}': No such file or directory`);
        return { out, exit: 2, cwd };
      }
      const subs = [...dirs].filter((d) => d !== dir && dirname(d) === dir).map((d) => basename(d) + '/');
      const fs = Object.values(files).filter((f) => dirname(f.path) === dir);
      if (long) {
        for (const s of subs) say(`drwxr-xr-x  trainee  ${s}`);
        for (const f of fs) say(`${f.editable ? '-rw-r--r--' : '-r--r--r--'}  trainee  ${String(f.content.length).padStart(6)}  ${basename(f.path)}`);
      } else say([...subs, ...fs.map((f) => basename(f.path))].join('  ') || '(empty)');
      return { out, exit: 0, cwd };
    }
    case 'cat': {
      if (!args.length) {
        err('cat: missing file operand');
        return { out, exit: 2, cwd };
      }
      const parts: string[] = [];
      for (const a of args) {
        const f = readable(a);
        if (!f) {
          err(`cat: ${a}: No such file`);
          return { out, exit: 1, cwd };
        }
        parts.push(f.content);
      }
      return { out, exit: writeOut(parts.join('\n')), cwd };
    }
    case 'head':
    case 'tail': {
      const nIdx = args.indexOf('-n');
      let n = 10;
      if (nIdx >= 0) {
        const rawN = args[nIdx + 1];
        const parsed = Number(rawN);
        if (rawN === undefined || !Number.isInteger(parsed) || parsed < 0) {
          err(`${cmd}: invalid number of lines: '${rawN ?? ''}'`);
          return { out, exit: 2, cwd };
        }
        n = parsed;
      }
      const file = args.filter((_a, i) => nIdx < 0 || (i !== nIdx && i !== nIdx + 1))[0];
      const f = file ? readable(file) : undefined;
      if (!f) {
        err(`${cmd}: ${file ?? ''}: No such file`);
        return { out, exit: 1, cwd };
      }
      if (n === 0) return { out, exit: writeOut(''), cwd };
      const lines = f.content.split('\n');
      return { out, exit: writeOut((cmd === 'head' ? lines.slice(0, n) : lines.slice(-n)).join('\n')), cwd };
    }
    case 'wc': {
      const f = readable(args.filter((a) => !a.startsWith('-'))[0] ?? '');
      if (!f) {
        err('wc: missing or unknown file');
        return { out, exit: 1, cwd };
      }
      const lines = f.content.split('\n').length;
      say(args.includes('-l') ? `${lines} ${basename(f.path)}` : `${lines} ${f.content.split(/\s+/).filter(Boolean).length} ${f.content.length} ${basename(f.path)}`);
      return { out, exit: 0, cwd };
    }
    case 'grep': {
      const flags = args.filter((a) => a.startsWith('-')).join('');
      const rest = args.filter((a) => !a.startsWith('-'));
      const [pattern, ...targets] = rest;
      if (!pattern || !targets.length) {
        err('usage: grep [-i] [-n] <pattern> <file...>');
        return { out, exit: 2, cwd };
      }
      let re: RegExp;
      try {
        re = new RegExp(pattern, flags.includes('i') ? 'i' : '');
      } catch {
        re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags.includes('i') ? 'i' : '');
      }
      const hits: string[] = [];
      for (const t of targets) {
        const f = readable(t);
        if (!f) {
          err(`grep: ${t}: No such file`);
          continue;
        }
        f.content.split('\n').forEach((line, i) => {
          if (re.test(line)) hits.push(`${targets.length > 1 ? basename(f.path) + ':' : ''}${flags.includes('n') ? i + 1 + ':' : ''}${line}`);
        });
      }
      if (!hits.length) return { out, exit: 1, cwd };
      return { out, exit: writeOut(hits.join('\n')), cwd };
    }
    case 'echo':
      return { out, exit: writeOut(args.join(' ')), cwd };
    case 'curl': {
      const url = args.find((a) => !a.startsWith('-'));
      if (!url) {
        err('curl: no URL specified');
        return { out, exit: 2, cwd };
      }
      say(`HTTP/1.1 200 OK (simulated)\ncontent-type: application/json\n\n{"status":"ok","target":"${url.replace(/"/g, '')}","note":"Sandboxed: no real network calls leave the simulation."}`);
      return { out, exit: 0, cwd };
    }
    case 'run-check': {
      const s = store.getState();
      const l1 = runLayer1(store.cartridge.tasks, s.stateMap, s.eventLog, vfsBaseline(store.cartridge.osProfile.vfsFiles));
      for (const t of l1.perTask) say(`${t.passed ? '[PASS]' : '[ -- ]'} ${t.title} — ${t.evidence}`);
      say(`Layer 1 score: ${l1.deterministicScore}/100`);
      return { out, exit: l1.failedTasks.length ? 1 : 0, cwd };
    }
    default:
      err(`${cmd}: command not found. Type "help".`);
      return { out, exit: 127, cwd };
  }
}

export function TerminalApp({ store, cartridge }: AppProps) {
  const skin = cartridge.osProfile.skin;
  const [cwd, setCwd] = useState(() => {
    const first = cartridge.osProfile.vfsFiles[0]?.path;
    return first ? dirname(first) : store.home;
  });
  const [lines, setLines] = useState<Line[]>([
    { text: skin === 'windows' ? 'Windows PowerShell (CareerForge sandbox)' : `${cartridge.osProfile.hostname} — GNU bash (CareerForge sandbox)`, kind: 'out' },
    { text: 'Type "help" for commands. Everything runs against the simulation files.', kind: 'out' },
  ]);
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [hIdx, setHIdx] = useState(-1);
  const scroller = useRef<HTMLDivElement>(null);
  const inputEl = useRef<HTMLInputElement>(null);
  const bashCwd = cwd === store.home ? '~' : cwd.startsWith(store.home + '/') ? '~' + cwd.slice(store.home.length) : cwd;
  const prompt = skin === 'windows' ? `PS C:${cwd.replace(/\//g, '\\')}>` : `trainee@${cartridge.osProfile.hostname}:${bashCwd}$`;

  // scrollIntoView / plain focus() would also scroll the overflow-hidden desktop root off screen.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [lines]);
  useEffect(() => inputEl.current?.focus({ preventScroll: true }), []);

  const exec = () => {
    const cmd = input;
    const nextHistory = cmd.trim() ? [...history, cmd] : history;
    const res = runCommand(store, cwd, cmd, nextHistory);
    setHistory(nextHistory);
    setHIdx(-1);
    setInput('');
    setCwd(res.cwd);
    setLines((l): Line[] => (res.clear ? [] : [...l, { text: `${prompt} ${cmd}`, kind: 'in' as const }, ...res.out]).slice(-400));
    // Meta commands must not overwrite the graded terminal:last_exit_code (run-check exits 1 while tasks fail).
    const head = tokenize(cmd.trim())[0]?.toLowerCase() ?? '';
    if (cmd.trim() && !META_COMMANDS.has(head)) store.recordCommand(cmd, res.exit);
  };

  return (
    <div className={`app-terminal skin-${skin}`} onClick={() => !window.getSelection()?.toString() && inputEl.current?.focus({ preventScroll: true })}>
      <div className="term-scroll" ref={scroller}>
        {lines.map((l, i) => (
          <div key={i} className={`term-line ${l.kind}`}>{l.text}</div>
        ))}
        <form className="term-input-row" onSubmit={(e) => (e.preventDefault(), exec())}>
          <span className="term-prompt">{prompt}</span>
          <input
            id="term-input"
            ref={inputEl}
            value={input}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' && history.length) {
                e.preventDefault();
                const i = hIdx < 0 ? history.length - 1 : Math.max(0, hIdx - 1);
                setHIdx(i);
                setInput(history[i] ?? '');
              } else if (e.key === 'ArrowDown' && hIdx >= 0) {
                e.preventDefault();
                const i = hIdx + 1;
                setHIdx(i >= history.length ? -1 : i);
                setInput(i >= history.length ? '' : history[i] ?? '');
              }
            }}
          />
        </form>
      </div>
    </div>
  );
}
