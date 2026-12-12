import { useCallback, useEffect, useState } from 'react';
import { api, saveFile } from '../../api';
import type { Query } from '../../api';
import type { DesignPage, Session } from '../../types';
import {
  AuthedImage,
  EmptyState,
  ErrorBanner,
  JobProgress,
  PageHeader,
  Pagination,
  StatusBadge,
} from '../components';
import { Icon } from '../icons';
import type { Route } from '../lib';
import {
  STATUS_GROUPS,
  errorText,
  formatDate,
  isActive,
  navigate,
  timeAgo,
  useDebounced,
  useInterval,
  useQueryState,
} from '../lib';

const SORT_OPTIONS = [
  { value: '-updatedAt', label: 'Recently updated' },
  { value: '-createdAt', label: 'Newest first' },
  { value: 'createdAt', label: 'Oldest first' },
  { value: 'title', label: 'Name A–Z' },
  { value: '-title', label: 'Name Z–A' },
];

const FILTER_KEYS = ['q', 'view', 'garmentType', 'from', 'to', 'hasOutput'];

export function DesignsPage({ route, session }: { route: Route; session: Session }) {
  const query = useQueryState(route);
  const reviewer = session.role !== 'customer';
  const [search, setSearch] = useState(query.get('q'));
  const debouncedSearch = useDebounced(search);
  const [data, setData] = useState<DesignPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [showMore, setShowMore] = useState(
    Boolean(query.get('from') || query.get('to') || query.get('hasOutput')),
  );

  const view = query.get('view');
  const group = STATUS_GROUPS.find((g) => g.key === view);
  const filters: Query = {
    page: Number(query.get('page', '1')) || 1,
    pageSize: Number(query.get('pageSize', '10')) || 10,
    q: query.get('q'),
    status: group?.statuses,
    garmentType: query.get('garmentType'),
    from: query.get('from'),
    to: query.get('to'),
    hasOutput: query.get('hasOutput'),
    sort: query.get('sort', '-updatedAt'),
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
  useInterval(() => void load(true), 3000, hasActive);

  const counts = data?.statusCounts ?? {};
  const totalAll = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  const groupCount = (statuses: string[]) =>
    statuses.reduce((sum, s) => sum + (counts[s as keyof typeof counts] ?? 0), 0);
  const activeFilters = FILTER_KEYS.filter((key) => key !== 'view' && query.get(key)).length;

  function clearFilters() {
    setSearch('');
    const params = new URLSearchParams();
    if (view) params.set('view', view);
    navigate(route.path, params, true);
  }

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

  const isFirstRun = !loading && totalAll === 0 && activeFilters === 0;

  return (
    <>
      <PageHeader
        title={reviewer ? 'All designs' : 'My designs'}
        description={
          reviewer
            ? 'Every order in your organisation. Open a design to check its pieces and approve it for print.'
            : 'Your uploaded mockups and their print files. Open a design to download or share it.'
        }
        actions={
          <>
            <button
              className="btn btn-secondary"
              disabled={exporting || totalAll === 0}
              onClick={() => void exportCsv()}
              title="Download the filtered list as a spreadsheet"
            >
              <Icon name="export" />
              {exporting ? 'Exporting…' : 'Export CSV'}
            </button>
            <a className="btn btn-primary" href="#/new">
              <Icon name="plus" />
              New design
            </a>
          </>
        }
      />

      {isFirstRun ? (
        <FirstRun />
      ) : (
        <section className="card">
          <div className="tabs tabs-underline" role="tablist" aria-label="Filter by stage">
            <button
              role="tab"
              aria-selected={!group}
              className={!group ? 'active' : ''}
              onClick={() => query.set({ view: undefined })}
            >
              All <span className="count">{totalAll}</span>
            </button>
            {STATUS_GROUPS.map((g) => (
              <button
                key={g.key}
                role="tab"
                aria-selected={group?.key === g.key}
                className={group?.key === g.key ? 'active' : ''}
                onClick={() => query.set({ view: g.key })}
              >
                {g.label} <span className="count">{groupCount(g.statuses)}</span>
              </button>
            ))}
          </div>

          <div className="toolbar">
            <label className="search">
              <Icon name="search" />
              <input
                type="search"
                placeholder="Search by name, order number or brief"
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
              <option value="">All garments</option>
              {data?.garmentTypes.map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
            <select
              aria-label="Sort by"
              value={query.get('sort', '-updatedAt')}
              onChange={(e) => query.set({ sort: e.target.value })}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <button
              className={`btn btn-secondary ${showMore ? 'is-on' : ''}`}
              aria-expanded={showMore}
              onClick={() => setShowMore((s) => !s)}
            >
              <Icon name="filter" />
              More filters
            </button>
            {activeFilters > 0 && (
              <button className="btn btn-ghost" onClick={clearFilters}>
                Clear filters ({activeFilters})
              </button>
            )}
          </div>

          {showMore && (
            <div className="toolbar toolbar-extra">
              <label className="inline-field">
                Created from
                <input
                  type="date"
                  value={query.get('from')}
                  onChange={(e) => query.set({ from: e.target.value })}
                />
              </label>
              <label className="inline-field">
                to
                <input
                  type="date"
                  value={query.get('to')}
                  onChange={(e) => query.set({ to: e.target.value })}
                />
              </label>
              <label className="inline-field">
                Print files
                <select
                  value={query.get('hasOutput')}
                  onChange={(e) => query.set({ hasOutput: e.target.value })}
                >
                  <option value="">Any</option>
                  <option value="true">Ready to download</option>
                  <option value="false">Not generated yet</option>
                </select>
              </label>
            </div>
          )}

          <ErrorBanner message={error} onClose={() => setError('')} />

          <div className={`table-wrap ${loading ? 'is-loading' : ''}`}>
            {data && data.items.length > 0 ? (
              <table className="table">
                <thead>
                  <tr>
                    <th>Design</th>
                    <th>Status</th>
                    <th className="hide-sm">Pieces</th>
                    {reviewer && <th className="hide-md">Customer</th>}
                    <th className="hide-sm">Last updated</th>
                    <th className="col-actions">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((d) => (
                    <tr
                      key={d._id}
                      className="row-link"
                      onClick={() => navigate(`/designs/${d._id}`)}
                    >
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
                            <div className="thumb image-fallback">
                              <Icon name="image" />
                            </div>
                          )}
                          <div className="design-cell-text">
                            <a
                              href={`#/designs/${d._id}`}
                              onClick={(e) => e.stopPropagation()}
                              className="design-name"
                            >
                              {d.title}
                            </a>
                            <small>
                              {d.garmentType}
                              {d.orderReference ? ` · ${d.orderReference}` : ''}
                              {d.output ? ` · v${d.output.version}` : ''}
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
                      <td className="hide-sm">
                        {d.output ? (
                          d.output.layeredPieces ? (
                            `${d.output.pieceCount} layers`
                          ) : (
                            'Single layer'
                          )
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      {reviewer && <td className="hide-md mono">{d.customerId}</td>}
                      <td className="hide-sm" title={formatDate(d.updatedAt)}>
                        {timeAgo(d.updatedAt)}
                      </td>
                      <td className="col-actions">
                        {d.output ? (
                          <button
                            className="btn btn-secondary btn-sm"
                            title="Download the layered Photoshop file"
                            onClick={(e) => {
                              e.stopPropagation();
                              void downloadPsd(d._id);
                            }}
                          >
                            <Icon name="download" />
                            PSD
                          </button>
                        ) : (
                          <Icon name="right" />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              !loading && (
                <EmptyState
                  icon="search"
                  title={
                    activeFilters ? 'No designs match your filters' : 'Nothing in this list yet'
                  }
                  action={
                    activeFilters > 0 && (
                      <button className="btn btn-secondary" onClick={clearFilters}>
                        Clear filters
                      </button>
                    )
                  }
                >
                  {activeFilters
                    ? 'Try another search term or a wider date range.'
                    : 'Designs move here automatically as they reach this stage.'}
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
      )}
    </>
  );
}

function FirstRun() {
  const steps = [
    {
      icon: 'upload' as const,
      title: 'Upload your mockup',
      text: 'A clear image of the garment, front and back if you have them.',
    },
    {
      icon: 'sparkle' as const,
      title: 'AI draws the pieces',
      text: 'Front, back, sleeves and collar laid out flat with your artwork.',
    },
    {
      icon: 'check' as const,
      title: 'Check and approve',
      text: 'Confirm each piece. Regenerate if anything looks wrong.',
    },
    {
      icon: 'printer' as const,
      title: 'Send to your printer',
      text: 'Share a link with a layered PSD and a ready-to-print PDF.',
    },
  ];
  return (
    <section className="card first-run">
      <div className="first-run-head">
        <h2>Create your first design</h2>
        <p>Four steps from a garment mockup to files your printer can use.</p>
      </div>
      <ol className="how-steps">
        {steps.map((step, i) => (
          <li key={step.title}>
            <span className="how-icon">
              <Icon name={step.icon} size={18} />
            </span>
            <span className="how-num">Step {i + 1}</span>
            <strong>{step.title}</strong>
            <p>{step.text}</p>
          </li>
        ))}
      </ol>
      <a className="btn btn-primary btn-lg" href="#/new">
        <Icon name="upload" />
        Upload a mockup
      </a>
    </section>
  );
}
