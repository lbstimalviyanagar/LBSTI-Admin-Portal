import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Icon from '../components/Icons';
import Modal from '../components/Modal';
import { KpiStripSkeleton, TableSkeleton } from '../components/PageSkeleton';
import api from '../services/api';
import { formatDisplayDate, formatDisplayTime12h, formatDisplayDateTime } from '../utils/constants';

const EVENT_TYPES = ['Event', 'Meeting', 'Class', 'Deadline', 'Holiday'];
const TYPE_COLORS = {
  Event: { color: '#2563eb', background: '#eff6ff' },
  Meeting: { color: '#7c3aed', background: '#f5f3ff' },
  Class: { color: '#0d9488', background: '#f0fdfa' },
  Deadline: { color: '#d97706', background: '#fffbeb' },
  Holiday: { color: '#dc2626', background: '#fef2f2' },
  FollowUp: { color: '#0369a1', background: '#e0f2fe' },
  FeeDue: { color: '#b91c1c', background: '#fee2e2' },
  Task: { color: '#6d28d9', background: '#ede9fe' },
  BatchStart: { color: '#15803d', background: '#dcfce7' }
};

const dateKey = (date) => (
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
);

const parseDate = (date) => new Date(`${String(date || '').slice(0, 10)}T12:00:00`);

const formatDate = (date) => formatDisplayDate(date, 'Date unavailable');

const formatTime = (time) => formatDisplayTime12h(time, '');

const formatTimestamp = (value) => formatDisplayDateTime(value, '');

function EventCard({ event, isAdmin, onEdit, onDelete }) {
  const typeStyle = TYPE_COLORS[event.event_type] || TYPE_COLORS.Event;
  const timeRange = event.start_time
    ? `${formatTime(event.start_time)}–${formatTime(event.end_time)}`
    : 'All day';

  return (
    <article className="calendar-event-card">
      <div className="calendar-event-card-main">
        <div className="calendar-event-heading">
          <span className="calendar-event-type" style={{ color: typeStyle.color, background: typeStyle.background }}>
            {event.event_type}
          </span>
          <b>{event.title}</b>
        </div>
        <div className="calendar-event-meta">
          <span><Icon name="clock" size={14} />{timeRange}</span>
          {event.location && <span><Icon name="dashboard" size={14} />{event.location}</span>}
        </div>
        {event.description && <p className="calendar-event-description">{event.description}</p>}
      </div>
      {isAdmin && !event.isExternal && (
        <div className="calendar-event-actions">
          <button type="button" className="btn sm" onClick={() => onEdit(event)} aria-label={`Edit ${event.title}`}>
            <Icon name="edit" size={14} />
          </button>
          <button type="button" className="btn sm danger" onClick={() => onDelete(event)} aria-label={`Delete ${event.title}`}>
            <Icon name="trash" size={14} />
          </button>
        </div>
      )}
    </article>
  );
}

