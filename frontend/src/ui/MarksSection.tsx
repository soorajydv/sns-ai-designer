import type { KeyboardEvent, PointerEvent } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { DesignLogo, DesignMark, GarmentDesign, MarkAction, MarkRole } from '../types';
import { Alert, AuthedImage, EmptyState } from './components';
import { Icon } from './icons';
import { errorText } from './lib';

const ROLES: Array<[MarkRole, string]> = [
  ['logo', 'Logo or badge'],
  ['sponsor', 'Sponsor or team text'],
  ['player-name', 'Player name'],
  ['player-number', 'Player number'],
  ['size-label', 'Size label'],
  ['other', 'Other'],
];
const ACTIONS: Array<[MarkAction, string]> = [
  ['keep', 'Keep on its own layer'],
  ['remove', 'Remove from the design'],
  ['replace', 'Replace with an uploaded logo'],
  ['place', 'Add an uploaded logo here'],
];
const usesLogo = (action: MarkAction) => action === 'replace' || action === 'place';

type Drag = {
  mode: 'move' | 'resize' | 'draw';
  index: number;
  x: number;
  y: number;
  box: DesignMark['box'];
};
const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));

/** Correct what the AI found: move, resize, add or delete boxes, and link uploaded logos. */
export function MarksSection({
  design,
  locked,
  onChange,
  onError,
}: {
  design: GarmentDesign;
  locked: boolean;
  onChange: (design: GarmentDesign) => void;
  onError: (message: string) => void;
}) {
  const [marks, setMarks] = useState<DesignMark[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [selected, setSelected] = useState(-1);
  const [drawing, setDrawing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [removeBackground, setRemoveBackground] = useState(true);
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const logos = design.logos ?? [];
  const id = design._id;
  const version = design.output?.version;

  const load = useCallback(async () => {
    try {
      const result = await api.marks(id);
      setUnavailable(!result.marks);
      setMarks(result.marks ?? []);
      setDirty(false);
      setSelected(-1);
    } catch (e) {
      onError(errorText(e, 'Could not load the boxes.'));
    }
  }, [id, onError]);
  useEffect(() => {
    if (version) void load();
  }, [load, version]);

  function update(index: number, changes: Partial<DesignMark>) {
    setDirty(true);
    setMarks((all) => all && all.map((m, i) => (i === index ? { ...m, ...changes } : m)));
  }
  function remove(index: number) {
    setDirty(true);
    setMarks((all) => all && all.filter((_, i) => i !== index));
    setSelected(-1);
  }

  const at = (event: PointerEvent) => {
    const area = canvas.current!.getBoundingClientRect();
    return {
      x: clamp((event.clientX - area.left) / area.width),
      y: clamp((event.clientY - area.top) / area.height),
    };
  };

  function begin(event: PointerEvent, mode: Drag['mode'], index: number) {
    if (locked || !marks) return;
    event.preventDefault();
    event.stopPropagation();
    const point = at(event);
    canvas.current?.setPointerCapture(event.pointerId);
    if (mode === 'draw') {
      const box = { x1: point.x, y1: point.y, x2: point.x, y2: point.y };
      drag.current = { mode, index: marks.length, ...point, box };
      setMarks([...marks, { text: '', role: 'logo', action: 'keep', box }]);
      setSelected(marks.length);
      return;
    }
    (event.currentTarget as HTMLElement).focus?.();
    setSelected(index);
    drag.current = { mode, index, ...point, box: marks[index].box };
  }

  function move(event: PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const point = at(event);
    if (d.mode === 'move') {
      const dx = clamp(point.x - d.x, -d.box.x1, 1 - d.box.x2);
      const dy = clamp(point.y - d.y, -d.box.y1, 1 - d.box.y2);
      if (!dx && !dy) return;
      update(d.index, {
        box: { x1: d.box.x1 + dx, y1: d.box.y1 + dy, x2: d.box.x2 + dx, y2: d.box.y2 + dy },
      });
    } else if (d.mode === 'resize')
      update(d.index, {
        box: {
          ...d.box,
          x2: clamp(point.x, d.box.x1 + 0.006),
          y2: clamp(point.y, d.box.y1 + 0.006),
        },
      });
    else
      update(d.index, {
        box: {
          x1: Math.min(d.x, point.x),
          y1: Math.min(d.y, point.y),
          x2: Math.max(d.x, point.x),
          y2: Math.max(d.y, point.y),
        },
      });
  }

  function end() {
    const d = drag.current;
    drag.current = null;
    if (d?.mode !== 'draw' || !marks) return;
    const box = marks[d.index]?.box;
    if (!box || box.x2 - box.x1 < 0.006 || box.y2 - box.y1 < 0.006) remove(d.index);
    setDrawing(false);
  }

  function onKey(event: KeyboardEvent, index: number) {
    if (locked || !marks) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      return remove(index);
    }
    const step = event.shiftKey ? 0.01 : 0.002;
    const [dx, dy] =
      { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[
        event.key
      ] ?? [];
    if (dx === undefined || dy === undefined) return;
    event.preventDefault();
    const { box } = marks[index];
    const mx = clamp(dx, -box.x1, 1 - box.x2);
    const my = clamp(dy, -box.y1, 1 - box.y2);
    update(index, {
      box: { x1: box.x1 + mx, y1: box.y1 + my, x2: box.x2 + mx, y2: box.y2 + my },
    });
  }

  async function uploadLogo(file?: File) {
    if (!file) return;
    setBusy('logo');
    onError('');
    try {
      onChange(await api.uploadLogo(id, file, removeBackground));
    } catch (e) {
      onError(errorText(e, 'Could not upload this logo.'));
    } finally {
      setBusy('');
    }
  }

  async function save() {
    if (!marks) return;
    const missing = marks.findIndex((m) => usesLogo(m.action) && !m.logoId);
    if (missing >= 0) {
      setSelected(missing);
      return onError('Choose which uploaded logo to use for the highlighted box.');
    }
    setBusy('save');
    onError('');
    try {
      onChange(await api.saveMarks(id, marks));
      setDirty(false);
    } catch (e) {
      onError(errorText(e, 'Could not save the boxes.'));
    } finally {
      setBusy('');
    }
  }

  if (!design.output)
    return (
      <EmptyState icon="image" title="Nothing to correct yet">
        Generate the cutouts first. The logos and text the AI finds will appear here.
      </EmptyState>
    );
  if (unavailable)
    return (
      <EmptyState icon="info" title="Not available for this version">
        This version was made before boxes could be corrected. Regenerate the design to use them.
      </EmptyState>
    );

  const current = marks?.[selected];
  return (
    <div className="marks">
      <div className="marks-main">
        <div className="marks-toolbar">
          <button
            type="button"
            className={`btn btn-secondary btn-sm ${drawing ? 'is-on' : ''}`}
            aria-pressed={drawing}
            disabled={locked}
            onClick={() => setDrawing((on) => !on)}
          >
            <Icon name="plus" />
            {drawing ? 'Drag on the picture' : 'Add box'}
          </button>
          <span className="muted">Drag a box to move it, or its corner to resize it.</span>
        </div>
        <div className="marks-scroll" data-scroll>
          <div
            ref={canvas}
            className={`marks-canvas ${drawing ? 'is-drawing' : ''}`}
            onPointerDown={(e) => (drawing ? begin(e, 'draw', -1) : setSelected(-1))}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          >
            <AuthedImage
              designId={id}
              type="original"
              version={design.assets.length}
              alt="Uploaded mockup"
            />
            {marks?.map((mark, i) => (
              <div
                key={mark.id ?? `new-${i}`}
                role="button"
                tabIndex={0}
                aria-label={`${mark.text || 'Unnamed'} box`}
                className={`mark-box action-${mark.action} ${i === selected ? 'selected' : ''}`}
                style={{
                  left: `${mark.box.x1 * 100}%`,
                  top: `${mark.box.y1 * 100}%`,
                  width: `${(mark.box.x2 - mark.box.x1) * 100}%`,
                  height: `${(mark.box.y2 - mark.box.y1) * 100}%`,
                }}
                onPointerDown={(e) => begin(e, drawing ? 'draw' : 'move', i)}
                onFocus={() => !drag.current && setSelected(i)}
                onKeyDown={(e) => onKey(e, i)}
              >
                <span className="mark-tag">{mark.text || 'New box'}</span>
                {i === selected && !drawing && (
                  <span className="mark-handle" onPointerDown={(e) => begin(e, 'resize', i)} />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="marks-side">
        <section>
          <h3>Selected box</h3>
          {current ? (
            <div className="marks-form">
              <label className="field">
                <span className="field-label">Name or text</span>
                <input
                  maxLength={80}
                  disabled={locked}
                  value={current.text}
                  onChange={(e) => update(selected, { text: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="field-label">What it is</span>
                <select
                  disabled={locked}
                  value={current.role}
                  onChange={(e) => update(selected, { role: e.target.value as MarkRole })}
                >
                  {ROLES.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field-label">What to do</span>
                <select
                  disabled={locked}
                  value={current.action}
                  onChange={(e) => {
                    const action = e.target.value as MarkAction;
                    update(selected, {
                      action,
                      logoId: usesLogo(action) ? (current.logoId ?? logos[0]?._id) : undefined,
                    });
                  }}
                >
                  {ACTIONS.map(([value, label]) => (
                    <option key={value} value={value} disabled={usesLogo(value) && !logos.length}>
                      {label}
                    </option>
                  ))}
                </select>
                {!logos.length && (
                  <span className="field-hint">Upload a logo below to use it here.</span>
                )}
              </label>
              {usesLogo(current.action) && (
                <label className="field">
                  <span className="field-label">Logo</span>
                  <select
                    disabled={locked}
                    value={current.logoId ?? ''}
                    onChange={(e) => update(selected, { logoId: e.target.value || undefined })}
                  >
                    <option value="">Choose a logo</option>
                    {logos.map((logo) => (
                      <option key={logo._id} value={logo._id}>
                        {logo.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm danger"
                disabled={locked}
                onClick={() => remove(selected)}
              >
                Delete box
              </button>
            </div>
          ) : (
            <p className="muted">
              Select a box on the picture. Deleting a box leaves that logo or text in the artwork.
            </p>
          )}
        </section>

        <section>
          <h3>Your logos</h3>
          {logos.length > 0 && (
            <ul className="logo-list">
              {logos.map((logo) => (
                <LogoRow
                  key={logo._id}
                  designId={id}
                  logo={logo}
                  locked={locked}
                  used={Boolean(marks?.some((m) => m.logoId === logo._id))}
                  onDeleted={onChange}
                  onError={onError}
                />
              ))}
            </ul>
          )}
          <label className="btn btn-secondary btn-sm file-btn">
            <Icon name="upload" />
            {busy === 'logo' ? 'Uploading…' : 'Upload logo'}
            <input
              type="file"
              accept="image/png,image/svg+xml,image/jpeg,image/webp"
              disabled={Boolean(busy)}
              onChange={(e) => {
                void uploadLogo(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={removeBackground}
              onChange={(e) => setRemoveBackground(e.target.checked)}
            />
            <span>
              <small>Remove the plain background around the logo</small>
            </span>
          </label>
          <p className="field-hint">SVG or a large transparent PNG prints sharpest.</p>
        </section>

        <div className="marks-save">
          {dirty && <Alert tone="info">You have unsaved changes.</Alert>}
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={locked || Boolean(busy) || !marks}
            onClick={() => void save()}
          >
            {busy === 'save' ? 'Saving…' : 'Save and rebuild files'}
          </button>
          {dirty && (
            <button type="button" className="btn btn-ghost btn-block" onClick={() => void load()}>
              Discard changes
            </button>
          )}
          <p className="field-hint">
            Makes a new version without asking the AI again. It needs a fresh approval.
          </p>
        </div>
      </div>
    </div>
  );
}

function LogoRow({
  designId,
  logo,
  used,
  locked,
  onDeleted,
  onError,
}: {
  designId: string;
  logo: DesignLogo;
  used: boolean;
  locked: boolean;
  onDeleted: (design: GarmentDesign) => void;
  onError: (message: string) => void;
}) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let objectUrl = '';
    let cancelled = false;
    api
      .logo(designId, logo._id)
      .then(({ blob }) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [designId, logo._id]);
  return (
    <li>
      <span className="logo-thumb">{url && <img src={url} alt="" />}</span>
      <span className="logo-text">
        <strong>{logo.name}</strong>
        <small>
          {logo.width} × {logo.height} px{used ? ' · In use' : ''}
        </small>
      </span>
      {!used && !locked && (
        <button
          type="button"
          className="icon-btn"
          aria-label={`Delete logo ${logo.name}`}
          onClick={() =>
            api
              .deleteLogo(designId, logo._id)
              .then(onDeleted)
              .catch((e: unknown) => onError(errorText(e, 'Could not delete this logo.')))
          }
        >
          <Icon name="close" />
        </button>
      )}
    </li>
  );
}
