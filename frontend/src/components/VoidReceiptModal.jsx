import React, { useState, useEffect } from 'react';
import Modal from './Modal';
import Icon from './Icons';

const REASON_PRESETS = [
  'Duplicate entry',
  'Wrong amount',
  'Wrong student',
  'Wrong payment mode',
  'Payment bounced / reversed'
];

export default function VoidReceiptModal({
  isOpen,
  payment = null,
  busy = false,
  onConfirm,
  onCancel
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setReason('');
      setError('');
    }
  }, [isOpen, payment?.id]);

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setError('Please enter a clear reason to void this receipt (at least 3 characters).');
      return;
    }
    setError('');
    onConfirm(trimmed);
  };

  if (!isOpen || !payment) return null;

  const receiptLabel = payment.receiptNumber || payment.receiptNo || `FEE-${payment.id}`;
  const amountNum = Number(payment.amount || 0);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onCancel}
      disableClose={busy}
      maxWidth="480px"
      zIndex={10030}
      role="alertdialog"
      ariaLabel="Void payment receipt"
    >
      <form onSubmit={handleSubmit}>
        <div className="modal-head">
          <h3 style={{ color: '#991b1b', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Icon name="alert" size={18} />
            Void receipt
          </h3>
          <button type="button" className="close-btn" onClick={onCancel} disabled={busy} aria-label="Close">
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'grid', gap: '12px' }}>
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              background: '#fef2f2',
              border: '1px solid #fecaca',
              color: '#7f1d1d',
              fontSize: '0.86rem',
              lineHeight: 1.45
            }}
          >
            <div><strong>Receipt:</strong> {receiptLabel}</div>
            <div><strong>Student:</strong> {payment.studentName || 'Student'} ({payment.studentId || '–'})</div>
            <div><strong>Amount:</strong> ₹{amountNum.toLocaleString('en-IN')}</div>
            <div style={{ marginTop: '6px' }}>
              This receipt will be marked <strong>Cancelled</strong> and excluded from student balance, dues, monthly collection, and dashboard KPIs. It stays permanently in the <strong>Audit View</strong> and the receipt number will never be reused.
            </div>
          </div>

          <div>
            <label htmlFor="void-receipt-reason" style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
              Reason for voiding <span style={{ color: '#b91c1c' }}>*</span>
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
              {REASON_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="btn sm"
                  style={reason === preset ? { background: '#fee2e2', borderColor: '#ef4444', color: '#991b1b' } : { fontSize: '0.75rem' }}
                  disabled={busy}
                  onClick={() => { setReason(preset); setError(''); }}
                >
                  {preset}
                </button>
              ))}
            </div>
            <textarea
              id="void-receipt-reason"
              className="input"
              rows={3}
              required
              disabled={busy}
              placeholder="Explain why this receipt is being voided (required)..."
              value={reason}
              onChange={(e) => { setReason(e.target.value); if (error) setError(''); }}
              style={{ width: '100%', resize: 'vertical', borderColor: error ? '#dc2626' : undefined }}
            />
            {error && (
              <div role="alert" style={{ color: '#b91c1c', fontSize: '0.78rem', fontWeight: 600, marginTop: '4px' }}>
                {error}
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn danger-solid"
            disabled={busy}
          >
            {busy ? 'Voiding...' : 'Confirm Void receipt'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
