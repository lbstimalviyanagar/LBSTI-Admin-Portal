import React from 'react';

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
        <div style={{ display: 'grid', gap: '10px' }}>
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="skel" style={{ height: '42px', width: '100%', borderRadius: '8px' }} />
          ))}
        </div>
      </div>
    </div>
  );
}
