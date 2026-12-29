import React, { useEffect, useMemo, useState } from 'react';
import api from '../../api/axios';
import AdminShell from './AdminShell';
import AdminModal from './AdminModal';
import StudentDetailModal from './StudentDetailModal';
import { A, cardStyle, badge, btn, labelStyle, inputStyle } from './theme';

const CATEGORIES = ['7+', '8+', '9+', '10+', '11+', '13+'];

export default function Parents() {
  const [parents, setParents] = useState([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [onlyWithChildren, setOnlyWithChildren] = useState(false);
  const [adding, setAdding] = useState(false);
  const [detail, setDetail] = useState(null); // child shown in full
  const [form, setForm] = useState({ name: '', email: '', phone: '' });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api.get('/admin/parents').then(({ data }) => setParents(data));
  useEffect(() => { load(); }, []);

  async function addParent(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { data } = await api.post('/admin/parents', form);
      setNotice(data.emailSent ? `Invitation sent to ${data.email}. They choose their password from the email.` : `Account created for ${data.email}, but the email could not be sent.`);
      setForm({ name: '', email: '', phone: '' });
      setAdding(false);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not add the parent');
    } finally {
      setBusy(false);
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return parents.filter((p) => {
      if (q && !p.name.toLowerCase().includes(q) && !p.email.toLowerCase().includes(q)) return false;
      if (category && !p.children.some((c) => c.category === category)) return false;
      if (onlyWithChildren && p.children.length === 0) return false;
      return true;
    });
  }, [parents, search, category, onlyWithChildren]);

  return (
    <AdminShell>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', margin: '0 0 4px' }}>
        <h1 style={{ fontFamily: A.headlineFont, fontSize: 26, color: A.navy, margin: 0 }}>Parents</h1>
        <button style={btn('gold')} onClick={() => { setError(''); setAdding(true); }}>+ Add parent</button>
      </div>
      {notice && <div style={{ ...cardStyle, color: A.navy, fontSize: 13.5 }}>{notice}</div>}
      <p style={{ color: A.meta, marginBottom: 18 }}>{filtered.length} of {parents.length} parent{parents.length === 1 ? '' : 's'}</p>

      <div style={{ ...cardStyle, display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div style={{ flex: '1 1 220px' }}>
          <label style={labelStyle}>Search</label>
          <input
            placeholder="Search by name or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={inputStyle}
          />
        </div>
        <div style={{ flex: '0 1 180px' }}>
          <label style={labelStyle}>Child Category</label>
          <select value={category} onChange={(e) => setCategory(e.target.value)} style={inputStyle}>
            <option value="">All categories</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: A.navy, marginBottom: 2, cursor: 'pointer' }}>
          <input type="checkbox" checked={onlyWithChildren} onChange={(e) => setOnlyWithChildren(e.target.checked)} style={{ width: 'auto' }} />
          Has children only
        </label>
        {(search || category || onlyWithChildren) && (
          <button
            type="button"
            onClick={() => { setSearch(''); setCategory(''); setOnlyWithChildren(false); }}
            style={{ background: 'none', border: 'none', color: A.meta, fontSize: 12.5, textDecoration: 'underline', cursor: 'pointer', marginBottom: 2 }}
          >
            Clear filters
          </button>
        )}
      </div>

      {filtered.length === 0 && <p style={{ color: A.meta }}>No parents match these filters.</p>}
      {filtered.map((p) => (
        <div key={p.id} style={cardStyle}>
          <strong style={{ color: A.navy }}>{p.name}</strong> <span style={{ color: A.meta }}>· {p.email} {p.phone && `· ${p.phone}`}</span>
          <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {p.children.length === 0 && <span style={{ fontSize: 13, color: A.meta }}>No children added</span>}
            {p.children.map((c) => (
              <span key={c.id} onClick={() => setDetail(c.id)} title="Click for all details" style={{ ...badge(A.goldSoft, '#7A5B00'), cursor: 'pointer' }}>{c.allergies ? '⚠ ' : ''}{c.name} ({c.category})</span>
            ))}
          </div>
        </div>
      ))}

      {detail && <StudentDetailModal childId={detail} onClose={() => setDetail(null)} />}

      {adding && (
        <AdminModal title="Add a parent" onClose={() => setAdding(false)} width={480}>
          <form onSubmit={addParent}>
            <label style={labelStyle}>Full name</label>
            <input required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} style={inputStyle} />
            <label style={labelStyle}>Email (their login)</label>
            <input required type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} style={inputStyle} />
            <label style={labelStyle}>Phone (optional)</label>
            <input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} style={inputStyle} />
            {error && <div style={{ color: A.red, fontSize: 12.5, background: A.redWash, padding: '8px 12px', borderRadius: 8, marginTop: 10 }}>{error}</div>}
            <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
              <button type="submit" disabled={busy} style={btn('gold')}>{busy ? 'Sending...' : 'Send invitation'}</button>
              <button type="button" onClick={() => setAdding(false)} style={btn('secondary')}>Cancel</button>
            </div>
            <p style={{ fontSize: 12, color: A.meta, marginTop: 8 }}>The parent gets an email with a link to choose their password. Children are added later, by the parent or from the Students page.</p>
          </form>
        </AdminModal>
      )}
    </AdminShell>
  );
}
