import type { DragEvent, FormEvent } from 'react';
import { useEffect, useState } from 'react';
import { api } from '../../api';
import { ErrorBanner } from '../components';
import { errorText, formatBytes, navigate } from '../lib';

const MAX_MB = 15;
const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp'];
const BRIEF_TEMPLATE = `Size: M
Player name:
Player number:
Colours / artwork changes: keep as mockup
Logo placement:
Measurements (only if known): chest __ cm, body length __ cm, sleeve __ cm
Fabric:
Seam allowance:
Cutting / print notes: `;

export function NewDesignPage() {
  const [title, setTitle] = useState('');
  const [garmentType, setGarmentType] = useState('Jersey');
  const [orderReference, setOrderReference] = useState('');
  const [prompt, setPrompt] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [startNow, setStartNow] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<string>('');
  const [error, setError] = useState('');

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
      setError('Upload a JPG, PNG or WebP image.');
      return;
    }
    if (file.size > MAX_MB * 1024 * 1024) {
      setError(`The image is larger than ${MAX_MB} MB.`);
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
      setError('Add the jersey mockup image.');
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
        prompt: prompt.trim(),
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
          ? `${errorText(e, 'Something went wrong.')} The design was saved; open it from your records to continue.`
          : errorText(e, 'Could not save this design.'),
      );
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      <section className="intro">
        <div className="eyebrow">NEW DESIGN</div>
        <h1>
          From jersey mockup
          <br />
          to print-ready cutouts.
        </h1>
        <p>
          Upload the mockup and describe the order. AI converts it into flat pattern pieces, then we
          package a layered Photoshop file and a print PDF you can share with your printer.
        </p>
      </section>
      <div className="content-grid">
        <section className="panel form-panel">
          <form onSubmit={submit}>
            <div
              className={`dropzone ${dragging ? 'dragging' : ''} ${image ? 'has-file' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              {imagePreview ? (
                <div className="input-preview">
                  <img src={imagePreview} alt="Selected jersey mockup preview" />
                  <span>
                    {image?.name} · {image ? formatBytes(image.size) : ''}
                  </span>
                </div>
              ) : (
                <div className="dropzone-empty">
                  <strong>Drop the jersey mockup here</strong>
                  <small>
                    JPG, PNG or WebP · up to {MAX_MB} MB · front and back views work best
                  </small>
                </div>
              )}
              <label className="secondary file-button">
                {image ? 'Change image' : 'Choose image'}
                <input
                  type="file"
                  accept={ACCEPTED.join(',')}
                  onChange={(e) => pick(e.target.files?.[0])}
                />
              </label>
            </div>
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
                  <option>Polo</option>
                  <option>Hoodie</option>
                  <option>Shorts</option>
                  <option>Other</option>
                </select>
              </label>
              <label>
                Order reference <span className="optional">Optional</span>
                <input
                  maxLength={100}
                  placeholder="e.g. ORD-1048"
                  value={orderReference}
                  onChange={(e) => setOrderReference(e.target.value)}
                />
              </label>
            </div>
            <label>
              <span className="label-row">
                Design brief and cutting instructions
                {!prompt && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setPrompt(BRIEF_TEMPLATE)}
                  >
                    Use template
                  </button>
                )}
              </span>
              <textarea
                required
                maxLength={4000}
                rows={8}
                placeholder="Size, player name and number, logo placement, colour changes, measurements you have, fabric, seam allowance and cutting notes. Example: Size M; name PLAYER; number 11; chest 54 cm; 1 cm seam allowance."
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
              <span className="file-hint">
                {prompt.length}/4000 · only supplied measurements are used
              </span>
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={startNow}
                onChange={(e) => setStartNow(e.target.checked)}
              />
              Start generating cutouts right away
            </label>
            <ErrorBanner message={error} onClose={() => setError('')} />
            <button className="primary" disabled={Boolean(busy)}>
              {busy || (startNow ? 'Save and generate cutouts' : 'Save as draft')}
              <span>↗</span>
            </button>
          </form>
        </section>
        <aside className="side-column">
          <section className="panel checklist">
            <div className="step">WHAT THE PRINTER GETS</div>
            <h2>One layered PSD, one print PDF.</h2>
            <div className="sheet-preview">
              <div className="sheet-title">
                <span>CUTOUT SHEET</span>
                <span>PSD · PDF</span>
              </div>
              <div className="sheet-bodies">
                <div className="pattern-piece body-piece">FRONT</div>
                <div className="pattern-piece body-piece back-piece">BACK</div>
                <div className="pattern-piece sleeve-piece">SLEEVE</div>
              </div>
              <div className="sheet-caption">Each piece on its own named layer</div>
            </div>
            <div className="piece-list">
              {[
                'Front and back body pieces',
                'Left and right sleeves',
                'Collar and cuff pieces',
                'Finished overview + notes layer',
                'Hidden original mockup layer',
              ].map((item, i) => (
                <div className="piece" key={item}>
                  <span className="piece-number">0{i + 1}</span>
                  <span>{item}</span>
                  <span className="piece-check">✓</span>
                </div>
              ))}
            </div>
            <div className="note">
              <span>ⓘ</span>
              <span>
                AI cannot measure a garment from a picture. Sizes come only from your brief; pieces
                stay flagged until a reviewer confirms them.
              </span>
            </div>
          </section>
        </aside>
      </div>
    </>
  );
}
