import React, { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import api from '../../api/axios';
import openFile from '../../utils/openFile';
import TeacherShell from './TeacherShell';
import { T, btn } from './theme';
import DictateButton from '../../components/DictateButton';

const SUBJECTS = ['Maths', 'English', 'Reasoning', 'Behaviour'];
const TABS = ['Register', 'Feedback', 'Materials'];

// A remark must be at least this many words
const MIN_WORDS = 35;
const wordCount = (t) => String(t || '').trim().split(/\s+/).filter(Boolean).length;

export default function ClassDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [cls, setCls] = useState(null);
  const [registrations, setRegistrations] = useState([]); // full class-category roster, incl. unregistered
  const [attendanceDraft, setAttendanceDraft] = useState({}); // keyed by child_id
  const [tab, setTab] = useState('Register');
  const [search, setSearch] = useState('');
  const [feedbackList, setFeedbackList] = useState([]);

  // Bulk feedback: multi-select students + multi-select subjects + one shared remark
  const [bulkStudents, setBulkStudents] = useState([]); // registration_ids
  const [bulkSubjects, setBulkSubjects] = useState([]);
  const [bulkRemark, setBulkRemark] = useState('');
  const [bulkMsg, setBulkMsg] = useState('');

  // Single-student detail editor (fine-grained, one subject at a time)
  const [activeStudent, setActiveStudent] = useState(null); // registration_id
  const [activeSubject, setActiveSubject] = useState(SUBJECTS[0]);
  const [feedbackDraft, setFeedbackDraft] = useState({}); // keyed by `${registrationId}:${subject}`

  const [addingChild, setAddingChild] = useState(false);
  const [newChild, setNewChild] = useState({ name: '', category: '' });
  const [childMsg, setChildMsg] = useState('');
  const [registerMsg, setRegisterMsg] = useState('');
  const [savingRegister, setSavingRegister] = useState(false);
  const [editingFb, setEditingFb] = useState(null); // { id, content }
  const [reviewing, setReviewing] = useState(false);
  const [submitMsg, setSubmitMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [homework, setHomework] = useState([]);
  const [savingTick, setSavingTick] = useState(false);
  const [showOthers, setShowOthers] = useState(false);

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [id]);
  // Remarks being typed are kept on this device, and the browser warns before the page is closed
  useEffect(() => {
    try {
      const d = JSON.parse(localStorage.getItem(`remark_draft_${id}`) || 'null');
      if (d) { if (d.bulk) setBulkRemark(d.bulk); if (d.single) setFeedbackDraft(d.single); }
    } catch (e) { /* no draft */ }
  }, [id]);
  useEffect(() => {
    const has = !!bulkRemark.trim() || Object.values(feedbackDraft).some((v) => String(v || '').trim());
    try {
      if (has) localStorage.setItem(`remark_draft_${id}`, JSON.stringify({ bulk: bulkRemark, single: feedbackDraft }));
      else localStorage.removeItem(`remark_draft_${id}`);
    } catch (e) { /* storage unavailable */ }
    const warn = (e) => { if (has) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [bulkRemark, feedbackDraft, id]);
  useEffect(() => { api.get(`/homework/class/${id}`).then(({ data }) => setHomework(data)).catch(() => setHomework([])); }, [id]);

  async function load() {
    const [classesRes, regsRes, fbRes] = await Promise.all([
      api.get('/classes'),
      api.get(`/registrations/class/${id}`),
      api.get(`/registrations/class/${id}/feedback`)
    ]);
    const found = classesRes.data.find((c) => String(c.id) === String(id));
    setCls(found);
    setRegistrations(regsRes.data);
    setFeedbackList(fbRes.data);
    const draft = {};
    regsRes.data.forEach((r) => { draft[r.child_id] = r.present === 1; });
    setAttendanceDraft(draft);
  }

  async function saveAttendance() {
    const attendance = registrations.map((r) => ({
      child_id: r.child_id,
      registration_id: r.registration_id,
      present: !!attendanceDraft[r.child_id]
    }));
    setRegisterMsg('');
    setSavingRegister(true);
    try {
      await api.post(`/registrations/class/${id}/attendance`, { attendance });
      await load();
      setTab('Feedback');
    } catch (err) {
      // Never fail silently - tell the teacher why the register did not save
      const status = err.response?.status;
      setRegisterMsg(
        status === 401 || status === 403
          ? 'Your session has changed (you may be signed in as someone else in another tab). Please refresh the page or sign in again.'
          : err.response?.data?.error || 'Could not save the register. Check your connection and try again.'
      );
    } finally {
      setSavingRegister(false);
    }
  }

  // Ticks are saved the moment they are tapped, so leaving the page never loses the register
  async function toggleChild(r) {
    if (locked || savingTick) return;
    const next = !attendanceDraft[r.child_id];
    setAttendanceDraft((d) => ({ ...d, [r.child_id]: next }));
    setSavingTick(true);
    setRegisterMsg('');
    try {
      await api.post(`/registrations/class/${id}/attendance`, { attendance: [{ child_id: r.child_id, registration_id: r.registration_id, present: next }] });
      await load();
    } catch (err) {
      setAttendanceDraft((d) => ({ ...d, [r.child_id]: !next }));
      setRegisterMsg(err.response?.data?.error || 'That tick could not be saved. Check your connection and try again.');
    } finally {
      setSavingTick(false);
    }
  }

  async function addChild(e, confirmed = false) {
    if (e) e.preventDefault();
    setChildMsg('');
    try {
      await api.post('/children/teacher', { ...newChild, confirm_duplicate: confirmed });
      const eligible = (cls.categories || []).includes(newChild.category);
      setChildMsg(eligible
        ? 'Student added under Other students - tick them if they are here. Admin is told once they have attended.'
        : 'Student added, but this class is not open to the ' + newChild.category + ' category so they will not appear in this register.');
      setNewChild({ name: '', category: '' });
      setShowOthers(true);
      await load();
    } catch (err) {
      if (err.response?.status === 409 && err.response.data?.duplicate) {
        if (window.confirm(`${err.response.data.error}\n\nAdd another child with this name anyway?`)) return addChild(null, true);
      }
      setChildMsg(err.response?.data?.error || 'Could not add student');
    }
    return undefined;
  }

  async function saveEditedFeedback() {
    if (wordCount(editingFb.content) < MIN_WORDS) { alert(`Each remark needs at least ${MIN_WORDS} words (this one has ${wordCount(editingFb.content)}).`); return; }
    try {
      await api.put('/registrations/feedback/' + editingFb.id, { content: editingFb.content });
      setEditingFb(null);
      load();
    } catch (err) {
      alert(err.response?.data?.error || 'Could not save');
    }
  }

  async function submitFeedback(registrationId, subject, content) {
    if (!content) return;
    await api.post(`/registrations/${registrationId}/feedback`, { content, subject });
  }

  async function submitSingleFeedback() {
    const key = `${activeStudent}:${activeSubject}`;
    const content = feedbackDraft[key];
    if (!content) return;
    if (wordCount(content) < MIN_WORDS) { alert(`Each remark needs at least ${MIN_WORDS} words (this one has ${wordCount(content)}).`); return; }
    await submitFeedback(activeStudent, activeSubject, content);
    setFeedbackDraft((d) => ({ ...d, [key]: '' }));
    load();
  }

  function hasSubjectFeedback(registrationId, subject) {
    return feedbackList.some((f) => f.registration_id === registrationId && f.subject === subject);
  }

  async function applyBulkFeedback() {
    setBulkMsg('');
    if (!bulkStudents.length || !bulkSubjects.length || !bulkRemark.trim()) {
      setBulkMsg('Pick at least one student, one subject, and write a remark.');
      return;
    }
    if (wordCount(bulkRemark) < MIN_WORDS) {
      setBulkMsg(`Each remark needs at least ${MIN_WORDS} words (this one has ${wordCount(bulkRemark)}).`);
      return;
    }
    const jobs = [];
    for (const regId of bulkStudents) {
      for (const subj of bulkSubjects) {
        if (!hasSubjectFeedback(regId, subj)) jobs.push([regId, subj]);
      }
    }
    if (!jobs.length) {
      setBulkMsg('Every selected student already has a remark for the selected subject(s).');
      return;
    }
    await Promise.all(jobs.map(([regId, subj]) => submitFeedback(regId, subj, bulkRemark.trim())));
    setBulkMsg(`Added ${jobs.length} remark${jobs.length === 1 ? '' : 's'} across ${bulkStudents.length} student${bulkStudents.length === 1 ? '' : 's'}.`);
    setBulkStudents([]);
    setBulkSubjects([]);
    setBulkRemark('');
    load();
  }

  function toggleBulkStudent(regId) {
    setBulkStudents((s) => (s.includes(regId) ? s.filter((x) => x !== regId) : [...s, regId]));
  }
  function toggleBulkSubject(subj) {
    setBulkSubjects((s) => (s.includes(subj) ? s.filter((x) => x !== subj) : [...s, subj]));
  }

  async function submitAndNotify() {
    if (!window.confirm('Complete this class? Admin will review the feedback before parents can see it.')) return;
    setSubmitting(true);
    setSubmitMsg('');
    try {
      await api.post(`/registrations/class/${id}/submit-feedback`);
      setSubmitMsg('Class completed. Sent to admin for approval - parents will be notified once it is approved.');
      await load();
      setTimeout(() => navigate('/teacher'), 1500);
    } catch (err) {
      const data = err.response?.data;
      const names = Array.isArray(data?.missing) && data.missing.length ? ` Still missing a remark: ${data.missing.join(', ')}. Add a remark for them, or untick them as present on the register.` : '';
      setSubmitMsg((data?.error || 'Could not submit feedback') + names);
    } finally {
      setSubmitting(false);
    }
  }

  if (!cls) return <TeacherShell><div style={{ color: T.meta }}>Loading...</div></TeacherShell>;

  const notStarted = new Date(cls.timing).getTime() > Date.now();
  const locked = !cls.mine || cls.feedback_status === 'approved'; // someone else's class, or admin has approved it
  const presentStudents = registrations.filter((r) => attendanceDraft[r.child_id] && r.registration_id);
  const filteredRoster = registrations.filter((r) =>
    r.child_name.toLowerCase().includes(search.toLowerCase())
  );
  // Children booked on this class are listed first; everyone else is kept under "Other students"
  const bookedRoster = filteredRoster.filter((r) => r.registration_id);
  const otherRoster = filteredRoster.filter((r) => !r.registration_id);
  const othersOpen = showOthers || !!search.trim();
  const rosterCard = (r) => {
    const present = !!attendanceDraft[r.child_id];
    return (
      <div
        key={r.child_id}
        onClick={() => toggleChild(r)}
        style={{ ...styles.rosterCard, cursor: locked ? 'default' : 'pointer', background: present ? T.greenWash : '#fff', borderColor: present ? T.green : T.line }}
      >
        <span style={{ ...styles.checkbox, background: present ? T.green : '#fff', borderColor: present ? T.green : T.line }}>
          {present && '✓'}
        </span>
        <div style={{ minWidth: 0 }}>
          <strong style={{ color: T.navy }}>{r.child_name}</strong>
          <div style={{ fontSize: 12, color: T.meta }}>{r.category}{r.parent_name ? ` · ${r.parent_name}` : ' · no parent linked'}</div>
          {r.allergies && (
            <div style={{ marginTop: 4, fontSize: 12, fontWeight: 700, color: T.red, background: T.redWash, borderRadius: 6, padding: '2px 7px', display: 'inline-block' }}>
              {'⚠'} {r.allergies}
            </div>
          )}
        </div>
      </div>
    );
  };
  const presentCount = registrations.filter((r) => attendanceDraft[r.child_id]).length;
  // Only children booked on this class can be absent
  const absentCount = registrations.filter((r) => r.registration_id && !attendanceDraft[r.child_id]).length;

  const activeReg = presentStudents.find((r) => r.registration_id === activeStudent);
  const subjectsCompleted = (reg) =>
    new Set(feedbackList.filter((f) => f.registration_id === reg?.registration_id).map((f) => f.subject)).size;
  const studentsWithRemarks = presentStudents.filter((r) => subjectsCompleted(r) > 0).length;
  const activeSubjectsDone = activeReg ? subjectsCompleted(activeReg) : 0;
  const allMandatoryDone = presentStudents.length > 0 && studentsWithRemarks === presentStudents.length;

  function openEditor(regId) {
    setActiveStudent(regId);
    setReviewing(false);
    setTab('Feedback');
  }

  return (
    <TeacherShell>
      <Link to="/teacher" style={styles.backLink}>&larr; Back to Assigned Classes</Link>

      <div style={{ display: 'flex', gap: 8, margin: '10px 0 20px', flexWrap: 'wrap' }}>
        {TABS.filter((t) => cls.mine || t !== 'Feedback').map((t) => (
          <button
            key={t}
            onClick={() => { setTab(t); setReviewing(false); }}
            style={{
              padding: '8px 18px', borderRadius: 999, fontSize: 13.5, fontWeight: 600, cursor: 'pointer',
              border: `1.5px solid ${tab === t ? T.navy : T.line}`,
              background: tab === t ? T.navy : '#fff',
              color: tab === t ? '#fff' : T.navy
            }}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'Register' && (
        <div style={{ paddingBottom: 30 }}>
          <h2 style={{ fontFamily: T.headlineFont, fontSize: 22, color: T.navy }}>{new Date(cls.timing).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} — {cls.course_name}</h2>
          {!cls.mine && (
            <div style={{ fontSize: 13, padding: '10px 14px', borderRadius: 8, background: T.goldSoft, color: '#7A5B00', margin: '4px 0 10px' }}>
              This class is taught by {cls.teacher_name || 'another teacher'}. You can look at the register and materials, but only their teacher can change them.
            </div>
          )}
          {cls.mine && cls.feedback_status === 'pending' && (
            <div style={{ fontSize: 13, padding: '10px 14px', borderRadius: 8, background: T.goldSoft, color: '#7A5B00', margin: '4px 0 10px' }}>
              This class is completed and waiting for admin approval. You can still change the register and remarks until admin approves it.
            </div>
          )}
          {cls.mine && cls.feedback_status === 'approved' && (
            <div style={{ fontSize: 13, padding: '10px 14px', borderRadius: 8, background: T.greenWash, color: T.green, margin: '4px 0 10px' }}>
              Admin has approved this class, so the register can no longer be changed. Ask admin if something needs correcting.
            </div>
          )}
          <p style={{ color: T.meta, marginTop: -4 }}>{locked ? 'Register' : 'Tap every child who is in the room - each tick is saved straight away'}</p>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', margin: '16px 0 14px' }}>
            <input
              placeholder="Search name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ ...styles.input, maxWidth: 420, flex: '1 1 220px' }}
            />
            {!locked && (
              <button style={btn('secondary')} onClick={() => { setAddingChild((a) => !a); setChildMsg(''); }}>
                {addingChild ? 'Close' : '+ Add child'}
              </button>
            )}
          </div>
          {addingChild && (
            <form onSubmit={addChild} style={{ ...styles.card, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div style={{ flex: '1 1 200px' }}>
                <div style={{ ...styles.label, marginTop: 0 }}>Child name</div>
                <input required value={newChild.name} onChange={(e) => setNewChild((c) => ({ ...c, name: e.target.value }))} style={styles.input} />
              </div>
              <div style={{ flex: '0 1 150px' }}>
                <div style={{ ...styles.label, marginTop: 0 }}>Category</div>
                <select required value={newChild.category} onChange={(e) => setNewChild((c) => ({ ...c, category: e.target.value }))} style={styles.input}>
                  <option value="">Select</option>
                  {['7+', '8+', '9+', '10+', '11+', '13+'].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <button type="submit" style={btn('gold')}>Add</button>
              {childMsg && <div style={{ flexBasis: '100%', fontSize: 12.5, color: childMsg.startsWith('Student added') ? T.green : T.red }}>{childMsg}</div>}
            </form>
          )}
          <div style={{ ...styles.label, marginBottom: 8 }}>Booked on this class ({bookedRoster.length})</div>
          {bookedRoster.length === 0 && <p style={{ color: T.meta, fontSize: 13 }}>{search.trim() ? 'No booked child matches.' : 'No children have booked this class.'}</p>}
          <div style={styles.rosterGrid}>{bookedRoster.map(rosterCard)}</div>
          {otherRoster.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <button type="button" style={btn('secondary')} onClick={() => setShowOthers((v) => !v)}>
                {othersOpen ? 'Hide' : 'Show'} other students - not booked ({otherRoster.length})
              </button>
              {othersOpen && <div style={{ ...styles.rosterGrid, marginTop: 12 }}>{otherRoster.map(rosterCard)}</div>}
            </div>
          )}
          <div style={styles.footerBar}>
            <span style={{ fontSize: 13.5 }}>
              <strong style={{ color: T.green }}>{presentCount} present</strong> · {absentCount} absent
            </span>
            <button style={btn('gold')} disabled={savingRegister || locked} onClick={saveAttendance}>
              {savingRegister ? 'Saving...' : <>Next {'→'}</>}
            </button>
          </div>
          {registerMsg && (
            <div style={{ marginTop: 10, fontSize: 13, padding: '10px 14px', borderRadius: 8, background: T.redWash, color: T.red }}>
              {registerMsg}
            </div>
          )}
        </div>
      )}

      {tab === 'Feedback' && !reviewing && !locked && (
        <div style={{ paddingBottom: 30 }}>
          <h2 style={{ fontFamily: T.headlineFont, fontSize: 24, color: T.navy }}>Feedback — {new Date(cls.timing).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</h2>
          <p style={{ color: T.meta, marginTop: -4 }}>
            {presentStudents.length} students present · {studentsWithRemarks} with remarks
          </p>

          {presentStudents.length === 0 && (
            <p style={{ color: T.meta, marginTop: 16 }}>
              Mark students present in Register first to give feedback.
            </p>
          )}

          {presentStudents.length > 0 && (
            <>
              <div style={{ ...styles.card, margin: '16px 0' }}>
                <h3 style={{ fontFamily: T.headlineFont, color: T.navy, marginTop: 0, marginBottom: 2 }}>Bulk remark</h3>
                <p style={{ color: T.meta, fontSize: 12.5, marginTop: 0 }}>
                  Select multiple students and subjects to write one remark for all of them at once.
                </p>

                <div style={styles.label}>Students</div>
                <div style={styles.pillRow}>
                  {presentStudents.map((r) => {
                    const checked = bulkStudents.includes(r.registration_id);
                    return (
                      <label
                        key={r.registration_id}
                        onClick={() => toggleBulkStudent(r.registration_id)}
                        style={{ ...styles.checkPill, background: checked ? T.navy : '#fff', color: checked ? '#fff' : T.navy, borderColor: checked ? T.navy : T.line }}
                      >
                        <span style={{ ...styles.checkbox, width: 16, height: 16, fontSize: 11, background: checked ? T.gold : 'transparent', borderColor: checked ? T.gold : T.line, color: T.navy }}>
                          {checked && '✓'}
                        </span>
                        {r.child_name}
                      </label>
                    );
                  })}
                </div>

                <div style={{ ...styles.label, marginTop: 14 }}>Subjects</div>
                <div style={styles.pillRow}>
                  {SUBJECTS.map((s) => {
                    const checked = bulkSubjects.includes(s);
                    return (
                      <label
                        key={s}
                        onClick={() => toggleBulkSubject(s)}
                        style={{ ...styles.checkPill, background: checked ? T.navy : '#fff', color: checked ? '#fff' : T.navy, borderColor: checked ? T.navy : T.line }}
                      >
                        <span style={{ ...styles.checkbox, width: 16, height: 16, fontSize: 11, background: checked ? T.gold : 'transparent', borderColor: checked ? T.gold : T.line, color: T.navy }}>
                          {checked && '✓'}
                        </span>
                        {s}
                      </label>
                    );
                  })}
                </div>

                <div style={{ ...styles.label, marginTop: 14 }}>Remark</div>
                <textarea
                  rows={3}
                  placeholder="Write one remark to apply to every selected student + subject..."
                  value={bulkRemark}
                  onChange={(e) => setBulkRemark(e.target.value)}
                  style={{ ...styles.input, resize: 'vertical' }}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
                  <div style={{ fontSize: 12, color: wordCount(bulkRemark) >= MIN_WORDS ? T.green : T.meta }}>{wordCount(bulkRemark)} / {MIN_WORDS} words minimum</div>
                  <DictateButton value={bulkRemark} onChange={setBulkRemark} />
                </div>

                {bulkMsg && (
                  <div style={{
                    marginTop: 10, fontSize: 12.5, padding: '8px 12px', borderRadius: 8,
                    background: bulkMsg.startsWith('Added') ? T.greenWash : T.redWash,
                    color: bulkMsg.startsWith('Added') ? T.green : T.red
                  }}>
                    {bulkMsg}
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                  <button style={btn('gold')} onClick={applyBulkFeedback}>
                    Apply to {bulkStudents.length || 0} student{bulkStudents.length === 1 ? '' : 's'} × {bulkSubjects.length || 0} subject{bulkSubjects.length === 1 ? '' : 's'}
                  </button>
                </div>
              </div>

              <div style={{ marginTop: 12 }}>
                {activeReg && (
                  <div style={{ ...styles.card, margin: 0 }}>
                    <h3 style={{ fontFamily: T.headlineFont, color: T.navy, marginBottom: 2 }}>{activeReg.child_name}</h3>
                    <p style={{ color: T.meta, fontSize: 13 }}>{activeReg.category}</p>

                    <div style={styles.label}>Subject</div>
                    <div style={styles.pillRow}>
                      {SUBJECTS.map((s) => {
                        const done = hasSubjectFeedback(activeReg.registration_id, s);
                        const isActive = activeSubject === s;
                        return (
                          <label
                            key={s}
                            onClick={() => setActiveSubject(s)}
                            style={{ ...styles.checkPill, background: isActive ? T.navy : '#fff', color: isActive ? '#fff' : done ? T.gold : T.navy, borderColor: isActive ? T.navy : done ? T.goldSoft : T.line }}
                          >
                            <span style={{ ...styles.checkbox, width: 16, height: 16, fontSize: 11, background: done ? T.gold : 'transparent', borderColor: isActive ? '#fff' : done ? T.gold : T.line, color: T.navy }}>
                              {done && '✓'}
                            </span>
                            {s}
                          </label>
                        );
                      })}
                    </div>

                    {feedbackList
                      .filter((f) => f.registration_id === activeReg.registration_id && f.subject === activeSubject)
                      .map((f) => (
                        <div key={f.id} style={{ background: '#f1f5f9', padding: '8px 10px', borderRadius: 8, marginTop: 10 }}>
                          {editingFb && editingFb.id === f.id ? (
                            <>
                              <textarea rows={3} value={editingFb.content} onChange={(e) => setEditingFb({ ...editingFb, content: e.target.value })} style={styles.input} />
                              <div style={{ marginTop: 6 }}><DictateButton value={editingFb.content} onChange={(v) => setEditingFb((cur) => (cur ? { ...cur, content: v } : cur))} /></div>
                              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                                <button style={btn('gold')} onClick={saveEditedFeedback}>Save</button>
                                <button style={btn('secondary')} onClick={() => setEditingFb(null)}>Cancel</button>
                              </div>
                            </>
                          ) : (
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
                              <span style={{ fontSize: 13, color: '#334155' }}>{f.content}</span>
                              {cls.feedback_status !== 'approved' && (
                                <button style={{ ...btn('secondary'), padding: '4px 10px', fontSize: 12, flexShrink: 0 }} onClick={() => setEditingFb({ id: f.id, content: f.content })}>Edit</button>
                              )}
                            </div>
                          )}
                        </div>
                      ))}

                    <div style={{ ...styles.label, marginTop: 14 }}>Remarks</div>
                    <textarea
                      rows={5}
                      placeholder={`Add a remark for ${activeSubject}...`}
                      value={feedbackDraft[`${activeReg.registration_id}:${activeSubject}`] || ''}
                      onChange={(e) => setFeedbackDraft((d) => ({ ...d, [`${activeReg.registration_id}:${activeSubject}`]: e.target.value }))}
                      style={{ ...styles.input, resize: 'vertical' }}
                    />
                    {(() => {
                      const n = wordCount(feedbackDraft[`${activeReg.registration_id}:${activeSubject}`]);
                      return (
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
                          <div style={{ fontSize: 12, color: n >= MIN_WORDS ? T.green : T.meta }}>{n} / {MIN_WORDS} words minimum</div>
                          <DictateButton
                            key={`${activeReg.registration_id}:${activeSubject}`}
                            value={feedbackDraft[`${activeReg.registration_id}:${activeSubject}`] || ''}
                            onChange={(v) => setFeedbackDraft((d) => ({ ...d, [`${activeReg.registration_id}:${activeSubject}`]: v }))}
                          />
                        </div>
                      );
                    })()}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
                      <button style={btn('secondary')} onClick={submitSingleFeedback}>
                        + Add another subject remark
                      </button>
                      <span style={{ fontSize: 12.5, color: T.meta }}>{activeSubjectsDone} of {SUBJECTS.length} subjects have remarks</span>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {presentStudents.length > 0 && (
            <div style={styles.footerBar}>
              <span style={{ fontSize: 13.5 }}>
                {studentsWithRemarks} of {presentStudents.length} students have remarks
                {!allMandatoryDone && <span style={{ color: T.red }}> — every present student needs at least one remark</span>}
              </span>
              <button style={btn('gold')} disabled={!allMandatoryDone} onClick={() => setReviewing(true)}>
                Review Feedback
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'Feedback' && (reviewing || locked) && (
        <div style={{ paddingBottom: 30 }}>
          <button onClick={() => setReviewing(false)} style={styles.plainLink}>&larr; Back to feedback</button>
          <h2 style={{ fontFamily: T.headlineFont, fontSize: 24, color: T.navy, marginTop: 6 }}>Review Feedback</h2>
          <p style={{ color: T.meta, marginTop: -4 }}>Check each student's remarks, then complete the class. Admin approves the feedback before parents see it.</p>
          {cls.feedback_status === 'pending' && (
            <div style={{ fontSize: 13, padding: '10px 14px', borderRadius: 8, background: T.goldSoft, color: '#7A5B00', marginBottom: 10 }}>
              This class is awaiting admin approval. You can still edit remarks until it is approved.
            </div>
          )}
          {cls.feedback_status === 'approved' && (
            <div style={{ fontSize: 13, padding: '10px 14px', borderRadius: 8, background: T.greenWash, color: T.green, marginBottom: 10 }}>
              Approved by admin - this feedback is live for parents.
            </div>
          )}

          <div style={styles.reviewGrid}>
            {presentStudents.map((r) => (
              <div key={r.registration_id} style={{ ...styles.card, margin: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <strong style={{ color: T.navy }}>{r.child_name}</strong>
                    <div style={{ fontSize: 12, color: T.meta }}>{r.category}</div>
                  </div>
                  {cls.feedback_status !== 'approved' && <button style={btn('secondary')} onClick={() => openEditor(r.registration_id)}>Edit</button>}
                </div>
                {feedbackList.filter((f) => f.registration_id === r.registration_id).length === 0 ? (
                  <p style={{ color: T.red, fontSize: 13, marginTop: 10 }}>No remarks yet</p>
                ) : (
                  feedbackList
                    .filter((f) => f.registration_id === r.registration_id)
                    .map((f) => (
                      <div key={f.id} style={styles.reviewRemark}>
                        <div style={{ fontSize: 11, letterSpacing: '.04em', textTransform: 'uppercase', color: T.meta, fontWeight: 700 }}>{f.subject || 'General'}</div>
                        <div style={{ fontSize: 13, color: '#334155', marginTop: 2 }}>{f.content}</div>
                      </div>
                    ))
                )}
              </div>
            ))}
          </div>

          {submitMsg && (
            <div style={{
              marginTop: 14, fontSize: 13, padding: '10px 14px', borderRadius: 8,
              background: submitMsg.startsWith('Class completed') ? T.greenWash : T.redWash,
              color: submitMsg.startsWith('Class completed') ? T.green : T.red
            }}>
              {submitMsg}
            </div>
          )}

          {notStarted && cls.feedback_status === 'none' && (
            <div style={{ marginTop: 14, fontSize: 13, padding: '10px 14px', borderRadius: 8, background: T.goldSoft, color: '#7A5B00' }}>
              You can complete this class once it starts: {new Date(cls.timing).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} (UK).
            </div>
          )}

          <div style={styles.footerBar}>
            <button style={btn('secondary')} onClick={() => setReviewing(false)}>Back to edit</button>
            {cls.feedback_status !== 'approved' && (
              <button style={{ ...btn('gold'), ...(notStarted ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }} disabled={submitting || notStarted} onClick={submitAndNotify}>
                {submitting ? 'Completing...' : cls.feedback_status === 'pending' ? 'Re-submit for approval' : 'Complete class'}
              </button>
            )}
          </div>
        </div>
      )}

      {tab === 'Materials' && (
        <div style={{ paddingBottom: 30 }}>
          <h2 style={{ fontFamily: T.headlineFont, fontSize: 24, color: T.navy }}>Today's material</h2>
          <div style={{ ...styles.card, margin: '16px 0 0', padding: 0, overflow: 'hidden' }}>
            {cls.materials && cls.materials.length > 0 ? (
              cls.materials.map((m, i) => (
                <div
                  key={m.id}
                  style={{
                    ...styles.materialRow,
                    flexWrap: 'wrap',
                    borderTop: i === 0 ? 'none' : `1px solid ${T.line}`
                  }}
                >
                  <div style={styles.pdfIcon}>PDF</div>
                  <div style={{ flex: '1 1 160px', minWidth: 0 }}>
                    <strong style={{ color: T.navy, wordBreak: 'break-word' }}>{m.file_name}</strong>
                    <div style={{ fontSize: 12, color: T.meta }}>View only · no download</div>
                  </div>
                  <button style={{ ...btn('secondary'), borderColor: T.gold }} onClick={() => openFile(`/classes/materials/${m.id}/file`)}>View</button>
                </div>
              ))
            ) : (
              <p style={{ color: T.meta, padding: 18 }}>No material uploaded by admin yet.</p>
            )}
          </div>

          <h2 style={{ fontFamily: T.headlineFont, fontSize: 22, color: T.navy, marginTop: 26 }}>Homework for this class</h2>
          <div style={{ ...styles.card, padding: 0, overflow: 'hidden' }}>
            {homework.length === 0 && <p style={{ color: T.meta, padding: 18 }}>No homework set for this class.</p>}
            {homework.map((h, i) => (
              <div key={h.id} style={{ ...styles.materialRow, flexWrap: 'wrap', borderTop: i === 0 ? 'none' : `1px solid ${T.line}` }}>
                <div style={styles.pdfIcon}>PDF</div>
                <div style={{ flex: '1 1 160px', minWidth: 0 }}>
                  <strong style={{ color: T.navy }}>{h.title}</strong>
                  {h.total_questions && <div style={{ fontSize: 12, color: T.meta }}>{h.total_questions} questions</div>}
                </div>
                <button style={{ ...btn('secondary'), borderColor: T.gold }} onClick={() => openFile(`/homework/${h.id}/file/homework`)}>View homework</button>
                {h.has_answer && <button style={btn('secondary')} onClick={() => openFile(`/homework/${h.id}/file/answer`)}>View answers</button>}
              </div>
            ))}
          </div>
        </div>
      )}
    </TeacherShell>
  );
}

const styles = {
  backLink: { fontSize: 13, color: T.meta, textDecoration: 'none', display: 'inline-block' },
  plainLink: { fontSize: 13, color: T.meta, background: 'none', border: 'none', cursor: 'pointer', padding: 0 },
  card: { background: '#fff', borderRadius: T.radius, boxShadow: T.shadow, border: `1px solid ${T.line}`, padding: '16px 18px', marginBottom: 14 },
  input: {
    width: '100%', padding: '10px 13px', border: `1.5px solid ${T.line}`, borderRadius: 10,
    fontFamily: T.bodyFont, fontSize: 14, color: T.navy, background: '#fff', boxSizing: 'border-box'
  },
  label: { fontSize: 11.5, letterSpacing: '.06em', textTransform: 'uppercase', marginBottom: 5, marginTop: 12, color: T.meta, fontWeight: 600 },
  rosterGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 12 },
  rosterCard: {
    display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px',
    border: '1.5px solid', borderRadius: 12, cursor: 'pointer', background: '#fff'
  },
  checkbox: {
    width: 22, height: 22, borderRadius: 6, border: '1.5px solid', display: 'flex',
    alignItems: 'center', justifyContent: 'center', color: '#fff', fontSize: 13, flexShrink: 0
  },
  feedbackGrid: { display: 'grid', gridTemplateColumns: '280px 1fr', gap: 24, marginTop: 12, alignItems: 'flex-start' },
  reviewGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14, marginTop: 16 },
  reviewRemark: { marginTop: 10, paddingLeft: 10, borderLeft: `3px solid ${T.gold}` },
  studentRow: { padding: '12px 12px', borderRadius: 10, cursor: 'pointer', marginBottom: 6 },
  dot: { width: 8, height: 8, borderRadius: '50%', marginTop: 4, flexShrink: 0 },
  pillRow: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 },
  checkPill: {
    display: 'inline-flex', alignItems: 'center', gap: 8, padding: '9px 16px', borderRadius: 999,
    border: '1.5px solid', cursor: 'pointer', fontSize: 13.5, fontWeight: 600
  },
  materialRow: { display: 'flex', alignItems: 'center', gap: 14, padding: '16px 18px' },
  pdfIcon: {
    width: 40, height: 40, borderRadius: 8, background: T.navy, color: T.gold,
    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 700, flexShrink: 0
  },
  footerBar: {
    marginTop: 24, padding: '14px 0 0', borderTop: `1px solid ${T.line}`,
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10
  }
};
