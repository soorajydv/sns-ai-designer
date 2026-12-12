import type { FormEvent } from 'react';
import { useCallback, useEffect, useState } from 'react';
import { api, saveFile } from '../../api';
import type { ActivityPage, DesignComponent, FileType, GarmentDesign, Session } from '../../types';
import { COMPONENT_KINDS } from '../../types';
import {
  AuthedImage,
  CopyField,
  EmptyState,
  ErrorBanner,
  JobProgress,
  Modal,
  Pagination,
  StatusBadge,
} from '../components';
import {
  actionLabel,
  actionTone,
  errorText,
  formatBytes,
  formatDate,
  isActive,
  shareUrl,
  timeAgo,
  useInterval,
} from '../lib';

const kindLabel: Record<string, string> = {
  front: 'Front body',
  back: 'Back body',
  'left-sleeve': 'Left sleeve',
  'right-sleeve': 'Right sleeve',
  sleeve: 'Sleeve',
  collar: 'Collar',
  cuff: 'Cuff',
  'side-panel': 'Side panel',
  overview: 'Overview',
  notes: 'Notes',
  other: 'Other',
};

export function DesignDetailPage({ id, session }: { id: string; session: Session }) {
  const reviewer = session.role !== 'customer';
  const [design, setDesign] = useState<GarmentDesign | null>(null);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState('');
  const [tab, setTab] = useState<'sheet' | 'original'>('sheet');
  const [modal, setModal] = useState<'share' | 'regenerate' | 'revision' | 'edit' | null>(null);

  const load = useCallback(async () => {
    try {
      setDesign(await api.get(id));
    } catch (e) {
      const message = errorText(e, 'Could not load this design.');
      if (/not found/i.test(message)) setNotFound(true);
      else setError(message);
    }
  }, [id]);
  useEffect(() => {
    setDesign(null);
    setNotFound(false);
    void load();
  }, [load]);
  useInterval(() => void load(), 2000, Boolean(design && isActive(design.status)));

  async function run(label: string, action: () => Promise<GarmentDesign | void>) {
    setBusy(label);
    setError('');
    try {
      const result = await action();
      if (result) setDesign(result);
    } catch (e) {
      setError(errorText(e, 'Something went wrong.'));
    } finally {
      setBusy('');
    }
  }

  const download = (type: FileType, version?: number) =>
    run(`download-${type}-${version ?? ''}`, async () => {
      saveFile(await api.file(id, type, { version }));
    });

  async function openPdf() {
    const tab = window.open('', '_blank');
    try {
      const { blob } = await api.file(id, 'pdf', { inline: true });
      const url = URL.createObjectURL(blob);
      if (tab) tab.location.href = url;
      else window.location.href = url;
    } catch (e) {
      tab?.close();
      setError(errorText(e, 'Could not open the print PDF.'));
    }
  }

  if (notFound) {
    return (
      <EmptyState
        title="Design not found"
        action={
          <a className="primary as-link" href="#/designs">
            Back to designs
          </a>
        }
      >
        It may belong to another customer or the link is wrong.
      </EmptyState>
    );
  }
  if (!design) {
    return (
      <>
        <ErrorBanner message={error} />
        <div className="page-loading">Loading design…</div>
      </>
    );
  }

  const active = isActive(design.status);
  const canEditPieces = reviewer && design.output && !active;
  const original = design.assets[design.assets.length - 1];

  return (
    <section className="detail">
      <a className="back-link" href="#/designs">
        ‹ All designs
      </a>
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            {design.garmentType.toUpperCase()}
            {design.orderReference ? ` · ${design.orderReference}` : ''}
          </div>
          <h1>
            {design.title} <StatusBadge status={design.status} />
          </h1>
          <p className="muted">
            Created {formatDate(design.createdAt)} · updated {timeAgo(design.updatedAt)}
            {design.output ? ` · version ${design.output.version}` : ''}
          </p>
        </div>
        <div className="heading-actions">
          {design.output && (
            <>
              <button
                className="primary"
                disabled={Boolean(busy)}
                onClick={() => void download('psd')}
              >
                Download PSD <span>↓</span>
              </button>
              <button className="secondary" onClick={() => void openPdf()}>
                Print PDF
              </button>
              <button className="secondary" onClick={() => setModal('share')}>
                Share with printer
              </button>
            </>
          )}
        </div>
      </div>

      <ErrorBanner message={error} onClose={() => setError('')} />

      {active && (
        <div className="panel status-panel">
          <JobProgress design={design} />
          <div className="inline-actions">
            {design.status === 'paused' ? (
              <button
                className="primary"
                disabled={Boolean(busy)}
                onClick={() => void run('resume', () => api.controlJob(id, 'resume'))}
              >
                Resume
              </button>
            ) : (
              <button
                className="secondary"
                disabled={Boolean(busy)}
                onClick={() => void run('pause', () => api.controlJob(id, 'pause'))}
              >
                Pause
              </button>
            )}
            <button
              className="secondary"
              disabled={Boolean(busy)}
              onClick={() => void run('stop', () => api.controlJob(id, 'stop'))}
            >
              Stop
            </button>
          </div>
        </div>
      )}
      {design.status === 'failed' && (
        <div className="panel status-panel failed">
          <div>
            <strong>Generation failed</strong>
            <p>{design.failureMessage ?? 'Processing failed.'}</p>
          </div>
          <button
            className="primary"
            disabled={Boolean(busy)}
            onClick={() =>
              void run('retry', () => (design.output ? api.regenerate(id) : api.queue(id)))
            }
          >
            Retry generation <span>↻</span>
          </button>
        </div>
      )}
      {design.status === 'cancelled' && (
        <div className="panel status-panel">
          <div>
            <strong>Generation stopped</strong>
            <p>You can retry generation when you’re ready.</p>
          </div>
          <button
            className="primary"
            disabled={Boolean(busy)}
            onClick={() =>
              void run('retry', () => (design.output ? api.regenerate(id) : api.queue(id)))
            }
          >
            Retry generation <span>↻</span>
          </button>
        </div>
      )}
      {design.status === 'draft' && (
        <div className="panel status-panel">
          <div>
            <strong>Draft</strong>
            <p>
              {design.assets.length
                ? 'The mockup is uploaded. Start generation when the brief is ready.'
                : 'Upload a mockup to generate cutouts.'}
            </p>
          </div>
          {design.assets.length > 0 && (
            <button
              className="primary"
              disabled={Boolean(busy)}
              onClick={() => void run('queue', () => api.queue(id))}
            >
              Generate cutouts <span>↗</span>
            </button>
          )}
        </div>
      )}
      {design.review && !active && (
        <div className={`panel status-panel review-${design.review.decision}`}>
          <div>
            <strong>
              {design.review.decision === 'approved'
                ? 'Approved for printing'
                : 'Revision requested'}
            </strong>
            <p>
              {design.review.note || 'No note.'} — {design.review.by},{' '}
              {formatDate(design.review.at)}
            </p>
          </div>
        </div>
      )}
      {design.output && !design.output.layeredPieces && !active && (
        <div className="note">
          <span>ⓘ</span>
          <span>
            Pieces could not be separated automatically on this version, so the PSD holds the full
            sheet as one layer. Regenerating usually fixes this.
          </span>
        </div>
      )}

      <div className="detail-grid">
        <section className="panel preview-panel">
          <div className="tabs" role="tablist">
            <button
              role="tab"
              aria-selected={tab === 'sheet'}
              className={tab === 'sheet' ? 'active' : ''}
              onClick={() => setTab('sheet')}
            >
              Cutout sheet
            </button>
            <button
              role="tab"
              aria-selected={tab === 'original'}
              className={tab === 'original' ? 'active' : ''}
              onClick={() => setTab('original')}
            >
              Original mockup
            </button>
          </div>
          <div className="preview-frame">
            {tab === 'sheet' ? (
              design.output ? (
                <AuthedImage
                  designId={id}
                  type="preview"
                  version={design.output.version}
                  alt={`Cutout sheet for ${design.title}`}
                />
              ) : (
                <div className="preview-placeholder">
                  {active
                    ? 'The cutout sheet appears here when generation finishes.'
                    : 'Not generated yet.'}
                </div>
              )
            ) : original ? (
              <AuthedImage
                designId={id}
                type="original"
                alt={`Original mockup for ${design.title}`}
              />
            ) : (
              <div className="preview-placeholder">No mockup uploaded.</div>
            )}
          </div>
          <div className="preview-meta">
            {tab === 'sheet' && design.output ? (
              <>
                <span>
                  {design.output.width} × {design.output.height} px
                  {design.output.dpi ? ` · ${design.output.dpi} DPI` : ''}
                </span>
                <span>
                  <button className="text-button" onClick={() => void download('preview')}>
                    PNG ↓
                  </button>
                  <button className="text-button" onClick={() => void download('pdf')}>
                    PDF ↓
                  </button>
                </span>
              </>
            ) : original ? (
              <>
                <span>
                  {original.originalName} · {formatBytes(original.size)}
                  {original.width ? ` · ${original.width} × ${original.height} px` : ''}
                </span>
                <button className="text-button" onClick={() => void download('original')}>
                  Original ↓
                </button>
              </>
            ) : null}
          </div>
        </section>

        <aside className="side-column">
          <section className="panel">
            <div className="panel-title">
              <h2>Actions</h2>
            </div>
            <div className="action-list">
              {design.output && !active && (
                <button className="secondary" onClick={() => setModal('regenerate')}>
                  Regenerate new version
                </button>
              )}
              {reviewer && design.output && !active && design.status !== 'approved' && (
                <button
                  className="approve"
                  disabled={Boolean(busy)}
                  onClick={() => void run('approve', () => api.review(id, 'approved'))}
                >
                  Approve for printing ✓
                </button>
              )}
              {reviewer && design.output && !active && design.status !== 'revision-requested' && (
                <button className="secondary" onClick={() => setModal('revision')}>
                  Request revision
                </button>
              )}
              {!active && (
                <button className="secondary" onClick={() => setModal('edit')}>
                  Edit details
                </button>
              )}
            </div>
          </section>
          <section className="panel">
            <div className="panel-title">
              <h2>Brief</h2>
            </div>
            <p className="brief">{design.prompt}</p>
          </section>
        </aside>
      </div>

      {design.output && (
        <PiecesPanel
          design={design}
          editable={Boolean(canEditPieces)}
          onSaved={setDesign}
          onError={setError}
        />
      )}

      {design.versions && design.versions.length > 0 && (
        <section className="panel table-panel">
          <div className="panel-title">
            <h2>Versions</h2>
            <span className="muted">Earlier versions are kept and stay downloadable.</span>
          </div>
          <table className="data-table compact">
            <thead>
              <tr>
                <th>Version</th>
                <th>Source</th>
                <th>Pieces</th>
                <th>Generated</th>
                <th>Files</th>
              </tr>
            </thead>
            <tbody>
              {[...design.versions].reverse().map((v) => (
                <tr key={v.version}>
                  <td>
                    v{v.version}
                    {v.version === design.output?.version && <span className="tag">current</span>}
                  </td>
                  <td>
                    {v.reason === 'rebuilt'
                      ? 'Rebuilt with reviewed piece names'
                      : v.reason === 'regenerated'
                        ? 'Regenerated by AI'
                        : 'First generation'}
                  </td>
                  <td>{v.layeredPieces ? v.pieceCount : 'Single layer'}</td>
                  <td>{formatDate(v.generatedAt)}</td>
                  <td className="row-actions">
                    <button className="text-button" onClick={() => void download('psd', v.version)}>
                      PSD
                    </button>
                    <button className="text-button" onClick={() => void download('pdf', v.version)}>
                      PDF
                    </button>
                    <button
                      className="text-button"
                      onClick={() => void download('preview', v.version)}
                    >
                      PNG
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {design.output && (
        <SharesPanel
          design={design}
          onChange={setDesign}
          onError={setError}
          onCreate={() => setModal('share')}
        />
      )}

      <ActivityTimeline designId={id} refreshKey={design.updatedAt} />

      {modal === 'share' && (
        <ShareModal design={design} onClose={() => setModal(null)} onCreated={setDesign} />
      )}
      {modal === 'regenerate' && (
        <RegenerateModal
          design={design}
          onClose={() => setModal(null)}
          onDone={(updated) => {
            setDesign(updated);
            setModal(null);
          }}
        />
      )}
      {modal === 'revision' && (
        <RevisionModal
          onClose={() => setModal(null)}
          onSubmit={async (note) => {
            await run('revision', () => api.review(id, 'revision-requested', note));
            setModal(null);
          }}
        />
      )}
      {modal === 'edit' && (
        <EditDetailsModal
          design={design}
          onClose={() => setModal(null)}
          onSaved={(updated) => {
            setDesign(updated);
            setModal(null);
          }}
        />
      )}
    </section>
  );
}

function PiecesPanel({
  design,
  editable,
  onSaved,
  onError,
}: {
  design: GarmentDesign;
  editable: boolean;
  onSaved: (design: GarmentDesign) => void;
  onError: (message: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DesignComponent[]>(design.components ?? []);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!editing) setDraft(design.components ?? []);
  }, [design.components, editing]);
  const pieces = design.components ?? [];
  const flagged = pieces.filter((p) => p.reviewRequired).length;

  const update = (index: number, patch: Partial<DesignComponent>) =>
    setDraft((current) => current.map((p, i) => (i === index ? { ...p, ...patch } : p)));

  async function save() {
    setSaving(true);
    try {
      const updated = await api.updateComponents(
        design._id,
        draft.map((p) => ({
          id: p._id,
          label: p.label,
          kind: p.kind,
          reviewRequired: p.reviewRequired,
        })),
      );
      onSaved(updated);
      setEditing(false);
    } catch (e) {
      onError(errorText(e, 'Could not save the pieces.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel table-panel">
      <div className="panel-title">
        <h2>
          Cutout pieces <span className="muted">({pieces.length})</span>
        </h2>
        <span className="muted">
          {pieces.length
            ? flagged
              ? `${flagged} need review · orange layers in the PSD`
              : 'All pieces confirmed'
            : 'No separate pieces on this version'}
        </span>
        {editable && pieces.length > 0 && !editing && (
          <button className="secondary" onClick={() => setEditing(true)}>
            Review pieces
          </button>
        )}
      </div>
      {pieces.length > 0 && (
        <table className="data-table compact">
          <thead>
            <tr>
              <th>#</th>
              <th>Layer name</th>
              <th>Type</th>
              <th>Size on sheet</th>
              <th>Named by</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {(editing ? draft : pieces).map((piece, index) => (
              <tr key={piece._id}>
                <td>{String(index + 1).padStart(2, '0')}</td>
                <td>
                  {editing ? (
                    <input
                      value={piece.label}
                      maxLength={80}
                      onChange={(e) => update(index, { label: e.target.value })}
                    />
                  ) : (
                    piece.label
                  )}
                </td>
                <td>
                  {editing ? (
                    <select
                      value={piece.kind}
                      onChange={(e) =>
                        update(index, { kind: e.target.value as DesignComponent['kind'] })
                      }
                    >
                      {COMPONENT_KINDS.map((kind) => (
                        <option key={kind} value={kind}>
                          {kindLabel[kind]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    (kindLabel[piece.kind] ?? piece.kind)
                  )}
                </td>
                <td>{piece.areaRatio ? `${(piece.areaRatio * 100).toFixed(1)}%` : '—'}</td>
                <td>
                  {piece.labelSource === 'reviewer'
                    ? 'Reviewer'
                    : piece.labelSource === 'ai'
                      ? `AI${piece.confidence !== undefined ? ` · ${Math.round(piece.confidence * 100)}%` : ''}`
                      : 'Auto'}
                </td>
                <td>
                  {editing ? (
                    <label className="checkbox inline">
                      <input
                        type="checkbox"
                        checked={!piece.reviewRequired}
                        onChange={(e) => update(index, { reviewRequired: !e.target.checked })}
                      />
                      Confirmed
                    </label>
                  ) : piece.reviewRequired ? (
                    <span className="tag warn">Needs review</span>
                  ) : (
                    <span className="tag good">Confirmed</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && (
        <div className="panel-footer">
          <span className="muted">
            Saving rebuilds the PSD and PDF as a new version. No AI call.
          </span>
          <button className="secondary" disabled={saving} onClick={() => setEditing(false)}>
            Cancel
          </button>
          <button
            className="secondary"
            disabled={saving}
            onClick={() => setDraft((d) => d.map((p) => ({ ...p, reviewRequired: false })))}
          >
            Confirm all
          </button>
          <button className="primary" disabled={saving} onClick={() => void save()}>
            {saving ? 'Rebuilding…' : 'Save and rebuild PSD'}
          </button>
        </div>
      )}
    </section>
  );
}

function SharesPanel({
  design,
  onChange,
  onError,
  onCreate,
}: {
  design: GarmentDesign;
  onChange: (design: GarmentDesign) => void;
  onError: (message: string) => void;
  onCreate: () => void;
}) {
  const shares = [...(design.shares ?? [])].reverse();
  const now = Date.now();
  async function revoke(shareId: string) {
    if (!window.confirm('Revoke this link? Anyone using it will lose access immediately.')) return;
    try {
      onChange(await api.revokeShare(design._id, shareId));
    } catch (e) {
      onError(errorText(e, 'Could not revoke the link.'));
    }
  }
  return (
    <section className="panel table-panel">
      <div className="panel-title">
        <h2>Share links</h2>
        <span className="muted">Printers open these without an account.</span>
        <button className="secondary" onClick={onCreate}>
          New link
        </button>
      </div>
      {shares.length ? (
        <table className="data-table compact">
          <thead>
            <tr>
              <th>Label</th>
              <th>Created</th>
              <th>Expires</th>
              <th>PSD</th>
              <th>Opens</th>
              <th>Last opened</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {shares.map((share) => {
              const state = share.revokedAt
                ? 'Revoked'
                : new Date(share.expiresAt).getTime() < now
                  ? 'Expired'
                  : 'Active';
              return (
                <tr key={share._id}>
                  <td>{share.label || 'Untitled link'}</td>
                  <td>{formatDate(share.createdAt)}</td>
                  <td>{formatDate(share.expiresAt)}</td>
                  <td>{share.allowPsd ? 'Yes' : 'No'}</td>
                  <td>{share.accessCount}</td>
                  <td>{share.lastAccessedAt ? timeAgo(share.lastAccessedAt) : '—'}</td>
                  <td>
                    <span className={`tag ${state === 'Active' ? 'good' : ''}`}>{state}</span>
                  </td>
                  <td className="row-actions">
                    {state === 'Active' && (
                      <button className="text-button danger" onClick={() => void revoke(share._id)}>
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="muted pad">
          No share links yet. Create one to send the files to your printer.
        </p>
      )}
    </section>
  );
}

function ShareModal({
  design,
  onClose,
  onCreated,
}: {
  design: GarmentDesign;
  onClose: () => void;
  onCreated: (design: GarmentDesign) => void;
}) {
  const [label, setLabel] = useState('');
  const [days, setDays] = useState(14);
  const [allowPsd, setAllowPsd] = useState(true);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api.createShare(design._id, {
        label: label.trim() || undefined,
        expiresInDays: days,
        allowPsd,
      });
      setLink(shareUrl(result.token));
      onCreated(result.design);
    } catch (e) {
      setError(errorText(e, 'Could not create the link.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Share with printer" onClose={onClose}>
      {link ? (
        <div className="modal-body">
          <p>
            Send this link to your printer. They can view the cutout sheet, print it, and download
            the files without an account. Copy it now: for security it is shown only once.
          </p>
          <CopyField value={link} />
          <div className="modal-actions">
            <a className="secondary as-link" href={link} target="_blank" rel="noreferrer">
              Open printer view ↗
            </a>
            <a
              className="secondary as-link"
              href={`mailto:?subject=${encodeURIComponent(`Print files: ${design.title}`)}&body=${encodeURIComponent(`Print files for ${design.title}:\n${link}`)}`}
            >
              Email link
            </a>
            <a
              className="secondary as-link"
              href={`https://wa.me/?text=${encodeURIComponent(`Print files for ${design.title}: ${link}`)}`}
              target="_blank"
              rel="noreferrer"
            >
              WhatsApp
            </a>
            <button className="primary" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <form className="modal-body" onSubmit={submit}>
          <label>
            Label <span className="optional">Optional, e.g. the printer's name</span>
            <input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <label>
            Link expires after
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[1, 3, 7, 14, 30, 90].map((d) => (
                <option key={d} value={d}>
                  {d} day{d === 1 ? '' : 's'}
                </option>
              ))}
            </select>
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={allowPsd}
              onChange={(e) => setAllowPsd(e.target.checked)}
            />
            Include the editable Photoshop file (PDF and PNG are always included)
          </label>
          <ErrorBanner message={error} />
          <div className="modal-actions">
            <button type="button" className="secondary" onClick={onClose}>
              Cancel
            </button>
            <button className="primary" disabled={busy}>
              {busy ? 'Creating…' : 'Create link'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function RegenerateModal({
  design,
  onClose,
  onDone,
}: {
  design: GarmentDesign;
  onClose: () => void;
  onDone: (design: GarmentDesign) => void;
}) {
  const [prompt, setPrompt] = useState(design.prompt ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (file) await api.upload(design._id, file);
      onDone(
        await api.regenerate(
          design._id,
          prompt.trim() !== design.prompt ? prompt.trim() : undefined,
        ),
      );
    } catch (e) {
      setError(errorText(e, 'Could not start regeneration.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Regenerate a new version" onClose={onClose} wide>
      <form className="modal-body" onSubmit={submit}>
        <p className="muted">
          This runs the AI again and creates version {(design.versions?.length ?? 0) + 1}. Current
          files stay available.
        </p>
        {design.review?.decision === 'revision-requested' && design.review.note && (
          <div className="note">
            <span>ⓘ</span>
            <span>Reviewer note: {design.review.note}</span>
          </div>
        )}
        <label>
          Brief
          <textarea
            rows={8}
            maxLength={4000}
            required
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>
        <label>
          New mockup <span className="optional">Optional, replaces the reference for this run</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        <ErrorBanner message={error} />
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy ? 'Starting…' : 'Regenerate'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RevisionModal({
  onClose,
  onSubmit,
}: {
  onClose: () => void;
  onSubmit: (note: string) => Promise<void>;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Request a revision" onClose={onClose}>
      <form
        className="modal-body"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void onSubmit(note.trim()).finally(() => setBusy(false));
        }}
      >
        <label>
          What needs to change?
          <textarea
            rows={5}
            maxLength={2000}
            required
            value={note}
            placeholder="e.g. Sleeve stripes are missing; number should be 11 not 17."
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            Request revision
          </button>
        </div>
      </form>
    </Modal>
  );
}

function EditDetailsModal({
  design,
  onClose,
  onSaved,
}: {
  design: GarmentDesign;
  onClose: () => void;
  onSaved: (design: GarmentDesign) => void;
}) {
  const [title, setTitle] = useState(design.title);
  const [orderReference, setOrderReference] = useState(design.orderReference ?? '');
  const [garmentType, setGarmentType] = useState(design.garmentType);
  const [prompt, setPrompt] = useState(design.prompt ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      onSaved(
        await api.update(design._id, {
          title: title.trim(),
          orderReference: orderReference.trim(),
          garmentType: garmentType.trim(),
          prompt: prompt.trim(),
        }),
      );
    } catch (e) {
      setError(errorText(e, 'Could not save the details.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Edit details" onClose={onClose} wide>
      <form className="modal-body" onSubmit={submit}>
        <label>
          Design name
          <input
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <div className="two-col">
          <label>
            Garment type
            <input
              required
              maxLength={60}
              value={garmentType}
              onChange={(e) => setGarmentType(e.target.value)}
            />
          </label>
          <label>
            Order reference
            <input
              maxLength={100}
              value={orderReference}
              onChange={(e) => setOrderReference(e.target.value)}
            />
          </label>
        </div>
        <label>
          Brief
          <textarea
            rows={7}
            required
            maxLength={4000}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <span className="file-hint">
            Changing the brief does not change existing files. Regenerate to apply it.
          </span>
        </label>
        <ErrorBanner message={error} />
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ActivityTimeline({ designId, refreshKey }: { designId: string; refreshKey: string }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ActivityPage | null>(null);
  useEffect(() => {
    let cancelled = false;
    api
      .designActivities(designId, { page, pageSize: 10 })
      .then((result) => !cancelled && setData(result))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [designId, page, refreshKey]);
  return (
    <section className="panel table-panel">
      <div className="panel-title">
        <h2>Activity</h2>
        <a className="text-button" href={`#/activity?designId=${designId}`}>
          Open in activity explorer ↗
        </a>
      </div>
      {data?.items.length ? (
        <ol className="timeline">
          {data.items.map((a) => (
            <li key={a._id} className={`tone-${actionTone(a.action)}`}>
              <span className="timeline-dot" />
              <div>
                <strong>{actionLabel[a.action] ?? a.action}</strong>
                <p>{a.message}</p>
                <small>
                  {a.actorType === 'user'
                    ? `${a.actorId}${a.actorRole ? ` (${a.actorRole})` : ''}`
                    : a.actorType === 'system'
                      ? 'System'
                      : 'Share link'}{' '}
                  ·{' '}
                  <span title={new Date(a.createdAt).toLocaleString()}>{timeAgo(a.createdAt)}</span>
                </small>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted pad">No activity yet.</p>
      )}
      {data && data.totalPages > 1 && (
        <Pagination
          page={data.page}
          totalPages={data.totalPages}
          total={data.total}
          pageSize={data.pageSize}
          noun="events"
          onPage={setPage}
        />
      )}
    </section>
  );
}
