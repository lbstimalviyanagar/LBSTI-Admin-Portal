import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Icon from '../components/Icons';
import Modal from '../components/Modal';
import api from '../services/api';

const EVENT_TYPES = ['Event', 'Meeting', 'Class', 'Deadline', 'Holiday'];
const TYPE_COLORS = {
  Event: { color: '#2563eb', background: '#eff6ff' },
  Meeting: { color: '#7c3aed', background: '#f5f3ff' },
  Class: { color: '#0d9488', background: '#f0fdfa' },
  Deadline: { color: '#d97706', background: '#fffbeb' },
  Holiday: { color: '#dc2626', background: '#fef2f2' }
};

const dateKey = (date) => (
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
);

const parseDate = (date) => new Date(`${String(date || '').slice(0, 10)}T12:00:00`);

const formatDate = (date, options = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) => {
  const parsed = parseDate(date);
  return Number.isNaN(parsed.getTime()) ? 'Date unavailable' : parsed.toLocaleDateString(undefined, options);
};

const formatTime = (time) => {
  if (!time) return '';
  const [hours, minutes] = String(time).split(':').map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return '';
  return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit'
  });
};

const formatTimestamp = (value) => {
  if (!value) return '';
  const parsed = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(parsed.getTime())
    ? ''
    : parsed.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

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
      {isAdmin && (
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

export default function CalendarPage({ user, onToast }) {
  const isAdmin = String(user?.role || '').toLowerCase() === 'admin';
  const today = dateKey(new Date());
  const [events, setEvents] = useState([]);
  const [updates, setUpdates] = useState([]);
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
      const [eventList, updateList] = await Promise.all([
        api.getCalendarEvents(),
        api.getCalendarEventUpdates()
      ]);
      setEvents(eventList);
      setUpdates(updateList);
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

  const eventsByDate = useMemo(() => {
    const grouped = new Map();
    events.forEach(event => {
      const key = String(event.event_date || '').slice(0, 10);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(event);
    });
    return grouped;
  }, [events]);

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
    events
      .filter(event => String(event.event_date || '').slice(0, 10) >= today)
      .sort((a, b) => {
        const dateComparison = String(a.event_date).localeCompare(String(b.event_date));
        return dateComparison || String(a.start_time || '').localeCompare(String(b.start_time || ''));
      })
      .slice(0, 8)
  ), [events, today]);

  const stats = useMemo(() => ({
    upcoming: events.filter(event => String(event.event_date || '').slice(0, 10) >= today).length,
    today: eventsByDate.get(today)?.length || 0,
    updates: updates.length
  }), [events, eventsByDate, today, updates]);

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

      <div className="compact-kpi-strip" role="region" aria-label="Calendar stats">
        <div className="compact-kpi-chip" style={{ cursor: 'default' }}>
          <div className="ck-meta">
            <div className="ck-label">Upcoming Items</div>
            <div className="ck-val">{stats.upcoming}</div>
            <div className="ck-sub">From today onward</div>
          </div>
          <span className="ck-ico"><Icon name="calendar" size={16} /></span>
        </div>
        <div className="compact-kpi-chip" style={{ cursor: 'default' }}>
          <div className="ck-meta">
            <div className="ck-label">Today</div>
            <div className="ck-val" style={{ color: '#2563eb' }}>{stats.today}</div>
            <div className="ck-sub">{formatDate(today, { weekday: 'short', month: 'short', day: 'numeric' })}</div>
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

      <div className="calendar-layout">
        <section className="card section calendar-month-panel">
          <div className="calendar-month-heading">
            <div>
              <h3>{currentMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h3>
              {lastUpdated && <span>Refreshed {lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>}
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
            <div className="calendar-empty">Loading calendar events…</div>
          ) : selectedEvents.length ? (
            <div className="calendar-event-list">
              {selectedEvents.map(event => (
                <EventCard key={event.id} event={event} isAdmin={isAdmin} onEdit={openEditEvent} onDelete={handleDelete} />
              ))}
            </div>
          ) : (
            <div className="calendar-empty">No events scheduled for this date.</div>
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
