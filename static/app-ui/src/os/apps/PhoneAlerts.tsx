import { useMemo, useState } from 'react';
import { BellRing, Check, MessageCircle, PhoneCall, Signal, Wifi, BatteryFull } from 'lucide-react';
import { useSim } from '../vfsStore';
import { npcForAlias, timeLabel, type AppProps } from './common';

// Stakeholder phone (adapted from CareerSim AndroidPhone.tsx): urgent alerts with acknowledge,
// call-back into the INOB colleague, and message threads with every NPC.
export function PhoneAlerts({ store, cartridge, talkTo }: AppProps) {
  const alerts = useSim(store, (s) => s.alerts);
  const dialogue = useSim(store, (s) => s.dialogue);
  const [tab, setTab] = useState<'alerts' | 'messages'>('alerts');
  const shown = useMemo(() => alerts.map((a, i) => ({ a, i })).filter(({ a }) => a.shown).sort((x, y) => (y.a.shownAt ?? 0) - (x.a.shownAt ?? 0) || x.i - y.i).map(({ a }) => a), [alerts]);
  const threads = useMemo(() => cartridge.inobCharacters.map((n) => ({ npc: n, turns: dialogue.filter((d) => d.npcId === n.id) })), [cartridge, dialogue]);

  return (
    <div className="app-phone">
      <div className="phone-frame">
        <div className="phone-status">
          <span>{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          <span className="phone-notch" />
          <span>
            <Signal size={11} /> <Wifi size={11} /> <BatteryFull size={12} />
          </span>
        </div>
        <div className="phone-tabs">
          <button className={tab === 'alerts' ? 'active' : ''} onClick={() => setTab('alerts')}>
            <BellRing size={13} /> Alerts {shown.filter((a) => !a.acked).length ? <b>{shown.filter((a) => !a.acked).length}</b> : null}
          </button>
          <button className={tab === 'messages' ? 'active' : ''} onClick={() => setTab('messages')}>
            <MessageCircle size={13} /> Messages
          </button>
        </div>
        <div className="phone-body">
          {tab === 'alerts' ? (
            shown.length === 0 ? (
              <p className="app-empty">No alerts yet. They arrive as the shift unfolds.</p>
            ) : (
              shown.map((a) => {
                const callerId = npcForAlias(cartridge, a.callerAlias);
                return (
                  <article key={a.id} className={`phone-alert ${a.acked ? 'acked' : ''}`}>
                    <header>
                      <strong>{a.callerAlias}</strong>
                      <span>{a.shownAt ? timeLabel(a.shownAt) : ''}</span>
                    </header>
                    <p>{a.message}</p>
                    <div className="phone-actions">
                      {!a.acked ? (
                        <button className="os-btn primary" onClick={() => store.ackAlert(a.id)}>
                          <Check size={13} /> Acknowledge
                        </button>
                      ) : (
                        <span className="phone-acked">
                          <Check size={12} /> Acknowledged
                        </span>
                      )}
                      {talkTo && callerId && (
                        <button className="os-btn" onClick={() => talkTo(callerId)}>
                          <PhoneCall size={13} /> Call back
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )
          ) : (
            threads.map(({ npc, turns }) => (
              <article key={npc.id} className="phone-thread">
                <header>
                  <strong>{npc.aliasName}</strong>
                  {talkTo && (
                    <button className="os-btn" onClick={() => talkTo(npc.id)}>
                      <MessageCircle size={12} /> Talk
                    </button>
                  )}
                </header>
                {turns.slice(-4).map((t, i) => (
                  <p key={i} className={`bubble ${t.speaker}`}>{t.text}</p>
                ))}
                {!turns.length && <p className="app-empty small">No messages yet.</p>}
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
