import React, { useEffect, useState, useCallback } from 'react';
import api from '../../api/axios';
import ParentShell from './ParentShell';
import ChildPills from './ChildPills';
import { DateBadge } from './UpcomingClasses';
import { useParent } from './ParentContext';
import { P, cardStyle } from './theme';

export default function ClassesAttended() {
  const { selectedChild } = useParent();
  const [rows, setRows] = useState([]);
  const [feedback, setFeedback] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    if (!selectedChild) { setRows([]); setFeedback([]); setLoading(false); return; }
    setLoading(true);
    Promise.all([
      api.get(`/registrations/child/${selectedChild.id}/attended`),
      api.get(`/registrations/child/${selectedChild.id}/feedback`).catch(() => ({ data: [] }))
    ]).then(([a, f]) => {
      setRows(a.data);
      setFeedback(f.data);
      setLoading(false);
    });
  }, [selectedChild]);

  useEffect(() => { load(); }, [load]);

  return (
    <ParentShell>
      <h1 style={{ fontFamily: P.headlineFont, fontSize: 26, color: P.navy, margin: '0 0 4px' }}>Classes Attended</h1>
      <p style={{ color: P.meta, marginBottom: 20 }}>{rows.length} session{rows.length === 1 ? '' : 's'} attended{selectedChild ? ` by ${selectedChild.name}` : ''}</p>
      <ChildPills />

      {loading && <p style={{ color: P.meta }}>Loading...</p>}
      {!loading && rows.length === 0 && <p style={{ color: P.meta }}>No classes attended yet.</p>}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {rows.map((r) => {
          const notes = feedback.filter((f) => f.class_id === r.class_id);
          return (
            <div key={r.id} style={cardStyle}>
              <div style={{ display: 'flex', gap: 14 }}>
                <DateBadge date={r.timing} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, color: P.navy, fontFamily: P.headlineFont, fontSize: 16 }}>{r.title}</div>
                  <div style={{ fontSize: 12.5, color: P.meta, marginTop: 2 }}>
                    {new Date(r.timing).toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'short' })} · Teacher: {r.teacher_name || 'To be assigned'}
                  </div>
                  {notes.length > 0 && (
                    <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: P.meta }}>Teacher feedback</div>
                      {notes.map((f) => (
                        <div key={f.id} style={{ borderLeft: `3px solid ${P.green}`, paddingLeft: 10 }}>
                          {f.subject && <div style={{ fontSize: 10.5, fontWeight: 700, color: P.meta, textTransform: 'uppercase', letterSpacing: '.05em' }}>{f.subject}</div>}
                          <div style={{ fontSize: 13, color: P.navy, whiteSpace: 'pre-wrap', marginTop: 2 }}>{f.content}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </ParentShell>
  );
}
