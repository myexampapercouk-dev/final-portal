import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/axios';
import { A } from './theme';
import NotificationToast from '../../components/NotificationToast';

// Bell with an open-count badge. Clicking an item goes to where the action is;
// the tick marks it done and removes it.
// New items that arrive while the admin is online also pop up as a toast.
export default function AdminNotifications() {
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const seen = useRef(null); // ids already known, so only genuinely new ones toast
  const box = useRef(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/admin/notifications');
      setItems(data);
      if (seen.current === null) {
        seen.current = new Set(data.map((n) => n.id));
        // The "N pending notifications" summary pops up once per sign-in, not on every page
        if (data.length && !sessionStorage.getItem('pending_toast_shown')) {
          sessionStorage.setItem('pending_toast_shown', '1');
          setToast({ title: `You have ${data.length} pending notification${data.length === 1 ? '' : 's'}`, link: null });
        }
      } else {
        const fresh = data.filter((n) => !seen.current.has(n.id));
        fresh.forEach((n) => seen.current.add(n.id));
        if (fresh.length) setToast({ title: fresh[0].title, body: fresh[0].body, link: fresh[0].link });
      }
    } catch (e) {
      // the bell just stays as it was
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 9000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const close = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  async function resolve(n, action) {
    await api.post(`/admin/notifications/${n.id}/${action}`);
    setItems((list) => list.filter((x) => x.id !== n.id));
  }

  async function markAllDone() {
    if (!window.confirm('Mark every notification as done?')) return;
    await api.post('/admin/notifications/done-all');
    setItems([]);
  }

  function go(n) {
    setOpen(false);
    if (n.link) navigate(n.link);
  }

  return (
    <div ref={box} style={{ position: 'relative' }}>
      <button onClick={() => setOpen((o) => !o)} aria-label="Notifications" style={styles.bell}>
        <span style={{ fontSize: 18 }}>{'\u{1F514}'}</span>
        {items.length > 0 && <span style={styles.count}>{items.length > 9 ? '9+' : items.length}</span>}
      </button>

      {open && (
        <div style={styles.panel}>
          <div style={{ padding: '12px 14px', fontWeight: 700, color: A.navy, borderBottom: `1px solid ${A.line}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span>Notifications</span>
            {items.length > 0 && <button type="button" onClick={markAllDone} style={{ background: 'none', border: `1px solid ${A.line}`, borderRadius: 8, padding: '4px 10px', fontSize: 12, fontWeight: 600, color: A.navy, cursor: 'pointer' }}>Mark all done</button>}
          </div>
          {items.length === 0 && <div style={{ padding: 16, color: A.meta, fontSize: 13 }}>You are all caught up.</div>}
          <div style={{ maxHeight: 360, overflowY: 'auto' }}>
            {items.map((n) => (
              <div key={n.id} style={styles.item}>
                <div onClick={() => go(n)} style={{ flex: 1, cursor: n.link ? 'pointer' : 'default', minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: A.navy }}>{n.title}</div>
                  {n.body && <div style={{ fontSize: 12, color: A.meta, marginTop: 2 }}>{n.body}</div>}
                  <div style={{ fontSize: 11, color: A.meta, marginTop: 4 }}>{new Date(n.created_at).toLocaleString()}</div>
                </div>
                <button title="Done" aria-label="Mark done" onClick={() => resolve(n, 'done')} style={{ ...styles.round, color: A.green, borderColor: A.green }}>
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.8" /></svg>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <NotificationToast key={toast ? toast.title + (toast.body || '') : 'none'} toast={toast} onOpen={() => { if (toast.link) navigate(toast.link); setToast(null); }} onClose={() => setToast(null)} />
    </div>
  );
}

const styles = {
  bell: {
    position: 'relative', width: 38, height: 38, borderRadius: '50%', border: `1px solid ${A.line}`,
    background: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center'
  },
  count: {
    position: 'absolute', top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 9, background: A.red,
    color: '#fff', fontSize: 10.5, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px'
  },
  panel: {
    position: 'fixed', right: 12, top: 62, width: 360, maxWidth: 'calc(100vw - 24px)', background: '#fff',
    border: `1px solid ${A.line}`, borderRadius: 14, boxShadow: '0 12px 36px rgba(22,36,61,.18)', zIndex: 120
  },
  item: { display: 'flex', alignItems: 'flex-start', gap: 8, padding: '12px 14px', borderBottom: `1px solid ${A.line}` },
  round: {
    width: 32, height: 32, borderRadius: '50%', border: '1.5px solid', background: '#fff',
    cursor: 'pointer', flexShrink: 0, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center'
  },
  toast: {
    position: 'fixed', top: 70, right: 16, maxWidth: 340, background: A.navy, color: '#fff', padding: '12px 16px',
    borderRadius: 12, boxShadow: '0 10px 30px rgba(0,0,0,.3)', zIndex: 300, cursor: 'pointer', borderLeft: `5px solid ${A.gold}`
  }
};
