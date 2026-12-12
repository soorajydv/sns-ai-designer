import type { FormEvent } from 'react';
import { useEffect, useState } from 'react';
import { api } from '../api';
import type { GarmentDesign } from '../types';

const statusLabel: Record<string, string> = {
  draft: 'Draft',
  queued: 'Queued',
  processing: 'Processing',
  'ready-for-review': 'Ready for review',
  failed: 'Needs attention',
};

export function App() {
  const [demoToken, setDemoToken] = useState(() =>
    localStorage.getItem('garment-studio-demo-token'),
  );
  const [designs, setDesigns] = useState<GarmentDesign[]>([]);
  const [title, setTitle] = useState('');
  const [garmentType, setGarmentType] = useState('Jersey');
  const [orderReference, setOrderReference] = useState('');
  const [prompt, setPrompt] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hostConnected = Boolean(window.garmentStudio?.getAccessToken);
  const activeRole = demoToken === 'demo-admin' ? 'Admin' : 'Customer';
  const hasActiveJobs = designs.some((design) => ['queued', 'processing'].includes(design.status));

  async function refresh() {
    try {
      setDesigns(await api.list());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load designs.');
    }
  }
  useEffect(() => {
    if (demoToken || hostConnected) void refresh();
  }, [demoToken, hostConnected]);

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => {
      void api
        .list()
        .then(setDesigns)
        .catch((e: unknown) =>
          setError(e instanceof Error ? e.message : 'Progress update failed.'),
        );
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs]);

  useEffect(() => {
    if (!image) {
      setImagePreview(null);
      return;
    }
    const previewUrl = URL.createObjectURL(image);
    setImagePreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [image]);

  function signInAs(role: 'customer' | 'admin') {
    const token = role === 'admin' ? 'demo-admin' : 'demo-customer';
    localStorage.setItem('garment-studio-demo-token', token);
    setDemoToken(token);
  }

  function signOut() {
    localStorage.removeItem('garment-studio-demo-token');
    setDemoToken(null);
    setDesigns([]);
    setError('');
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const design = await api.create({
        title: title.trim(),
        garmentType,
        orderReference: orderReference.trim() || undefined,
        prompt: prompt.trim(),
      });
      if (image) await api.upload(design._id, image);
      await refresh();
      setTitle('');
      setOrderReference('');
      setPrompt('');
      setImage(null);
      const input = document.querySelector<HTMLInputElement>('#garment-image');
      if (input) input.value = '';
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this design.');
    } finally {
      setBusy(false);
    }
  }

  async function queue(id: string) {
    setBusy(true);
    setError('');
    try {
      await api.queue(id);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start processing.');
    } finally {
      setBusy(false);
    }
  }

  async function downloadOutput(id: string, type: 'psd' | 'preview') {
    setBusy(true);
    setError('');
    try {
      const blob = await api.download(id, type);
      const objectUrl = URL.createObjectURL(blob);
      const design = designs.find((item) => item._id === id);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = `${design?.title ?? 'cutting-sheet'}-${type}.${type === 'psd' ? 'psd' : 'png'}`;
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not download the file.');
    } finally {
      setBusy(false);
    }
  }

  if (!demoToken && !hostConnected) {
    return <DemoSignIn onSignIn={signInAs} />;
  }

  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="#top">
          <span className="brand-mark">GS</span>
          <span>
            Garment Studio<small>Design handoff</small>
          </span>
        </a>
        <div className="account-tools">
          <span className="connection">
            <i /> {hostConnected ? 'Connected workspace' : `Demo ${activeRole}`}
          </span>
          {!hostConnected && (
            <button className="sign-out" onClick={signOut}>
              Sign out
            </button>
          )}
        </div>
      </header>
      <section className="intro" id="top">
        <div className="eyebrow">GARMENT DESIGN WORKSPACE</div>
        <h1>
          From jersey mockup
          <br />
          to cutting sheet.
        </h1>
        <p>
          Upload the jersey design and its details. Prepare a clear cutting-pattern sheet with
          labeled garment pieces in an editable Photoshop file.
        </p>
      </section>
      <div className="content-grid">
        <section className="panel form-panel">
          <div className="panel-heading">
            <div>
              <div className="step">
                01 <span>NEW DESIGN</span>
              </div>
              <h2>Start a design</h2>
            </div>
            <span className="quiet-tag">About 2 minutes</span>
          </div>
          <form onSubmit={submit}>
            <label>
              Design name
              <input
                required
                maxLength={120}
                placeholder="e.g. Falcons home jersey"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <div className="two-col">
              <label>
                Garment type
                <select value={garmentType} onChange={(e) => setGarmentType(e.target.value)}>
                  <option>Jersey</option>
                  <option>T-shirt</option>
                  <option>Hoodie</option>
                  <option>Shorts</option>
                  <option>Other</option>
                </select>
              </label>
              <label>
                Order reference <span className="optional">Optional</span>
                <input
                  placeholder="e.g. ORD-1048"
                  value={orderReference}
                  onChange={(e) => setOrderReference(e.target.value)}
                />
              </label>
            </div>
            <label>
              Jersey mockup{' '}
              <span className="optional">Required · JPG, PNG, WebP · up to 15 MB</span>
              <input
                id="garment-image"
                type="file"
                required
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => setImage(e.target.files?.[0] ?? null)}
              />
              {imagePreview && (
                <div className="input-preview">
                  <img src={imagePreview} alt="Selected jersey mockup preview" />
                  <span>Input mockup</span>
                </div>
              )}
              <span className="file-hint">
                {image
                  ? `Selected: ${image.name}`
                  : 'Upload the front/back jersey mockup that the cutting sheet should follow.'}
              </span>
            </label>
            <label>
              Design details and cutting instructions
              <textarea
                required
                maxLength={4000}
                rows={5}
                placeholder="Describe the final jersey and cutting sheet. Include size, player name and number, logo placement, colors, and any exact measurements you have (chest, body length, sleeve, collar, cuffs). Add fabric, seam allowance, and cutting notes if needed. Example: Size M; name PLAYER; number 11; chest 54 cm, body length 72 cm, sleeve 19 cm; add 1 cm seam allowance."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
              <span className="file-hint">
                One prompt for jersey details, supplied measurements, and tailor notes.
              </span>
            </label>
            {error && (
              <div className="error" role="alert">
                {error}
              </div>
            )}
            <button className="primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save design'}
              <span>↗</span>
            </button>
            <p className="privacy-note">
              Use measurements from your brief. The system cannot verify garment dimensions from a
              mockup image.
            </p>
          </form>
        </section>
        <aside className="side-column">
          <section className="panel checklist">
            <div className="step">TARGET PHOTOSHOP FILE</div>
            <h2>One labeled cutting sheet.</h2>
            <div className="sheet-preview">
              <div className="sheet-title">
                <span>JERSEY CUTTING SHEET</span>
                <span>PSD</span>
              </div>
              <div className="sheet-bodies">
                <div className="pattern-piece body-piece">FRONT BODY</div>
                <div className="pattern-piece body-piece back-piece">BACK BODY</div>
                <div className="pattern-piece sleeve-piece">SLEEVES</div>
              </div>
              <div className="sheet-caption">Labeled pieces · supplied size and cutting notes</div>
            </div>
            <div className="piece-list">
              {[
                'Front and back body',
                'Left and right sleeves',
                'Collar and cuff pieces',
                'Side panels, if requested',
                'Size, measurements and notes',
              ].map((item, i) => (
                <div className="piece" key={item}>
                  <span className="piece-number">0{i + 1}</span>
                  <span>{item}</span>
                  <span className="piece-check">✓</span>
                </div>
              ))}
            </div>
            <p>
              The PSD will group the overview, pattern pieces, jersey artwork, and supplied cutting
              notes into clearly named layers.
            </p>
            <div className="note">
              <span>ⓘ</span>
              <span>
                Only use measurements supplied in the prompt. Pattern geometry and seam allowances
                require tailor review before production.
              </span>
            </div>
          </section>
          <section className="panel mini-panel">
            <span className="spark">✳</span>
            <div>
              <strong>Keep the useful details.</strong>
              <p>Artwork, labeled pieces, size and cutting notes in one PSD.</p>
            </div>
          </section>
        </aside>
      </div>
      <section className="designs-section">
        <div className="list-heading">
          <div>
            <div className="step">
              02 <span>YOUR WORK</span>
            </div>
            <h2>Recent designs</h2>
          </div>
          <span className="count">
            {designs.length} {designs.length === 1 ? 'design' : 'designs'}
          </span>
        </div>
        {designs.length ? (
          <div className="design-list">
            {designs.map((d) => (
              <article className="design-row" key={d._id}>
                <div className="thumb">{d.assets?.length ? '✳' : '＋'}</div>
                <div className="design-info">
                  <strong>{d.title}</strong>
                  <span>
                    {d.garmentType}
                    {d.orderReference ? ` · ${d.orderReference}` : ''} ·{' '}
                    {new Date(d.createdAt).toLocaleDateString()}
                  </span>
                </div>
                <span className={`status status-${d.status}`}>
                  {statusLabel[d.status] ?? d.status}
                </span>
                {['queued', 'processing'].includes(d.status) && <JobProgress design={d} />}
                {d.status === 'failed' && (
                  <div className="job-failed">{d.failureMessage ?? 'Processing failed.'}</div>
                )}
                {d.output && (
                  <div className="output-actions">
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => void downloadOutput(d._id, 'preview')}
                    >
                      Preview PNG ↓
                    </button>
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => void downloadOutput(d._id, 'psd')}
                    >
                      Download PSD ↓
                    </button>
                  </div>
                )}
                {d.assets?.length > 0 &&
                  (d.status === 'draft' ||
                    d.status === 'failed' ||
                    (d.status === 'queued' &&
                      (!d.processingJobId || d.progress?.stage === 'not-started'))) && (
                    <button
                      className="text-button"
                      disabled={busy}
                      onClick={() => void queue(d._id)}
                    >
                      {d.status === 'failed'
                        ? 'Retry generation ↗'
                        : d.status === 'queued'
                          ? 'Requeue job ↗'
                          : 'Queue processing ↗'}
                    </button>
                  )}
              </article>
            ))}
          </div>
        ) : (
          <div className="empty">
            <span>✳</span>
            <strong>Your designs will appear here</strong>
            <p>Start with a garment image and a clear design prompt.</p>
          </div>
        )}
      </section>
      <footer>
        <span>GARMENT STUDIO</span>
        <span>Thoughtful design. Clear handoff.</span>
      </footer>
    </main>
  );
}

