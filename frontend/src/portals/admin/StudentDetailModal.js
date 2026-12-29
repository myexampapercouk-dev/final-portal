import React, { useEffect, useState } from 'react';
import api from '../../api/axios';
import AdminModal from './AdminModal';
import { A, badge } from './theme';

const day = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }) : 'Not given');
const Row = ({ label, children }) => (
  <div style={{ display: 'flex', gap: 12, padding: '9px 0', borderTop: `1px solid ${A.line}` }}>
    <div style={{ width: 150, flexShrink: 0, fontSize: 11.5, fontWeight: 700, letterSpacing: '.05em', textTransform: 'uppercase', color: A.meta }}>{label}</div>
    <div style={{ fontSize: 14, color: A.navy, minWidth: 0, wordBreak: 'break-word' }}>{children}</div>
  </div>
);

// Everything admin may need to know about one child: allergies and medical notes first.
export default function StudentDetailModal({ childId, onClose }) {
  const [c, setC] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get(`/admin/students/${childId}`).then(({ data }) => setC(data)).catch(() => setError('Could not load this student')); }, [childId]);

  return (
    <AdminModal title={c ? c.name : 'Student'} onClose={onClose} width={520}>
      {error && <div style={{ color: A.red }}>{error}</div>}
      {!c && !error && <div style={{ color: A.meta }}>Loading...</div>}
      {c && (
        <>
          <div style={{ margin: '0 0 12px', padding: '10px 14px', borderRadius: 10, background: c.allergies ? A.redWash : A.cream, border: `1px solid ${c.allergies ? A.red : A.line}`, color: c.allergies ? A.red : A.meta, fontWeight: 600, fontSize: 14 }}>
            {c.allergies ? `⚠ Allergies / medical notes: ${c.allergies}` : 'No allergies or medical notes recorded'}
          </div>
          <Row label="Category"><span style={badge(A.goldSoft, '#7A5B00')}>{c.category}</span></Row>
          <Row label="Date of birth">{day(c.dob)}</Row>
          <Row label="School">{c.school || 'Not given'}</Row>
          <Row label="Emergency contact">{c.emergency_contact || 'Not given'}</Row>
          <Row label="Target exam">{c.target_exam || 'Not given'}</Row>
          <Row label="Parent">{c.parent_name ? <>{c.parent_name}<div style={{ fontSize: 12.5, color: A.meta }}>{c.parent_email}{c.parent_phone ? ` · ${c.parent_phone}` : ''}</div></> : 'No parent linked yet'}</Row>
          {c.added_by_teacher && <Row label="Added by">{c.added_by_teacher}</Row>}
          {c.removed_at && <Row label="Status">Removed by the parent</Row>}
        </>
      )}
    </AdminModal>
  );
}
