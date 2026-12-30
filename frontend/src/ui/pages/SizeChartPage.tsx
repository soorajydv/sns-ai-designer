import { useEffect, useState } from 'react';
import { api } from '../../api';
import type { Session, SizeChart, SizeMeasurement } from '../../types';
import { Alert, ErrorBanner, PageHeader } from '../components';
import { Icon } from '../icons';
import { errorText, formatDate, useMedia } from '../lib';
import { PatternDiagram } from '../PatternDiagram';

const COLUMNS: Array<{ key: SizeMeasurement; label: string; hint: string }> = [
  { key: 'chest', label: 'Chest', hint: 'Width of one body panel at the underarm' },
  { key: 'length', label: 'Length', hint: 'Highest shoulder point to hem' },
  { key: 'shoulder', label: 'Shoulder', hint: 'Shoulder tip to shoulder tip' },
  { key: 'shoulderDrop', label: 'Shoulder drop', hint: 'Highest shoulder point down to the tip' },
  {
    key: 'armhole',
    label: 'Armhole',
    hint: 'Highest shoulder point straight down to the underarm',
  },
  { key: 'neckWidth', label: 'Neck width', hint: 'Neck opening, side to side' },
  { key: 'frontNeckDepth', label: 'Front neck', hint: 'Depth of the front neckline' },
  { key: 'backNeckDepth', label: 'Back neck', hint: 'Depth of the back neckline' },
  { key: 'sleeveLength', label: 'Sleeve', hint: 'Top of the sleeve cap to the hem' },
  { key: 'bicep', label: 'Bicep', hint: 'Full width of the flat sleeve at the underarm' },
  {
    key: 'capHeight',
    label: 'Cap height',
    hint: 'Top of the sleeve cap down to the underarm line',
  },
  { key: 'sleeveOpening', label: 'Sleeve hem', hint: 'Full width of the flat sleeve at the hem' },
  { key: 'collarLength', label: 'Collar length', hint: 'Length of the collar strip' },
  { key: 'collarHeight', label: 'Collar height', hint: 'Unfolded height of the collar strip' },
];

type Row = { label: string } & Record<SizeMeasurement, string>;

const toRows = (chart: SizeChart): Row[] =>
  chart.sizes.map(
    (size) =>
      ({
        label: size.label,
        ...Object.fromEntries(COLUMNS.map(({ key }) => [key, String(size[key])])),
      }) as Row,
  );

