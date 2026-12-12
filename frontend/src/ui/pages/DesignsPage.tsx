import { useCallback, useEffect, useState } from 'react';
import { api, saveFile } from '../../api';
import type { Query } from '../../api';
import type { DesignPage, DesignStatus, Session } from '../../types';
import { DESIGN_STATUSES } from '../../types';
import {
  AuthedImage,
  EmptyState,
  ErrorBanner,
  JobProgress,
  Pagination,
  StatusBadge,
} from '../components';
import type { Route } from '../lib';
import {
  errorText,
  formatDay,
  isActive,
  navigate,
  statusLabel,
  timeAgo,
  useDebounced,
  useInterval,
  useQueryState,
} from '../lib';

const SORT_OPTIONS = [
  { value: '-createdAt', label: 'Newest first' },
  { value: 'createdAt', label: 'Oldest first' },
  { value: '-updatedAt', label: 'Recently updated' },
  { value: 'title', label: 'Title A–Z' },
  { value: '-title', label: 'Title Z–A' },
  { value: 'status', label: 'Status' },
];

export function DesignsPage({ route, session }: { route: Route; session: Session }) {
  const query = useQueryState(route);
  const reviewer = session.role !== 'customer';
  const [search, setSearch] = useState(query.get('q'));
  const debouncedSearch = useDebounced(search);
  const [data, setData] = useState<DesignPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  const status = query.get('status');
  const filters: Query = {
    page: Number(query.get('page', '1')) || 1,
    pageSize: Number(query.get('pageSize', '10')) || 10,
    q: query.get('q'),
    status: status ? status.split(',') : undefined,
    garmentType: query.get('garmentType'),
    from: query.get('from'),
    to: query.get('to'),
    hasOutput: query.get('hasOutput'),
    sort: query.get('sort', '-createdAt'),
  };
  const filterKey = JSON.stringify(filters);

  // Push the debounced search box into the URL.
  useEffect(() => {
    if (debouncedSearch !== query.get('q')) query.set({ q: debouncedSearch });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        setData(await api.list(JSON.parse(filterKey) as Query));
        setError('');
      } catch (e) {
        setError(errorText(e, 'Could not load designs.'));
      } finally {
        setLoading(false);
      }
    },
    [filterKey],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const hasActive = Boolean(data?.items.some((d) => isActive(d.status)));
  useInterval(() => void load(true), 2500, hasActive);

  const totalAll = Object.values(data?.statusCounts ?? {}).reduce((a, b) => a + (b ?? 0), 0);
  const activeFilters = ['q', 'status', 'garmentType', 'from', 'to', 'hasOutput'].filter((key) =>
    Boolean(query.get(key)),
  ).length;

  async function exportCsv() {
    setExporting(true);
    try {
      saveFile(await api.exportDesigns({ ...filters, page: undefined, pageSize: undefined }));
    } catch (e) {
      setError(errorText(e, 'Could not export designs.'));
    } finally {
      setExporting(false);
    }
  }

  async function downloadPsd(id: string) {
    try {
      saveFile(await api.file(id, 'psd'));
    } catch (e) {
      setError(errorText(e, 'Could not download the PSD.'));
    }
  }

  return (
    <section className="explorer">
      <div className="page-heading">
        <div>
          <div className="eyebrow">RECORDS</div>
          <h1>{reviewer ? 'All designs' : 'My designs'}</h1>
          <p>Every mockup, its generated cutouts and Photoshop files, with full history.</p>
        </div>
        <div className="heading-actions">
          <button className="secondary" disabled={exporting} onClick={() => void exportCsv()}>
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
          <a className="primary as-link" href="#/new">
            New design <span>＋</span>
          </a>
        </div>
      </div>

      <div className="chips" role="tablist" aria-label="Filter by status">
        <button
          role="tab"
          aria-selected={!status}
          className={!status ? 'chip active' : 'chip'}
          onClick={() => query.set({ status: undefined })}
        >
          All <span>{totalAll}</span>
        </button>
        {DESIGN_STATUSES.map((s: DesignStatus) => (
          <button
            key={s}
            role="tab"
            aria-selected={status === s}
            className={status === s ? `chip active chip-${s}` : `chip chip-${s}`}
            onClick={() => query.set({ status: status === s ? undefined : s })}
          >
            {statusLabel[s]} <span>{data?.statusCounts[s] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <label className="search">
          <span aria-hidden>⌕</span>
          <input
            type="search"
            placeholder="Search title, order ref, brief or ID…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search designs"
          />
        </label>
        <select
          aria-label="Garment type"
          value={query.get('garmentType')}
          onChange={(e) => query.set({ garmentType: e.target.value })}
        >
          <option value="">All garment types</option>
          {data?.garmentTypes.map((type) => (
            <option key={type}>{type}</option>
          ))}
        </select>
        <select
          aria-label="Files"
          value={query.get('hasOutput')}
          onChange={(e) => query.set({ hasOutput: e.target.value })}
        >
          <option value="">Any files</option>
          <option value="true">With PSD</option>
          <option value="false">Without PSD</option>
        </select>
        <label className="date-field">
          From
          <input
            type="date"
            value={query.get('from')}
            onChange={(e) => query.set({ from: e.target.value })}
          />
        </label>
        <label className="date-field">
          To
          <input
            type="date"
            value={query.get('to')}
            onChange={(e) => query.set({ to: e.target.value })}
          />
        </label>
        <select
          aria-label="Sort"
          value={query.get('sort', '-createdAt')}
          onChange={(e) => query.set({ sort: e.target.value })}
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        {activeFilters > 0 && (
          <button
            className="text-button"
            onClick={() => {
              setSearch('');
              navigate(route.path, undefined, true);
            }}
          >
            Clear filters ({activeFilters})
          </button>
        )}
      </div>

      <ErrorBanner message={error} onClose={() => setError('')} />

      <div className={`table-wrap ${loading ? 'is-loading' : ''}`}>
        {data && data.items.length > 0 ? (
          <table className="data-table">
            <thead>
              <tr>
                <th>Design</th>
                <th>Status</th>
                <th>Version</th>
                <th>Pieces</th>
                {reviewer && <th>Customer</th>}
                <th>Created</th>
                <th>Updated</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data.items.map((d) => (
                <tr key={d._id} className="clickable" onClick={() => navigate(`/designs/${d._id}`)}>
                  <td>
                    <div className="design-cell">
                      {d.output || d.assets.length ? (
                        <AuthedImage
                          designId={d._id}
                          type="thumbnail"
                          version={d.output?.version}
                          alt=""
                          className="thumb"
                        />
                      ) : (
                        <div className="thumb image-fallback">＋</div>
                      )}
                      <div>
                        <a
                          href={`#/designs/${d._id}`}
                          onClick={(e) => e.stopPropagation()}
                          className="design-title"
                        >
                          {d.title}
                        </a>
                        <small>
                          {d.garmentType}
                          {d.orderReference ? ` · ${d.orderReference}` : ''}
                        </small>
                      </div>
                    </div>
                  </td>
                  <td>
                    <StatusBadge status={d.status} />
                    {isActive(d.status) && <JobProgress design={d} compact />}
                    {d.status === 'failed' && d.failureMessage && (
                      <small className="cell-error" title={d.failureMessage}>
                        {d.failureMessage}
                      </small>
                    )}
                  </td>
                  <td>{d.output ? `v${d.output.version}` : '—'}</td>
                  <td>
                    {d.output
                      ? d.output.layeredPieces
                        ? d.output.pieceCount
                        : 'Single layer'
                      : '—'}
                  </td>
                  {reviewer && <td className="mono">{d.customerId}</td>}
                  <td title={new Date(d.createdAt).toLocaleString()}>{formatDay(d.createdAt)}</td>
                  <td title={new Date(d.updatedAt).toLocaleString()}>{timeAgo(d.updatedAt)}</td>
                  <td className="row-actions">
                    {d.output && (
                      <button
                        className="text-button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void downloadPsd(d._id);
                        }}
                      >
                        PSD ↓
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          !loading && (
            <EmptyState
              title={activeFilters ? 'No designs match these filters' : 'No designs yet'}
              action={
                activeFilters ? undefined : (
                  <a className="primary as-link" href="#/new">
                    Upload a mockup <span>↗</span>
                  </a>
                )
              }
            >
              {activeFilters
                ? 'Try a different search or clear the filters.'
                : 'Upload a jersey mockup and brief to generate print-ready cutouts.'}
            </EmptyState>
          )
        )}
        {loading && !data && <div className="page-loading">Loading designs…</div>}
      </div>

      {data && data.total > 0 && (
        <Pagination
          page={data.page}
          totalPages={data.totalPages}
          total={data.total}
          pageSize={data.pageSize}
          noun="designs"
          onPage={(page) => query.set({ page }, false)}
          onPageSize={(pageSize) => query.set({ pageSize })}
        />
      )}
    </section>
  );
}
