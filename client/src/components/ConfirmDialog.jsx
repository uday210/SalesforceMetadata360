import React from 'react';

/** Centered modal confirmation dialog. Renders nothing when `open` is false. */
export default function ConfirmDialog({
  open,
  danger,
  title,
  children,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
  busy,
}) {
  if (!open) return null;
  return (
    <div className="modal-overlay" onClick={busy ? undefined : onCancel}>
      <div className={`modal ${danger ? 'danger' : ''}`} onClick={(e) => e.stopPropagation()}>
        {title && <h3 className="modal-title">{title}</h3>}
        <div className="modal-body">{children}</div>
        <div className="modal-actions">
          <button className="link" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button className={danger ? 'danger-btn' : ''} onClick={onConfirm} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
