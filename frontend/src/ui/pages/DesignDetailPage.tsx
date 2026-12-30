import type { FormEvent, ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, saveFile } from '../../api';
import type { ActivityPage, DesignComponent, FileType, GarmentDesign, Session } from '../../types';
import { COMPONENT_KINDS } from '../../types';
import {
  Alert,
  AuthedImage,
  Card,
  CopyField,
  EmptyState,
  ErrorBanner,
  Field,
  JobProgress,
  Modal,
  Pagination,
  StatusBadge,
  Tag,
} from '../components';
import { MarksSection } from '../MarksSection';
import { PlayersSection } from '../PlayersSection';
import type { IconName } from '../icons';
import { Icon } from '../icons';
import type { Tone } from '../lib';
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

type Section = 'pieces' | 'marks' | 'players' | 'versions' | 'shares' | 'activity';
type ModalName = 'share' | 'regenerate' | 'revision' | 'edit' | null;

function isShareLive(share: { revokedAt?: string; expiresAt: string }) {
  return !share.revokedAt && new Date(share.expiresAt).getTime() > Date.now();
}

export function DesignDetailPage({ id, session }: { id: string; session: Session }) {
  const reviewer = session.role !== 'customer';
  const [design, setDesign] = useState<GarmentDesign | null>(null);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState('');
  const [modal, setModal] = useState<ModalName>(null);
  const [section, setSection] = useState<Section>('pieces');
  const [editingPieces, setEditingPieces] = useState(false);
  const sectionsRef = useRef<HTMLDivElement>(null);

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
  const makingPlayers = ['queued', 'running'].includes(design?.playerRun?.status ?? '');
  useInterval(
    () => void load(),
    2000,
    Boolean(design && (isActive(design.status) || makingPlayers)),
  );

  async function run(label: string, action: () => Promise<GarmentDesign | void>) {
    setBusy(label);
    setError('');
    try {
      const result = await action();
      if (result) setDesign(result);
    } catch (e) {
      setError(errorText(e, 'Something went wrong. Please try again.'));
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

  function reviewPieces() {
    setSection('pieces');
    setEditingPieces(true);
    sectionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  if (notFound) {
    return (
      <EmptyState
        icon="search"
        title="Design not found"
        action={
          <a className="btn btn-primary" href="#/designs">
            Back to designs
          </a>
        }
      >
        It may have been removed, belong to another customer, or the link may be incomplete.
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
  const hasFiles = Boolean(design.output);
  const original = design.assets[design.assets.length - 1];
  const liveShares = (design.shares ?? []).filter(isShareLive).length;

  return (
    <>
      <a className="back-link" href="#/designs">
        <Icon name="left" />
        Designs
      </a>

      <header className="page-header detail-header">
        <div className="page-header-text">
          <h1 className="title-with-badge">
            {design.title} <StatusBadge status={design.status} />
          </h1>
          <p>
            {[
              design.garmentType,
              design.orderReference && `Order ${design.orderReference}`,
              design.output && `Version ${design.output.version}`,
              `Updated ${timeAgo(design.updatedAt)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {/* The next-step panel offers sharing itself at these stages. */}
        {hasFiles && !active && design.status !== 'approved' && reviewer && (
          <div className="page-header-actions">
            <button className="btn btn-secondary" onClick={() => setModal('share')}>
              <Icon name="share" />
              Share with printer
            </button>
          </div>
        )}
      </header>

      <WorkflowSteps design={design} liveShares={liveShares} />

      <ErrorBanner message={error} onClose={() => setError('')} />

      <div className="detail-grid">
        <NextStep
          design={design}
          reviewer={reviewer}
          busy={Boolean(busy)}
          run={run}
          onModal={setModal}
          onReviewPieces={reviewPieces}
          onDownload={download}
          onOpenPdf={openPdf}
        />

        <PreviewCard design={design} onDownload={download} />

        <div className="detail-side">
          <Card title="Print files" description="Everything your printer needs.">
            {hasFiles ? (
              <ul className="file-list">
                <FileRow
                  icon="layers"
                  name="Photoshop file (PSD)"
                  text={
                    design.output?.layeredPieces
                      ? `${design.output.pieceCount} pieces, each on its own named layer.`
                      : 'The full sheet on one layer.'
                  }
                >
                  <button className="btn btn-secondary btn-sm" onClick={() => void download('psd')}>
                    <Icon name="download" />
                    Download
                  </button>
                </FileRow>
                <FileRow
                  icon="printer"
                  name="A4 overview (PDF)"
                  text="For checking and approval. Reduced to A4, so do not cut from it."
                >
                  <button className="btn btn-secondary btn-sm" onClick={() => void openPdf()}>
                    Open
                  </button>
                  <button
                    className="icon-btn"
                    title="Download PDF"
                    aria-label="Download PDF"
                    onClick={() => void download('pdf')}
                  >
                    <Icon name="download" />
                  </button>
                </FileRow>
                <FileRow
                  icon="image"
                  name="Cutout sheet image"
                  text={
                    design.output?.dpi
                      ? `All pieces on one image, ${design.output.width} × ${design.output.height} px at ${design.output.dpi} DPI.`
                      : 'A flat image of all pieces.'
                  }
                >
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => void download('preview')}
                  >
                    PNG
                  </button>
                  <button className="btn btn-secondary btn-sm" onClick={() => void download('jpg')}>
                    JPG
                  </button>
                </FileRow>
              </ul>
            ) : (
              <p className="muted">
                {active
                  ? 'Files will appear here as soon as generation finishes.'
                  : 'No files yet. Generate the cutouts to create them.'}
              </p>
            )}
            {hasFiles && Boolean(design.output?.notes?.length) && (
              <ul className="tips">
                {design.output?.notes?.map((note) => (
                  <li key={note}>
                    <Icon name="info" size={14} />
                    {note}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card
            title="Order details"
            actions={
              !active && (
                <button className="btn btn-ghost btn-sm" onClick={() => setModal('edit')}>
                  <Icon name="edit" />
                  Edit
                </button>
              )
            }
          >
            <dl className="details">
              <dt>Created</dt>
              <dd>{formatDate(design.createdAt)}</dd>
              <dt>Garment</dt>
              <dd>{design.garmentType}</dd>
              <dt>Order number</dt>
              <dd>{design.orderReference || <span className="muted">Not set</span>}</dd>
              {original && (
                <>
                  <dt>Mockup</dt>
                  <dd>
                    <button className="link-btn" onClick={() => void download('original')}>
                      {original.originalName}
                    </button>
                    <small>
                      {formatBytes(original.size)}
                      {original.width ? ` · ${original.width}×${original.height} px` : ''}
                    </small>
                  </dd>
                </>
              )}
              {reviewer && (
                <>
                  <dt>Customer</dt>
                  <dd className="mono">{design.customerId}</dd>
                </>
              )}
            </dl>
            <div className="brief-block">
              <span className="brief-label">Production details</span>
              <p className="brief">{design.prompt || <span className="muted">None given.</span>}</p>
            </div>
          </Card>
        </div>
      </div>

      <div className="card section-tabs-card" ref={sectionsRef}>
        <div className="tabs tabs-underline" role="tablist">
          {(
            [
              ['pieces', 'Pieces', design.components?.length ?? 0],
              ['marks', 'Fix logos & text', null],
              ['players', 'Players', design.players?.length ?? 0],
              ['versions', 'Versions', design.versions?.length ?? 0],
              ['shares', 'Printer links', design.shares?.length ?? 0],
              ['activity', 'Activity', null],
            ] as Array<[Section, string, number | null]>
          ).map(([key, label, count]) => (
            <button
              key={key}
              role="tab"
              aria-selected={section === key}
              className={section === key ? 'active' : ''}
              onClick={() => setSection(key)}
            >
              {label}
              {count !== null && <span className="count">{count}</span>}
            </button>
          ))}
        </div>
        {section === 'pieces' && (
          <PiecesSection
            design={design}
            editable={reviewer && hasFiles && !active}
            editing={editingPieces}
            setEditing={setEditingPieces}
            onSaved={setDesign}
            onError={setError}
          />
        )}
        {section === 'marks' && (
          <MarksSection design={design} locked={active} onChange={setDesign} onError={setError} />
        )}
        {section === 'players' && (
          <PlayersSection design={design} locked={active} onChange={setDesign} onError={setError} />
        )}
        {section === 'versions' && <VersionsSection design={design} onDownload={download} />}
        {section === 'shares' && (
          <SharesSection
            design={design}
            onChange={setDesign}
            onError={setError}
            onCreate={() => setModal('share')}
          />
        )}
        {section === 'activity' && <ActivitySection designId={id} refreshKey={design.updatedAt} />}
      </div>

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
    </>
  );
}

// ---------- Workflow stepper ----------

function WorkflowSteps({ design, liveShares }: { design: GarmentDesign; liveShares: number }) {
  const steps = ['Upload mockup', 'Generate cutouts', 'Review & approve', 'Send to printer'];
  let current = 0;
  if (design.assets.length) current = 1;
  if (design.output && !isActive(design.status)) current = 2;
  if (design.status === 'approved') current = 3;
  const complete = design.status === 'approved' && liveShares > 0;
  const failed = current === 1 && (design.status === 'failed' || design.status === 'cancelled');

  return (
    <ol className="workflow" aria-label="Progress">
      {steps.map((label, index) => {
        const state =
          complete || index < current
            ? 'done'
            : index === current
              ? failed
                ? 'error'
                : 'current'
              : 'todo';
        return (
          <li key={label} className={`workflow-step ${state}`}>
            <span className="workflow-dot">
              {state === 'done' ? (
                <Icon name="check" size={13} />
              ) : state === 'error' ? (
                '!'
              ) : (
                index + 1
              )}
            </span>
            <span className="workflow-label">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

// ---------- "What to do now" card ----------

function NextStep({
  design,
  reviewer,
  busy,
  run,
  onModal,
  onReviewPieces,
  onDownload,
  onOpenPdf,
}: {
  design: GarmentDesign;
  reviewer: boolean;
  busy: boolean;
  run: (label: string, action: () => Promise<GarmentDesign | void>) => Promise<void>;
  onModal: (modal: ModalName) => void;
  onReviewPieces: () => void;
  onDownload: (type: FileType) => Promise<void>;
  onOpenPdf: () => Promise<void>;
}) {
  const id = design._id;
  const flagged = (design.components ?? []).filter((c) => c.reviewRequired).length;
  const retry = () => run('retry', () => (design.output ? api.regenerate(id) : api.queue(id)));

  let tone: Tone = 'info';
  let title = '';
  let text: ReactNode = null;
  let actions: ReactNode = null;
  let extra: ReactNode = null;

  switch (design.status) {
    case 'draft':
      if (!design.assets.length) {
        tone = 'warning';
        title = 'Upload the mockup to continue';
        text = 'This design has no image yet. Add the garment mockup, then generate the cutouts.';
        actions = (
          <label className="btn btn-primary file-btn">
            <Icon name="upload" />
            Upload mockup
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void run('upload', () => api.upload(id, file));
              }}
            />
          </label>
        );
      } else {
        title = 'Ready to generate';
        text =
          'The mockup is uploaded. Check the production details on this page, then start generating the cutout pieces.';
        actions = (
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void run('queue', () => api.queue(id))}
          >
            <Icon name="sparkle" />
            Generate cutouts
          </button>
        );
      }
      break;
    case 'queued':
    case 'processing':
    case 'paused':
      tone = 'progress';
      title = design.status === 'paused' ? 'Generation paused' : 'Generating your cutouts';
      text =
        design.status === 'paused'
          ? null
          : 'You can leave this page. Work continues in the background and this page updates on its own.';
      extra = <JobProgress design={design} />;
      actions = (
        <>
          {design.status === 'paused' ? (
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void run('resume', () => api.controlJob(id, 'resume'))}
            >
              <Icon name="play" />
              Resume
            </button>
          ) : (
            <button
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => void run('pause', () => api.controlJob(id, 'pause'))}
            >
              <Icon name="pause" />
              Pause
            </button>
          )}
          <button
            className="btn btn-ghost danger"
            disabled={busy}
            onClick={() => {
              if (window.confirm('Stop generating? You can start again later.'))
                void run('stop', () => api.controlJob(id, 'stop'));
            }}
          >
            <Icon name="stop" />
            Stop
          </button>
        </>
      );
      break;
    case 'failed':
      tone = 'danger';
      title = 'Generation failed';
      text = (
        <>
          {design.failureMessage ?? 'Something went wrong while generating the cutouts.'} Try again,
          or edit the production details first if the brief may be the cause.
        </>
      );
      actions = (
        <button className="btn btn-primary" disabled={busy} onClick={() => void retry()}>
          <Icon name="refresh" />
          Try again
        </button>
      );
      break;
    case 'cancelled':
      tone = 'neutral';
      title = 'Generation stopped';
      text = 'Nothing was lost. Start again whenever you are ready.';
      actions = (
        <button className="btn btn-primary" disabled={busy} onClick={() => void retry()}>
          <Icon name="refresh" />
          Start again
        </button>
      );
      break;
    case 'ready-for-review':
      if (reviewer) {
        title = 'Check the pieces, then approve';
        text = (
          <>
            Compare the cutout sheet with the original mockup.{' '}
            {flagged
              ? `${flagged} ${flagged === 1 ? 'piece needs' : 'pieces need'} a name check.`
              : 'All pieces are confirmed.'}{' '}
            If anything is wrong, request changes or regenerate.
          </>
        );
        actions = (
          <>
            <button
              className="btn btn-success"
              disabled={busy}
              onClick={() => void run('approve', () => api.review(id, 'approved'))}
            >
              <Icon name="check" />
              Approve for print
            </button>
            {flagged > 0 && (
              <button className="btn btn-secondary" onClick={onReviewPieces}>
                Check pieces
              </button>
            )}
            <button className="btn btn-ghost" onClick={() => onModal('revision')}>
              Request changes
            </button>
          </>
        );
      } else {
        title = 'Your files are ready and waiting for approval';
        text =
          'A reviewer will check the pieces before printing. You can already download the files or send them to your printer.';
        actions = (
          <>
            <button className="btn btn-primary" onClick={() => onModal('share')}>
              <Icon name="share" />
              Share with printer
            </button>
            <button className="btn btn-ghost" onClick={() => onModal('regenerate')}>
              <Icon name="refresh" />
              Regenerate
            </button>
          </>
        );
      }
      break;
    case 'revision-requested':
      tone = 'warning';
      title = 'Changes requested';
      text = (
        <>
          {design.review?.note ? (
            <q className="review-note">{design.review.note}</q>
          ) : (
            'A reviewer asked for changes.'
          )}
          {design.review && (
            <small className="review-by">
              {design.review.by} · {formatDate(design.review.at)}
            </small>
          )}
        </>
      );
      actions = (
        <>
          <button className="btn btn-primary" onClick={() => onModal('regenerate')}>
            <Icon name="refresh" />
            Regenerate with changes
          </button>
          {reviewer && (
            <button
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => void run('approve', () => api.review(id, 'approved'))}
            >
              Approve as is
            </button>
          )}
        </>
      );
      break;
    case 'approved':
      tone = 'success';
      title = 'Approved for print';
      text = (
        <>
          Send the files to your printer with a secure link, or download them yourself.
          {design.review?.note && <q className="review-note">{design.review.note}</q>}
        </>
      );
      actions = (
        <>
          <button className="btn btn-primary" onClick={() => onModal('share')}>
            <Icon name="share" />
            Share with printer
          </button>
          <button className="btn btn-secondary" onClick={() => void onOpenPdf()}>
            <Icon name="printer" />
            Open PDF
          </button>
          <button className="btn btn-ghost" onClick={() => void onDownload('psd')}>
            <Icon name="download" />
            PSD
          </button>
        </>
      );
      break;
  }

  return (
    <section className={`next-step tone-${tone}`} aria-live="polite">
      <div className="next-step-main">
        <h2>{title}</h2>
        {text && <div className="next-step-text">{text}</div>}
        {extra}
      </div>
      {actions && <div className="next-step-actions">{actions}</div>}
      {design.output && !design.output.layeredPieces && !isActive(design.status) && (
        <Alert tone="warning">
          The pieces could not be separated on this version, so the PSD has the whole sheet on one
          layer. Regenerating usually fixes this.
        </Alert>
      )}
      {design.output && !isActive(design.status) && design.status !== 'revision-requested' && (
        <button className="link-btn next-step-more" onClick={() => onModal('regenerate')}>
          Not right? Regenerate a new version
        </button>
      )}
    </section>
  );
}

// ---------- Preview ----------

function PreviewCard({
  design,
  onDownload,
}: {
  design: GarmentDesign;
  onDownload: (type: FileType) => Promise<void>;
}) {
  const [tab, setTab] = useState<'sheet' | 'original'>(design.output ? 'sheet' : 'original');
  const [zoom, setZoom] = useState(false);
  const hasOutput = Boolean(design.output);
  const original = design.assets[design.assets.length - 1];
  useEffect(() => {
    if (hasOutput) setTab('sheet');
  }, [hasOutput]);

  return (
    <section className="card preview-card">
      <header className="preview-head">
        <div className="segmented" role="tablist">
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
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => setZoom((z) => !z)}
          disabled={tab === 'sheet' ? !hasOutput : !original}
        >
          <Icon name="zoom" />
          {zoom ? 'Fit to view' : 'Actual size'}
        </button>
      </header>
      <div className={`preview-stage ${zoom ? 'zoomed' : ''}`}>
        {tab === 'sheet' ? (
          design.output ? (
            <AuthedImage
              designId={design._id}
              type="preview"
              version={design.output.version}
              alt={`Cutout sheet for ${design.title}`}
            />
          ) : (
            <div className="preview-placeholder">
              <Icon name="layers" size={28} />
              <span>
                {isActive(design.status)
                  ? 'The cutout sheet will appear here when generation finishes.'
                  : 'No cutout sheet yet.'}
              </span>
            </div>
          )
        ) : original ? (
          <AuthedImage
            designId={design._id}
            type="original"
            alt={`Original mockup for ${design.title}`}
          />
        ) : (
          <div className="preview-placeholder">
            <Icon name="image" size={28} />
            <span>No mockup uploaded.</span>
          </div>
        )}
      </div>
      <footer className="preview-foot">
        {tab === 'sheet' && design.output ? (
          <>
            <span>
              {design.output.width} × {design.output.height} px
              {design.output.dpi ? ` · ${design.output.dpi} DPI` : ''}
            </span>
            <button className="link-btn" onClick={() => void onDownload('preview')}>
              Download PNG
            </button>
          </>
        ) : tab === 'original' && original ? (
          <>
            <span>{original.originalName}</span>
            <button className="link-btn" onClick={() => void onDownload('original')}>
              Download original
            </button>
          </>
        ) : (
          <span />
        )}
      </footer>
    </section>
  );
}

function FileRow({
  icon,
  name,
  text,
  children,
}: {
  icon: IconName;
  name: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <li className="file-row">
      <span className="file-icon">
        <Icon name={icon} />
      </span>
      <span className="file-text">
        <strong>{name}</strong>
        <small>{text}</small>
      </span>
      <span className="file-actions">{children}</span>
    </li>
  );
}

// ---------- Pieces ----------

function PiecesSection({
  design,
  editable,
  editing,
  setEditing,
  onSaved,
  onError,
}: {
  design: GarmentDesign;
  editable: boolean;
  editing: boolean;
  setEditing: (editing: boolean) => void;
  onSaved: (design: GarmentDesign) => void;
  onError: (message: string) => void;
}) {
  const [draft, setDraft] = useState<DesignComponent[]>(design.components ?? []);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!editing) setDraft(design.components ?? []);
  }, [design.components, editing]);
  const pieces = design.components ?? [];
  const flagged = pieces.filter((p) => p.reviewRequired).length;
  const isEditing = editing && editable;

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

  if (!design.output) {
    return (
      <p className="section-empty">
        Pieces are listed here after the cutouts are generated. Each piece becomes one layer in the
        Photoshop file.
      </p>
    );
  }
  if (!pieces.length) {
    return (
      <p className="section-empty">
        This version has no separate pieces. The PSD contains the whole sheet on one layer.
      </p>
    );
  }

  return (
    <div>
      <div className="section-intro">
        <p>
          Each row is one layer in the Photoshop file.{' '}
          {flagged ? (
            <>
              <strong>
                {flagged} {flagged === 1 ? 'piece needs' : 'pieces need'} checking
              </strong>{' '}
              (orange layers in the PSD).
            </>
          ) : (
            'All pieces are confirmed (green layers in the PSD).'
          )}
        </p>
        {editable && !isEditing && (
          <button className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}>
            <Icon name="edit" />
            Edit pieces
          </button>
        )}
      </div>
      {isEditing && (
        <Alert tone="info">
          Rename each piece to match what it is, then tick “Confirmed”. Saving creates a new version
          of the PSD and PDF. It does not use AI.
        </Alert>
      )}
      <div className="table-wrap">
        <table className="table table-compact table-stack">
          <thead>
            <tr>
              <th>#</th>
              <th>Layer name</th>
              <th>Piece type</th>
              <th>Named by</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {(isEditing ? draft : pieces).map((piece, index) => (
              <tr key={piece._id}>
                <td className="muted stack-index">{String(index + 1).padStart(2, '0')}</td>
                <td data-label="Layer name" className="stack-title">
                  {isEditing ? (
                    <input
                      className="input-sm"
                      aria-label={`Name of piece ${index + 1}`}
                      value={piece.label}
                      maxLength={80}
                      onChange={(e) => update(index, { label: e.target.value })}
                    />
                  ) : (
                    <strong>{piece.label}</strong>
                  )}
                </td>
                <td data-label="Piece type">
                  {isEditing ? (
                    <select
                      className="input-sm"
                      aria-label={`Type of piece ${index + 1}`}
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
                <td data-label="Named by" className="muted">
                  {piece.labelSource === 'reviewer'
                    ? 'Reviewer'
                    : piece.labelSource === 'ai'
                      ? `AI${piece.confidence !== undefined ? ` (${Math.round(piece.confidence * 100)}% sure)` : ''}`
                      : 'Automatic'}
                </td>
                <td data-label="Status">
                  {isEditing ? (
                    <label className="checkbox checkbox-inline">
                      <input
                        type="checkbox"
                        checked={!piece.reviewRequired}
                        onChange={(e) => update(index, { reviewRequired: !e.target.checked })}
                      />
                      Confirmed
                    </label>
                  ) : piece.reviewRequired ? (
                    <Tag tone="warning">Needs review</Tag>
                  ) : (
                    <Tag tone="success">Confirmed</Tag>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {isEditing && (
        <div className="section-footer">
          <button
            className="btn btn-ghost"
            disabled={saving}
            onClick={() => setDraft((d) => d.map((p) => ({ ...p, reviewRequired: false })))}
          >
            Confirm all
          </button>
          <span className="spacer" />
          <button className="btn btn-secondary" disabled={saving} onClick={() => setEditing(false)}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save and rebuild files'}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- Versions ----------

function VersionsSection({
  design,
  onDownload,
}: {
  design: GarmentDesign;
  onDownload: (type: FileType, version?: number) => Promise<void>;
}) {
  const versions = [...(design.versions ?? [])].reverse();
  if (!versions.length)
    return <p className="section-empty">Each generation or rebuild is saved here as a version.</p>;
  return (
    <div>
      <p className="section-intro-text">
        Every version is kept, so you can always go back to earlier files.
      </p>
      <div className="table-wrap">
        <table className="table table-compact table-stack">
          <thead>
            <tr>
              <th>Version</th>
              <th>How it was made</th>
              <th>Pieces</th>
              <th>Date</th>
              <th className="col-actions">Download</th>
            </tr>
          </thead>
          <tbody>
            {versions.map((v) => (
              <tr key={v.version}>
                <td data-label="Version" className="stack-title">
                  <strong>v{v.version}</strong>{' '}
                  {v.version === design.output?.version && <Tag tone="info">Current</Tag>}
                </td>
                <td data-label="How it was made">
                  {v.reason === 'rebuilt'
                    ? 'Rebuilt after corrections'
                    : v.reason === 'regenerated'
                      ? 'Regenerated by AI'
                      : 'First generation'}
                </td>
                <td data-label="Pieces">{v.layeredPieces ? v.pieceCount : 'Single layer'}</td>
                <td data-label="Date">{formatDate(v.generatedAt)}</td>
                <td className="col-actions">
                  <div className="btn-group">
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => void onDownload('psd', v.version)}
                    >
                      PSD
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => void onDownload('pdf', v.version)}
                    >
                      PDF
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => void onDownload('preview', v.version)}
                    >
                      PNG
                    </button>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => void onDownload('jpg', v.version)}
                    >
                      JPG
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------- Printer links ----------

function SharesSection({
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
  async function revoke(shareId: string) {
    if (!window.confirm('Turn off this link? Anyone who has it will lose access straight away.'))
      return;
    try {
      onChange(await api.revokeShare(design._id, shareId));
    } catch (e) {
      onError(errorText(e, 'Could not turn off the link.'));
    }
  }
  return (
    <div>
      <div className="section-intro">
        <p>
          Printers open these links without an account. You can see how often each was opened and
          turn it off at any time.
        </p>
        {design.output && (
          <button className="btn btn-secondary btn-sm" onClick={onCreate}>
            <Icon name="plus" />
            New link
          </button>
        )}
      </div>
      {shares.length ? (
        <div className="table-wrap">
          <table className="table table-compact table-stack">
            <thead>
              <tr>
                <th>Sent to</th>
                <th>Status</th>
                <th>Expires</th>
                <th>Includes PSD</th>
                <th>Opened</th>
                <th className="col-actions">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shares.map((share) => {
                const state = share.revokedAt
                  ? 'Turned off'
                  : new Date(share.expiresAt).getTime() < Date.now()
                    ? 'Expired'
                    : 'Active';
                return (
                  <tr key={share._id}>
                    <td data-label="Sent to" className="stack-title">
                      <strong>{share.label || 'Unnamed link'}</strong>
                      <small className="cell-sub">Created {formatDate(share.createdAt)}</small>
                    </td>
                    <td data-label="Status">
                      <Tag tone={state === 'Active' ? 'success' : 'neutral'}>{state}</Tag>
                    </td>
                    <td data-label="Expires">{formatDate(share.expiresAt)}</td>
                    <td data-label="Includes PSD">{share.allowPsd ? 'Yes' : 'No'}</td>
                    <td data-label="Opened">
                      {share.accessCount} {share.accessCount === 1 ? 'time' : 'times'}
                      {share.lastAccessedAt && (
                        <small className="cell-sub">Last {timeAgo(share.lastAccessedAt)}</small>
                      )}
                    </td>
                    <td className="col-actions">
                      {state === 'Active' && (
                        <button
                          className="btn btn-ghost btn-sm danger"
                          onClick={() => void revoke(share._id)}
                        >
                          Turn off
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="section-empty">
          {design.output
            ? 'No links yet. Create one to send the files to your printer.'
            : 'You can share files with your printer once they are generated.'}
        </p>
      )}
    </div>
  );
}

// ---------- Activity ----------

function ActivitySection({ designId, refreshKey }: { designId: string; refreshKey: string }) {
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
    <div>
      <div className="section-intro">
        <p>Everything that happened to this design, newest first.</p>
        <a className="btn btn-ghost btn-sm" href={`#/activity?designId=${designId}`}>
          Open in activity log
          <Icon name="external" />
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
                      : 'Printer link'}{' '}
                  · <span title={formatDate(a.createdAt)}>{timeAgo(a.createdAt)}</span>
                </small>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="section-empty">{data ? 'No activity yet.' : 'Loading…'}</p>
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
    </div>
  );
}

// ---------- Modals ----------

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

  const message = `Hi, here are the print files for "${design.title}"${design.orderReference ? ` (order ${design.orderReference})` : ''}: ${link}`;

  return (
    <Modal
      title={link ? 'Link created' : 'Share with your printer'}
      description={
        link
          ? undefined
          : 'Create a secure link. Your printer can view, print and download the files without signing in.'
      }
      onClose={onClose}
    >
      {link ? (
        <div className="modal-body">
          <Alert tone="warning" title="Copy the link now">
            For security it is shown only once. If you lose it, simply create a new one.
          </Alert>
          <CopyField value={link} />
          <div className="share-channels">
            <a
              className="btn btn-secondary"
              href={`mailto:?subject=${encodeURIComponent(`Print files: ${design.title}`)}&body=${encodeURIComponent(message)}`}
            >
              <Icon name="mail" />
              Send by email
            </a>
            <a
              className="btn btn-secondary"
              href={`https://wa.me/?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noreferrer"
            >
              Send on WhatsApp
            </a>
            <a className="btn btn-ghost" href={link} target="_blank" rel="noreferrer">
              Preview what the printer sees
              <Icon name="external" />
            </a>
          </div>
          <div className="modal-actions">
            <button className="btn btn-primary" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <form className="modal-body" onSubmit={submit}>
          <Field label="Who is it for?" optional hint="Helps you tell links apart later.">
            <input
              value={label}
              maxLength={80}
              placeholder="e.g. City Print Co."
              onChange={(e) => setLabel(e.target.value)}
            />
          </Field>
          <Field label="Link stays open for">
            <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[1, 3, 7, 14, 30, 90].map((d) => (
                <option key={d} value={d}>
                  {d} day{d === 1 ? '' : 's'}
                </option>
              ))}
            </select>
          </Field>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={allowPsd}
              onChange={(e) => setAllowPsd(e.target.checked)}
            />
            <span>
              <strong>Include the editable Photoshop file</strong>
              <small>The print PDF and PNG image are always included.</small>
            </span>
          </label>
          {design.status !== 'approved' && (
            <Alert tone="warning">
              This design is not approved yet. The printer will see a “check before printing”
              notice.
            </Alert>
          )}
          <ErrorBanner message={error} />
          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={busy}>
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
    if (!prompt.trim()) {
      setError('Add the production details before regenerating.');
      return;
    }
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
  const nextVersion = (design.versions?.length ?? 0) + 1;
  return (
    <Modal
      title="Regenerate the cutouts"
      description={`AI draws the pieces again and saves them as version ${nextVersion}. The current files stay available.`}
      onClose={onClose}
      wide
    >
      <form className="modal-body" onSubmit={submit} noValidate>
        {design.review?.decision === 'revision-requested' && design.review.note && (
          <Alert tone="warning" title="Requested changes">
            {design.review.note}
          </Alert>
        )}
        <Field
          label="Production details"
          hint="Be specific about what was wrong, e.g. “sleeve stripes are missing” or “number must be 11”."
        >
          <textarea
            rows={8}
            maxLength={4000}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </Field>
        <Field
          label="Use a different mockup"
          optional
          hint="Only if the original image was wrong or unclear."
        >
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Field>
        <ErrorBanner message={error} />
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            <Icon name="refresh" />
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
    <Modal
      title="Request changes"
      description="The customer will see your note and can regenerate the cutouts."
      onClose={onClose}
    >
      <form
        className="modal-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (!note.trim()) return;
          setBusy(true);
          void onSubmit(note.trim()).finally(() => setBusy(false));
        }}
      >
        <Field label="What needs to change?">
          <textarea
            rows={5}
            maxLength={2000}
            required
            value={note}
            placeholder="e.g. Sleeve stripes are missing, and the number should be 11, not 17."
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !note.trim()}>
            Send request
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
    <Modal title="Edit order details" onClose={onClose} wide>
      <form className="modal-body" onSubmit={submit}>
        <Field label="Design name">
          <input
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <div className="form-grid">
          <Field label="Garment type">
            <input
              required
              maxLength={60}
              value={garmentType}
              onChange={(e) => setGarmentType(e.target.value)}
            />
          </Field>
          <Field label="Order number" optional>
            <input
              maxLength={100}
              value={orderReference}
              onChange={(e) => setOrderReference(e.target.value)}
            />
          </Field>
        </div>
        <Field
          label="Production details"
          hint="Changes apply the next time you generate. Existing files stay as they are."
        >
          <textarea
            rows={7}
            required
            maxLength={4000}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </Field>
        <ErrorBanner message={error} />
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