export function SizeChartPage({ session }: { session: Session }) {
  const editable = session.role !== 'customer';
  const [chart, setChart] = useState<SizeChart | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState(0);
  const [active, setActive] = useState<SizeMeasurement>('chest');
  const compact = useMedia('(max-width: 1000px)');

  function show(next: SizeChart) {
    setChart(next);
    setRows(toRows(next));
    setCurrent((index) => (index < next.sizes.length ? index : 0));
  }
  useEffect(() => {
    api
      .sizeChart()
      .then(show)
      .catch((e: unknown) => setError(errorText(e, 'Could not load the size chart.')));
  }, []);

  const edit = (index: number, key: keyof Row, value: string) => {
    setSaved(false);
    setRows((all) => all.map((row, i) => (i === index ? { ...row, [key]: value } : row)));
  };

  async function save() {
    setError('');
    for (const row of rows) {
      if (!row.label.trim()) return setError('Every size needs a name.');
      for (const { key, label } of COLUMNS) {
        const value = Number(row[key]);
        if (!(value >= 0.5 && value <= 200))
          return setError(`Size ${row.label}: enter ${label.toLowerCase()} in cm (0.5 to 200).`);
      }
    }
    setBusy(true);
    try {
      show(
        await api.saveSizeChart(
          rows.map((row) => ({
            label: row.label.trim(),
            ...(Object.fromEntries(COLUMNS.map(({ key }) => [key, Number(row[key])])) as Record<
              SizeMeasurement,
              number
            >),
          })),
        ),
      );
      setSaved(true);
    } catch (e) {
      setError(errorText(e, 'Could not save the size chart.'));
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (!window.confirm('Delete your size chart and go back to the generic sizes?')) return;
    setBusy(true);
    try {
      show(await api.resetSizeChart());
      setSaved(false);
    } catch (e) {
      setError(errorText(e, 'Could not reset the size chart.'));
    } finally {
      setBusy(false);
    }
  }

  function addSize() {
    setSaved(false);
    setCurrent(rows.length);
    setRows([...rows, { ...rows[rows.length - 1], label: '' }]);
  }
  function removeSize(index: number) {
    setSaved(false);
    setRows(rows.filter((_, i) => i !== index));
    setCurrent((i) => Math.max(0, i >= index ? i - 1 : i));
  }

  const row = rows[current];
  const info = COLUMNS.find(({ key }) => key === active)!;
  const numbers = Object.fromEntries(COLUMNS.map(({ key }) => [key, Number(row?.[key])])) as Record<
    SizeMeasurement,
    number
  >;

  return (
    <>
      <PageHeader
        title="Size chart"
        description="Your pattern measurements in centimetres. Every new cutting sheet and player file is drawn from these."
        actions={
          editable && (
            <>
              {chart?.confirmed && (
                <button className="btn btn-ghost" disabled={busy} onClick={() => void reset()}>
                  Use generic sizes
                </button>
              )}
              <button
                className="btn btn-primary"
                disabled={busy || !chart}
                onClick={() => void save()}
              >
                {busy ? 'Saving…' : 'Save size chart'}
              </button>
            </>
          )
        }
      />
      <ErrorBanner message={error} onClose={() => setError('')} />
      {saved && (
        <Alert tone="success" onClose={() => setSaved(false)}>
          Size chart saved. Existing designs use it the next time their files are rebuilt.
        </Alert>
      )}
      {chart && !chart.confirmed && (
        <Alert tone="warning" title="These are generic sizes, not your patterns">
          Replace them with your own measurements before cutting fabric. Saving marks them as yours.
        </Alert>
      )}
      {row && (
        <div className="size-layout">
          <aside className="size-diagram">
            <div className="mat">
              <PatternDiagram values={numbers} active={active} label={info.label} />
            </div>
            <p>
              <strong>
                {info.label}, size {row.label || '…'}
              </strong>
              {info.hint}.
            </p>
          </aside>

          <section className="card size-card">
            <header className="card-header">
              <div>
                <h2>Measurements (cm)</h2>
                <p>
                  Measure to the cutting line, so seam allowance is included. The print adds 0.5 cm
                  of bleed outside it.
                </p>
              </div>
              {chart?.confirmed && chart.updatedAt && (
                <small className="muted">Updated {formatDate(chart.updatedAt)}</small>
              )}
            </header>
            {compact ? (
              <div className="card-body">
                <div className="size-chips" role="tablist" aria-label="Size">
                  {rows.map((entry, i) => (
                    <button
                      key={i}
                      role="tab"
                      aria-selected={i === current}
                      className={i === current ? 'active' : ''}
                      onClick={() => setCurrent(i)}
                    >
                      {entry.label || 'New'}
                    </button>
                  ))}
                  {editable && (
                    <button aria-label="Add size" disabled={rows.length >= 30} onClick={addSize}>
                      <Icon name="plus" />
                    </button>
                  )}
                </div>
                <div className="size-fields">
                  <label className="field">
                    <span className="field-label">Size name</span>
                    <input
                      maxLength={12}
                      disabled={!editable}
                      value={row.label}
                      onChange={(e) => edit(current, 'label', e.target.value)}
                    />
                  </label>
                  {COLUMNS.map(({ key, label }) => (
                    <label key={key} className={`field ${key === active ? 'is-active' : ''}`}>
                      <span className="field-label">{label}</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.1"
                        disabled={!editable}
                        value={row[key]}
                        onFocus={() => setActive(key)}
                        onChange={(e) => edit(current, key, e.target.value)}
                      />
                    </label>
                  ))}
                </div>
                {editable && rows.length > 1 && (
                  <button
                    className="btn btn-ghost btn-sm danger"
                    onClick={() => removeSize(current)}
                  >
                    Remove size {row.label}
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="table-wrap">
                  <table className="table size-table">
                    <thead>
                      <tr>
                        <th>Size</th>
                        {COLUMNS.map(({ key, label, hint }) => (
                          <th key={key} title={hint} className={key === active ? 'is-active' : ''}>
                            {label}
                          </th>
                        ))}
                        {editable && <th aria-label="Remove" />}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((entry, i) => (
                        <tr key={i} className={i === current ? 'is-current' : ''}>
                          <td>
                            <input
                              aria-label={`Size ${i + 1} name`}
                              maxLength={12}
                              disabled={!editable}
                              value={entry.label}
                              onFocus={() => setCurrent(i)}
                              onChange={(e) => edit(i, 'label', e.target.value)}
                            />
                          </td>
                          {COLUMNS.map(({ key, label }) => (
                            <td key={key}>
                              <input
                                aria-label={`${entry.label} ${label}`}
                                type="number"
                                step="0.1"
                                min="0.5"
                                max="200"
                                disabled={!editable}
                                value={entry[key]}
                                onFocus={() => {
                                  setCurrent(i);
                                  setActive(key);
                                }}
                                onChange={(e) => edit(i, key, e.target.value)}
                              />
                            </td>
                          ))}
                          {editable && (
                            <td>
                              <button
                                className="icon-btn"
                                aria-label={`Remove size ${entry.label}`}
                                disabled={rows.length === 1}
                                onClick={() => removeSize(i)}
                              >
                                <Icon name="close" />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {editable && (
                  <div className="card-foot">
                    <button
                      className="btn btn-secondary btn-sm"
                      disabled={rows.length >= 30}
                      onClick={addSize}
                    >
                      <Icon name="plus" />
                      Add size
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}
