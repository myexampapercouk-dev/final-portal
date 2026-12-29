import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import ParentShell from './ParentShell';
import { P, cardStyle, btn, inputStyle, labelStyle } from './theme';

// The parent's own contact details and password, with a link to the Terms.
export default function Account() {
  const { updateSession } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', phone: '' });
  const [pw, setPw] = useState({ current: '', password: '', again: '' });
  const [msg, setMsg] = useState('');
  const [pwMsg, setPwMsg] = useState('');

  useEffect(() => { api.get('/auth/profile').then(({ data }) => setForm({ name: data.name || '', email: data.email || '', phone: data.phone || '' })); }, []);

  async function saveDetails(e) {
    e.preventDefault();
    setMsg('');
    try {
      const { data } = await api.put('/auth/profile', form);
      updateSession(data.token, data.user);
      setMsg('Saved');
    } catch (err) {
      setMsg(err.response?.data?.error || 'Could not save');
    }
  }

  async function changePassword(e) {
    e.preventDefault();
    setPwMsg('');
    if (pw.password !== pw.again) { setPwMsg('The two new passwords do not match'); return; }
    try {
      await api.post('/auth/change-password', { current: pw.current, password: pw.password });
      setPw({ current: '', password: '', again: '' });
      setPwMsg('Password changed');
    } catch (err) {
      setPwMsg(err.response?.data?.error || 'Could not change the password');
    }
  }

  const note = (text, ok) => text && <span style={{ fontSize: 12.5, color: ok ? P.green : P.red }}>{text}</span>;
  return (
    <ParentShell>
      <h1 style={{ fontFamily: P.headlineFont, fontSize: 26, color: P.navy, margin: '0 0 16px' }}>My Account</h1>

      <form onSubmit={saveDetails} style={{ ...cardStyle, maxWidth: 520, marginBottom: 16 }}>
        <div style={{ fontWeight: 700, color: P.navy, marginBottom: 6 }}>Your details</div>
        <label style={labelStyle}>Name</label>
        <input required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} style={inputStyle} />
        <label style={{ ...labelStyle, marginTop: 12 }}>Email (your login)</label>
        <input required type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} style={inputStyle} />
        <label style={{ ...labelStyle, marginTop: 12 }}>Phone</label>
        <input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} style={inputStyle} />
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 14, flexWrap: 'wrap' }}>
          <button type="submit" style={btn('gold')}>Save details</button>
          {note(msg, msg === 'Saved')}
        </div>
      </form>

      <form onSubmit={changePassword} style={{ ...cardStyle, maxWidth: 520, marginBottom: 16 }}>
        <div style={{ fontWeight: 700, color: P.navy, marginBottom: 6 }}>Change password</div>
        <label style={labelStyle}>Current password</label>
        <input required type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw((f) => ({ ...f, current: e.target.value }))} style={inputStyle} />
        <label style={{ ...labelStyle, marginTop: 12 }}>New password (at least 8 characters)</label>
        <input required type="password" autoComplete="new-password" minLength={8} value={pw.password} onChange={(e) => setPw((f) => ({ ...f, password: e.target.value }))} style={inputStyle} />
        <label style={{ ...labelStyle, marginTop: 12 }}>New password again</label>
        <input required type="password" autoComplete="new-password" minLength={8} value={pw.again} onChange={(e) => setPw((f) => ({ ...f, again: e.target.value }))} style={inputStyle} />
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 14, flexWrap: 'wrap' }}>
          <button type="submit" style={btn('gold')}>Change password</button>
          {note(pwMsg, pwMsg === 'Password changed')}
        </div>
      </form>

      <p style={{ fontSize: 13.5 }}>
        <Link to="/terms" target="_blank" style={{ color: P.navy, fontWeight: 600 }}>Read the Terms and Conditions</Link>
      </p>
    </ParentShell>
  );
}
