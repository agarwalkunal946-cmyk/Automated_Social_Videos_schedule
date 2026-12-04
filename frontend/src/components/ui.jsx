import { useEffect, useRef } from "react";
import { Icon } from "./icons.jsx";
import { STATUS_LABELS } from "../lib/api.js";

export function StatusChip({ status }) {
  return (
    <span className={`chip chip-${status}`}>
      <i className="chip-dot" />
      {STATUS_LABELS[status] || status}
    </span>
  );
}

export function PageHeader({ eyebrow, title, subtitle, actions }) {
  return (
    <header className="page-header">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Button({ variant = "default", size, icon, iconRight, loading, children, className = "", ...rest }) {
  return (
    <button className={`btn btn-${variant} ${size ? `btn-${size}` : ""} ${className}`} disabled={loading || rest.disabled} {...rest}>
      {loading ? <span className="spinner" /> : icon && <Icon name={icon} size={size === "sm" ? 15 : 17} />}
      {children && <span>{children}</span>}
      {iconRight && !loading && <Icon name={iconRight} size={size === "sm" ? 15 : 17} />}
    </button>
  );
}

export function Toggle({ checked, onChange, label, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle ${checked ? "on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-knob" />
    </button>
  );
}

export function Segmented({ value, options, onChange, size }) {
  return (
    <div className={`segmented ${size === "sm" ? "segmented-sm" : ""}`} role="radiogroup">
      {options.map(([key, label]) => (
        <button
          type="button"
          role="radio"
          aria-checked={value === key}
          key={key}
          className={value === key ? "active" : ""}
          onClick={() => onChange(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, eyebrow, onClose, children, footer, wide }) {
  useEffect(() => {
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className={`modal ${wide ? "modal-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <button className="modal-close" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h2 className="modal-title">{title}</h2>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

export function Toasts({ toasts, onDismiss }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.type}`} role="status">
          <Icon name={toast.type === "error" ? "alert" : toast.type === "success" ? "checkCircle" : "info"} size={18} />
          <span>{toast.message}</span>
          <button onClick={() => onDismiss(toast.id)} aria-label="Dismiss"><Icon name="x" size={14} /></button>
        </div>
      ))}
    </div>
  );
}

export function EmptyState({ icon = "film", title, text, action }) {
  return (
    <div className="empty">
      <div className="empty-orb"><Icon name={icon} size={26} /></div>
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

/** Video frame preview that plays muted on hover. */
export function ClipThumb({ src, aspect = "9:16", className = "", hoverPlay = true }) {
  const ref = useRef(null);
  const ratio = { "9:16": "9 / 16", "16:9": "16 / 9", "1:1": "1 / 1" }[aspect] || "9 / 16";
  return (
    <div
      className={`clip-thumb ${className}`}
      style={{ aspectRatio: ratio }}
      onMouseEnter={() => hoverPlay && ref.current?.play().catch(() => {})}
      onMouseLeave={() => {
        if (!hoverPlay || !ref.current) return;
        ref.current.pause();
        ref.current.currentTime = 0.5;
      }}
    >
      {src ? (
        <video ref={ref} src={`${src}#t=0.5`} muted playsInline loop preload="metadata" />
      ) : (
        <span className="clip-thumb-empty"><Icon name="film" size={20} /></span>
      )}
      <span className="clip-thumb-play"><Icon name="play" size={14} /></span>
    </div>
  );
}

export function ProgressBar({ value, indeterminate }) {
  return (
    <div className={`progress ${indeterminate ? "indeterminate" : ""}`}>
      <span style={{ width: indeterminate ? undefined : `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` }} />
    </div>
  );
}

export function Stat({ label, value, hint, icon, tone = "neutral" }) {
  return (
    <article className={`stat stat-${tone}`}>
      <div className="stat-head">
        <span>{label}</span>
        {icon && <span className="stat-icon"><Icon name={icon} size={16} /></span>}
      </div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </article>
  );
}
