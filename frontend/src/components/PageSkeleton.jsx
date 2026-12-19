import React from 'react';

export function KpiStripSkeleton({ count = 4 }) {
  return (
    <div className="compact-kpi-strip" aria-busy="true" aria-label="Loading summary">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="compact-kpi-chip" style={{ cursor: 'default' }}>
          <div className="ck-meta" style={{ width: '100%' }}>
            <div className="skel" style={{ height: '10px', width: '58%', marginBottom: '8px', borderRadius: '5px' }} />
            <div className="skel" style={{ height: '20px', width: '42%', borderRadius: '6px' }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function TableSkeleton({ rows = 6, cols = 5 }) {
  return (
    <div className="table-skeleton" aria-busy="true" aria-label="Loading table data" style={{ padding: '14px 16px', display: 'grid', gap: '10px' }}>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: '12px' }}>
          {Array.from({ length: cols }).map((__, c) => (
            <div
              key={c}
              className="skel"
              style={{ height: c === 0 ? '18px' : '14px', width: c === 0 ? '85%' : '70%', borderRadius: '6px' }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export default function PageSkeleton({ cards = 4, rows = 5 }) {
  return (
    <div className="page-skeleton" aria-busy="true" aria-label="Loading workspace">
      <div className="skel skel-hero" style={{ height: '76px', borderRadius: '14px', marginBottom: '16px' }} />
      <div className="dash-kpi-grid-v2" style={{ marginBottom: '18px' }}>
        {Array.from({ length: cards }).map((_, i) => (
          <div key={i} className="card" style={{ padding: '16px 18px' }}>
            <div className="skel" style={{ height: '12px', width: '48%', marginBottom: '10px', borderRadius: '6px' }} />
            <div className="skel" style={{ height: '28px', width: '65%', marginBottom: '8px', borderRadius: '6px' }} />
            <div className="skel" style={{ height: '11px', width: '78%', borderRadius: '6px' }} />
          </div>
        ))}
      </div>
      <div className="card" style={{ padding: '16px 18px' }}>
        <div className="skel" style={{ height: '18px', width: '32%', marginBottom: '14px', borderRadius: '6px' }} />
        <TableSkeleton rows={rows} cols={4} />
      </div>
    </div>
  );
}
