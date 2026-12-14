import React, { useEffect, useState } from 'react';
import api from '../../api/axios';
import AdminShell from './AdminShell';
import { A, cardStyle, btn, labelStyle, inputStyle } from './theme';

// Deliberately not linked from any menu. The protection is the admin login, checked by the server.
export default function AddAdmin() {
  const [admins, setAdmins] = useState([]);
  const [form, setForm] = useState({ name: '', email: '' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api.get('/admin/admins').then(({ data }) => setAdmins(data));
  useEffect(() => { load(); }, []);

  async function add(e) {
    e.preventDefault();
    if (!window.confirm(`Give ${form.email} full admin access?`)) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const { data } = await api.post('/auth/admin/create-admin', form);
      setNotice(`Invitation sent to ${data.email}. They choose their password from the link in that email.`);
      setForm({ name: '', email: '' });
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not add the admin');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminShell>
      <h1 style={{ fontFamily: A.headlineFont, fontSize: 26, color: A.navy, margin: '0 0 14px' }}>Add an admin</h1>
      <form onSubmit={add} style={{ ...cardStyle, maxWidth: 480 }}>
        <label style={labelStyle}>Name</label>
        <input required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} style={inputStyle} />
        <label style={labelStyle}>Email (their login)</label>
        <input required type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} style={inputStyle} />
        {error && <div style={{ color: A.red, fontSize: 12.5, background: A.redWash, padding: '8px 12px', borderRadius: 8, marginTop: 8 }}>{error}</div>}
        {notice && <div style={{ color: A.green, fontSize: 12.5, background: A.greenWash, padding: '8px 12px', borderRadius: 8, marginTop: 8 }}>{notice}</div>}
        <button type="submit" disabled={busy} style={{ ...btn('gold'), marginTop: 12 }}>{busy ? 'Sending...' : 'Send admin invitation'}</button>
      </form>
      <div style={{ ...cardStyle, maxWidth: 480 }}>
        <div style={{ ...labelStyle, marginTop: 0 }}>Current admins</div>
        {admins.map((a) => <div key={a.id} style={{ fontSize: 13.5, color: A.navy, padding: '4px 0' }}>{a.name} <span style={{ color: A.meta }}>- {a.email}</span></div>)}
      </div>
    </AdminShell>
  );
}
