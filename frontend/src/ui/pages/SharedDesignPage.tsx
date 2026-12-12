import { useEffect, useState } from 'react';
import { api } from '../../api';
import type { SharedDesign } from '../../types';
import { errorText, formatDate, formatDay } from '../lib';

/** What a printer sees from a share link: view, print and download, no account needed. */
export function SharedDesignPage({ token }: { token: string }) {
  const [design, setDesign] = useState<SharedDesign | null>(null);
  const [error, setError] = useState('');
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    api
      .shared(token)
      .then(setDesign)
      .catch((e: unknown) => setError(errorText(e, 'This link could not be opened.')));
  }, [token]);

  useEffect(() => {
    if (design) document.title = `${design.title} · print files`;
  }, [design]);

  if (error) {
    return (
      <main className="shared-shell">
        <div className="shared-message">
          <span className="brand-mark">GS</span>
          <h1>Link unavailable</h1>
          <p>{error}</p>
          <p className="muted">Ask the sender for a new link.</p>
        </div>
      </main>
    );
  }
  if (!design) {
    return (
      <main className="shared-shell">
        <div className="page-loading">Opening print files…</div>
      </main>
    );
  }

  const file = (type: 'psd' | 'pdf' | 'preview', inline = false) =>
    api.sharedFileUrl(token, type, inline);
  const pieces = design.components.filter((c) => c.kind !== 'notes' && c.kind !== 'overview');

  return (
    <main className="shared-shell">
      <header className="shared-header no-print">
        <div className="brand">
          <span className="brand-mark">GS</span>
          <span>
            Garment Studio<small>Print files shared with you</small>
          </span>
        </div>
        <span className="muted">Link valid until {formatDate(design.share.expiresAt)}</span>
      </header>

      <section className="shared-title">
        <div>
          <div className="eyebrow">
            {design.garmentType.toUpperCase()}
            {design.orderReference ? ` · ORDER ${design.orderReference}` : ''} · VERSION{' '}
            {design.output.version}
          </div>
          <h1>{design.title}</h1>
          <p className="muted">
            Generated {formatDay(design.output.generatedAt)} · {design.output.width} ×{' '}
            {design.output.height} px
            {design.output.dpi ? ` at ${design.output.dpi} DPI` : ''}
            {design.output.layeredPieces ? ` · ${design.output.pieceCount} cutout pieces` : ''}
          </p>
        </div>
        {design.status === 'approved' ? (
          <span className="status status-approved">Approved for printing</span>
        ) : (
          <span className="status status-ready-for-review">
            Awaiting approval: check before printing
          </span>
        )}
      </section>

      <div className="shared-actions no-print">
        <button className="primary" onClick={() => window.print()}>
          Print sheet <span>⎙</span>
        </button>
        <a className="secondary as-link" href={file('pdf', true)} target="_blank" rel="noreferrer">
          Open print PDF
        </a>
        <a className="secondary as-link" href={file('pdf')}>
          Download PDF ↓
        </a>
        {design.share.allowPsd && (
          <a className="secondary as-link" href={file('psd')}>
            Download Photoshop PSD ↓
          </a>
        )}
        <a className="secondary as-link" href={file('preview')}>
          Download PNG ↓
        </a>
      </div>

      <section className="print-area">
        <div className="print-only print-header">
          <strong>{design.title}</strong>
          <span>
            {design.garmentType}
            {design.orderReference ? ` · Order ${design.orderReference}` : ''} · v
            {design.output.version}
          </span>
        </div>
        <button
          type="button"
          className={`shared-preview ${zoomed ? 'zoomed' : ''}`}
          onClick={() => setZoomed((z) => !z)}
          aria-label={zoomed ? 'Fit to screen' : 'Zoom to full size'}
        >
          <img src={file('preview', true)} alt={`Cutout sheet for ${design.title}`} />
        </button>
        <p className="muted no-print center">
          {zoomed ? 'Click to fit to screen.' : 'Click the sheet to zoom to full size.'}
        </p>
      </section>

      <div className="shared-grid">
        {pieces.length > 0 && (
          <section className="panel">
            <div className="panel-title">
              <h2>Pieces in the PSD</h2>
            </div>
            <ol className="shared-pieces">
              {pieces.map((piece, i) => (
                <li key={`${piece.label}-${i}`}>
                  <span>{piece.label}</span>
                  {piece.reviewRequired && <span className="tag warn">check</span>}
                </li>
              ))}
            </ol>
          </section>
        )}
        <section className="panel">
          <div className="panel-title">
            <h2>Production brief</h2>
          </div>
          <p className="brief">{design.prompt}</p>
          {design.review?.note && (
            <div className="note">
              <span>ⓘ</span>
              <span>Reviewer note: {design.review.note}</span>
            </div>
          )}
        </section>
      </div>
      <p className="muted center shared-footer">
        AI-generated visual handoff. Verify sizes, seam allowance and grading before cutting.
      </p>
    </main>
  );
}