function JobProgress({ design }: { design: GarmentDesign }) {
  const steps = [
    { key: 'queued', label: 'Queued' },
    { key: 'analyzing', label: 'Analyze' },
    { key: 'extracting', label: 'Cut pieces' },
    { key: 'assembling-psd', label: 'Build PSD' },
    { key: 'complete', label: 'Review' },
  ];
  const stage = design.progress?.stage ?? 'queued';
  const currentStep = Math.max(
    0,
    steps.findIndex((step) => step.key === stage),
  );
  const percent = Math.max(0, Math.min(100, design.progress?.percent ?? 0));

  return (
    <div className="job-progress" aria-live="polite">
      <div className="progress-heading">
        <span className="progress-message">
          <i className={design.status === 'processing' ? 'progress-pulse' : ''} />
          {design.progress?.stage === 'not-started'
            ? design.assets.length
              ? 'Saved design is not attached to a Redis job yet.'
              : 'No reference image is attached. Create the design again with an image.'
            : (design.progress?.message ?? 'Waiting for the Redis worker to pick up this job.')}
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
      <div className="progress-meta">
        <span className="progress-live">
          <i /> Live updates · every 2 sec
        </span>
        {design.progress?.updatedAt && (
          <span>Updated {new Date(design.progress.updatedAt).toLocaleTimeString()}</span>
        )}
      </div>
      <div className="progress-steps">
        {steps.map((step, index) => (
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

function DemoSignIn({ onSignIn }: { onSignIn: (role: 'customer' | 'admin') => void }) {
  return (
    <main className="signin-shell">
      <a className="brand" href="#top">
        <span className="brand-mark">GS</span>
        <span>
          Garment Studio<small>Design handoff</small>
        </span>
      </a>
      <section className="signin-card">
        <div className="eyebrow">DEVELOPMENT PREVIEW</div>
        <h1>Choose a demo account</h1>
        <p>Sign in as a sample customer or administrator to explore the workspace.</p>
        <button className="demo-user" onClick={() => onSignIn('customer')}>
          <span className="avatar">C</span>
          <span>
            <strong>Demo Customer</strong>
            <small>customer@demo.local</small>
          </span>
          <span className="user-arrow">↗</span>
        </button>
        <button className="demo-user" onClick={() => onSignIn('admin')}>
          <span className="avatar admin-avatar">A</span>
          <span>
            <strong>Demo Admin</strong>
            <small>admin@demo.local</small>
          </span>
          <span className="user-arrow">↗</span>
        </button>
        <div className="signin-notice">Demo access is for local development only.</div>
      </section>
    </main>
  );
}
