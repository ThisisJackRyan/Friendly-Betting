'use client';

import { useEffect, useRef, useState } from 'react';

const set = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? 'HTMLTextAreaElement' : 'HTMLInputElement';
  const win = el.ownerDocument.defaultView;
  Object.getOwnPropertyDescriptor(win[proto].prototype, 'value').set.call(el, value);
  el.dispatchEvent(new win.Event('input', { bubbles: true }));
};
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

export default function Shots() {
  const ref = useRef(null);
  const [q, setQ] = useState(null);
  const [ready, setReady] = useState('');
  useEffect(() => { window.localStorage.clear(); setQ(Object.fromEntries(new URLSearchParams(window.location.search))); }, []);
  useEffect(() => {
    if (!q) return;
    (async () => {
      await wait(2500);
      const doc = ref.current.contentDocument;
      await doc.fonts.ready;
      for (const pair of (q.fill || '').split('|').filter(Boolean)) {
        const [id, value] = pair.split('=');
        const el = doc.getElementById(id);
        if (el) set(el, value);
        await wait(150);
      }
      for (const label of (q.tap || '').split('|').filter(Boolean)) {
        const el = [...doc.querySelectorAll('button, a')].find((b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label);
        el?.click();
        await wait(900);
      }
      if (q.scroll) doc.querySelectorAll('.scroll').forEach((s) => { s.scrollTop = Number(q.scroll); });
      doc.activeElement?.blur();
      window.focus();
      await wait(500);
      setReady('READY');
    })();
  }, [q]);
  const [y, setY] = useState(0);
  useEffect(() => {
    const on = (e) => { if (e.key === 'ArrowDown') setY((v) => v + 956); if (e.key === 'ArrowUp') setY(0); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  if (!q) return null;
  if (q.many) {
    return (
      <div style={{ position: 'fixed', inset: 0, background: '#999', zIndex: 9999, overflow: 'hidden' }}>
        {q.many.split(',').map((p, i) => (
          <iframe key={p} title={p} src={p} style={{ position: 'absolute', left: (i % 6) * 312, top: Math.floor(i / 6) * 500, width: 440, height: 956, border: 0, transform: 'scale(0.7)', transformOrigin: '0 0' }} />
        ))}
      </div>
    );
  }
  const s = Number(q.s || 3);
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#fff', zIndex: 9999, overflow: 'hidden' }}>
      <iframe
        aria-hidden="true"
        ref={ref}
        title="shot"
        src={q.p || '/'}
        style={{ position: 'absolute', left: 0, top: -y, width: 440, height: 956, border: 0, transform: `scale(${s})`, transformOrigin: '0 0' }}
      />
      <p style={{ position: 'absolute', left: 440 * s + 20, top: 20 }}>{ready} {y}</p>
    </div>
  );
}
