import React, { useState } from 'react';
import api from '../../api/axios';
import { P, btn, inputStyle, labelStyle } from './theme';

const CATEGORIES = ['7+', '8+', '9+', '10+', '11+', '13+'];
// A child must be between 3 and 19 years old
const yearsAgo = (n) => { const d = new Date(); d.setFullYear(d.getFullYear() - n); return d.toISOString().slice(0, 10); };

export default function AddChildModal({ onClose, onAdded }) {
  const [form, setForm] = useState({
    name: '', dob: '', school: '', emergency_contact: '', target_exam: '', allergies: '', category: CATEGORIES[0]
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function update(field, value) { setForm((f) => ({ ...f, [field]: value })); }

  async function handleSubmit(e, confirmed = false) {
    if (e) e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { data } = await api.post('/children', { ...form, confirm_category: confirmed });
      onAdded(data);
    } catch (err) {
      // The category does not look right for this age: ask before saving
      if (err.response?.status === 409 && err.response.data?.needs_confirm) {
        if (window.confirm(`${err.response.data.error}\n\nSave it anyway?`)) return handleSubmit(null, true);
      } else {
        setError(err.response?.data?.error || 'Could not add child');
      }
      setBusy(false);
    }
    return undefined;
  }

  return (
    <div style={styles.backdrop} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ fontFamily: P.headlineFont, color: P.navy, marginTop: 0 }}>Add Child</h3>
        <form onSubmit={handleSubmit}>
          <label style={labelStyle}>Name</label>
          <input required value={form.name} onChange={(e) => update('name', e.target.value)} style={inputStyle} />
          <label style={{ ...labelStyle, marginTop: 12 }}>Date of Birth</label>
          <input required type="date" min={yearsAgo(19)} max={yearsAgo(3)} value={form.dob} onChange={(e) => update('dob', e.target.value)} style={inputStyle} />
          <label style={{ ...labelStyle, marginTop: 12 }}>School</label>
          <input required value={form.school} onChange={(e) => update('school', e.target.value)} placeholder="Current school" style={inputStyle} />
          <label style={{ ...labelStyle, marginTop: 12 }}>Emergency contact</label>
          <input required value={form.emergency_contact} onChange={(e) => update('emergency_contact', e.target.value)} placeholder="Name and phone number" style={inputStyle} />
          <label style={{ ...labelStyle, marginTop: 12 }}>Target Exam (optional)</label>
          <input value={form.target_exam} onChange={(e) => update('target_exam', e.target.value)} style={inputStyle} />
          <label style={{ ...labelStyle, marginTop: 12 }}>Allergies and medical notes (optional)</label>
          <input value={form.allergies} onChange={(e) => update('allergies', e.target.value)} placeholder="Teachers see this on the register" style={inputStyle} />
          <label style={{ ...labelStyle, marginTop: 12 }}>Category</label>
          <select value={form.category} onChange={(e) => update('category', e.target.value)} style={inputStyle}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <p style={{ fontSize: 12, color: P.meta, marginTop: 8 }}>
            Category determines which classes this child can see and register for.
          </p>
          {error && <div style={{ color: P.red, fontSize: 12.5, background: P.redWash, padding: '8px 12px', borderRadius: 8, marginTop: 8 }}>{error}</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={btn('secondary')}>Cancel</button>
            <button type="submit" disabled={busy} style={btn('gold')}>{busy ? 'Saving...' : 'Save'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

const styles = {
  backdrop: {
    position: 'fixed', inset: 0, background: 'rgba(22,36,61,.55)', display: 'flex',
    alignItems: 'flex-start', justifyContent: 'center', padding: '40px 14px', overflow: 'auto', zIndex: 200
  },
  modal: { background: '#fff', padding: 26, borderRadius: 16, width: 420, maxWidth: '100%', boxShadow: '0 20px 60px rgba(0,0,0,.3)' }
};
