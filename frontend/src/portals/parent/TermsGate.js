import React, { useEffect, useState } from 'react';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import { TERMS } from '../../termsContent';
import { P, btn } from './theme';

// A parent added by admin has not accepted the Terms yet. They see them at first sign-in and
// cannot use the portal until they tick the box. Parents who signed themselves up already ticked it.
export default function TermsGate({ children }) {
  const { user, logout } = useAuth();
  const key = `terms_ok_${user && user.id}`;
  const [state, setState] = useState(() => (sessionStorage.getItem(key) ? 'ok' : 'checking'));
  const [ticked, setTicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (state !== 'checking') return;
    api.get('/auth/terms-status')
      .then(({ data }) => { if (data.accepted) sessionStorage.setItem(key, '1'); setState(data.accepted ? 'ok' : 'needed'); })
      .catch(() => setState('ok')); // never lock someone out because of a network blip
  }, [state, key]);

  async function accept() {
    setBusy(true);
    setError('');
    try {
      await api.post('/auth/accept-terms');
      sessionStorage.setItem(key, '1');
      setState('ok');
    } catch (err) {
      setError('Could not save your answer. Please try again.');
      setBusy(false);
    }
  }

  if (state === 'ok') return children;
  if (state === 'checking') return null;

  return (
    <div style={{ minHeight: '100vh', background: P.canvas, fontFamily: P.bodyFont, padding: '24px 14px' }}>
      <div style={{ maxWidth: 820, margin: '0 auto', background: '#fff', borderRadius: 18, padding: '26px 24px', boxShadow: '0 8px 30px rgba(22,36,61,.08)' }}>
        <h1 style={{ fontFamily: P.headlineFont, color: P.navy, fontSize: 26, margin: '0 0 6px' }}>Before you start: our Terms and Conditions</h1>
        <p style={{ color: P.meta, fontSize: 14, marginTop: 0 }}>Please read these and tick the box to continue. You only need to do this once.</p>
        <div style={{ maxHeight: '48vh', overflowY: 'auto', border: `1px solid ${P.line}`, borderRadius: 12, padding: '4px 16px 12px', background: P.cream }}>
          <h2 style={{ fontFamily: P.headlineFont, color: P.navy, fontSize: 18 }}>{TERMS.title}</h2>
          {TERMS.sections.map((s) => (
            <section key={s.n} style={{ marginTop: 14 }}>
              <h3 style={{ fontFamily: P.headlineFont, color: P.navy, fontSize: 15, margin: '0 0 6px' }}>{s.n}. {s.title}</h3>
              {s.clauses.map((c) => (
                <div key={c.n} style={{ display: 'flex', gap: 10, margin: '0 0 6px', fontSize: 13, lineHeight: 1.55, color: P.ink }}>
                  <span style={{ color: P.gold, fontWeight: 700, minWidth: 34 }}>{c.n}</span>
                  <span>
                    {c.t}
                    {c.bullets && <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{c.bullets.map((b) => <li key={b}>{b}</li>)}</ul>}
                  </span>
                </div>
              ))}
            </section>
          ))}
        </div>
        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 16, fontSize: 14, color: P.navy, cursor: 'pointer' }}>
          <input type="checkbox" checked={ticked} onChange={(e) => setTicked(e.target.checked)} style={{ width: 'auto', marginTop: 3 }} />
          I have read and I accept the Terms and Conditions
        </label>
        {error && <div style={{ color: P.red, fontSize: 13, marginTop: 8 }}>{error}</div>}
        <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
          <button type="button" disabled={!ticked || busy} onClick={accept} style={{ ...btn('gold'), opacity: ticked ? 1 : 0.5 }}>{busy ? 'Saving...' : 'Accept and continue'}</button>
          <button type="button" onClick={() => { logout(); window.location.assign('/'); }} style={btn('secondary')}>Sign out</button>
        </div>
      </div>
    </div>
  );
}
