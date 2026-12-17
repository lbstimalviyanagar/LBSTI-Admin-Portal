import React, { useEffect, useRef } from 'react';
import Modal from './Modal';

export default function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmText = "Confirm",
  danger = false,
  success = false,
  className = '',
  onConfirm,
  onCancel
}) {
  const cancelBtnRef = useRef(null);

  useEffect(() => {
    if (isOpen && cancelBtnRef.current) {
      setTimeout(() => cancelBtnRef.current?.focus(), 50);
    }
  }, [isOpen]);

  return (
    <Modal
      isOpen={Boolean(isOpen)}
      onClose={onCancel}
      maxWidth="440px"
      zIndex={10025}
      className={`dialog ${className}`.trim()}
      role="alertdialog"
      ariaLabelledBy="cfTitle"
      ariaDescribedBy="cfMsg"
      style={{ padding: '20px 22px' }}
    >
      <h4 id="cfTitle" style={{ margin: '0 0 8px' }}>{title}</h4>
      <p id="cfMsg" style={{ margin: '0 0 18px', color: 'var(--muted)' }}>{message}</p>
      <div className="dlg-actions">
        <button
          ref={cancelBtnRef}
          className="btn"
          type="button"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          className={`btn ${danger ? 'danger-solid' : success ? 'success' : 'primary'}`}
          type="button"
          onClick={onConfirm}
        >
          {confirmText}
        </button>
      </div>
    </Modal>
  );
}
