'use client';

import { useRef, useState, type FormEvent } from 'react';

export default function ContactForm({ preview = false }: { preview?: boolean }) {
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const attempt = useRef({ body: '', key: '' });
  const pending = useRef(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (preview || pending.current) return;
    const form = e.currentTarget;
    const body = JSON.stringify(Object.fromEntries(new FormData(form)));
    pending.current = true;
    setSending(true); setNotice('Sending your message…');
    try {
      if (attempt.current.body !== body) attempt.current = { body, key: crypto.randomUUID() };
      const response = await fetch(form.action, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.current.key }, body });
      if (response.ok && (await response.json()).ok === true) {
        setNotice('Your message has been sent.'); form.reset(); attempt.current = { body: '', key: '' };
      } else if (response.status === 429) setNotice('Too many messages have been sent. Please try again in an hour.');
      else if (response.status === 400) setNotice('Check your reply email and enter a message before sending.');
      else setNotice('Your message was not confirmed. Please try again later.');
    } catch { setNotice('Your message was not confirmed. Check your connection and try again.'); }
    finally { pending.current = false; setSending(false); }
  }
  const field = { display: 'block', boxSizing: 'border-box' as const, width: '100%', padding: '.65rem', font: 'inherit', border: '1px solid #69716d', background: 'white', color: '#24251f' };
  return <form data-shipsite-contact="" method="post" action="/api/_site/contact" onSubmit={submit} style={{ display: 'grid', gap: '1rem' }}>
    <label>Reply email<input type="email" name="email" autoComplete="email" required maxLength={254} readOnly={sending} style={field} /></label>
    <label>Subject (optional)<input name="subject" maxLength={120} readOnly={sending} style={field} /></label>
    <label>Message<textarea name="message" required maxLength={4000} rows={5} readOnly={sending} style={field} /></label>
    <button type="submit" disabled={sending || preview} style={{ justifySelf: 'start', padding: '.7rem 1.25rem', background: '#184d43', color: 'white', border: 0, font: 'inherit', cursor: 'pointer' }}>{sending ? 'Sending…' : 'Send message'}</button>
    <p role="status">{notice}</p>
  </form>;
}
