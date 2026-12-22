import { useMemo, useState } from 'react';
import { Inbox, Send, Paperclip, Reply, PenSquare, X } from 'lucide-react';
import { useSim } from '../vfsStore';
import { appForPath, basename, contactsOf, timeLabel, type AppProps } from './common';

export function MailApp({ store, cartridge, open, setTitle }: AppProps) {
  const mail = useSim(store, (s) => s.mail);
  const [folder, setFolder] = useState<'inbox' | 'sent'>('inbox');
  const [selected, setSelected] = useState<string | null>(null);
  const [compose, setCompose] = useState<{ to: string; subject: string; body: string; inReplyTo?: string } | null>(null);
  const [sentNote, setSentNote] = useState('');
  const list = useMemo(() => mail.map((m, i) => ({ m, i })).filter(({ m }) => m.folder === folder).sort((a, b) => b.m.ts - a.m.ts || a.i - b.i).map(({ m }) => m), [mail, folder]);
  const msg = mail.find((m) => m.id === selected) ?? null;
  const contacts = useMemo(() => contactsOf(cartridge), [cartridge]);

  const openMsg = (id: string) => {
    setSelected(id);
    store.markRead(id);
    const m = mail.find((x) => x.id === id);
    if (m) setTitle(`Mail — ${m.subject}`);
  };
  const send = () => {
    if (!compose || !compose.to.trim() || !compose.body.trim()) return;
    store.sendMail(compose);
    setCompose(null);
    setSentNote('Message sent.');
    setTimeout(() => setSentNote(''), 2500);
  };

  return (
    <div className="app-mail">
      <aside className="app-sidebar-pane">
        <button className="os-btn primary" onClick={() => setCompose({ to: contacts[0] ?? '', subject: '', body: '' })}>
          <PenSquare size={14} /> New message
        </button>
        <button className={`pane-item ${folder === 'inbox' ? 'active' : ''}`} onClick={() => setFolder('inbox')}>
          <Inbox size={14} /> Inbox <span className="pane-count">{mail.filter((m) => m.folder === 'inbox' && m.unread).length || ''}</span>
        </button>
        <button className={`pane-item ${folder === 'sent' ? 'active' : ''}`} onClick={() => setFolder('sent')}>
          <Send size={14} /> Sent
        </button>
      </aside>
      <section className="mail-list">
        {list.length === 0 && <p className="app-empty">No messages.</p>}
        {list.map((m) => (
          <button key={m.id} className={`mail-row ${m.unread ? 'unread' : ''} ${selected === m.id ? 'active' : ''}`} onClick={() => openMsg(m.id)}>
            <span className="mail-from">{m.folder === 'sent' ? `To: ${m.to}` : m.from}</span>
            <span className="mail-subject">{m.subject}</span>
            <span className="mail-time">{timeLabel(m.ts)}</span>
          </button>
        ))}
      </section>
      <section className="mail-read">
        {sentNote && <div className="os-note ok">{sentNote}</div>}
        {compose ? (
          <form className="mail-compose" onSubmit={(e) => (e.preventDefault(), send())}>
            <div className="compose-head">
              <strong>{compose.inReplyTo ? 'Reply' : 'New message'}</strong>
              <button type="button" className="os-icon-btn" aria-label="Discard" onClick={() => setCompose(null)}>
                <X size={14} />
              </button>
            </div>
            <label>
              To
              <input list="mail-contacts" value={compose.to} onChange={(e) => setCompose({ ...compose, to: e.target.value })} />
              <datalist id="mail-contacts">{contacts.map((c) => <option key={c} value={c} />)}</datalist>
            </label>
            <label>
              Subject
              <input value={compose.subject} onChange={(e) => setCompose({ ...compose, subject: e.target.value })} />
            </label>
            <textarea value={compose.body} onChange={(e) => setCompose({ ...compose, body: e.target.value })} placeholder="Write your message…" autoFocus />
            <div className="compose-actions">
              <button className="os-btn primary" type="submit" disabled={!compose.body.trim() || !compose.to.trim()}>
                <Send size={14} /> Send
              </button>
            </div>
          </form>
        ) : msg ? (
          <article className="mail-message">
            <h3>{msg.subject}</h3>
            <p className="mail-meta">
              {msg.folder === 'sent' ? `To ${msg.to}` : `From ${msg.from}`} · {timeLabel(msg.ts)}
            </p>
            <div className="mail-body">{msg.body}</div>
            {msg.attachmentPath && (
              <button className="mail-attachment" onClick={() => open(appForPath(msg.attachmentPath!), msg.attachmentPath)}>
                <Paperclip size={14} /> {basename(msg.attachmentPath)} <span>Open</span>
              </button>
            )}
            {msg.folder === 'inbox' && (
              <button className="os-btn" onClick={() => setCompose({ to: msg.from, subject: msg.subject.startsWith('Re:') ? msg.subject : `Re: ${msg.subject}`, body: '', inReplyTo: msg.id })}>
                <Reply size={14} /> Reply
              </button>
            )}
          </article>
        ) : (
          <p className="app-empty">Select a message to read it.</p>
        )}
      </section>
    </div>
  );
}
