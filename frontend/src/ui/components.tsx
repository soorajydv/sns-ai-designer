import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { DesignStatus, FileType, GarmentDesign } from '../types';
import type { IconName } from './icons';
import { Icon } from './icons';
import type { Tone } from './lib';
import { statusLabel, statusTone } from './lib';

export function StatusBadge({ status }: { status: DesignStatus }) {
  return (
    <span className={`badge tone-${statusTone[status] ?? 'neutral'}`}>
      <i />
      {statusLabel[status] ?? status}
    </span>
  );
}

export function Tag({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`tag tone-${tone}`}>{children}</span>;
}

const ALERT_ICONS: Record<Tone, IconName> = {
  neutral: 'info',
  info: 'info',
  progress: 'info',
  warning: 'alert',
  success: 'check',
  danger: 'alert',
};

export function Alert({
  tone = 'info',
  title,
  children,
  action,
  onClose,
}: {
  tone?: Tone;
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
  onClose?: () => void;
}) {
  return (
    <div className={`alert tone-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      <span className="alert-icon">
        <Icon name={ALERT_ICONS[tone]} />
      </span>
      <div className="alert-body">
        {title && <strong>{title}</strong>}
        {children && <div>{children}</div>}
      </div>
      {action && <div className="alert-action">{action}</div>}
      {onClose && (
        <button type="button" className="icon-btn" aria-label="Dismiss" onClick={onClose}>
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}

export function ErrorBanner({ message, onClose }: { message: string; onClose?: () => void }) {
  if (!message) return null;
  return (
    <Alert tone="danger" onClose={onClose}>
      {message}
    </Alert>
  );
}

export function EmptyState({
  icon = 'designs',
  title,
  children,
  action,
}: {
  icon?: IconName;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon name={icon} size={22} />
      </span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-header-text">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-header-actions">{actions}</div>}
    </header>
  );
}

export function Card({
  title,
  description,
  actions,
  children,
  flush = false,
  className = '',
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  flush?: boolean;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-header">
          <div>
            {title && <h2>{title}</h2>}
            {description && <p>{description}</p>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      <div className={flush ? 'card-body flush' : 'card-body'}>{children}</div>
    </section>
  );
}

export function Pagination({
  page,
  totalPages,
  total,
  pageSize,
  onPage,
  onPageSize,
  noun = 'records',
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onPage: (page: number) => void;
  onPageSize?: (size: number) => void;
  noun?: string;
}) {
  const first = total ? (page - 1) * pageSize + 1 : 0;
  const last = Math.min(total, page * pageSize);
  const pages: Array<number | '…'> = [];
  for (let p = 1; p <= totalPages; p += 1) {
    if (p === 1 || p === totalPages || Math.abs(p - page) <= 1) pages.push(p);
    else if (pages[pages.length - 1] !== '…') pages.push('…');
  }
  return (
    <nav className="pagination" aria-label="Pagination">
      <span className="pagination-summary">
        {total ? (
          <>
            <strong>
              {first}–{last}
            </strong>{' '}
            of <strong>{total}</strong> {noun}
          </>
        ) : (
          `No ${noun}`
        )}
      </span>
      <div className="pagination-controls">
        {onPageSize && (
          <label className="page-size">
            Rows per page
            <select value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
              {[10, 20, 50, 100].map((size) => (
                <option key={size}>{size}</option>
              ))}
            </select>
          </label>
        )}
        <div className="page-buttons">
          <button
            type="button"
            className="page-btn"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
          >
            <Icon name="left" />
          </button>
          {pages.map((p, i) =>
            p === '…' ? (
              <span key={`gap-${i}`} className="page-gap">
                …
              </span>
            ) : (
              <button
                type="button"
                key={p}
                className={p === page ? 'page-btn current' : 'page-btn'}
                aria-current={p === page ? 'page' : undefined}
                onClick={() => onPage(p)}
              >
                {p}
              </button>
            ),
          )}
          <button
            type="button"
            className="page-btn"
            aria-label="Next page"
            disabled={page >= totalPages}
            onClick={() => onPage(page + 1)}
          >
            <Icon name="right" />
          </button>
        </div>
      </div>
    </nav>
  );
}

/** Images behind auth cannot use a plain <img src>; fetch them with the bearer token instead. */
export function AuthedImage({
  designId,
  type,
  version,
  alt,
  className,
  fallback,
}: {
  designId: string;
  type: FileType;
  version?: number;
  alt: string;
  className?: string;
  fallback?: ReactNode;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setFailed(false);
    api
      .file(designId, type, { version, inline: true })
      .then(({ blob }) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setUrl(null);
    };
  }, [designId, type, version]);
  if (failed)
    return (
      <>
        {fallback ?? (
          <div className={`image-fallback ${className ?? ''}`}>
            <Icon name="image" />
          </div>
        )}
      </>
    );
  if (!url)
    return <div className={`image-loading ${className ?? ''}`} aria-label="Loading image" />;
  return <img className={className} src={url} alt={alt} />;
}

const STEPS = [
  { key: 'queued', label: 'Waiting to start' },
  { key: 'generating', label: 'Drawing pattern pieces' },
  { key: 'extracting', label: 'Separating pieces' },
  { key: 'assembling-psd', label: 'Building PSD & PDF' },
];

export function JobProgress({
  design,
  compact = false,
}: {
  design: GarmentDesign;
  compact?: boolean;
}) {
  const stage = design.progress?.stage === 'analyzing' ? 'generating' : design.progress?.stage;
  const currentStep = Math.max(
    0,
    STEPS.findIndex((step) => step.key === stage),
  );
  const percent = Math.max(0, Math.min(100, design.progress?.percent ?? 0));
  const paused = design.status === 'paused';
  if (compact) {
    return (
      <div className="mini-progress" title={design.progress?.message}>
        <div className={`progress-track ${paused ? 'paused' : ''}`}>
          <span style={{ width: `${percent}%` }} />
        </div>
        <small>{percent}%</small>
      </div>
    );
  }
  return (
    <div className="job-progress" aria-live="polite">
      <div className="job-progress-head">
        <span>
          {paused
            ? 'Paused. Resume to continue from where it stopped.'
            : (design.progress?.message ?? 'Waiting for a free worker to pick up this job.')}
        </span>
        <strong>{percent}%</strong>
      </div>
      <div
        className={`progress-track ${paused ? 'paused' : ''}`}
        role="progressbar"
        aria-label={`Processing ${design.title}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <ol className="job-steps">
        {STEPS.map((step, index) => (
          <li
            key={step.key}
            className={index < currentStep ? 'done' : index === currentStep ? 'current' : ''}
          >
            <i>{index < currentStep ? <Icon name="check" size={12} /> : index + 1}</i>
            {step.label}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Modal({
  title,
  description,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => {
    // Focus the first form field once, when the dialog opens.
    const root = ref.current;
    const first =
      root?.querySelector<HTMLElement>('input, textarea, select') ??
      root?.querySelector<HTMLElement>('.modal-body button');
    first?.focus();
  }, []);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section
        ref={ref}
        className={`modal ${wide ? 'modal-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="modal-header">
          <div>
            <h2>{title}</h2>
            {description && <p>{description}</p>}
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-field">
      <input readOnly value={value} onFocus={(e) => e.target.select()} aria-label="Share link" />
      <button
        type="button"
        className="btn btn-primary"
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
          });
        }}
      >
        <Icon name={copied ? 'check' : 'link'} />
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </div>
  );
}

export function Field({
  label,
  hint,
  optional = false,
  children,
  extra,
}: {
  label: string;
  hint?: ReactNode;
  optional?: boolean;
  children: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <label className="field">
      <span className="field-label">
        <span>
          {label}
          {optional && <span className="optional">Optional</span>}
        </span>
        {extra}
      </span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Brand({ subtitle }: { subtitle?: string }) {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden>
        <Icon name="layers" size={18} />
      </span>
      <span className="brand-text">
        Garment Studio
        {subtitle && <small>{subtitle}</small>}
      </span>
    </span>
  );
}
