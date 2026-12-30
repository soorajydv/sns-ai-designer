import { useEffect, useState } from 'react';
import { api, saveFile } from '../api';
import type { GarmentDesign, Player, SizeChart } from '../types';
import { Alert, EmptyState, Modal } from './components';
import { Icon } from './icons';
import { errorText } from './lib';

const blank = (size: string): Player => ({ name: '', number: '', size, quantity: 1 });

/** Reads rows copied from Excel or Sheets, or a CSV file. Columns: name, number, size, quantity. */
function parsePlayers(text: string, sizes: string[]): Player[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return [];
  const separator = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
  const cells = lines.map((line) =>
    line.split(separator).map((cell) => cell.trim().replace(/^"(.*)"$/, '$1')),
  );
  const order = { name: 0, number: 1, size: 2, quantity: 3 };
  const header = cells[0].map((cell) => cell.toLowerCase());
  if (
    header.some((cell) => /^(player|name|player name|size|number|no\.?|qty|quantity)$/.test(cell))
  ) {
    const find = (pattern: RegExp) => header.findIndex((cell) => pattern.test(cell));
    order.number = find(/number|^no\.?$|^#$/);
    order.size = find(/size/);
    order.quantity = find(/qty|quantity|pcs/);
    order.name = header.findIndex((cell, i) => i !== order.number && /name|player/.test(cell));
    cells.shift();
  }
  const key = (value: string) =>
    value
      .toUpperCase()
      .replace(/^2XL$/, 'XXL')
      .replace(/^XXXL$/, '3XL');
  return cells.map((row) => ({
    name: (row[order.name] ?? '').slice(0, 40),
    number: (row[order.number] ?? '').replace(/^#/, '').slice(0, 6),
    size: sizes.find((size) => key(size) === key(row[order.size] ?? '')) ?? '',
    quantity: Math.min(500, Math.max(1, Math.round(Number(row[order.quantity])) || 1)),
  }));
}

export function PlayersSection({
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
  const [chart, setChart] = useState<SizeChart | null>(null);
  const [rows, setRows] = useState<Player[]>(design.players ?? []);
  const [formats, setFormats] = useState({ png: true, psd: true });
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState('');
  const id = design._id;
  const run = design.playerRun;
  const running = run?.status === 'queued' || run?.status === 'running';
  const sizes = chart?.sizes.map((s) => s.label) ?? [];
  const defaultSize = sizes.includes('M') ? 'M' : (sizes[0] ?? '');
  const disabled = running || Boolean(busy);

  useEffect(() => {
    api
      .sizeChart()
      .then(setChart)
      .catch((e: unknown) => onError(errorText(e, 'Could not load the sizes.')));
  }, [onError]);

  if (!design.output || !design.canCorrect)
    return (
      <EmptyState icon="user" title="Player files are not available yet">
        {design.output
          ? 'Regenerate this design first; it was made before player files existed.'
          : 'Generate the cutouts first, then add the players.'}
      </EmptyState>
    );

  const edit = (index: number, changes: Partial<Player>) =>
    setRows((all) => all.map((row, i) => (i === index ? { ...row, ...changes } : row)));

  function addText(text: string) {
    const added = parsePlayers(text, sizes);
    if (!added.length) return onError('No players were found in that list.');
    const kept = rows.filter((r) => r.name || r.number);
    if (kept.length + added.length > 100) return onError('A list can hold up to 100 players.');
    onError('');
    setRows([...kept, ...added]);
    setPasting(false);
    setPasted('');
  }

  async function task(label: string, action: () => Promise<GarmentDesign | void>) {
    setBusy(label);
    onError('');
    try {
      const result = await action();
      if (result) onChange(result);
    } catch (e) {
      onError(errorText(e, 'Something went wrong. Please try again.'));
    } finally {
      setBusy('');
    }
  }

  const players = rows.filter((r) => r.name.trim() || r.number.trim());
  function valid() {
    const missing = players.find((p) => !p.size || !sizes.includes(p.size));
    if (missing) {
      onError(`Choose a size for ${missing.name || `#${missing.number}`}.`);
      return false;
    }
    return true;
  }
  const save = async () => {
    const updated = await api.savePlayers(id, players);
    setRows(updated.players ?? []);
    return updated;
  };
  const make = () =>
    task('make', async () => {
      onChange(await save());
      return api.startPlayerFiles(
        id,
        (['png', 'psd'] as const).filter((f) => formats[f]),
      );
    });

  const garments = players.reduce((sum, p) => sum + p.quantity, 0);
  const files = [...(run?.files ?? [])].sort((a, b) => a.index - b.index);
  const ready = files.filter((f) => f.png || f.psd).length;

  return (
    <div className="players">
      <div className="players-toolbar">
        <button
          className="btn btn-secondary btn-sm"
          disabled={disabled || !chart || rows.length >= 100}
          onClick={() => setRows((all) => [...all, blank(defaultSize)])}
        >
          <Icon name="plus" />
          Add player
        </button>
        <button
          className="btn btn-secondary btn-sm"
          disabled={disabled || !chart}
          onClick={() => setPasting(true)}
        >
          Paste from spreadsheet
        </button>
        <label className="btn btn-secondary btn-sm file-btn">
          Import CSV
          <input
            type="file"
            accept=".csv,.tsv,.txt,text/csv"
            disabled={disabled || !chart}
            onChange={(e) => {
              void e.target.files?.[0]?.text().then(addText);
              e.target.value = '';
            }}
          />
        </label>
        <span className="muted">
          {players.length} player{players.length === 1 ? '' : 's'} · {garments} garment
          {garments === 1 ? '' : 's'}
        </span>
      </div>

      {rows.length ? (
        <div className="table-wrap">
          <table className="table table-compact table-stack players-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Name on back</th>
                <th>Number</th>
                <th>Size</th>
                <th>Quantity</th>
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  <td className="muted stack-index">{i + 1}</td>
                  <td data-label="Name on back">
                    <input
                      aria-label={`Player ${i + 1} name`}
                      maxLength={40}
                      disabled={disabled}
                      value={row.name}
                      onChange={(e) => edit(i, { name: e.target.value })}
                    />
                  </td>
                  <td data-label="Number">
                    <input
                      aria-label={`Player ${i + 1} number`}
                      maxLength={6}
                      disabled={disabled}
                      value={row.number}
                      onChange={(e) => edit(i, { number: e.target.value })}
                    />
                  </td>
                  <td data-label="Size">
                    <select
                      aria-label={`Player ${i + 1} size`}
                      disabled={disabled}
                      value={sizes.includes(row.size) ? row.size : ''}
                      onChange={(e) => edit(i, { size: e.target.value })}
                    >
                      <option value="">Choose</option>
                      {sizes.map((size) => (
                        <option key={size}>{size}</option>
                      ))}
                    </select>
                  </td>
                  <td data-label="Quantity">
                    <input
                      aria-label={`Player ${i + 1} quantity`}
                      type="number"
                      min={1}
                      max={500}
                      disabled={disabled}
                      value={row.quantity}
                      onChange={(e) =>
                        edit(i, {
                          quantity: Math.min(500, Math.max(1, Number(e.target.value) || 1)),
                        })
                      }
                    />
                  </td>
                  <td className="stack-remove">
                    <button
                      className="icon-btn"
                      aria-label={`Remove player ${i + 1}`}
                      disabled={disabled}
                      onClick={() => setRows((all) => all.filter((_, n) => n !== i))}
                    >
                      <Icon name="close" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState icon="user" title="No players yet">
          Add players one by one, or paste the team list from a spreadsheet.
        </EmptyState>
      )}

      {chart && !chart.confirmed && (
        <Alert
          tone="warning"
          action={
            <a className="btn btn-secondary btn-sm" href="#/sizes">
              Open size chart
            </a>
          }
        >
          Files will use generic sizes until your own size chart is entered.
        </Alert>
      )}

      <div className="players-actions">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={formats.png}
            onChange={(e) => setFormats((f) => ({ ...f, png: e.target.checked }))}
          />
          <span>PNG</span>
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={formats.psd}
            onChange={(e) => setFormats((f) => ({ ...f, psd: e.target.checked }))}
          />
          <span>PSD (about 35 MB each)</span>
        </label>
        <button
          className="btn btn-secondary"
          disabled={disabled}
          onClick={() => valid() && void task('save', save)}
        >
          {busy === 'save' ? 'Saving…' : 'Save list'}
        </button>
        <button
          className="btn btn-primary"
          disabled={disabled || locked || !players.length || !(formats.png || formats.psd)}
          onClick={() => valid() && void make()}
        >
          <Icon name="layers" />
          {busy === 'make' ? 'Starting…' : 'Make one file per player'}
        </button>
      </div>

      {run && (
        <section className="player-run" aria-live="polite">
          <header>
            <div>
              <h3>Player files</h3>
              <p className="muted">{run.message}</p>
            </div>
            <div className="btn-group">
              {running && (
                <button
                  className="btn btn-ghost btn-sm danger"
                  onClick={() => void task('stop', () => api.stopPlayerFiles(id))}
                >
                  Stop
                </button>
              )}
              {!running && ready > 0 && (
                <button
                  className="btn btn-primary btn-sm"
                  disabled={Boolean(busy)}
                  onClick={() => void task('zip', async () => saveFile(await api.playerZip(id)))}
                >
                  <Icon name="download" />
                  {busy === 'zip' ? 'Preparing…' : 'Download all (ZIP)'}
                </button>
              )}
            </div>
          </header>
          {running && (
            <div className="progress-track">
              <span style={{ width: `${(100 * run.done) / Math.max(1, run.total)}%` }} />
            </div>
          )}
          {!running && run.version !== design.output.version && (
            <Alert tone="warning">
              These were made from version {run.version}. Make them again to match version{' '}
              {design.output.version}.
            </Alert>
          )}
          <ul className="file-list">
            {files.map((file) => (
              <li key={file.index} className="file-row">
                <div className="file-text">
                  <strong>{file.label}</strong>
                  <small>{file.error ?? file.stem}</small>
                </div>
                <div className="file-actions">
                  {(['png', 'psd'] as const).map(
                    (format) =>
                      file[format] && (
                        <button
                          key={format}
                          className="btn btn-secondary btn-sm"
                          disabled={Boolean(busy)}
                          onClick={() =>
                            void task(`file-${file.index}`, async () =>
                              saveFile(await api.playerFile(id, file.index, format)),
                            )
                          }
                        >
                          {format.toUpperCase()}
                        </button>
                      ),
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {pasting && (
        <Modal
          title="Paste players"
          description="Copy the rows from Excel or Google Sheets. Columns: name, number, size, quantity."
          onClose={() => setPasting(false)}
        >
          <div className="modal-body">
            <label className="field">
              <span className="field-label">Player list</span>
              <textarea
                rows={8}
                value={pasted}
                placeholder={'SOORAJ, 7, L, 1\nMARCO, 10, S, 1'}
                onChange={(e) => setPasted(e.target.value)}
              />
              <span className="field-hint">Available sizes: {sizes.join(', ')}</span>
            </label>
          </div>
          <div className="modal-actions">
            <button className="btn btn-ghost" onClick={() => setPasting(false)}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              disabled={!pasted.trim()}
              onClick={() => addText(pasted)}
            >
              Add players
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
