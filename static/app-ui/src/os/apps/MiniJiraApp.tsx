import { useState } from 'react';
import { MessageSquare, X } from 'lucide-react';
import { useSim, type Ticket } from '../vfsStore';
import type { AppProps } from './common';

const COLUMNS: Ticket['status'][] = ['To Do', 'In Progress', 'In Review', 'Done'];
const PRIORITY_CLASS: Record<string, string> = { Critical: 'critical', High: 'warning', Medium: '', Low: '' };

export function MiniJiraApp({ store, setTitle }: AppProps) {
  const tickets = useSim(store, (s) => s.tickets);
  const [drag, setDrag] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const t = tickets.find((x) => x.key === open);
  const openTicket = (key: string) => (setOpen(key), setTitle(`Board — ${key}`));

  return (
    <div className="app-jira">
      <div className="jira-board">
        {COLUMNS.map((col) => (
          <section
            key={col}
            className={`jira-col ${drag ? 'droppable' : ''}`}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const key = e.dataTransfer.getData('text/plain') || drag;
              if (key) store.moveTicket(key, col);
              setDrag(null);
            }}
          >
            <header>
              {col} <span>{tickets.filter((x) => x.status === col).length}</span>
            </header>
            {tickets
              .filter((x) => x.status === col)
              .map((x) => (
                <article
                  key={x.key}
                  className="jira-card"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', x.key);
                    setDrag(x.key);
                  }}
                  onDragEnd={() => setDrag(null)}
                  onClick={() => openTicket(x.key)}
                  tabIndex={0}
                  role="button"
                  aria-label={`${x.key}: ${x.summary}`}
                  onKeyDown={(e) => {
                    // Keys typed in the card's status select must not open the ticket.
                    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                    e.preventDefault();
                    openTicket(x.key);
                  }}
                >
                  <div className="jira-card-top">
                    <span className="jira-key">{x.key}</span>
                    <span className={`jira-prio ${PRIORITY_CLASS[x.priority] ?? ''}`}>{x.priority}</span>
                  </div>
                  <p>{x.summary}</p>
                  <div className="jira-card-bottom">
                    <select value={x.status} onClick={(e) => e.stopPropagation()} onChange={(e) => store.moveTicket(x.key, e.target.value as Ticket['status'])} aria-label={`Move ${x.key}`}>
                      {COLUMNS.map((c) => <option key={c}>{c}</option>)}
                    </select>
                    {x.comments.length > 0 && (
                      <span>
                        <MessageSquare size={12} /> {x.comments.length}
                      </span>
                    )}
                  </div>
                </article>
              ))}
          </section>
        ))}
      </div>
      {t && (
        <aside className="jira-drawer">
          <header>
            <strong>{t.key}</strong>
            <button className="os-icon-btn" aria-label="Close" onClick={() => setOpen(null)}>
              <X size={14} />
            </button>
          </header>
          <h4>{t.summary}</h4>
          <p className="jira-desc">{t.description}</p>
          <label className="jira-move">
            Status
            <select value={t.status} onChange={(e) => store.moveTicket(t.key, e.target.value as Ticket['status'])}>
              {COLUMNS.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <div className="jira-comments">
            {t.comments.map((c, i) => (
              <p key={i}>
                <strong>{c.author}:</strong> {c.text}
              </p>
            ))}
          </div>
          <form onSubmit={(e) => (e.preventDefault(), store.commentTicket(t.key, comment), setComment(''))}>
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Add a comment…" />
            <button className="os-btn primary" type="submit" disabled={!comment.trim()}>
              Comment
            </button>
          </form>
        </aside>
      )}
    </div>
  );
}
