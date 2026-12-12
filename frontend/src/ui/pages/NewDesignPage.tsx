import type { DragEvent, FormEvent } from 'react';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { ErrorBanner, Field, PageHeader } from '../components';
import { Icon } from '../icons';
import { errorText, formatBytes, navigate } from '../lib';

const MAX_MB = 15;
const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp'];
const GARMENTS = ['Jersey', 'T-shirt', 'Polo', 'Hoodie', 'Shorts', 'Other'];
const SIZES = ['', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', 'Kids'];

/** Turns the quick fields and free-text notes into the brief the AI and the printer read. */
function composeBrief(fields: {
  size: string;
  playerName: string;
  playerNumber: string;
  seamAllowance: string;
  notes: string;
}): string {
  const lines = [
    fields.size && `Size: ${fields.size}`,
    fields.playerName.trim() && `Player name: ${fields.playerName.trim()}`,
    fields.playerNumber.trim() && `Player number: ${fields.playerNumber.trim()}`,
    fields.seamAllowance.trim() && `Seam allowance: ${fields.seamAllowance.trim()}`,
  ].filter(Boolean);
  const notes = fields.notes.trim();
  return [...lines, ...(notes ? [notes] : [])].join('\n');
}

export function NewDesignPage() {
  const [title, setTitle] = useState('');
  const [garmentType, setGarmentType] = useState('Jersey');
  const [orderReference, setOrderReference] = useState('');
  const [size, setSize] = useState('');
  const [playerName, setPlayerName] = useState('');
  const [playerNumber, setPlayerNumber] = useState('');
  const [seamAllowance, setSeamAllowance] = useState('');
  const [notes, setNotes] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [startNow, setStartNow] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<string>('');
  const [error, setError] = useState('');

  const brief = composeBrief({ size, playerName, playerNumber, seamAllowance, notes });

  useEffect(() => {
    if (!image) {
      setImagePreview(null);
      return;
    }
    const previewUrl = URL.createObjectURL(image);
    setImagePreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [image]);

  function pick(file: File | undefined | null) {
    if (!file) return;
    if (!ACCEPTED.includes(file.type)) {
      setError('This file type is not supported. Upload a JPG, PNG or WebP image.');
      return;
    }
    if (file.size > MAX_MB * 1024 * 1024) {
      setError(`This image is ${formatBytes(file.size)}. The limit is ${MAX_MB} MB.`);
      return;
    }
    setError('');
    setImage(file);
    if (!title) setTitle(file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '));
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    pick(event.dataTransfer.files?.[0]);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!image) {
      setError('Step 1: add the mockup image before continuing.');
      return;
    }
    if (!title.trim()) {
      setError('Step 2: give the design a name.');
      return;
    }
    if (!brief) {
      setError('Step 3: add at least one production detail, such as the size or a note.');
      return;
    }
    setError('');
    let createdId: string | null = null;
    try {
      setBusy('Saving design…');
      const design = await api.create({
        title: title.trim(),
        garmentType,
        orderReference: orderReference.trim() || undefined,
        prompt: brief,
      });
      createdId = design._id;
      setBusy('Uploading mockup…');
      await api.upload(design._id, image);
      if (startNow) {
        setBusy('Starting generation…');
        await api.queue(design._id);
      }
      navigate(`/designs/${design._id}`);
    } catch (e) {
      setError(
        createdId
          ? `${errorText(e, 'Something went wrong.')} Your design was saved as a draft. Open it from Designs to continue.`
          : errorText(e, 'Could not save this design.'),
      );
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      <a className="back-link" href="#/designs">
        <Icon name="left" />
        Designs
      </a>
      <PageHeader
        title="New design"
        description="Upload a garment mockup and tell us about the order. We’ll turn it into flat cutout pieces, a layered Photoshop file and a print PDF."
      />

      <div className="form-layout">
        <form className="form-steps" onSubmit={submit} noValidate>
          <section className="card form-step">
            <header className="form-step-head">
              <span className={`step-num ${image ? 'done' : ''}`}>
                {image ? <Icon name="check" size={14} /> : 1}
              </span>
              <div>
                <h2>Upload the mockup</h2>
                <p>The picture of the finished garment that the cutouts should match.</p>
              </div>
            </header>
            <div
              className={`dropzone ${dragging ? 'dragging' : ''} ${image ? 'has-file' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              {imagePreview && image ? (
                <div className="dropzone-file">
                  <img src={imagePreview} alt="Selected mockup preview" />
                  <div>
                    <strong>{image.name}</strong>
                    <small>{formatBytes(image.size)}</small>
                    <label className="btn btn-secondary btn-sm file-btn">
                      Replace image
                      <input
                        type="file"
                        accept={ACCEPTED.join(',')}
                        onChange={(e) => pick(e.target.files?.[0])}
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <label className="dropzone-empty">
                  <span className="dropzone-icon">
                    <Icon name="upload" size={20} />
                  </span>
                  <strong>
                    Drag an image here or <u>browse your files</u>
                  </strong>
                  <small>JPG, PNG or WebP, up to {MAX_MB} MB, at least 256 px wide</small>
                  <input
                    type="file"
                    accept={ACCEPTED.join(',')}
                    onChange={(e) => pick(e.target.files?.[0])}
                  />
                </label>
              )}
            </div>
            <ul className="tips">
              <li>
                <Icon name="check" size={14} />
                Show the front and back if you have both views.
              </li>
              <li>
                <Icon name="check" size={14} />
                Use a sharp, evenly lit image where logos and numbers are readable.
              </li>
              <li>
                <Icon name="check" size={14} />
                Avoid photos of people wearing the garment; a flat mockup works best.
              </li>
            </ul>
          </section>

          <section className="card form-step">
            <header className="form-step-head">
              <span className={`step-num ${title.trim() ? 'done' : ''}`}>
                {title.trim() ? <Icon name="check" size={14} /> : 2}
              </span>
              <div>
                <h2>Order details</h2>
                <p>How you and your team will find this design later.</p>
              </div>
            </header>
            <div className="form-grid">
              <Field
                label="Design name"
                hint="For example the team and kit: “Falcons home jersey”."
              >
                <input
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </Field>
              <Field label="Garment type">
                <select value={garmentType} onChange={(e) => setGarmentType(e.target.value)}>
                  {GARMENTS.map((g) => (
                    <option key={g}>{g}</option>
                  ))}
                </select>
              </Field>
              <Field
                label="Order number"
                optional
                hint="Printed on the files so the printer can match the job."
              >
                <input
                  maxLength={100}
                  placeholder="e.g. ORD-1048"
                  value={orderReference}
                  onChange={(e) => setOrderReference(e.target.value)}
                />
              </Field>
            </div>
          </section>

          <section className="card form-step">
            <header className="form-step-head">
              <span className={`step-num ${brief ? 'done' : ''}`}>
                {brief ? <Icon name="check" size={14} /> : 3}
              </span>
              <div>
                <h2>Production details</h2>
                <p>
                  Fill in what applies. The AI follows these exactly and never guesses sizes, so
                  leave out anything you don’t know.
                </p>
              </div>
            </header>
            <div className="form-grid form-grid-4">
              <Field label="Size" optional>
                <select value={size} onChange={(e) => setSize(e.target.value)}>
                  {SIZES.map((s) => (
                    <option key={s} value={s}>
                      {s || 'Not specified'}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Player name" optional>
                <input
                  maxLength={40}
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                />
              </Field>
              <Field label="Player number" optional>
                <input
                  maxLength={6}
                  value={playerNumber}
                  onChange={(e) => setPlayerNumber(e.target.value)}
                />
              </Field>
              <Field label="Seam allowance" optional>
                <input
                  maxLength={20}
                  placeholder="e.g. 1 cm"
                  value={seamAllowance}
                  onChange={(e) => setSeamAllowance(e.target.value)}
                />
              </Field>
            </div>
            <Field
              label="Notes for the designer and printer"
              optional
              hint={`${brief.length}/4000 characters in the full brief`}
            >
              <textarea
                rows={5}
                maxLength={3800}
                placeholder={
                  'Anything else that matters, for example:\n• Colour or artwork changes from the mockup\n• Logo or sponsor placement\n• Measurements you have (chest, body length, sleeve)\n• Fabric and cutting notes'
                }
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
          </section>

          <ErrorBanner message={error} onClose={() => setError('')} />

          <div className="form-submit card">
            <label className="checkbox">
              <input
                type="checkbox"
                checked={startNow}
                onChange={(e) => setStartNow(e.target.checked)}
              />
              <span>
                <strong>Generate the cutouts now</strong>
                <small>Untick to save a draft and start later.</small>
              </span>
            </label>
            <div className="form-submit-actions">
              <a className="btn btn-ghost" href="#/designs">
                Cancel
              </a>
              <button className="btn btn-primary btn-lg" disabled={Boolean(busy)}>
                {busy ? (
                  <>
                    <span className="spinner" aria-hidden />
                    {busy}
                  </>
                ) : startNow ? (
                  <>
                    <Icon name="sparkle" />
                    Create and generate
                  </>
                ) : (
                  'Save draft'
                )}
              </button>
            </div>
          </div>
        </form>

        <aside className="form-aside">
          <section className="card">
            <header className="card-header">
              <div>
                <h2>What happens next</h2>
              </div>
            </header>
            <ol className="next-list">
              <li>
                <strong>AI draws the pieces</strong>
                <span>Front, back, sleeves and collar are laid flat on a white sheet.</span>
              </li>
              <li>
                <strong>Files are built for you</strong>
                <span>
                  Each piece gets its own named layer in a Photoshop file, plus a print PDF.
                </span>
              </li>
              <li>
                <strong>You check the result</strong>
                <span>Confirm the pieces, or regenerate with clearer notes.</span>
              </li>
              <li>
                <strong>Share with your printer</strong>
                <span>Send a secure link. No account is needed to open it.</span>
              </li>
            </ol>
          </section>
          <div className="aside-note">
            <Icon name="info" />
            <p>
              AI cannot measure a garment from a picture. Sizes come only from your details, and
              every piece is marked “needs review” until someone confirms it.
            </p>
          </div>
        </aside>
      </div>
    </>
  );
}
