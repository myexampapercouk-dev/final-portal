import React, { useEffect, useState } from 'react';
import api from '../../api/axios';
import AdminShell from './AdminShell';
import { A, cardStyle, btn, badge, thStyle, tdStyle } from './theme';

const hasPrice = (c) => c.price !== null && c.price !== undefined && c.price !== '';
const money = (n) => `£${Number(n || 0).toFixed(2)}`;

export default function AdminInvoices() {
  const [parents, setParents] = useState([]);
  const [selectedParent, setSelectedParent] = useState(null);
  const [lines, setLines] = useState([]); // everything that can go on the next invoice
  const [selectedKeys, setSelectedKeys] = useState({});
  const [edited, setEdited] = useState({}); // amounts the admin changed, by line key
  const [invoices, setInvoices] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => { api.get('/invoices/parents').then(({ data }) => setParents(data)); }, []);

  async function selectParent(parent) {
    setSelectedParent(parent);
    setError('');
    const [linesRes, invoicesRes] = await Promise.all([
      api.get(`/invoices/parents/${parent.id}/attended-classes`),
      api.get('/invoices', { params: { parent_id: parent.id } })
    ]);
    setLines(linesRes.data);
    setInvoices(invoicesRes.data);
    setSelectedKeys({});
    setEdited({});
  }

  const toggleSelect = (key) => setSelectedKeys((s) => ({ ...s, [key]: !s[key] }));

  // The amount box starts at the session price; typing in it overrides that for this invoice only.
  const amountOf = (c) => (edited[c.key] !== undefined ? edited[c.key] : hasPrice(c) ? String(c.price) : '');
  const chosen = lines.filter((c) => selectedKeys[c.key]);
  const chosenTotal = chosen.reduce((sum, c) => sum + Number(amountOf(c) || 0), 0);

  async function generateInvoice() {
    setError('');
    const items = chosen.map((c) => ({
      kind: c.kind,
      child_id: c.child_id,
      class_id: c.class_id,
      one_on_one_id: c.one_on_one_id,
      description: `${c.title} (${c.course_name})`,
      amount: Number(amountOf(c) || 0)
    }));
    if (!items.length) { setError('Select at least one session'); return; }
    if (items.some((i) => !(i.amount > 0))) { setError('Every selected line needs an amount above £0.00. Set a price, or type the amount.'); return; }
    const summary = chosen.map((c) => `${c.child_name} - ${c.title}: ${money(amountOf(c))}`).join('\n');
    if (!window.confirm(`Send this invoice to ${selectedParent.name}?\n\n${summary}\n\nTotal ${money(chosenTotal)}\n\nThe parent is notified straight away.`)) return;
    try {
      await api.post(`/invoices/parents/${selectedParent.id}/generate`, { items });
      selectParent(selectedParent);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not generate invoice');
    }
  }

  async function waive(c) {
    if (!window.confirm(`Do not charge ${c.child_name} for ${c.title}? It will leave this list.`)) return;
    try {
      await api.post(`/invoices/parents/${selectedParent.id}/waive`, { kind: c.kind, child_id: c.child_id, class_id: c.class_id, one_on_one_id: c.one_on_one_id });
      selectParent(selectedParent);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not waive');
    }
  }

  async function act(inv, action, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    try {
      await api.post(`/invoices/${inv.id}/${action}`);
      selectParent(selectedParent);
    } catch (err) {
      setError(err.response?.data?.error || 'That did not work');
    }
  }

  const statusBadge = (s) => badge(s === 'paid' ? A.greenWash : s === 'cancelled' ? A.cream : A.goldSoft, s === 'paid' ? A.green : s === 'cancelled' ? A.meta : '#7A5B00');

  return (
    <AdminShell>
      <h1 style={{ fontFamily: A.headlineFont, fontSize: 26, color: A.navy, margin: '0 0 16px' }}>Invoices &amp; Billing</h1>
      <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: '0 0 260px' }}>
          <h3 style={{ fontFamily: A.headlineFont, fontSize: 15, color: A.navy }}>Select Parent</h3>
          {parents.map((p) => (
            <div
              key={p.id}
              style={{ ...cardStyle, cursor: 'pointer', background: selectedParent?.id === p.id ? A.goldSoft : A.paper }}
              onClick={() => selectParent(p)}
            >
              <span style={{ color: A.navy }}>{p.name}</span>
              <div style={{ fontSize: 12, color: A.meta }}>{p.email}</div>
            </div>
          ))}
        </div>

        <div style={{ flex: 1, minWidth: 280 }}>
          {!selectedParent && <p style={{ color: A.meta }}>Select a parent to generate an invoice.</p>}
          {selectedParent && (
            <>
              <h3 style={{ fontFamily: A.headlineFont, fontSize: 15, color: A.navy }}>To invoice — {selectedParent.name}'s children</h3>
              {lines.length === 0 && <p style={{ color: A.meta }}>Nothing left to invoice. Attended classes, missed bookings and completed 1:1s that have happened and are not on an invoice yet appear here.</p>}
              {lines.length > 0 && (
                <div style={{ background: A.paper, borderRadius: A.radius, boxShadow: A.shadow, border: `1px solid ${A.line}`, overflowX: 'auto', WebkitOverflowScrolling: 'touch', marginBottom: 12 }}>
                  <table style={{ width: '100%', minWidth: 520, borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ background: A.navy, color: '#fff' }}>
                        <th style={thStyle}></th><th style={thStyle}>Child</th><th style={thStyle}>Session</th><th style={thStyle}>Date</th><th style={thStyle}>Amount (£)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((c) => (
                        <tr key={c.key} style={{ borderBottom: `1px solid ${A.line}` }}>
                          <td style={tdStyle}><input type="checkbox" style={{ width: 'auto' }} checked={!!selectedKeys[c.key]} onChange={() => toggleSelect(c.key)} /></td>
                          <td style={tdStyle}>{c.child_name}</td>
                          <td style={tdStyle}>
                            {c.title}
                            <div style={{ marginTop: 3, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                              {c.kind === 'one_on_one' && <span style={badge(A.goldSoft, '#7A5B00')}>1:1</span>}
                              {c.missed && <span style={badge(A.redWash, A.red)}>Missed - chargeable (Terms 4.2)</span>}
                              {c.missed && <button type="button" onClick={() => waive(c)} style={{ ...btn('secondary'), padding: '3px 10px', fontSize: 11.5 }}>Waive</button>}
                            </div>
                          </td>
                          <td style={tdStyle}>{new Date(c.timing).toLocaleDateString()}</td>
                          <td style={tdStyle}>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              style={{ width: 96, padding: '6px 8px', borderRadius: 6, border: `1px solid ${A.line}` }}
                              value={amountOf(c)}
                              onChange={(e) => setEdited((x) => ({ ...x, [c.key]: e.target.value }))}
                            />
                            <div style={{ fontSize: 11, marginTop: 3, color: hasPrice(c) ? A.meta : A.red }}>
                              {hasPrice(c) ? `Price ${money(c.price)}` : 'No price set - type the amount'}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {chosen.length > 0 && (
                <div style={{ fontSize: 13.5, color: A.navy, marginBottom: 10 }}>
                  <strong>{chosen.length}</strong> selected · invoice total <strong>{money(chosenTotal)}</strong>
                </div>
              )}
              {error && <div style={{ color: A.red, fontSize: 12.5, background: A.redWash, padding: '8px 12px', borderRadius: 8, marginBottom: 10 }}>{error}</div>}
              <button style={btn('gold')} onClick={generateInvoice}>Generate Consolidated Invoice</button>

              <h3 style={{ fontFamily: A.headlineFont, fontSize: 15, color: A.navy, marginTop: 26 }}>Previous Invoices</h3>
              {invoices.length === 0 && <p style={{ color: A.meta }}>No invoices yet.</p>}
              {invoices.map((inv) => (
                <div key={inv.id} style={{ ...cardStyle, opacity: inv.status === 'cancelled' ? 0.65 : 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                  <div style={{ color: A.navy }}>
                    Invoice #{inv.id} · {money(inv.total_amount)} · {new Date(inv.generated_at).toLocaleDateString()}
                    {(inv.items || []).map((it) => (
                      <div key={it.id} style={{ fontSize: 12.5, color: A.meta, marginTop: 3 }}>{it.child_name} · {it.class_title} · {money(it.amount)}</div>
                    ))}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={statusBadge(inv.status)}>{inv.status}</span>
                    {inv.status === 'unpaid' && <button style={btn('secondary')} onClick={() => act(inv, 'mark-paid', `Mark invoice #${inv.id} (${money(inv.total_amount)}) as paid in cash?`)}>Mark Paid (cash)</button>}
                    {inv.status === 'unpaid' && <button style={btn('danger')} onClick={() => act(inv, 'cancel', `Cancel invoice #${inv.id}? The parent will no longer see it, and its sessions go back on the list so a corrected invoice can be made.`)}>Cancel invoice</button>}
                    {inv.status === 'paid' && <button style={btn('secondary')} onClick={() => act(inv, 'mark-unpaid', `Undo "paid" on invoice #${inv.id}?`)}>Undo paid</button>}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </AdminShell>
  );
}
