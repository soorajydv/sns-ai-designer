import { useEffect, useState } from 'react';
import { api } from '../../api';
import type { SharedDesign } from '../../types';
import { Alert, Brand } from '../components';
import { Icon } from '../icons';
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
    if (design) document.title = `${design.title} · Print files`;
  }, [design]);

  if (error) {
    return (
      <main className="shared">
        <div className="shared-message card">
          <span className="empty-icon">
            <Icon name="link" size={22} />
          </span>
          <h1>This link is no longer available</h1>
          <p>{error}</p>
          <p className="muted">
            Links expire or can be turned off by the sender. Ask them to send you a new one.
          </p>
        </div>
      </main>
    );
  }
  if (!design) {
    return (
      <main className="shared">
        <div className="page-loading">Opening print files…</div>
      </main>
    );
  }

  const file = (type: 'psd' | 'pdf' | 'preview' | 'jpg', inline = false) =>
    api.sharedFileUrl(token, type, inline);
  const pieces = design.components.filter((c) => c.kind !== 'notes' && c.kind !== 'overview');
  const approved = design.status === 'approved';
  const toCheck = pieces.filter((p) => p.reviewRequired).length;

  return (
    <main className="shared">
      <header className="shared-bar no-print">
        <Brand subtitle="Print files shared with you" />
        <span className="muted">Link open until {formatDate(design.share.expiresAt)}</span>
      </header>

      <section className="shared-hero">
        <div>
          <div className="eyebrow">
            {design.garmentType}
            {design.orderReference ? ` · Order ${design.orderReference}` : ''} · Version{' '}
            {design.output.version}
          </div>
          <h1>{design.title}</h1>
          <p className="muted">
            Created {formatDay(design.output.generatedAt)} · {design.output.width} ×{' '}
            {design.output.height} px
            {design.output.dpi ? ` at ${design.output.dpi} DPI` : ''}
            {design.output.layeredPieces ? ` · ${design.output.pieceCount} pieces` : ''}
          </p>
        </div>
      </section>

      <div className="no-print">
        {approved ? (
          <Alert tone="success" title="Approved for printing">
            The sender has checked these files and approved them for production.
          </Alert>
        ) : (
          <Alert tone="warning" title="Not approved yet: check before printing">
            These files have not been signed off. Confirm the details with the sender before cutting
            or printing.
          </Alert>
        )}
      </div>

      <div className="shared-layout">
        <section className="card shared-preview-card">
          <header className="preview-head">
            <strong>Cutout sheet</strong>
            <button className="btn btn-ghost btn-sm no-print" onClick={() => setZoomed((z) => !z)}>
              <Icon name="zoom" />
              {zoomed ? 'Fit to view' : 'Actual size'}
            </button>
          </header>
          <div className="print-only print-header">
            <strong>{design.title}</strong>
            <span>
              {design.garmentType}
              {design.orderReference ? ` · Order ${design.orderReference}` : ''} · v
              {design.output.version}
            </span>
          </div>
          <div className={`preview-stage ${zoomed ? 'zoomed' : ''}`}>
            <img src={file('preview', true)} alt={`Cutout sheet for ${design.title}`} />
          </div>
        </section>

        <aside className="shared-side no-print">
          <section className="card">
            <header className="card-header">
              <div>
                <h2>Download & print</h2>
              </div>
            </header>
            <div className="card-body shared-actions">
              <a className="btn btn-primary btn-block" href={file('preview')}>
                <Icon name="image" />
                Download full-size PNG
              </a>
              {design.share.allowPsd && (
                <a className="btn btn-secondary btn-block" href={file('psd')}>
                  <Icon name="layers" />
                  Download Photoshop file (PSD)
                </a>
              )}
              <a className="btn btn-secondary btn-block" href={file('jpg')}>
                <Icon name="image" />
                Download full-size JPG
              </a>
              <a
                className="btn btn-ghost btn-block"
                href={file('pdf', true)}
                target="_blank"
                rel="noreferrer"
              >
                <Icon name="printer" />
                Open A4 overview (PDF)
              </a>
              <a className="btn btn-ghost btn-block" href={file('pdf')}>
                <Icon name="download" />
                Download PDF
              </a>
            </div>
          </section>

          <section className="card">
            <header className="card-header">
              <div>
                <h2>How to print</h2>
              </div>
            </header>
            <ol className="next-list card-body">
              <li>
                <strong>Print from the PNG{design.share.allowPsd ? ' or PSD' : ''}.</strong>
                <span>
                  {design.output.dpi
                    ? `The sheet is ${((design.output.width / design.output.dpi) * 2.54).toFixed(1)} × ${((design.output.height / design.output.dpi) * 2.54).toFixed(1)} cm at ${design.output.dpi} DPI.`
                    : 'These hold the full-resolution sheet.'}{' '}
                  The PDF is a reduced A4 overview, not for cutting.
                </span>
              </li>
              <li>
                <strong>Print at 100% / actual size.</strong>
                <span>Turn off “fit to page” so the pieces keep their size.</span>
              </li>
              {design.share.allowPsd && (
                <li>
                  <strong>Need to edit?</strong>
                  <span>Open the PSD. Each piece is on its own named layer.</span>
                </li>
              )}
              <li>
                <strong>Check sizes before cutting.</strong>
                <span>Measure one piece against the order details below.</span>
              </li>
            </ol>
          </section>
        </aside>
      </div>

      <div className="shared-layout shared-details">
        <section className="card">
          <header className="card-header">
            <div>
              <h2>Order details</h2>
            </div>
          </header>
          <div className="card-body">
            <p className="brief">{design.prompt}</p>
            {design.review?.note && (
              <Alert tone="info" title="Note from the reviewer">
                {design.review.note}
              </Alert>
            )}
          </div>
        </section>
        {pieces.length > 0 && (
          <section className="card">
            <header className="card-header">
              <div>
                <h2>Pieces ({pieces.length})</h2>
                {toCheck > 0 && <p>{toCheck} marked “check” have not been confirmed by name.</p>}
              </div>
            </header>
            <ol className="piece-list card-body">
              {pieces.map((piece, i) => (
                <li key={`${piece.label}-${i}`}>
                  <span className="piece-num">{String(i + 1).padStart(2, '0')}</span>
                  <span>{piece.label}</span>
                  {piece.reviewRequired && <span className="tag tone-warning">check</span>}
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>

      <footer className="shared-foot">
        AI-assisted cutouts. Always verify sizes, seam allowance and grading before cutting fabric.
      </footer>
    </main>
  );
}
