import React, { useState } from 'react';
import api from '../../api/axios';
import ParentShell from './ParentShell';
import AddChildModal from './AddChildModal';
import { useParent } from './ParentContext';
import { P, cardStyle, btn, inputStyle, labelStyle } from './theme';

const CATEGORIES = ['7+', '8+', '9+', '10+', '11+', '13+'];
const toDateInput = (d) => (d ? String(d).slice(0, 10) : '');
// A child must be between 3 and 19 years old
const yearsAgo = (n) => { const d = new Date(); d.setFullYear(d.getFullYear() - n); return d.toISOString().slice(0, 10); };
const DOB_MIN = yearsAgo(19);
const DOB_MAX = yearsAgo(3);

function ChildCard({ child, onSaved }) {
  const [form, setForm] = useState({
    name: child.name, dob: toDateInput(child.dob), school: child.school || '', emergency_contact: child.emergency_contact || '',
    target_exam: child.target_exam || '', allergies: child.allergies || '', category: child.category
  });
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const update = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setMsg(''); };

  async function save(e, confirmed = false) {
    if (e) e.preventDefault();
    setSaving(true);
    try {
      const { data } = await api.put(`/children/${child.id}`, { ...form, confirm_category: confirmed });
      setMsg(data.mismatched && data.mismatched.length
        ? `Saved. These bookings are not open to ${data.category}: ${data.mismatched.join(', ')}. Check Upcoming Classes.`
        : 'Saved');
      onSaved();
    } catch (err) {
      // The category does not look right for this age: ask before saving
      if (err.response?.status === 409 && err.response.data?.needs_confirm) {
        if (window.confirm(`${err.response.data.error}\n\nSave it anyway?`)) return save(null, true);
      } else {
        setMsg(err.response?.data?.error || 'Could not save');
      }
    } finally {
      setSaving(false);
    }
    return undefined;
  }

  async function remove() {
    if (!window.confirm(`Remove ${child.name} from your account?\n\nTheir classes, feedback and invoices stay on record. Any class they are booked on that has not happened yet will be cancelled.`)) return;
    setRemoving(true);
    try {
      await api.delete(`/children/${child.id}`);
      onSaved();
    } catch (err) {
      setMsg(err.response?.data?.error || 'Could not remove');
      setRemoving(false);
    }
  }

  const cell = { minWidth: 0 };
  return (
    <form onSubmit={save} style={cardStyle}>
      <div style={{ fontFamily: P.headlineFont, fontWeight: 700, color: P.navy, fontSize: 17, marginBottom: 10 }}>{child.name}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: 12 }}>
        <div style={cell}>
          <label style={labelStyle}>Name</label>
          <input required value={form.name} onChange={(e) => update('name', e.target.value)} style={inputStyle} />
        </div>
        <div style={cell}>
          <label style={labelStyle}>Date of birth</label>
          <input required type="date" min={DOB_MIN} max={DOB_MAX} value={form.dob} onChange={(e) => update('dob', e.target.value)} style={{ ...inputStyle, minWidth: 0 }} />
        </div>
        <div style={cell}>
          <label style={labelStyle}>Category</label>
          <select value={form.category} onChange={(e) => update('category', e.target.value)} style={inputStyle}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div style={cell}>
          <label style={labelStyle}>School</label>
          <input required value={form.school} onChange={(e) => update('school', e.target.value)} style={inputStyle} />
        </div>
        <div style={cell}>
          <label style={labelStyle}>Emergency contact</label>
          <input required value={form.emergency_contact} onChange={(e) => update('emergency_contact', e.target.value)} placeholder="Name and phone number" style={inputStyle} />
        </div>
        <div style={cell}>
          <label style={labelStyle}>Target exam</label>
          <input value={form.target_exam} onChange={(e) => update('target_exam', e.target.value)} style={inputStyle} />
        </div>
        <div style={cell}>
          <label style={labelStyle}>Allergies / medical notes</label>
          <input value={form.allergies} onChange={(e) => update('allergies', e.target.value)} style={inputStyle} />
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, flexWrap: 'wrap' }}>
        <button type="submit" disabled={saving} style={btn('gold')}>{saving ? 'Saving...' : 'Save changes'}</button>
        <button type="button" disabled={removing} onClick={remove} style={btn('danger')}>{removing ? 'Removing...' : 'Remove child'}</button>
        {msg && <span style={{ fontSize: 12.5, color: msg.startsWith('Saved') ? P.green : P.red }}>{msg}</span>}
      </div>
    </form>
  );
}

export default function MyChildren() {
  const { kids, loading, reload } = useParent();
  const [adding, setAdding] = useState(false);

  return (
    <ParentShell>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 6 }}>
        <h1 style={{ fontFamily: P.headlineFont, fontSize: 26, color: P.navy, margin: 0 }}>My Children</h1>
        <button style={btn('gold')} onClick={() => setAdding(true)}>+ Add a child</button>
      </div>
      <p style={{ color: P.meta, marginBottom: 20 }}>
        Keep your child's details up to date. The category decides which classes they can see and book. School, emergency contact and date of birth are required.
      </p>

      {!loading && kids.length === 0 && <p style={{ color: P.meta }}>No children added yet.</p>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {kids.map((c) => <ChildCard key={c.id} child={c} onSaved={reload} />)}
      </div>

      {adding && <AddChildModal onClose={() => setAdding(false)} onAdded={() => { setAdding(false); reload(); }} />}
    </ParentShell>
  );
}
