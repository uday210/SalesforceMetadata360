import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api';

const SUGGESTIONS = [
  'Which orgs have the Account object and how do they differ?',
  'List the Apex classes in the base org.',
  'Where is the field Account.Rating used?',
  'Compare the Opportunity object across my orgs.',
];

export default function Assistant({ baseOrg, aiEnabled }) {
  const [messages, setMessages] = useState([]); // {role, text}
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy]);

  async function send(text) {
    const q = (text ?? input).trim();
    if (!q || busy) return;
    setInput('');
    setError(null);
    const next = [...messages, { role: 'user', text: q }];
    setMessages(next);
    setBusy(true);
    try {
      // Send prior turns as {role, content:text} plus this message.
      const payload = next.map((m) => ({ role: m.role, content: m.text }));
      const d = await api.aiChat(payload);
      setMessages((ms) => [...ms, { role: 'assistant', text: d.reply, tools: d.toolLog }]);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!aiEnabled) {
    return (
      <section className="panel">
        <h2>Assistant ✨</h2>
        <p className="muted">
          AI is not configured. Set <code>ANTHROPIC_API_KEY</code> in the server environment and restart to enable
          the assistant.
        </p>
      </section>
    );
  }
  if (!baseOrg) {
    return (
      <section className="panel">
        <p className="muted">Add and select a base org first.</p>
      </section>
    );
  }

  return (
    <section className="panel">
      <h2>Assistant ✨</h2>
      <p className="muted">
        Ask about your orgs' metadata — it can list components, compare a component across orgs, and find where a
        field is used (read-only). The <strong>{baseOrg.label}</strong> org is the reference.
      </p>

      <div className="chat-log">
        {messages.length === 0 && (
          <div className="chat-suggestions">
            {SUGGESTIONS.map((s) => (
              <button key={s} className="chip-btn" onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`chat-msg ${m.role}`}>
            {m.tools?.length > 0 && (
              <div className="chat-tools">
                {m.tools.map((t, j) => (
                  <span key={j} className="tag">
                    {t.name}
                    {t.input && Object.keys(t.input).length ? `(${Object.values(t.input).join(', ')})` : ''}
                  </span>
                ))}
              </div>
            )}
            <div className="chat-bubble">{m.text}</div>
          </div>
        ))}
        {busy && <div className="chat-msg assistant"><div className="chat-bubble muted">Thinking…</div></div>}
        {error && <p className="error">{error}</p>}
        <div ref={endRef} />
      </div>

      <div className="chat-input">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
          placeholder="Ask about your metadata…"
          disabled={busy}
        />
        <button onClick={() => send()} disabled={busy || !input.trim()}>
          Send
        </button>
      </div>
    </section>
  );
}
