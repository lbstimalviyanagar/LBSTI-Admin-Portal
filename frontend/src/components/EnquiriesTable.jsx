import React, { useState, useMemo, useEffect } from 'react';
import Icon from './Icons';
import CsvUploader from './CsvUploader';
import DateRangeFilter from './DateRangeFilter';
import Modal from './Modal';
import api from '../services/api';
import {
  buildEnquiryFollowUpMessage,
  getLatestRemarkText,
  getFollowUpLang,
  setFollowUpLang,
  FOLLOW_UP_LANG_EVENT
} from '../utils/enquiryFollowUp';
import {
  STATUSES,
  normalizeStatus,
  rangeOf,
  inRange,
  fmtDay,
  initials,
  avColor,
  slug,
  parseDate,
  isoDay,
  STANDARDIZED_SOURCES,
  normalizeLeadSource,
  canonicalCounselorName,
  getTelUrl,
  getWhatsAppUrl
} from '../utils/helpers';
import {
  isActiveLead,
  isPendingFollowUp,
  isOverdueFollowUp,
  isDueTodayFollowUp,
  isValidFollowUpDate
} from '../utils/kpis';

export default function EnquiriesTable({
  enquiries = [],
  loading = false,
  counselorList = [],
  filterParams,
  setFilterParams,
  onOpenEdit,
  onConfirmAdmission,
  onRefresh,
  onGoToNewLead,
  onToast
}) {
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [followUpLang, setFollowUpLangState] = useState(() => getFollowUpLang());
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkActionType, setBulkActionType] = useState('assign'); // 'assign' | 'followup_date' | 'status'
  const [bulkActionValue, setBulkActionValue] = useState('');
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    const syncLang = (ev) => {
      setFollowUpLangState(ev?.detail || getFollowUpLang());
    };
    window.addEventListener(FOLLOW_UP_LANG_EVENT, syncLang);
    return () => window.removeEventListener(FOLLOW_UP_LANG_EVENT, syncLang);
  }, []);

  const handleFollowUpLangChange = (nextLang) => {
    setFollowUpLangState(setFollowUpLang(nextLang));
  };

  const {
    q,
    course,
    source,
    counselor,
    status,
    dashboardCategory = 'all',
    dateKind,
    from,
    to,
    sort,
    page,
    size
  } = filterParams;

  // Extract unique courses and standardized sources for filters
  const uniqueCourses = Array.from(new Set(enquiries.map(e => e.course).filter(Boolean))).sort();
  const uniqueSources = STANDARDIZED_SOURCES.filter(s =>
    enquiries.some(e => normalizeLeadSource(e.source) === s)
  );

  // Apply a Set to ensure unique counselor options
  const uniqueCounselorList = useMemo(() => {
    const seen = new Set();
    const list = [];
    (counselorList || []).forEach(c => {
      const raw = typeof c === 'string' ? c : (c?.fullName || c?.name || '');
      const canonical = canonicalCounselorName(raw);
      if (canonical && !seen.has(canonical.toLowerCase())) {
        seen.add(canonical.toLowerCase());
        list.push(canonical);
      }
    });
    return list.sort((a, b) => a.localeCompare(b));
  }, [counselorList]);

  // Calculate active filters count
  const activeFiltersCount = (
    (course !== "All" ? 1 : 0) +
    (source !== "All" ? 1 : 0) +
    (counselor !== "All" ? 1 : 0) +
    (status !== "All" ? 1 : 0) +
    (dashboardCategory !== "all" ? 1 : 0) +
    (dateKind !== "all" ? 1 : 0)
  );

  // Filter rows
  const queryTerms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const dateRange = rangeOf(dateKind, from, to);

  const filteredRows = enquiries.filter((e) => {
    const normalizedStatus = normalizeStatus(e.status);
    if (dashboardCategory === 'active' && !isActiveLead(e)) return false;
    if (dashboardCategory === 'dropped' && normalizedStatus !== 'Lost / Closed') return false;
    if (dashboardCategory === 'confirmed' && normalizedStatus !== 'Admission Confirmed') return false;
    if (dashboardCategory === 'pending' && !isPendingFollowUp(e)) return false;
    if (dashboardCategory === 'unassigned' && String(e.assignedTo || '').trim() !== '') return false;
    if (dashboardCategory === 'no_followup' && (!isActiveLead(e) || isValidFollowUpDate(e.followUpDate))) return false;
    if (dashboardCategory === 'due_today' && !isDueTodayFollowUp(e)) return false;
    if (dashboardCategory === 'overdue' && !isOverdueFollowUp(e)) return false;
    if (course !== "All" && e.course !== course) return false;
    if (source !== "All" && normalizeLeadSource(e.source) !== source) return false;
    if (counselor !== "All" && canonicalCounselorName(e.assignedTo) !== counselor && e.assignedTo !== counselor) return false;
    if (status !== "All" && normalizedStatus !== status) return false;
    if (!inRange(e, dateRange)) return false;

    if (queryTerms.length > 0) {
      const haystack = `${e.name || ''} ${e.phone || ''} ${e.email || ''} ${e.city || ''} ${e.course || ''} ${canonicalCounselorName(e.assignedTo) || e.assignedTo || ''} ${normalizedStatus}`.toLowerCase();
      if (!queryTerms.every(w => haystack.includes(w))) return false;
    }
    return true;
  });

  // Sort rows
  const sortKey = sort.key;
  const sortDir = sort.dir === "asc" ? 1 : -1;

  const sortedRows = [...filteredRows].sort((a, b) => {
    let x = a[sortKey];
    let y = b[sortKey];

    if (sortKey === "status") {
      x = STATUSES.indexOf(normalizeStatus(x));
      y = STATUSES.indexOf(normalizeStatus(y));
    } else if (sortKey === "createdAt" || sortKey === "inquiryDate" || sortKey === "followUpDate") {
      const inf = sortDir > 0 ? Infinity : -Infinity;
      const valA = sortKey === "inquiryDate" ? (a.inquiryDate || a.createdAt) : x;
      const valB = sortKey === "inquiryDate" ? (b.inquiryDate || b.createdAt) : y;
      x = parseDate(valA) ? +parseDate(valA) : inf;
      y = parseDate(valB) ? +parseDate(valB) : inf;
    } else if (false) {
      const inf = sortDir > 0 ? Infinity : -Infinity;
      x = parseDate(x) ? +parseDate(x) : inf;
      y = parseDate(y) ? +parseDate(y) : inf;
    } else {
      x = String(x || "").toLowerCase();
      y = String(y || "").toLowerCase();
    }

    return x < y ? -sortDir : x > y ? sortDir : 0;
  });

  // Pagination
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / size));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * size;
  const paginatedRows = sortedRows.slice(startIndex, startIndex + size);

  const handleSort = (key) => {
    setFilterParams(prev => ({
      ...prev,
      sort: {
        key,
        dir: prev.sort.key === key && prev.sort.dir === "asc" ? "desc" : "asc"
      },
      page: 1
    }));
  };

  const clearFilters = () => {
    setFilterParams(prev => ({
      ...prev,
      q: "",
      course: "All",
      source: "All",
      counselor: "All",
      status: "All",
      dashboardCategory: "all",
      dateKind: "all",
      from: "",
      to: "",
      page: 1
    }));
  };

  const handleExportCSV = () => {
    if (!sortedRows.length) return;
    const headers = ["Name", "Phone", "Locality", "Course", "Batch", "Source", "Status", "Counselor", "Follow-up", "Created", "Remarks"];
    const escapeCsv = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;

    const csvContent = [
      headers.map(escapeCsv).join(","),
      ...sortedRows.map(e => [
        e.name,
        e.phone,
        e.city || "",
        e.course || "",
        e.batch || "",
        normalizeLeadSource(e.source),
        e.status || "",
        canonicalCounselorName(e.assignedTo),
        parseDate(e.followUpDate) ? isoDay(parseDate(e.followUpDate)) : "",
        parseDate(e.createdAt) ? isoDay(parseDate(e.createdAt)) : "",
        e.notes || ""
      ].map(escapeCsv).join(","))
    ].join("\r\n");

    const blob = new Blob(["\ufeff" + csvContent], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `enquiries-${isoDay(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const pageIds = paginatedRows.map(e => e.id);
  const allPageSelected = pageIds.length > 0 && pageIds.every(id => selectedIds.includes(id));

  const toggleSelectId = (id) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const toggleSelectPage = () => {
    if (allPageSelected) {
      setSelectedIds(prev => prev.filter(id => !pageIds.includes(id)));
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const handleBulkSubmit = async () => {
    if (!selectedIds.length || !bulkActionValue) return;
    setBulkBusy(true);
    try {
      const res = await api.bulkActionEnquiries({
        ids: selectedIds,
        action: bulkActionType,
        value: bulkActionValue
      });
      if (onToast) onToast(res?.message || `Updated ${selectedIds.length} enquiries.`);
      setSelectedIds([]);
      setBulkActionValue('');
      setBulkConfirmOpen(false);
      if (onRefresh) await onRefresh();
    } catch (err) {
      if (onToast) onToast(err.message || 'Bulk update failed.', true);
    } finally {
      setBulkBusy(false);
    }
  };

  const columns = [
    { key: "select", label: "", sortable: false },
    { key: "name", label: "Student", sortable: true },
    { key: "course", label: "Course", sortable: true },
    { key: "phone", label: "Phone", sortable: false },
    { key: "source", label: "Source", sortable: true },
    { key: "status", label: "Status", sortable: true },
    { key: "assignedTo", label: "Counselor", sortable: true },
    { key: "followUpDate", label: "Follow-up", sortable: true },
    { key: "inquiryDate", label: "Enquiry Date", sortable: true },
    { key: "action", label: "Action", sortable: false }
  ];

  const dashboardCategoryLabels = {
    all: 'All Enquiries',
    active: 'Active Enquiries',
    dropped: 'Dropped Enquiries',
    confirmed: 'Confirmed Enquiries',
    pending: 'Pending Enquiries'
  };
  const activeDashboardCategory = dashboardCategoryLabels[dashboardCategory];

  return (
    <section id="enquiries-table">
      <div className="card">
        {activeDashboardCategory && (
          <div className="card-head enquiry-filter-summary">
            <div>
              <h3>{activeDashboardCategory}</h3>
              <p>{sortedRows.length} matching {sortedRows.length === 1 ? 'enquiry' : 'enquiries'}</p>
            </div>
            {dashboardCategory !== 'all' && (
              <button
                className="btn sm"
                type="button"
                onClick={() => setFilterParams(prev => ({ ...prev, dashboardCategory: 'all', page: 1 }))}
              >
                Clear filter
              </button>
            )}
          </div>
        )}
        {/* Toolbar */}
        <div className="toolbar">
          <div className="search">
            <span className="si"><Icon name="search" size={18} /></span>
            <input
              className="input"
              type="search"
              placeholder="Search name, phone number, or locality"
              value={q}
              onChange={(e) => setFilterParams(prev => ({ ...prev, q: e.target.value, page: 1 }))}
              autoComplete="off"
            />
          </div>

          <button
            className="btn filter-toggle"
            type="button"
            aria-expanded={filterDrawerOpen}
            onClick={() => setFilterDrawerOpen(true)}
          >
            <span className="ic"><Icon name="filter" size={16} /></span>
            Filters
            {activeFiltersCount > 0 && (
              <span className="badge">{activeFiltersCount}</span>
            )}
          </button>

          {/* Filters dropdown / mobile drawer */}
          <div className={`filters ${filterDrawerOpen ? 'open' : ''}`} role="group" aria-label="Filters">
            <div className="filters-head">
              <b>Filters</b>
              <button
                className="icon-btn"
                type="button"
                aria-label="Close filters"
                onClick={() => setFilterDrawerOpen(false)}
              >
                <span className="ic"><Icon name="x" size={18} /></span>
              </button>
            </div>

            {/* Course Filter */}
            <div className="fl">
              <label htmlFor="tCourse">Course</label>
              <select
                className="select"
                id="tCourse"
                value={course}
                onChange={(e) => setFilterParams(prev => ({ ...prev, course: e.target.value, page: 1 }))}
              >
                <option value="All">All courses</option>
                {uniqueCourses.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>

            {/* Source Filter */}
            <div className="fl">
              <label htmlFor="tSource">Source</label>
              <select
                className="select"
                id="tSource"
                value={source}
                onChange={(e) => setFilterParams(prev => ({ ...prev, source: e.target.value, page: 1 }))}
              >
                <option value="All">All sources</option>
                {uniqueSources.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>

            {/* Counselor Filter */}
            <div className="fl">
              <label htmlFor="tCounselor">Counselor</label>
              <select
                className="select"
                id="tCounselor"
                value={counselor}
                onChange={(e) => setFilterParams(prev => ({ ...prev, counselor: e.target.value, page: 1 }))}
              >
                <option value="All">All counselors</option>
                {uniqueCounselorList.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>

            {/* Status Filter */}
            <div className="fl">
              <label htmlFor="tStatus">Status</label>
              <select
                className="select"
                id="tStatus"
                value={status}
                onChange={(e) => setFilterParams(prev => ({ ...prev, status: e.target.value, page: 1 }))}
              >
                <option value="All">All statuses</option>
                {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>

            {/* Quick Workflow Filter (Phase 3) */}
            <div className="fl">
              <label htmlFor="tQuickView">Follow-up / Queue</label>
              <select
                className="select"
                id="tQuickView"
                value={dashboardCategory}
                onChange={(e) => setFilterParams(prev => ({ ...prev, dashboardCategory: e.target.value, page: 1 }))}
              >
                <option value="all">All leads</option>
                <option value="active">Active pipeline</option>
                <option value="due_today">Due today</option>
                <option value="overdue">Overdue</option>
                <option value="no_followup">No follow-up set</option>
                <option value="unassigned">Unassigned</option>
                <option value="pending">Pending follow-up</option>
                <option value="confirmed">Admission Confirmed</option>
                <option value="dropped">Lost / Closed</option>
              </select>
            </div>

            {/* Date range Filter */}
            <div className="fl">
              <DateRangeFilter
                id="tDate"
                value={dateKind}
                onChange={(value) => setFilterParams(prev => ({ ...prev, dateKind: value, page: 1 }))}
                from={from}
                to={to}
                onFromChange={(value) => setFilterParams(prev => ({ ...prev, from: value, page: 1 }))}
                onToChange={(value) => setFilterParams(prev => ({ ...prev, to: value, page: 1 }))}
              />
            </div>

            <div className="filters-foot">
              <button className="btn" type="button" onClick={clearFilters}>
                <span className="ic"><Icon name="x" size={16} /></span> Clear filters
              </button>
              <button
                className="btn primary done"
                type="button"
                onClick={() => setFilterDrawerOpen(false)}
              >
                Show results
              </button>
            </div>
          </div>

          <div className="tool-actions">
            <div className="followup-lang-toggle" role="group" aria-label="WhatsApp follow-up language">
              <button
                type="button"
                className={`followup-lang-btn ${followUpLang === 'en' ? 'active' : ''}`}
                aria-pressed={followUpLang === 'en'}
                onClick={() => handleFollowUpLangChange('en')}
                title="Polite English WhatsApp follow-up"
              >
                EN
              </button>
              <button
                type="button"
                className={`followup-lang-btn ${followUpLang === 'hi' ? 'active' : ''}`}
                aria-pressed={followUpLang === 'hi'}
                onClick={() => handleFollowUpLangChange('hi')}
                title="Warm Hinglish WhatsApp follow-up"
              >
                Hinglish
              </button>
            </div>
            <CsvUploader onImportSuccess={onRefresh} onToast={onToast} />
            <button
              className="btn"
              type="button"
              aria-label="Refresh table"
              title="Refresh"
              onClick={onRefresh}
            >
              <span className={`ic ${loading ? 'spin' : ''}`}><Icon name="refresh" size={18} /></span>
            </button>
            <button
              className="btn"
              type="button"
              aria-label="Export CSV"
              title="Export CSV"
              onClick={handleExportCSV}
            >
              <span className="ic"><Icon name="download" size={18} /></span>
            </button>
          </div>
        </div>

        {/* Backdrop for mobile drawer */}
        {filterDrawerOpen && (
          <div className="scrim" onClick={() => setFilterDrawerOpen(false)} />
        )}

        {/* Bulk Actions Bar (Phase 3) */}
        {selectedIds.length > 0 && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
            padding: '10px 14px',
            background: '#eff6ff',
            borderBottom: '1px solid #bfdbfe',
            fontSize: '0.86rem'
          }}>
            <b style={{ color: '#1e3a8a' }}>{selectedIds.length} selected</b>
            <select
              className="select sm"
              aria-label="Bulk action type"
              value={bulkActionType}
              onChange={(e) => { setBulkActionType(e.target.value); setBulkActionValue(''); }}
            >
              <option value="assign">Assign counselor</option>
              <option value="followup_date">Set follow-up date</option>
              <option value="status">Change status</option>
            </select>
            {bulkActionType === 'assign' && (
              <select
                className="select sm"
                aria-label="Target counselor"
                value={bulkActionValue}
                onChange={(e) => setBulkActionValue(e.target.value)}
              >
                <option value="">Select counselor…</option>
                {uniqueCounselorList.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            )}
            {bulkActionType === 'followup_date' && (
              <input
                type="date"
                className="input sm"
                aria-label="Bulk follow-up date"
                value={bulkActionValue}
                onChange={(e) => setBulkActionValue(e.target.value)}
              />
            )}
            {bulkActionType === 'status' && (
              <select
                className="select sm"
                aria-label="Target status"
                value={bulkActionValue}
                onChange={(e) => setBulkActionValue(e.target.value)}
              >
                <option value="">Select status…</option>
                {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            )}
            <button
              type="button"
              className="btn sm primary"
              disabled={!bulkActionValue}
              onClick={() => setBulkConfirmOpen(true)}
            >
              Apply to {selectedIds.length}
            </button>
            <button type="button" className="btn sm" onClick={() => setSelectedIds([])}>
              Clear selection
            </button>
          </div>
        )}

        {/* Data Table */}
        <div className="tbl-scroll enquiries-table-scroll">
          <table className="mobile-card-stack enquiries-mobile-table">
            <thead>
              <tr>
                {columns.map((col) => {
                  if (col.key === 'select') {
                    return (
                      <th key="select" scope="col" style={{ width: '36px', textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          aria-label="Select all enquiries on this page"
                          checked={allPageSelected}
                          onChange={toggleSelectPage}
                        />
                      </th>
                    );
                  }
                  const isSorted = sort.key === col.key;
                  return (
                    <th key={col.key} scope="col">
                      {col.sortable ? (
                        <button type="button" onClick={() => handleSort(col.key)}>
                          {col.label}
                          <span className="arr">
                            {isSorted && sort.dir === "asc" ? " ▲" : isSorted ? " ▼" : " ▲"}
                          </span>
                        </button>
                      ) : (
                        col.label
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr className="empty-row">
                  <td colSpan="10">
                    <div className="skel" style={{ height: '260px' }} />
                  </td>
                </tr>
              ) : paginatedRows.length === 0 ? (
                <tr className="empty-row">
                  <td colSpan="10">
                    {enquiries.length === 0 ? (
                      <div className="empty">
                        <div className="ei"><Icon name="inbox" size={24} /></div>
                        <b>No enquiries yet</b>
                        <span>Add your first lead to get started.</span>
                        <br />
                        <button className="btn primary" type="button" onClick={onGoToNewLead}>
                          Add an enquiry
                        </button>
                      </div>
                    ) : (
                      <div className="empty">
                        <div className="ei"><Icon name="search" size={24} /></div>
                        <b>No enquiries match</b>
                        <span>Try a different search or clear the filters.</span>
                        <br />
                        <button className="btn" type="button" onClick={clearFilters}>
                          Clear filters
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                paginatedRows.map((e) => {
                  const rawDate = parseDate(e.followUpDate);
                  const d = rawDate && rawDate.getFullYear() >= 2020 ? rawDate : null;
                  const isOverdue = isOverdueFollowUp(e);
                  return (
                    <tr key={e.id}>
                      <td data-label="Select" style={{ textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${e.name || 'lead'}`}
                          checked={selectedIds.includes(e.id)}
                          onChange={() => toggleSelectId(e.id)}
                        />
                      </td>
                      <td data-label="Student" data-card-primary>
                        <button
                          className="person"
                          type="button"
                          onClick={() => onOpenEdit(e.id)}
                        >
                          <span className="av" style={{ background: avColor(e.name) }}>
                            {initials(e.name)}
                          </span>
                          <span>
                            <b>{e.name || "Unnamed"}</b>
                            <small>{e.city || e.email || ""}</small>
                          </span>
                        </button>
                      </td>
                      <td data-label="Course"><span className="mobile-cell-value">{e.course || "–"}</span></td>
                      <td data-label="Phone"><span className="mobile-cell-value">{e.phone}</span></td>
                      <td data-label="Source"><span className="mobile-cell-value">{normalizeLeadSource(e.source)}</span></td>
                      <td data-label="Status">
                        {(() => {
                          const normSt = normalizeStatus(e.status);
                          return (
                            <span className={`pill s-${slug(normSt)}`}>
                              {normSt}
                            </span>
                          );
                        })()}
                      </td>
                      <td data-label="Counselor">
                        {canonicalCounselorName(e.assignedTo) || <span className="muted">Unassigned</span>}
                      </td>
                      <td data-label="Follow-up Date">
                        {normalizeStatus(e.status) === "Admission Confirmed" || normalizeStatus(e.status) === "Lost / Closed" ? (
                          <span className="muted">–</span>
                        ) : !d ? (
                          <span className="muted">Not set</span>
                        ) : isOverdue ? (
                          <span className="overdue" title="Overdue">{fmtDay(d)}</span>
                        ) : (
                          fmtDay(d)
                        )}
                      </td>
                      <td data-label="Enquiry Date">{fmtDay(e.inquiryDate || e.createdAt)}</td>
                      <td data-label="Actions" data-card-actions>
                        <div className="acts">
                          {getTelUrl(e.phone) ? (
                            <a
                              href={getTelUrl(e.phone)}
                              className="btn sm icon"
                              title={`Call ${e.name} (${e.phone})`}
                              aria-label={`Call ${e.name}`}
                              style={{ textDecoration: 'none' }}
                            >
                              <Icon name="phone" size={15} />
                              <span className="mobile-action-label">Call</span>
                            </a>
                          ) : (
                            <button
                              type="button"
                              className="btn sm icon muted"
                              title="No valid contact number"
                              onClick={() => onToast && onToast("No valid phone number available for this lead.", true)}
                            >
                              <Icon name="phone" size={15} />
                              <span className="mobile-action-label">Call</span>
                            </button>
                          )}

                          {getWhatsAppUrl(e.phone) ? (
                            <a
                              href={getWhatsAppUrl(
                                e.phone,
                                buildEnquiryFollowUpMessage(e, {
                                  lang: followUpLang,
                                  latestRemark: getLatestRemarkText(e),
                                  remarks: e.remarks
                                })
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn sm icon"
                              title={`WhatsApp ${e.name} (${followUpLang === 'hi' ? 'Hinglish' : 'EN'})`}
                              aria-label={`WhatsApp ${e.name}`}
                              style={{ color: '#16a34a', textDecoration: 'none' }}
                            >
                              <Icon name="whatsapp" size={16} />
                              <span className="mobile-action-label">WhatsApp</span>
                            </a>
                          ) : (
                            <button
                              type="button"
                              className="btn sm icon muted"
                              title="No valid contact number"
                              onClick={() => onToast && onToast("No valid phone number available for this lead.", true)}
                            >
                              <Icon name="whatsapp" size={16} />
                              <span className="mobile-action-label">WhatsApp</span>
                            </button>
                          )}

                          <button
                            className="btn sm"
                            type="button"
                            onClick={() => onOpenEdit(e.id)}
                          >
                            <Icon name="edit" size={15} />
                            <span className="desktop-action-label">Edit</span>
                            <span className="mobile-action-label">Edit lead</span>
                          </button>
                          {normalizeStatus(e.status) === "Verification" ? (
                            <button
                              className="btn sm ok"
                              type="button"
                              title="Verify details and confirm admission"
                              aria-label={`Verify and confirm admission for ${e.name}`}
                              onClick={() => onConfirmAdmission(e.id)}
                            >
                              <Icon name="check" size={16} />
                              <span>Verify &amp; Confirm</span>
                            </button>
                          ) : normalizeStatus(e.status) !== "Admission Confirmed" && isPendingFollowUp(e) && (
                            <button
                              className="btn sm ok icon"
                              type="button"
                              title="Confirm admission"
                              aria-label={`Confirm admission for ${e.name}`}
                              onClick={() => onConfirmAdmission(e.id)}
                            >
                              <Icon name="check" size={16} />
                              <span className="mobile-action-label">Confirm</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pager */}
        <div className="pager">
          <span>
            {sortedRows.length
              ? `Showing ${startIndex + 1}–${Math.min(startIndex + size, sortedRows.length)} of ${sortedRows.length} leads`
              : 'Showing 0 of 0 leads'}
          </span>
          <div className="btns">
            <span className="rows">
              Rows per page
              <select
                className="select"
                value={size}
                onChange={(e) => setFilterParams(prev => ({ ...prev, size: parseInt(e.target.value, 10), page: 1 }))}
                aria-label="Rows per page"
              >
                <option value="10">10</option>
                <option value="25">25</option>
                <option value="50">50</option>
              </select>
            </span>
            <button
              className="btn sm"
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setFilterParams(prev => ({ ...prev, page: prev.page - 1 }))}
            >
              Previous
            </button>
            <span>Page {currentPage} of {totalPages}</span>
            <button
              className="btn sm"
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setFilterParams(prev => ({ ...prev, page: prev.page + 1 }))}
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Bulk Action Confirmation Modal */}
      <Modal
        isOpen={bulkConfirmOpen}
        onClose={() => !bulkBusy && setBulkConfirmOpen(false)}
        title="Confirm Bulk Enquiry Update"
        size="sm"
      >
        <div className="modal-body">
          <p style={{ margin: 0, fontSize: '0.92rem', color: '#1e293b' }}>
            You are about to update <b>{selectedIds.length}</b> selected enquir{selectedIds.length === 1 ? 'y' : 'ies'}:
          </p>
          <p style={{ margin: '10px 0 0', fontSize: '0.9rem', color: '#334155', background: '#f8fafc', padding: '10px 12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
            <b>Action:</b> {bulkActionType === 'assign' ? 'Assign counselor' : bulkActionType === 'followup_date' ? 'Set follow-up date' : 'Change status'}<br />
            <b>New value:</b> {bulkActionValue}
          </p>
        </div>
        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button type="button" className="btn" disabled={bulkBusy} onClick={() => setBulkConfirmOpen(false)}>Cancel</button>
          <button type="button" className="btn primary" disabled={bulkBusy} onClick={handleBulkSubmit}>
            {bulkBusy ? 'Updating…' : `Confirm (${selectedIds.length})`}
          </button>
        </div>
      </Modal>
    </section>
  );
}
