import React, { useEffect, useState } from 'react';
import api from '../../api/axios';
import AdminShell from './AdminShell';
import AdminModal from './AdminModal';
import { A, cardStyle, btn, labelStyle, inputStyle, thStyle, tdStyle } from './theme';

export default function Tutors() {
  const [teachers, setTeachers] = useState([]);
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '' });
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null); // { id, name, email, phone }
  const [editError, setEditError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => { load(); }, []);

  async function load() {
    const { data } = await api.get('/admin/teachers');
    setTeachers(data);
  }

  async function addTeacher(e) {
    e.preventDefault();
    setError('');
    try {
      const { data } = await api.post('/auth/admin/create-teacher', form);
      setNotice(data.emailSent ? `Login details emailed to ${data.email}.` : `Account created, but the email to ${data.email} could not be sent. Pass the login details on yourself.`);
      setForm({ name: '', email: '', phone: '', password: '' });
      setShowForm(false);
      load();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not add teacher');
    }
  }

  async function saveTeacher(e) {
    e.preventDefault();
    setEditError('');
    try {
      await api.put(`/admin/teachers/${editing.id}`, editing);
      setEditing(null);
      load();
    } catch (err) {
      setEditError(err.response?.data?.error || 'Could not save');
    }
  }

  async function removeTeacher(id) {
    if (!window.confirm('Remove this teacher? They lose access straight away. Their classes are kept and will need a new teacher.')) return;
    await api.delete(`/admin/teachers/${id}`);
    load();
  }

  return (
    <AdminShell>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
        <h1 style={{ fontFamily: A.headlineFont, fontSize: 26, color: A.navy, margin: 0 }}>Tutors</h1>
        <button style={btn(showForm ? 'secondary' : 'gold')} onClick={() => setShowForm((s) => !s)}>
          {showForm ? 'Close' : '+ Add Teacher'}
        </button>
      </div>

      {showForm && (
        <form onSubmit={addTeacher} style={cardStyle}>
          <label style={labelStyle}>Name</label>
          <input required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} style={inputStyle} />
          <label style={labelStyle}>Email</label>
          <input required type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} style={inputStyle} />
          <label style={labelStyle}>Phone</label>
          <input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} style={inputStyle} />
          <label style={labelStyle}>Temporary Password (optional - the teacher can set their own from the email)</label>
          <input type="password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} style={inputStyle} />
          {error && <div style={{ color: A.red, fontSize: 12.5, background: A.redWash, padding: '8px 12px', borderRadius: 8, marginTop: 8 }}>{error}</div>}
          <button style={{ ...btn('gold'), marginTop: 12 }} type="submit">Create Teacher Account</button>
        </form>
      )}

      {notice && <div style={{ ...cardStyle, color: A.navy, fontSize: 13.5 }}>{notice}</div>}

      <div style={{ background: A.paper, borderRadius: A.radius, boxShadow: A.shadow, border: `1px solid ${A.line}`, overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <table style={{ width: '100%', minWidth: 480, borderCollapse: 'collapse', fontSize: 13.5 }}>
          <thead>
            <tr style={{ background: A.navy, color: '#fff', textTransform: 'uppercase' }}>
              <th style={thStyle}>Name</th><th style={thStyle}>Email</th><th style={thStyle}>Phone</th><th style={thStyle}></th>
            </tr>
          </thead>
          <tbody>
            {teachers.map((t, i) => (
              <tr key={t.id} style={{ background: i % 2 ? '#FBF9F3' : '#fff', borderBottom: `1px solid ${A.line}` }}>
                <td style={tdStyle}>{t.name}</td>
                <td style={tdStyle}>{t.email}</td>
                <td style={tdStyle}>{t.phone || '—'}</td>
                <td style={{ ...tdStyle, whiteSpace: 'nowrap' }}>
                  <button style={{ ...btn('secondary'), marginRight: 8 }} onClick={() => { setEditError(''); setEditing({ id: t.id, name: t.name, email: t.email, phone: t.phone || '' }); }}>Edit</button>
                  <button style={btn('danger')} onClick={() => removeTeacher(t.id)}>Remove</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <AdminModal title="Edit teacher" onClose={() => setEditing(null)} width={480}>
          <form onSubmit={saveTeacher}>
            <label style={labelStyle}>Name</label>
            <input required value={editing.name} onChange={(e) => setEditing((f) => ({ ...f, name: e.target.value }))} style={inputStyle} />
            <label style={labelStyle}>Email (their login)</label>
            <input required type="email" value={editing.email} onChange={(e) => setEditing((f) => ({ ...f, email: e.target.value }))} style={inputStyle} />
            <label style={labelStyle}>Phone</label>
            <input value={editing.phone} onChange={(e) => setEditing((f) => ({ ...f, phone: e.target.value }))} style={inputStyle} />
            {editError && <div style={{ color: A.red, fontSize: 12.5, background: A.redWash, padding: '8px 12px', borderRadius: 8, marginTop: 8 }}>{editError}</div>}
            <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
              <button type="submit" style={btn('gold')}>Save changes</button>
              <button type="button" style={btn('secondary')} onClick={() => setEditing(null)}>Cancel</button>
            </div>
          </form>
        </AdminModal>
      )}
    </AdminShell>
  );
}
