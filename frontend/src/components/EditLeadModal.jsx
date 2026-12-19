import React, { useState, useEffect, useRef, useMemo } from 'react';
import Icon from './Icons';
import Modal from './Modal';
import {
  COURSES,
  BATCHES,
  STANDARDIZED_SOURCES,
  normalizeLeadSource,
  canonicalCounselorName,
  STATUSES,
  fmtDate,
  fmtDateTime,
  initials,
  avColor,
  slug,
  translateText,
  getSuggestedFollowUpDate,
  getTelUrl,
  getWhatsAppUrl,
  validateIndianMobile,
  validateEnquiryDates
} from '../utils/helpers';
import api from '../services/api';
import {
  getEnquiryFollowUpDetails,
  getFollowUpLang,
  setFollowUpLang,
  FOLLOW_UP_LANG_EVENT
} from '../utils/enquiryFollowUp';

export default function EditLeadModal({
  lead,
  isOpen,
  counselorList = [],
  currentUser,
  onClose,
  onSave,
  onDelete,
  onConfirmAdmission,
  onRemarkAdded,
  onToast
}) {
  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    city: '',
    course: '',
    batch: '',
    source: '',
    status: 'New',
    assignedTo: '',
    followUpDate: '',
    inquiryDate: '',
    notes: ''
  });
  const [origSnapshot, setOrigSnapshot] = useState({});
  const [remarks, setRemarks] = useState([]);
  const [loadingRemarks, setLoadingRemarks] = useState(false);
  const [remarksError, setRemarksError] = useState('');
  const [newRemarkText, setNewRemarkText] = useState('');
  const [saving, setSaving] = useState(false);
  const [coursesList, setCoursesList] = useState(COURSES);
  const [followUpLang, setFollowUpLangState] = useState(() => getFollowUpLang());
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewDraft, setPreviewDraft] = useState('');
  const [previewEdited, setPreviewEdited] = useState(false);
  const [copiedPreview, setCopiedPreview] = useState(false);

  useEffect(() => {
    api.getCourses()
      .then(data => {
        if (Array.isArray(data) && data.length > 0) {
          const activeNames = data.filter(c => c && (c.is_active === undefined || Number(c.is_active) === 1)).map(c => c.name).filter(Boolean);
          const merged = Array.from(new Set([...activeNames, lead?.course].filter(Boolean))).sort();
          if (merged.length > 0) setCoursesList(merged);
        }
      })
      .catch(() => {});
  }, [lead?.course]);

  // Notes dictation & translation
  const [notesMicOn, setNotesMicOn] = useState(false);
  const [notesLang, setNotesLang] = useState('en-IN');
  const [notesState, setNotesState] = useState('');
  const [notesTranslating, setNotesTranslating] = useState(false);
  const [notesTranslation, setNotesTranslation] = useState(null);

  // Apply a Set to ensure unique counselors in EditLeadModal
  const uniqueCounselorList = useMemo(() => {
    const seen = new Set();
    const result = [];

    (counselorList || []).forEach((c) => {
      const raw = typeof c === 'string' ? c : (c?.fullName || c?.name || '');
      const canonical = canonicalCounselorName(raw);
      if (canonical && !seen.has(canonical.toLowerCase())) {
        seen.add(canonical.toLowerCase());
        result.push(canonical);
      }
    });

    return result.sort((a, b) => a.localeCompare(b));
  }, [counselorList]);

  // Remark composer dictation & translation
  const [remarkMicOn, setRemarkMicOn] = useState(false);
  const [remarkLang, setRemarkLang] = useState('en-IN');
  const [remarkState, setRemarkState] = useState('');
  const [remarkTranslating, setRemarkTranslating] = useState(false);
  const [remarkTranslation, setRemarkTranslation] = useState(null);

  const notesRecRef = useRef(null);
  const remarkRecRef = useRef(null);
  const timelineRef = useRef(null);

  useEffect(() => {
    if (isOpen && lead) {
      const snap = {
        name: lead.name || '',
        phone: lead.phone || '',
        city: lead.city || '',
        course: lead.course || '',
        batch: lead.batch || '',
        source: normalizeLeadSource(lead.source),
        status: lead.status || 'New',
        assignedTo: canonicalCounselorName(lead.assignedTo),
        followUpDate: lead.followUpDate ? String(lead.followUpDate).slice(0, 10) : '',
        inquiryDate: lead.inquiryDate ? String(lead.inquiryDate).slice(0, 10) : (lead.createdAt ? String(lead.createdAt).slice(0, 10) : ''),
        notes: lead.notes || ''
      };
      setFormData(snap);
      setOrigSnapshot(snap);
      setNewRemarkText('');
      setNotesTranslation(null);
      setRemarkTranslation(null);
      setPreviewOpen(false);
      setPreviewEdited(false);
      setCopiedPreview(false);
      loadRemarks(lead.id);
    }
  }, [isOpen, lead]);

  useEffect(() => {
    const syncLang = (ev) => {
      setFollowUpLangState(ev?.detail || getFollowUpLang());
    };
    window.addEventListener(FOLLOW_UP_LANG_EVENT, syncLang);
    return () => window.removeEventListener(FOLLOW_UP_LANG_EVENT, syncLang);
  }, []);

  const followUpDetails = useMemo(() => {
    if (!lead) {
      return { text: '', intent: 'general', syllabusUrl: 'https://lbstimn.com/courses/', lang: followUpLang };
    }
    const mergedLead = {
      ...lead,
      name: formData.name ?? lead.name,
      course: formData.course ?? lead.course,
      status: formData.status ?? lead.status,
      notes: formData.notes ?? lead.notes
    };
    return getEnquiryFollowUpDetails(mergedLead, {
      lang: followUpLang,
      remarks: remarks.length > 0 ? remarks : lead.remarks
    });
  }, [lead, formData.name, formData.course, formData.status, formData.notes, remarks, followUpLang]);

  useEffect(() => {
    if (!previewEdited) {
      setPreviewDraft(followUpDetails.text);
    }
  }, [followUpDetails.text, previewEdited]);

  const loadRemarks = async (leadId) => {
    setLoadingRemarks(true);
    setRemarksError('');
    try {
      const data = await api.getRemarks(leadId);
      setRemarks(data || []);
      setTimeout(() => {
        if (timelineRef.current) {
          timelineRef.current.scrollTop = timelineRef.current.scrollHeight;
        }
      }, 50);
    } catch (err) {
      setRemarksError(err.message || "Couldn't load remarks history.");
    } finally {
      setLoadingRemarks(false);
    }
  };

  if (!isOpen || !lead) return null;

  // Check if form is modified
  const isDirty = Object.keys(formData).some(k => formData[k] !== (origSnapshot[k] || ''));

  // Notes Speech-to-text
  const toggleNotesVoice = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setNotesState('Voice input requires Google Chrome or Microsoft Edge.');
      return;
    }

    if (notesMicOn) {
      notesRecRef.current?.stop();
      setNotesMicOn(false);
      return;
    }

    try {
      const rec = new SpeechRecognition();
      rec.lang = notesLang;
      rec.interimResults = true;
      rec.continuous = true;

      const baseText = formData.notes && !/\s$/.test(formData.notes) ? formData.notes + " " : formData.notes;
      let fin = '';

      rec.onstart = () => {
        setNotesMicOn(true);
        setNotesState('Listening…');
      };
      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const tr = ev.results[i][0].transcript;
          if (ev.results[i].isFinal) fin += tr.trim() + " ";
          else interim += tr;
        }
        setFormData(prev => ({ ...prev, notes: baseText + fin + interim }));
      };
      rec.onerror = () => {
        setNotesState('Microphone stopped.');
        setNotesMicOn(false);
      };
      rec.onend = () => {
        setNotesMicOn(false);
        setNotesState('');
      };
      notesRecRef.current = rec;
      rec.start();
    } catch (e) {
      setNotesState('Could not start mic.');
      setNotesMicOn(false);
    }
  };

  // Remark Speech-to-text
  const toggleRemarkVoice = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setRemarkState('Voice input requires Google Chrome or Microsoft Edge.');
      return;
    }

    if (remarkMicOn) {
      remarkRecRef.current?.stop();
      setRemarkMicOn(false);
      return;
    }

    try {
      const rec = new SpeechRecognition();
      rec.lang = remarkLang;
      rec.interimResults = true;
      rec.continuous = true;

      const baseText = newRemarkText && !/\s$/.test(newRemarkText) ? newRemarkText + " " : newRemarkText;
      let fin = '';

      rec.onstart = () => {
        setRemarkMicOn(true);
        setRemarkState('Listening…');
      };
      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const tr = ev.results[i][0].transcript;
          if (ev.results[i].isFinal) fin += tr.trim() + " ";
          else interim += tr;
        }
        setNewRemarkText(baseText + fin + interim);
      };
      rec.onerror = () => {
        setRemarkState('Microphone stopped.');
        setRemarkMicOn(false);
      };
      rec.onend = () => {
        setRemarkMicOn(false);
        setRemarkState('');
      };
      remarkRecRef.current = rec;
      rec.start();
    } catch (e) {
      setRemarkState('Could not start mic.');
      setRemarkMicOn(false);
    }
  };

  // Translate Notes
  const handleTranslateNotes = async () => {
    if (!formData.notes || !formData.notes.trim()) return;
    setNotesTranslating(true);
    try {
      const tr = await translateText(formData.notes, 'en');
      setNotesTranslation(tr);
    } catch (e) {
      onToast(e.message || "Translation error", true);
    } finally {
      setNotesTranslating(false);
    }
  };

  // Translate Remark
  const handleTranslateRemark = async () => {
    if (!newRemarkText.trim()) return;
    setRemarkTranslating(true);
    try {
      const tr = await translateText(newRemarkText, 'en');
      setRemarkTranslation(tr);
    } catch (e) {
      onToast(e.message || "Translation error", true);
    } finally {
      setRemarkTranslating(false);
    }
  };

  // Add new remark entry
  const handleAddRemark = async () => {
    const text = newRemarkText.trim();
    if (!text) return;

    if (remarkMicOn && remarkRecRef.current) {
      remarkRecRef.current.stop();
      setRemarkMicOn(false);
    }

    try {
      const author = currentUser?.name || 'Admin';
      const created = await api.addRemark(lead.id, text, author);
      setRemarks(prev => [...prev, created]);
      setNewRemarkText('');
      setRemarkTranslation(null);
      setPreviewEdited(false);
      if (onRemarkAdded) onRemarkAdded(lead.id, created);
      onToast("Remark added successfully.");
      setTimeout(() => {
        if (timelineRef.current) {
          timelineRef.current.scrollTop = timelineRef.current.scrollHeight;
        }
      }, 50);
    } catch (err) {
      onToast(err.message || "Unable to add remark.", true);
    }
  };

  const handleSave = async () => {
    if (!formData.name.trim()) {
      onToast("Student name cannot be empty.", true);
      return;
    }
    const phoneCheck = validateIndianMobile(formData.phone);
    if (!phoneCheck.ok) {
      onToast(phoneCheck.error, true);
      return;
    }
    const dateCheck = validateEnquiryDates({
      inquiryDate: formData.inquiryDate,
      followUpDate: formData.followUpDate,
      status: formData.status
    });
    if (!dateCheck.ok) {
      onToast(dateCheck.error, true);
      return;
    }

    const patch = {};
    for (const key of Object.keys(formData)) {
      if (formData[key] !== (origSnapshot[key] || '')) {
        patch[key] = formData[key];
      }
    }
    if (patch.phone !== undefined) patch.phone = phoneCheck.normalized;
    if (patch.source) patch.source = normalizeLeadSource(patch.source);
    if (patch.assignedTo) patch.assignedTo = canonicalCounselorName(patch.assignedTo);

    if (Object.keys(patch).length === 0) {
      onToast("No changes to save.");
      onClose();
      return;
    }

    setSaving(true);
    try {
      await onSave(lead.id, patch);
    } finally {
      setSaving(false);
    }
  };

  const isConfirmed = formData.status === "Admission Confirmed" || formData.status === "Confirmed" || lead?.status === "Admission Confirmed" || lead?.status === "Confirmed";
  const activeWhatsAppText = previewEdited && previewDraft.trim() ? previewDraft : followUpDetails.text;
  const previewWaUrl = getWhatsAppUrl(formData.phone, activeWhatsAppText);

  const handleFollowUpLangToggle = (nextLang) => {
    setPreviewEdited(false);
    setFollowUpLangState(setFollowUpLang(nextLang));
  };

  const handleCopyFollowUp = async () => {
    const textToCopy = activeWhatsAppText;
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedPreview(true);
      onToast?.("Follow-up message copied.");
      setTimeout(() => setCopiedPreview(false), 1800);
    } catch (e) {
      onToast?.("Could not copy message.", true);
    }
  };

  const intentLabelMap = {
    demo: 'Demo',
    fee: 'Fees',
    timing: 'Batch Timing',
    callback: 'Callback',
    visit: 'Campus Visit',
    general: 'General'
  };

  return (
    <Modal
      isOpen={Boolean(isOpen)}
      onClose={onClose}
      backdropId="editOverlay"
      maxWidth="1060px"
      zIndex={9999}
      ariaLabelledBy="mTitle"
    >
      {/* Header */}
      <header className="edit-modal-header">
          <div className="t">
            <h3 id="mTitle">{formData.name || "Edit lead"}</h3>
            <small>
              Inquiry: {formData.inquiryDate ? fmtDate(formData.inquiryDate) : fmtDate(lead.createdAt)}
              {lead.createdAt && <span style={{ opacity: 0.75, marginLeft: '6px' }}>(Created: {fmtDateTime(lead.createdAt)})</span>}
            </small>
          </div>
          <div className="edit-header-actions">
            {formData.phone && (
              <>
                <a
                  href={getTelUrl(formData.phone)}
                  className="btn sm icon"
                  title={`Call ${formData.name} (${formData.phone})`}
                  style={{ textDecoration: 'none' }}
                >
                  <Icon name="phone" size={15} />
                </a>
                <a
                  href={previewWaUrl || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn sm icon"
                  style={{ color: '#16a34a', textDecoration: 'none' }}
                  title={`WhatsApp ${formData.name} (${followUpLang === 'hi' ? 'Hinglish' : 'EN'})`}
                >
                  <Icon name="whatsapp" size={16} />
                </a>
              </>
            )}
            <span className={`pill s-${slug(formData.status)}`}>
              {formData.status}
            </span>
          </div>
          <button
            className="icon-btn edit-header-close"
            type="button"
            aria-label="Close"
            onClick={onClose}
          >
            <span className="ic"><Icon name="x" size={18} /></span>
          </button>
        </header>

        {/* Modal Body: Left column (details) + Right column (timeline & remarks) */}
        <div className="modal-body">
          <form className="edit-col" onSubmit={(e) => { e.preventDefault(); handleSave(); }} noValidate>
            {/* Student Info */}
            <div>
              <h4>Student information</h4>
              <div className="fgrid">
                <div className="fld">
                  <label htmlFor="e-name">Student Name <em>*</em></label>
                  <input
                    className="input"
                    id="e-name"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    autoComplete="off"
                    required
                  />
                </div>
                <div className="fld">
                  <label htmlFor="e-phone">Contact Number <em>*</em></label>
                  <input
                    className="input"
                    id="e-phone"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    inputMode="tel"
                    autoComplete="off"
                    required
                  />
                </div>
                <div className="fld full">
                  <label htmlFor="e-city">Locality/Area</label>
                  <input
                    className="input"
                    id="e-city"
                    value={formData.city}
                    onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                    autoComplete="off"
                  />
                </div>
              </div>
            </div>

            {/* Enquiry Details */}
            <div>
              <h4>Enquiry details</h4>
              <div className="fgrid">
                {/* Inquiry Date Editing (Phase 2.1) */}
                <div className="fld">
                  <label htmlFor="e-inquiry-date">Inquiry Date <em>*</em></label>
                  <input
                    className="input"
                    id="e-inquiry-date"
                    type="date"
                    value={formData.inquiryDate || ''}
                    onChange={(e) => setFormData({ ...formData, inquiryDate: e.target.value })}
                    required
                  />
                </div>

                <div className="fld">
                  <label htmlFor="e-course">Course <em>*</em></label>
                  <select
                    className="select"
                    id="e-course"
                    value={formData.course}
                    onChange={(e) => setFormData({ ...formData, course: e.target.value })}
                  >
                    <option value="">Select Course</option>
                    {coursesList.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>

                <div className="fld">
                  <label htmlFor="e-batch">Preferred batch</label>
                  <select
                    className="select"
                    id="e-batch"
                    value={formData.batch}
                    onChange={(e) => setFormData({ ...formData, batch: e.target.value })}
                  >
                    <option value="">Select Batch Slot</option>
                    {Array.from(new Set([...BATCHES, formData.batch].filter(Boolean))).map(b => (
                      <option key={b} value={b}>{b}</option>
                    ))}
                  </select>
                </div>

                <div className="fld">
                  <label htmlFor="e-source">Lead source</label>
                  <select
                    className="select"
                    id="e-source"
                    value={formData.source}
                    onChange={(e) => setFormData({ ...formData, source: e.target.value })}
                  >
                    <option value="">Select Source</option>
                    {Array.from(new Set([...STANDARDIZED_SOURCES, formData.source].filter(Boolean))).map(s => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>

                <div className="fld">
                  <label htmlFor="e-assigned">Counselor</label>
                  <select
                    className="select"
                    id="e-assigned"
                    value={formData.assignedTo}
                    onChange={(e) => setFormData({ ...formData, assignedTo: e.target.value })}
                  >
                    <option value="">Select Counselor</option>
                    {uniqueCounselorList.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>

                <div className="fld">
                  <label htmlFor="e-status">Status</label>
                  <select
                    className="select"
                    id="e-status"
                    value={formData.status}
                    disabled={isConfirmed}
                    title={isConfirmed ? "Use Confirm admission to manage confirmed status" : ""}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  >
                    {Array.from(new Set([...STATUSES, formData.status].filter(Boolean))).map(st => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </div>

                <div className="fld">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px', marginBottom: '4px' }}>
                    <label htmlFor="e-follow" style={{ margin: 0 }}>Next follow-up</label>
                    <button
                      type="button"
                      className="btn link sm"
                      style={{ padding: '0 4px', fontSize: '0.75rem', height: 'auto', minHeight: 'unset' }}
                      onClick={() => setFormData({ ...formData, followUpDate: getSuggestedFollowUpDate() })}
                      title="Auto suggest next working day (skips Sunday)"
                    >
                      + Next Working Day
                    </button>
                  </div>
                  <input
                    className="input"
                    id="e-follow"
                    type="date"
                    value={formData.followUpDate}
                    onChange={(e) => setFormData({ ...formData, followUpDate: e.target.value })}
                  />
                </div>
              </div>
            </div>

            {/* Remarks / Notes */}
            <div className="fld">
              <h4>Remarks & Notes</h4>
              <div className="notes-wrap">
                <textarea
                  className="textarea"
                  id="e-notes"
                  placeholder="Any additional notes..."
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                />
                <button
                  className={`mic-inline ${notesMicOn ? 'on' : ''}`}
                  type="button"
                  aria-label="Dictate notes"
                  onClick={toggleNotesVoice}
                  title="Speak notes into mic"
                >
                  <span className="ic"><Icon name="mic" size={17} /></span>
                </button>
              </div>

              <div className="notes-tools">
                <label className="sr-only" htmlFor="notesVoiceLang">Voice language</label>
                <select
                  className="select sm"
                  id="notesVoiceLang"
                  value={notesLang}
                  onChange={(e) => setNotesLang(e.target.value)}
                >
                  <option value="en-IN">English (India)</option>
                  <option value="hi-IN">हिन्दी (Hindi)</option>
                  <option value="en-US">English (US)</option>
                </select>

                <span className="voice-state">{notesState}</span>

                <button
                  className="btn link sm"
                  type="button"
                  onClick={handleTranslateNotes}
                  disabled={notesTranslating}
                >
                  <span className="ic"><Icon name="translate" size={15} /></span>
                  {notesTranslating ? 'Translating…' : 'Translate'}
                </button>
              </div>

              {notesTranslation && (
                <div className="translate-box">
                  <div className="tr-label">Translation (English)</div>
                  <p>{notesTranslation}</p>
                  <div className="tr-actions">
                    <button
                      className="btn sm"
                      type="button"
                      onClick={() => {
                        setFormData(prev => ({
                          ...prev,
                          notes: (prev.notes ? prev.notes.trim() + '\n\n' : '') + `Translation (EN): ${notesTranslation}`
                        }));
                        setNotesTranslation(null);
                      }}
                    >
                      Insert below
                    </button>
                    <button
                      className="btn sm"
                      type="button"
                      onClick={() => setNotesTranslation(null)}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="form-foot" style={{ marginTop: '24px', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <button className="btn" type="button" onClick={onClose}>
                Cancel
              </button>
              <button
                className="btn primary"
                type="submit"
                disabled={saving}
              >
                {saving ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>

          {/* Right Column: Admission Confirmation + Remarks History Timeline */}
          <aside className="side-col" aria-label="Admission and remarks">
            {/* Admission Action Card */}
            {isConfirmed ? (
              <div className="admit done">
                <span className="ai"><Icon name="shieldCheck" size={20} /></span>
                <div className="tx">
                  <b>Admission confirmed</b>
                  <span>This lead has been enrolled / confirmed.</span>
                </div>
              </div>
            ) : (
              <div className="admit">
                <span className="ai"><Icon name="shieldCheck" size={20} /></span>
                <div className="tx">
                  <b>Admission confirmation</b>
                  <span>Confirm once the parent has agreed.</span>
                </div>
                <button
                  className="btn success sm"
                  type="button"
                  onClick={() => onConfirmAdmission(lead.id)}
                >
                  Confirm admission
                </button>
              </div>
            )}

            {/* Remarks History Header */}
            <div className="rem-head">
              <h4>Remarks & activity</h4>
              <span className="muted">
                {remarks.length} {remarks.length === 1 ? 'entry' : 'entries'}
              </span>
            </div>

            {/* Timeline */}
            <div className="timeline" ref={timelineRef} aria-live="polite">
              {loadingRemarks ? (
                <>
                  <div className="skel" style={{ height: '52px', margin: '10px 0' }} />
                  <div className="skel" style={{ height: '52px', margin: '10px 0' }} />
                </>
              ) : remarksError ? (
                <div className="empty">
                  <div className="ei"><Icon name="alert" size={20} /></div>
                  <b>Couldn't load remarks</b>
                  <span>{remarksError}</span>
                  <br />
                  <button className="btn sm" type="button" onClick={() => loadRemarks(lead.id)}>
                    Try again
                  </button>
                </div>
              ) : remarks.length === 0 ? (
                <div className="empty">
                  <div className="ei"><Icon name="inbox" size={20} /></div>
                  <b>No remarks yet</b>
                  <span>Add the first note about this lead below.</span>
                </div>
              ) : (
                remarks.map((r, i) => {
                  const who = r.author || 'Admin';
                  return (
                    <div key={r.id || i} className="entry">
                      <span className="av" style={{ background: avColor(who) }}>
                        {initials(who)}
                      </span>
                      <div className="bubble">
                        <div className="who">
                          <b>{who}</b>
                          <span>{fmtDateTime(r.createdAt)}</span>
                        </div>
                        <p>{r.text}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Add Remark Composer */}
            <div className="composer">
              <div className="notes-wrap">
                <textarea
                  className="textarea"
                  placeholder="Add a remark, e.g. Student will visit tomorrow with parent to confirm admission."
                  value={newRemarkText}
                  onChange={(e) => setNewRemarkText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      handleAddRemark();
                    }
                  }}
                />
                <button
                  className={`mic-inline ${remarkMicOn ? 'on' : ''}`}
                  type="button"
                  aria-label="Dictate remark"
                  onClick={toggleRemarkVoice}
                  title="Speak into mic"
                >
                  <span className="ic"><Icon name="mic" size={17} /></span>
                </button>
              </div>

              <div className="notes-tools">
                <label className="sr-only" htmlFor="voiceLang">Voice language</label>
                <select
                  className="select sm"
                  id="voiceLang"
                  value={remarkLang}
                  onChange={(e) => setRemarkLang(e.target.value)}
                >
                  <option value="en-IN">English (India)</option>
                  <option value="hi-IN">हिन्दी (Hindi)</option>
                  <option value="en-US">English (US)</option>
                </select>

                <span className="voice-state">{remarkState}</span>

                <button
                  className="btn link sm"
                  type="button"
                  onClick={handleTranslateRemark}
                  disabled={remarkTranslating}
                >
                  <span className="ic"><Icon name="translate" size={15} /></span>
                  {remarkTranslating ? 'Translating…' : 'Translate'}
                </button>
              </div>

              {remarkTranslation && (
                <div className="translate-box">
                  <div className="tr-label">Translation (English)</div>
                  <p>{remarkTranslation}</p>
                  <div className="tr-actions">
                    <button
                      className="btn sm"
                      type="button"
                      onClick={() => {
                        setNewRemarkText(prev => (prev ? prev.trim() + '\n\n' : '') + `Translation (EN): ${remarkTranslation}`);
                        setRemarkTranslation(null);
                      }}
                    >
                      Insert below
                    </button>
                    <button
                      className="btn sm"
                      type="button"
                      onClick={() => setRemarkTranslation(null)}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

              <div className="row">
                <small>Press Ctrl+Enter to add</small>
                <button
                  className="btn primary"
                  type="button"
                  disabled={!newRemarkText.trim()}
                  onClick={handleAddRemark}
                >
                  <span className="ic"><Icon name="send" size={16} /></span>
                  Add remark
                </button>
              </div>
            </div>

            {/* Collapsible Smart Follow-Up Message Preview */}
            <div className="followup-preview-box">
              <button
                type="button"
                className="followup-preview-toggle"
                aria-expanded={previewOpen}
                onClick={() => setPreviewOpen(prev => !prev)}
              >
                <span className="followup-preview-title">
                  <span style={{ color: '#16a34a', display: 'inline-flex' }}>
                    <Icon name="whatsapp" size={16} />
                  </span>
                  <span>Follow-Up Message Preview</span>
                  <span className="followup-intent-pill">
                    {intentLabelMap[followUpDetails.intent] || 'General'}
                  </span>
                </span>
                <span className="ic">
                  <Icon name={previewOpen ? 'chevU' : 'chevD'} size={16} />
                </span>
              </button>

              {previewOpen && (
                <div className="followup-preview-body">
                  <div className="followup-preview-bar">
                    <div className="followup-lang-toggle" role="group" aria-label="Preview follow-up language">
                      <button
                        type="button"
                        className={`followup-lang-btn ${followUpLang === 'en' ? 'active' : ''}`}
                        aria-pressed={followUpLang === 'en'}
                        onClick={() => handleFollowUpLangToggle('en')}
                      >
                        EN
                      </button>
                      <button
                        type="button"
                        className={`followup-lang-btn ${followUpLang === 'hi' ? 'active' : ''}`}
                        aria-pressed={followUpLang === 'hi'}
                        onClick={() => handleFollowUpLangToggle('hi')}
                      >
                        Hinglish
                      </button>
                    </div>
                    {previewEdited && (
                      <button
                        type="button"
                        className="btn link sm"
                        style={{ padding: '2px 6px', fontSize: '0.75rem', height: 'auto', minHeight: 'unset' }}
                        onClick={() => {
                          setPreviewEdited(false);
                          setPreviewDraft(followUpDetails.text);
                        }}
                      >
                        Reset smart draft
                      </button>
                    )}
                  </div>

                  <textarea
                    className="textarea followup-preview-textarea"
                    rows={4}
                    value={previewDraft}
                    onChange={(e) => {
                      setPreviewDraft(e.target.value);
                      setPreviewEdited(true);
                    }}
                    aria-label="Follow-up WhatsApp message preview"
                  />

                  <div className="followup-preview-actions">
                    <button
                      type="button"
                      className="btn sm"
                      onClick={handleCopyFollowUp}
                    >
                      <span className="ic"><Icon name={copiedPreview ? 'check' : 'copy'} size={14} /></span>
                      {copiedPreview ? 'Copied' : 'Copy Message'}
                    </button>
                    {previewWaUrl ? (
                      <a
                        href={previewWaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn sm"
                        style={{
                          background: '#16a34a',
                          borderColor: '#16a34a',
                          color: '#fff',
                          textDecoration: 'none'
                        }}
                      >
                        <Icon name="whatsapp" size={15} />
                        Open WhatsApp
                      </a>
                    ) : (
                      <button
                        type="button"
                        className="btn sm"
                        disabled
                        title="Enter a valid 10-digit phone number to open WhatsApp"
                      >
                        <Icon name="whatsapp" size={15} />
                        Open WhatsApp
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>

        {/* Footer */}
        <footer>
          <button
            className="btn danger"
            type="button"
            aria-label="Delete lead"
            onClick={() => onDelete(lead.id)}
          >
            <span className="ic"><Icon name="trash" size={16} /></span>
            <span className="lbl">Delete lead</span>
          </button>
        </footer>
    </Modal>
  );
}
