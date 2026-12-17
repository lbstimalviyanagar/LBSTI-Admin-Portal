import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icons';

let activeModalCount = 0;
let previousBodyOverflow = '';
const escapeStack = [];

export default function Modal({
  isOpen = true,
  onClose,
  children,
  title = '',
  subtitle = '',
  headerExtra = null,
  footer = null,
  showCloseButton = false,
  closeOnBackdrop = true,
  disableClose = false,
  maxWidth = '640px',
  zIndex = 9999,
  backdropId,
  backdropClassName = '',
  className = '',
  bodyClassName = '',
  bodyStyle = undefined,
  role = 'dialog',
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  style = undefined
}) {
  const onCloseRef = useRef(onClose);
  const disableCloseRef = useRef(disableClose);
  const startedInsideRef = useRef(false);
  onCloseRef.current = onClose;
  disableCloseRef.current = disableClose;

  useEffect(() => {
    if (!isOpen) return undefined;

    if (activeModalCount === 0) {
      previousBodyOverflow = document.body.style.overflow || '';
      document.body.style.overflow = 'hidden';
    }
    activeModalCount += 1;

    const entry = {
      handleEsc: () => {
        if (!disableCloseRef.current && onCloseRef.current) {
          onCloseRef.current();
        }
      }
    };
    escapeStack.push(entry);

    const handleKeyDown = (ev) => {
      if (ev.key === 'Escape' && escapeStack[escapeStack.length - 1] === entry) {
        ev.stopPropagation();
        entry.handleEsc();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      const idx = escapeStack.indexOf(entry);
      if (idx !== -1) escapeStack.splice(idx, 1);
      activeModalCount = Math.max(0, activeModalCount - 1);
      if (activeModalCount === 0) {
        document.body.style.overflow = previousBodyOverflow;
      }
    };
  }, [isOpen]);

  if (!isOpen || typeof document === 'undefined') return null;

  const hasStructuredHeader = Boolean(title || showCloseButton || headerExtra);

  const modalNode = (
    <div
      id={backdropId}
      className={`lbsti-modal-backdrop ${backdropClassName}`.trim()}
      style={{ zIndex }}
      onMouseDown={(e) => {
        startedInsideRef.current = e.target !== e.currentTarget;
      }}
      onClick={(e) => {
        const fromInside = startedInsideRef.current;
        startedInsideRef.current = false;
        if (
          closeOnBackdrop &&
          !disableClose &&
          !fromInside &&
          e.target === e.currentTarget &&
          onClose
        ) {
          onClose();
        }
      }}
    >
      <div
        className={`lbsti-modal modal ${className}`.trim()}
        role={role}
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        style={{
          width: `min(${maxWidth}, 100%)`,
          maxWidth,
          ...style
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {hasStructuredHeader && (
          <div className="modal-head lbsti-modal-head">
            <div style={{ minWidth: 0 }}>
              {title ? <h3 id={ariaLabelledBy}>{title}</h3> : null}
              {subtitle ? (
                <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: 'var(--muted, #64748b)' }}>
                  {subtitle}
                </p>
              ) : null}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
              {headerExtra}
              {showCloseButton && onClose && (
                <button
                  type="button"
                  className="icon-btn close-btn"
                  aria-label="Close modal"
                  disabled={disableClose}
                  onClick={onClose}
                >
                  <Icon name="x" size={18} />
                </button>
              )}
            </div>
          </div>
        )}

        {bodyClassName || bodyStyle ? (
          <div className={`lbsti-modal-body modal-body ${bodyClassName}`.trim()} style={bodyStyle}>
            {children}
          </div>
        ) : (
          children
        )}

        {footer && (
          <div className="modal-footer lbsti-modal-footer">
            {footer}
          </div>
        )}
      </div>
    </div>
  );

  return createPortal(modalNode, document.body);
}
