import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import type { DesignStatus, FileType, GarmentDesign } from '../types';
import { statusLabel } from './lib';

export function StatusBadge({ status }: { status: DesignStatus }) {
  return <span className={`status status-${status}`}>{statusLabel[status] ?? status}</span>;
}

export function ErrorBanner({ message, onClose }: { message: string; onClose?: () => void }) {
  if (!message) return null;
  return (
    <div className="error" role="alert">
      <span>{message}</span>
      {onClose && (
        <button type="button" className="icon-button" aria-label="Dismiss" onClick={onClose}>
          ×
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span>✳</span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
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
        {total ? `Showing ${first}–${last} of ${total} ${noun}` : `No ${noun}`}
      </span>
      <div className="pagination-controls">
        {onPageSize && (
          <label className="page-size">
            Rows
            <select value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>
              {[10, 20, 50, 100].map((size) => (
                <option key={size}>{size}</option>
              ))}
            </select>
          </label>
        )}
        <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          ‹ Prev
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
              className={p === page ? 'page-current' : ''}
              aria-current={p === page ? 'page' : undefined}
              onClick={() => onPage(p)}
            >
              {p}
            </button>
          ),
        )}
        <button type="button" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
          Next ›
        </button>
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
    return <>{fallback ?? <div className={`image-fallback ${className ?? ''}`}>✳</div>}</>;
  if (!url)
    return <div className={`image-loading ${className ?? ''}`} aria-label="Loading image" />;
  return <img className={className} src={url} alt={alt} />;
}

const STEPS = [
  { key: 'queued', label: 'Queued' },
  { key: 'generating', label: 'AI cutouts' },
  { key: 'extracting', label: 'Split pieces' },
  { key: 'assembling-psd', label: 'Build PSD' },
  { key: 'complete', label: 'Review' },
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
  if (compact) {
    return (
      <div className="mini-progress" title={design.progress?.message}>
        <div className="progress-track">
          <span style={{ width: `${percent}%` }} />
        </div>
        <small>{percent}%</small>
      </div>
    );
  }
  return (
    <div className="job-progress" aria-live="polite">
      <div className="progress-heading">
        <span className="progress-message">
          <i className={design.status === 'processing' ? 'progress-pulse' : ''} />
          {design.progress?.message ?? 'Waiting for the worker to pick up this job.'}
        </span>
        <strong>{percent}%</strong>
      </div>
      <div
        className="progress-track"
        role="progressbar"
        aria-label={`Processing ${design.title}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <div className="progress-steps">
        {STEPS.map((step, index) => (
          <span
            key={step.key}
            className={
              index < currentStep ? 'step-done' : index === currentStep ? 'step-active' : ''
            }
          >
            {step.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section
        className={`modal ${wide ? 'modal-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="modal-header">
          <h2>{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
            ×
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
      <input readOnly value={value} onFocus={(e) => e.target.select()} />
      <button
        type="button"
        className="secondary"
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
          });
        }}
      >
        {copied ? 'Copied ✓' : 'Copy link'}
      </button>
    </div>
  );
}
