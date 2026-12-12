import { useCallback, useEffect, useState } from 'react';
import { api, saveFile } from '../../api';
import type { Query } from '../../api';
import type { ActivityAction, ActivityPage as ActivityPageData, Session } from '../../types';
import { ACTIVITY_ACTIONS } from '../../types';
import { EmptyState, ErrorBanner, Pagination } from '../components';
import type { Route } from '../lib';
import {
  actionLabel,
  actionTone,
  errorText,
  formatDate,
  navigate,
  timeAgo,
  useDebounced,
  useQueryState,
} from '../lib';

const GROUPS: Array<{ label: string; actions: ActivityAction[] }> = [
  {
    label: 'Generation',
    actions: [
      'design.queued',
      'design.processing-started',
      'design.generated',
      'design.failed',
      'design.regenerated',
    ],
  },
  {
    label: 'Review',
    actions: [
      'design.components-updated',
      'design.psd-rebuilt',
      'design.approved',
      'design.revision-requested',
    ],
  },
  { label: 'Records', actions: ['design.created', 'design.updated', 'design.image-uploaded'] },
  {
    label: 'Files & sharing',
    actions: [
      'file.downloaded',
      'share.created',
      'share.revoked',
      'share.viewed',
      'share.downloaded',
    ],
  },
];

export function ActivityPage({ route, session }: { route: Route; session: Session }) {
  const query = useQueryState(route);
  const [search, setSearch] = useState(query.get('q'));
  const debouncedSearch = useDebounced(search);
  const [data, setData] = useState<ActivityPageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const action = query.get('action');
  const filters: Query = {
    page: Number(query.get('page', '1')) || 1,
    pageSize: Number(query.get('pageSize', '20')) || 20,
    q: query.get('q'),
    action: action ? action.split(',') : undefined,
    actorType: query.get('actorType'),
    designId: query.get('designId'),
    from: query.get('from'),
    to: query.get('to'),
    sort: query.get('sort', '-createdAt'),
  };
  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    if (debouncedSearch !== query.get('q')) query.set({ q: debouncedSearch });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.activities(JSON.parse(filterKey) as Query));
      setError('');
    } catch (e) {
      setError(errorText(e, 'Could not load activity.'));
    } finally {
      setLoading(false);
    }
  }, [filterKey]);
  useEffect(() => {
    void load();
  }, [load]);

  const activeFilters = ['q', 'action', 'actorType', 'designId', 'from', 'to'].filter((key) =>
    Boolean(query.get(key)),
  ).length;
  const groupValue = GROUPS.find((g) => g.actions.join(',') === action)?.label;

  async function exportCsv() {
    try {
      saveFile(await api.exportActivities({ ...filters, page: undefined, pageSize: undefined }));
    } catch (e) {
      setError(errorText(e, 'Could not export activity.'));
    }
  }

  return (
    <section className="explorer">
      <div className="page-heading">
        <div>
          <div className="eyebrow">AUDIT TRAIL</div>
          <h1>Activity</h1>
          <p>
            Every upload, generation, review, download and share-link visit
            {session.role === 'customer' ? ' on your designs' : ' in your organisation'}.
          </p>
        </div>
        <div className="heading-actions">
          <button className="secondary" onClick={() => void exportCsv()}>
            Export CSV
          </button>
        </div>
      </div>

      <div className="chips">
        <button
          className={!action ? 'chip active' : 'chip'}
          onClick={() => query.set({ action: undefined })}
        >
          All events
        </button>
        {GROUPS.map((group) => (
          <button
            key={group.label}
            className={groupValue === group.label ? 'chip active' : 'chip'}
            onClick={() =>
              query.set({
                action: groupValue === group.label ? undefined : group.actions.join(','),
              })
            }
          >
            {group.label}{' '}
            <span>{group.actions.reduce((sum, a) => sum + (data?.actionCounts[a] ?? 0), 0)}</span>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <label className="search">
          <span aria-hidden>⌕</span>
          <input
            type="search"
            placeholder="Search design, message or user…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search activity"
          />
        </label>
        <select
          aria-label="Event type"
          value={action && !groupValue ? action : ''}
          onChange={(e) => query.set({ action: e.target.value })}
        >
          <option value="">{groupValue ? `${groupValue} (group)` : 'Any event type'}</option>
          {ACTIVITY_ACTIONS.map((a) => (
            <option key={a} value={a}>
              {actionLabel[a]} ({data?.actionCounts[a] ?? 0})
            </option>
          ))}
        </select>
        <select
          aria-label="Actor"
          value={query.get('actorType')}
          onChange={(e) => query.set({ actorType: e.target.value })}
        >
          <option value="">Anyone</option>
          <option value="user">People</option>
          <option value="system">System</option>
          <option value="share-link">Share links</option>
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
          <option value="-createdAt">Newest first</option>
          <option value="createdAt">Oldest first</option>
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
      {query.get('designId') && (
        <div className="filter-note">
          Showing one design only.{' '}
          <button className="text-button" onClick={() => query.set({ designId: undefined })}>
            Show all designs
          </button>
        </div>
      )}

      <ErrorBanner message={error} onClose={() => setError('')} />

      <div className={`table-wrap ${loading ? 'is-loading' : ''}`}>
        {data && data.items.length > 0 ? (
          <table className="data-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Event</th>
                <th>Design</th>
                <th>By</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((a) => (
                <tr key={a._id}>
                  <td title={formatDate(a.createdAt)} className="nowrap">
                    {timeAgo(a.createdAt)}
                    <small>{formatDate(a.createdAt)}</small>
                  </td>
                  <td>
                    <span className={`event event-${actionTone(a.action)}`}>
                      {actionLabel[a.action] ?? a.action}
                    </span>
                  </td>
                  <td>
                    <a href={`#/designs/${a.designId}`} className="design-title">
                      {a.designTitle}
                    </a>
                    <button
                      className="text-button filter-link"
                      title="Only this design"
                      onClick={() => query.set({ designId: a.designId })}
                    >
                      filter
                    </button>
                  </td>
                  <td>
                    {a.actorType === 'user' ? (
                      <>
                        <span className="mono">{a.actorId}</span>
                        {a.actorRole && <small>{a.actorRole}</small>}
                      </>
                    ) : a.actorType === 'system' ? (
                      'System'
                    ) : (
                      'Share link'
                    )}
                  </td>
                  <td className="message-cell">{a.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          !loading && (
            <EmptyState title={activeFilters ? 'No events match these filters' : 'No activity yet'}>
              {activeFilters
                ? 'Try a wider date range or clear the filters.'
                : 'Events appear here as designs are created, generated and shared.'}
            </EmptyState>
          )
        )}
        {loading && !data && <div className="page-loading">Loading activity…</div>}
      </div>

      {data && data.total > 0 && (
        <Pagination
          page={data.page}
          totalPages={data.totalPages}
          total={data.total}
          pageSize={data.pageSize}
          noun="events"
          onPage={(page) => query.set({ page }, false)}
          onPageSize={(pageSize) => query.set({ pageSize })}
        />
      )}
    </section>
  );
}