export default function CalendarPage({ user, enquiries = [], dueFeeAlerts = [], onNavigateTab = null, onToast }) {
  const isAdmin = String(user?.role || '').toLowerCase() === 'admin';
  const today = dateKey(new Date());
  const [events, setEvents] = useState([]);
  const [updates, setUpdates] = useState([]);
  const [tasksList, setTasksList] = useState([]);
  const [batchesList, setBatchesList] = useState([]);
  const [layers, setLayers] = useState({ events: true, followUps: true, feeDues: true, tasks: true, batches: true });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [currentMonth, setCurrentMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState(today);
  const [showModal, setShowModal] = useState(false);
  const [formData, setFormData] = useState({
    id: null,
    event_type: 'Event',
    title: '',
    description: '',
    event_date: today,
    start_time: '',
    end_time: '',
    location: ''
  });

  const loadCalendar = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [eventList, updateList, taskRes, batchRes] = await Promise.all([
        api.getCalendarEvents(),
        api.getCalendarEventUpdates(),
        api.getTasks().catch(() => []),
        api.getBatches().catch(() => [])
      ]);
      setEvents(eventList);
      setUpdates(updateList);
      setTasksList(Array.isArray(taskRes) ? taskRes : []);
      setBatchesList(Array.isArray(batchRes) ? batchRes : []);
      setLastUpdated(new Date());
    } catch (error) {
      if (onToast) onToast(error.message || 'Failed to load calendar events.', true);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadCalendar();
    const refresh = () => {
      if (document.visibilityState === 'visible') loadCalendar(true);
    };
    const intervalId = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [loadCalendar]);

  // Merge Events + Follow-ups + Fee Dues + Tasks + Batch Start Dates into one unified timeline
  const combinedItems = useMemo(() => {
    const out = [];
    if (layers.events) {
      events.forEach((ev) => out.push({ ...ev, isExternal: false }));
    }
    if (layers.followUps && Array.isArray(enquiries)) {
      enquiries.forEach((eq) => {
        const fu = String(eq?.followUpDate || '').slice(0, 10);
        if (!fu || fu.startsWith('0000') || fu.startsWith('1899')) return;
        const st = String(eq?.status || '').toLowerCase();
        if (st === 'admission confirmed' || st === 'lost / closed') return;
        out.push({
          id: `fu-${eq.id}`,
          event_type: 'FollowUp',
          title: `Follow-up: ${eq.studentName || eq.name || 'Lead'}`,
          description: `${eq.course || ''}${eq.assignedTo ? ` · Counselor: ${eq.assignedTo}` : ''}`,
          event_date: fu,
          isExternal: true
        });
      });
    }
    if (layers.feeDues && Array.isArray(dueFeeAlerts)) {
      dueFeeAlerts.forEach((fd, idx) => {
        const dd = String(fd?.dueDate || '').slice(0, 10);
        if (!dd) return;
        out.push({
          id: `fee-${fd.installmentId || fd.enrollmentId || fd.studentId || idx}`,
          event_type: 'FeeDue',
          title: `Fee Due: ${fd.studentName || 'Student'}`,
          description: `${fd.course || ''} · ₹${Number(fd.amountDue ?? fd.balance ?? 0).toLocaleString('en-IN')}`,
          event_date: dd,
          isExternal: true
        });
      });
    }
    if (layers.tasks && Array.isArray(tasksList)) {
      tasksList.forEach((t) => {
        const dd = String(t?.due_date || '').slice(0, 10);
        if (!dd) return;
        const st = String(t?.status || '').toLowerCase();
        if (st === 'completed' || st === 'submitted') return;
        out.push({
          id: `task-${t.id}`,
          event_type: 'Task',
          title: `Task: ${t.title}`,
          description: `${t.assigned_to_name || 'Assignee'} · ${t.priority || 'Medium'} priority`,
          event_date: dd,
          start_time: String(t.due_date || '').slice(11, 16),
          end_time: '',
          isExternal: true
        });
      });
    }
    if (layers.batches && Array.isArray(batchesList)) {
      batchesList.forEach((b) => {
        const bd = String(b?.date || '').slice(0, 10);
        if (!bd) return;
        const st = String(b?.status || '').toLowerCase();
        if (['completed', 'cancelled', 'inactive', 'draft'].includes(st)) return;
        out.push({
          id: `batch-${b.id}`,
          event_type: 'BatchStart',
          title: `Batch: ${b.batch_name || b.course_name}`,
          description: `${b.batch_time || ''}${b.instructor_name ? ` · ${b.instructor_name}` : ''}`,
          event_date: bd,
          isExternal: true
        });
      });
    }
    return out;
  }, [events, enquiries, dueFeeAlerts, tasksList, batchesList, layers]);

  const eventsByDate = useMemo(() => {
    const grouped = new Map();
    combinedItems.forEach(event => {
      const key = String(event.event_date || '').slice(0, 10);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(event);
    });
    return grouped;
  }, [combinedItems]);

  const monthCells = useMemo(() => {
    const firstDay = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1);
    const numberOfDays = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0).getDate();
    const mondayFirstOffset = (firstDay.getDay() + 6) % 7;
    return Array.from({ length: mondayFirstOffset + numberOfDays }, (_, index) => (
      index < mondayFirstOffset
        ? null
        : new Date(currentMonth.getFullYear(), currentMonth.getMonth(), index - mondayFirstOffset + 1)
    ));
  }, [currentMonth]);

  const selectedEvents = eventsByDate.get(selectedDate) || [];
  const upcomingEvents = useMemo(() => (
    combinedItems
      .filter(event => String(event.event_date || '').slice(0, 10) >= today)
      .sort((a, b) => {
        const dateComparison = String(a.event_date).localeCompare(String(b.event_date));
        return dateComparison || String(a.start_time || '').localeCompare(String(b.start_time || ''));
      })
      .slice(0, 10)
  ), [combinedItems, today]);

  const stats = useMemo(() => ({
    upcoming: combinedItems.filter(event => String(event.event_date || '').slice(0, 10) >= today).length,
    today: eventsByDate.get(today)?.length || 0,
    updates: updates.length
  }), [combinedItems, eventsByDate, today, updates]);

  const changeMonth = (amount) => {
    const nextMonth = new Date(currentMonth.getFullYear(), currentMonth.getMonth() + amount, 1);
    setCurrentMonth(nextMonth);
    setSelectedDate(dateKey(nextMonth));
  };

  const openNewEvent = (date = selectedDate) => {
    setFormData({
      id: null,
      event_type: 'Event',
      title: '',
      description: '',
      event_date: date,
      start_time: '',
      end_time: '',
      location: ''
    });
    setShowModal(true);
  };

  const openEditEvent = (event) => {
    setFormData({
      id: event.id,
      event_type: event.event_type || 'Event',
      title: event.title || '',
      description: event.description || '',
      event_date: String(event.event_date || '').slice(0, 10),
      start_time: String(event.start_time || '').slice(0, 5),
      end_time: String(event.end_time || '').slice(0, 5),
      location: event.location || ''
    });
    setShowModal(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.title.trim() || !formData.event_date) {
      if (onToast) onToast('Event title and date are required.', true);
      return;
    }
    if (Boolean(formData.start_time) !== Boolean(formData.end_time)) {
      if (onToast) onToast('Enter both event times, or leave both blank for an all-day event.', true);
      return;
    }
    if (formData.start_time && formData.end_time <= formData.start_time) {
      if (onToast) onToast('The event end time must be later than its start time.', true);
      return;
    }

    const payload = {
      event_type: formData.event_type,
      title: formData.title.trim(),
      description: formData.description.trim(),
      event_date: formData.event_date,
      start_time: formData.start_time || null,
      end_time: formData.end_time || null,
      location: formData.location.trim()
    };

    setSaving(true);
    try {
      if (formData.id) {
        await api.updateCalendarEvent(formData.id, payload);
        if (onToast) onToast('Calendar event updated.');
      } else {
        await api.createCalendarEvent(payload);
        if (onToast) onToast('Calendar event created.');
      }
      setShowModal(false);
      await loadCalendar(true);
    } catch (error) {
      if (onToast) onToast(error.message || 'Unable to save the calendar event.', true);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (event) => {
    if (!window.confirm(`Delete "${event.title}" from the calendar?`)) return;
    try {
      await api.deleteCalendarEvent(event.id);
      if (onToast) onToast('Calendar event deleted.');
      await loadCalendar(true);
    } catch (error) {
      if (onToast) onToast(error.message || 'Unable to delete the calendar event.', true);
    }
  };

  return (
    <div className="calendar-page">
      <div className="page-head">
        <div>
          <h2>Calendar &amp; Events</h2>
          <p>Institute-wide events, meetings, classes, deadlines, and holidays for staff.</p>
        </div>
        <div className="controls">
          {isAdmin && (
            <button type="button" className="btn primary" onClick={() => openNewEvent()}>
              <span className="ic"><Icon name="plus" size={16} /></span>
              Add Event
            </button>
          )}
          <button type="button" className="btn" onClick={() => loadCalendar()} disabled={loading}>
            <span className={`ic ${loading ? 'spin' : ''}`}><Icon name="refresh" size={16} /></span>
            Refresh
          </button>
        </div>
      </div>

      {loading && events.length === 0 ? (
        <KpiStripSkeleton count={3} />
      ) : (
        <div className="compact-kpi-strip" role="region" aria-label="Calendar stats">
          <div className="compact-kpi-chip" style={{ cursor: 'default' }}>
            <div className="ck-meta">
              <div className="ck-label">Upcoming Items</div>
              <div className="ck-val">{stats.upcoming}</div>
              <div className="ck-sub">Events, follow-ups, dues &amp; tasks</div>
            </div>
            <span className="ck-ico"><Icon name="calendar" size={16} /></span>
          </div>
          <div className="compact-kpi-chip" style={{ cursor: 'default' }}>
            <div className="ck-meta">
              <div className="ck-label">Today</div>
              <div className="ck-val" style={{ color: '#2563eb' }}>{stats.today}</div>
              <div className="ck-sub">{formatDate(today)}</div>
            </div>
            <span className="ck-ico" style={{ background: '#eff6ff', color: '#2563eb' }}><Icon name="clock" size={16} /></span>
          </div>
          <div className="compact-kpi-chip" style={{ cursor: 'default' }}>
            <div className="ck-meta">
              <div className="ck-label">Recent Updates</div>
              <div className="ck-val" style={{ color: '#7c3aed' }}>{stats.updates}</div>
              <div className="ck-sub">In-app event updates</div>
            </div>
            <span className="ck-ico" style={{ background: '#f5f3ff', color: '#7c3aed' }}><Icon name="bell" size={16} /></span>
          </div>
        </div>
      )}

      {/* Daily planning layer toggles */}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' }}>
        {[
          { key: 'events', label: 'Events', color: TYPE_COLORS.Event.color },
          { key: 'followUps', label: 'Follow-ups', color: TYPE_COLORS.FollowUp.color },
          { key: 'feeDues', label: 'Fee Dues', color: TYPE_COLORS.FeeDue.color },
          { key: 'tasks', label: 'Tasks', color: TYPE_COLORS.Task.color },
          { key: 'batches', label: 'Batch Dates', color: TYPE_COLORS.BatchStart.color }
        ].map((ly) => (
          <button
            key={ly.key}
            type="button"
            className={`btn sm ${layers[ly.key] ? 'primary' : ''}`}
            onClick={() => setLayers((prev) => ({ ...prev, [ly.key]: !prev[ly.key] }))}
            aria-pressed={layers[ly.key]}
          >
            {layers[ly.key] ? '● ' : '○ '}{ly.label}
          </button>
        ))}
      </div>

      <div className="calendar-layout">
        <section className="card section calendar-month-panel">
          <div className="calendar-month-heading">
            <div>
              <h3>{currentMonth.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</h3>
              {lastUpdated && <span>Refreshed {formatDisplayTime12h(lastUpdated)}</span>}
            </div>
            <div className="calendar-month-controls">
              <button type="button" className="btn sm" aria-label="Previous month" onClick={() => changeMonth(-1)}>‹</button>
              <button type="button" className="btn sm" onClick={() => {
                const now = new Date();
                setCurrentMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                setSelectedDate(today);
              }}>Today</button>
              <button type="button" className="btn sm" aria-label="Next month" onClick={() => changeMonth(1)}>›</button>
            </div>
          </div>

          <div className="calendar-grid" role="grid" aria-label="Monthly events calendar">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => (
              <div className="calendar-weekday" role="columnheader" key={day}>{day}</div>
            ))}
            {monthCells.map((date, index) => {
              if (!date) return <div className="calendar-day-empty" key={`empty-${index}`} />;
              const key = dateKey(date);
              const dayEvents = eventsByDate.get(key) || [];
              const selected = key === selectedDate;
              return (
                <div className="calendar-day-cell" key={key}>
                  <button
                    type="button"
                    role="gridcell"
                    className={`calendar-day${selected ? ' selected' : ''}${key === today ? ' today' : ''}`}
                    aria-label={`${formatDate(key, { month: 'long', day: 'numeric' })}, ${dayEvents.length} event${dayEvents.length === 1 ? '' : 's'}`}
                    aria-pressed={selected}
                    onClick={() => setSelectedDate(key)}
                  >
                    <span className="calendar-day-number">{date.getDate()}</span>
                    {dayEvents.length > 0 && (
                      <span className="calendar-day-events">
                        {dayEvents.slice(0, 2).map(event => (
                          <span className="calendar-day-event" key={event.id} title={event.title}>
                            <i style={{ backgroundColor: TYPE_COLORS[event.event_type]?.color || TYPE_COLORS.Event.color }} />
                            {event.title}
                          </span>
                        ))}
                        {dayEvents.length > 2 && <span className="calendar-day-more">+{dayEvents.length - 2} more</span>}
                      </span>
                    )}
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      className="calendar-day-add"
                      onClick={() => openNewEvent(key)}
                      aria-label={`Add event on ${key}`}
                    >
                      +
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="calendar-selected-heading">
            <h4>Events for {formatDate(selectedDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</h4>
            {isAdmin && <button type="button" className="btn sm" onClick={() => openNewEvent(selectedDate)}>Add on this date</button>}
          </div>
          {loading && events.length === 0 ? (
            <TableSkeleton rows={3} cols={2} />
          ) : selectedEvents.length ? (
            <div className="calendar-event-list">
              {selectedEvents.map(event => (
                <EventCard key={event.id} event={event} isAdmin={isAdmin} onEdit={openEditEvent} onDelete={handleDelete} />
              ))}
            </div>
          ) : (
            <div className="calendar-empty" style={{ display: 'grid', gap: '8px', justifyItems: 'center' }}>
              <span>Nothing scheduled for {formatDate(selectedDate)}. Use Calendar as your daily hub combining institute events, counselor follow-ups, fee dues, tasks, and batch start dates.</span>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'center' }}>
                {isAdmin && <button type="button" className="btn sm primary" onClick={() => openNewEvent(selectedDate)}>+ Add Event</button>}
                {onNavigateTab && <button type="button" className="btn sm" onClick={() => onNavigateTab('my-day')}>Open My Day</button>}
                {onNavigateTab && <button type="button" className="btn sm" onClick={() => onNavigateTab('payments')}>View Fee Dues</button>}
              </div>
            </div>
          )}
        </section>

        <aside className="calendar-side-panels">
          <section className="card section">
            <div className="calendar-panel-heading">
              <div><h3>Upcoming Events</h3><span>Next scheduled items</span></div>
            </div>
            {upcomingEvents.length ? (
              <div className="calendar-event-list">
                {upcomingEvents.map(event => (
                  <button
                    type="button"
                    className="calendar-upcoming-item"
                    key={event.id}
                    onClick={() => {
                      setCurrentMonth(new Date(parseDate(event.event_date).getFullYear(), parseDate(event.event_date).getMonth(), 1));
                      setSelectedDate(String(event.event_date).slice(0, 10));
                    }}
                  >
                    <span className="calendar-upcoming-date">{formatDate(event.event_date, { month: 'short', day: 'numeric' })}</span>
                    <span className="calendar-upcoming-copy">
                      <b>{event.title}</b>
                      <small>{event.event_type} · {event.start_time ? formatTime(event.start_time) : 'All day'}</small>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="calendar-empty">No upcoming events have been added.</div>
            )}
          </section>

          <section className="card section">
            <div className="calendar-panel-heading">
              <div><h3>Recent Event Updates</h3><span>Refreshes automatically for staff</span></div>
            </div>
            {updates.length ? (
              <ul className="calendar-update-list" aria-live="polite">
                {updates.slice(0, 8).map(update => (
                  <li key={update.id}>
                    <span className={`calendar-update-dot ${update.action}`} />
                    <div>
                      <b>{update.event_title}</b>
                      <span>{update.summary} · {update.changed_by_name || 'Staff'} · {formatTimestamp(update.changed_at)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="calendar-empty">No event changes have been recorded.</div>
            )}
          </section>
        </aside>
      </div>

      <Modal
        isOpen={Boolean(showModal && isAdmin)}
        onClose={() => { if (!saving) setShowModal(false); }}
        disableClose={saving}
        backdropClassName="calendar-modal-backdrop"
        className="calendar-modal"
        maxWidth="540px"
        zIndex={9999}
        ariaLabelledBy="calendar-modal-title"
      >
            <div className="modal-head">
              <div>
                <h3 id="calendar-modal-title">{formData.id ? 'Edit Calendar Item' : 'Add Calendar Item'}</h3>
                <p>Changes are visible to staff in the calendar and dashboard.</p>
              </div>
              <button type="button" className="btn close-btn" onClick={() => setShowModal(false)} disabled={saving} aria-label="Close dialog">×</button>
            </div>
            <form onSubmit={handleSubmit}>
              <div className="modal-body calendar-form">
                <div className="calendar-form-grid">
                  <div>
                    <label className="label" htmlFor="calendar-event-type">Type *</label>
                    <select id="calendar-event-type" className="select" value={formData.event_type} onChange={(e) => setFormData({ ...formData, event_type: e.target.value })}>
                      {EVENT_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label" htmlFor="calendar-event-date">Date *</label>
                    <input id="calendar-event-date" className="input" type="date" value={formData.event_date} onChange={(e) => setFormData({ ...formData, event_date: e.target.value })} required />
                  </div>
                </div>
                <div>
                  <label className="label" htmlFor="calendar-event-title">Title *</label>
                  <input id="calendar-event-title" className="input" maxLength={255} value={formData.title} onChange={(e) => setFormData({ ...formData, title: e.target.value })} required />
                </div>
                <div>
                  <label className="label" htmlFor="calendar-event-description">Description</label>
                  <textarea id="calendar-event-description" className="input" rows={3} maxLength={10000} value={formData.description} onChange={(e) => setFormData({ ...formData, description: e.target.value })} />
                </div>
                <div className="calendar-form-grid">
                  <div>
                    <label className="label" htmlFor="calendar-event-start">Start time</label>
                    <input id="calendar-event-start" className="input" type="time" value={formData.start_time} onChange={(e) => setFormData({ ...formData, start_time: e.target.value })} />
                  </div>
                  <div>
                    <label className="label" htmlFor="calendar-event-end">End time</label>
                    <input id="calendar-event-end" className="input" type="time" value={formData.end_time} onChange={(e) => setFormData({ ...formData, end_time: e.target.value })} />
                  </div>
                </div>
                <small className="calendar-form-hint">Leave both times blank for an all-day item.</small>
                <div>
                  <label className="label" htmlFor="calendar-event-location">Location</label>
                  <input id="calendar-event-location" className="input" maxLength={255} value={formData.location} onChange={(e) => setFormData({ ...formData, location: e.target.value })} />
                </div>
              </div>
              <div className="modal-footer calendar-modal-footer">
                <button type="button" className="btn" onClick={() => setShowModal(false)} disabled={saving}>Cancel</button>
                <button type="submit" className="btn primary" disabled={saving}>{saving ? 'Saving…' : formData.id ? 'Save Changes' : 'Create Event'}</button>
              </div>
            </form>
      </Modal>
    </div>
  );
}
