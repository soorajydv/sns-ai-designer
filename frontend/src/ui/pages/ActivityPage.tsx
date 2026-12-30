import { useCallback, useEffect, useState } from 'react';
import { api, saveFile } from '../../api';
import type { Query } from '../../api';
import type { ActivityAction, ActivityPage as ActivityPageData, Session } from '../../types';
import { ACTIVITY_ACTIONS } from '../../types';
import { Alert, EmptyState, ErrorBanner, PageHeader, Pagination } from '../components';
import { Icon } from '../icons';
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

const GROUPS: Array<{ key: string; label: string; actions: ActivityAction[] }> = [
  {
    key: 'generation',
    label: 'Generation',
    actions: [
      'design.queued',
      'design.processing-started',
      'design.generated',
      'design.failed',
      'design.regenerated',
      'design.logo-uploaded',
      'players.requested',
      'players.generated',
    ],
  },
  {
    key: 'review',
    label: 'Review',
    actions: [
      'design.components-updated',
      'design.psd-rebuilt',
      'design.marks-updated',
      'design.approved',
      'design.revision-requested',
    ],
  },
  {
    key: 'sharing',
    label: 'Downloads & sharing',
    actions: [
      'file.downloaded',
      'share.created',
      'share.revoked',
      'share.viewed',
      'share.downloaded',
    ],
  },
  {
    key: 'records',
    label: 'Edits',
    actions: ['design.created', 'design.updated', 'design.image-uploaded'],
  },
];

const FILTER_KEYS = ['q', 'action', 'actorType', 'designId', 'from', 'to'];

export function ActivityPage({ route, session }: { route: Route; session: Session }) {
  const query = useQueryState(route);
  const [search, setSearch] = useState(query.get('q'));
  const debouncedSearch = useDebounced(search);
  const [data, setData] = useState<ActivityPageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showMore, setShowMore] = useState(
    Boolean(query.get('from') || query.get('to') || query.get('actorType')),
  );

  const groupKey = query.get('group');
  const group = GROUPS.find((g) => g.key === groupKey);
  const action = query.get('action');
  const filters: Query = {
    page: Number(query.get('page', '1')) || 1,
    pageSize: Number(query.get('pageSize', '20')) || 20,
    q: query.get('q'),
    action: action ? [action] : group?.actions,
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
      setError(errorText(e, 'Could not load the activity log.'));
    } finally {
      setLoading(false);
    }
  }, [filterKey]);
  useEffect(() => {
    void load();
  }, [load]);

  const counts = data?.actionCounts ?? {};
  const allCount = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  const groupCount = (actions: ActivityAction[]) =>
    actions.reduce((sum, a) => sum + (counts[a] ?? 0), 0);
  const activeFilters = FILTER_KEYS.filter((key) => query.get(key)).length;
  const actionOptions = group ? group.actions : ACTIVITY_ACTIONS;

  function clearFilters() {
    setSearch('');
    const params = new URLSearchParams();
    if (groupKey) params.set('group', groupKey);
    navigate(route.path, params, true);
  }

  async function exportCsv() {
    try {
      saveFile(await api.exportActivities({ ...filters, page: undefined, pageSize: undefined }));
    } catch (e) {
      setError(errorText(e, 'Could not export the activity log.'));
    }
  }

  return (
    <>
      <PageHeader
        title="Activity log"
        description={`A record of every upload, generation, review, download and printer visit${
          session.role === 'customer' ? ' on your designs' : ' across your organisation'
        }.`}
        actions={
          <button
            className="btn btn-secondary"
            disabled={!data?.total}
            onClick={() => void exportCsv()}
            title="Download the filtered log as a spreadsheet"
          >
            <Icon name="export" />
            Export CSV
          </button>
        }
      />

      <section className="card">
        <div className="tabs tabs-underline" role="tablist" aria-label="Event category">
          <button
            role="tab"
            aria-selected={!group}
            className={!group ? 'active' : ''}
            onClick={() => query.set({ group: undefined, action: undefined })}
          >
            All events <span className="count">{allCount}</span>
          </button>
          {GROUPS.map((g) => (
            <button
              key={g.key}
              role="tab"
              aria-selected={group?.key === g.key}
              className={group?.key === g.key ? 'active' : ''}
              onClick={() => query.set({ group: g.key, action: undefined })}
            >
              {g.label} <span className="count">{groupCount(g.actions)}</span>
            </button>
          ))}
        </div>

        <div className="toolbar">
          <label className="search">
            <Icon name="search" />
            <input
              type="search"
              placeholder="Search by design name, message or user"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search activity"
            />
          </label>
          <select
            aria-label="Event type"
            value={action}
            onChange={(e) => query.set({ action: e.target.value })}
          >
            <option value="">
              {group ? `All ${group.label.toLowerCase()} events` : 'All event types'}
            </option>
            {actionOptions.map((a) => (
              <option key={a} value={a}>
                {actionLabel[a]} ({counts[a] ?? 0})
              </option>
            ))}
          </select>
          <select
            aria-label="Sort"
            value={query.get('sort', '-createdAt')}
            onChange={(e) => query.set({ sort: e.target.value })}
          >
            <option value="-createdAt">Newest first</option>
            <option value="createdAt">Oldest first</option>
          </select>
          <button
            className={`btn btn-secondary ${showMore ? 'is-on' : ''}`}
            aria-expanded={showMore}
            onClick={() => setShowMore((s) => !s)}
          >
            <Icon name="filter" />
            Filters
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
              Done by
              <select
                value={query.get('actorType')}
                onChange={(e) => query.set({ actorType: e.target.value })}
              >
                <option value="">Anyone</option>
                <option value="user">People</option>
                <option value="system">System</option>
                <option value="share-link">Printer links</option>
              </select>
            </label>
            <label className="inline-field">
              From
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
          </div>
        )}

        {query.get('designId') && (
          <Alert
            tone="info"
            action={
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => query.set({ designId: undefined })}
              >
                Show all designs
              </button>
            }
          >
            Showing events for one design only.
          </Alert>
        )}

        <ErrorBanner message={error} onClose={() => setError('')} />

        <div className={`table-wrap ${loading ? 'is-loading' : ''}`}>
          {data && data.items.length > 0 ? (
            <table className="table table-stack">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Event</th>
                  <th>Design</th>
                  <th>Done by</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((a) => (
                  <tr key={a._id}>
                    <td data-label="When" className="nowrap" title={formatDate(a.createdAt)}>
                      {timeAgo(a.createdAt)}
                      <small className="cell-sub">{formatDate(a.createdAt)}</small>
                    </td>
                    <td data-label="Event" className="stack-title">
                      <span className={`event event-${actionTone(a.action)}`}>
                        <i />
                        {actionLabel[a.action] ?? a.action}
                      </span>
                    </td>
                    <td data-label="Design">
                      <a href={`#/designs/${a.designId}`} className="design-name">
                        {a.designTitle}
                      </a>
                      {!query.get('designId') && (
                        <button
                          className="link-btn cell-sub"
                          onClick={() => query.set({ designId: a.designId })}
                        >
                          Only this design
                        </button>
                      )}
                    </td>
                    <td data-label="Done by">
                      {a.actorType === 'user' ? (
                        <>
                          <span className="mono">{a.actorId}</span>
                          {a.actorRole && <small className="cell-sub">{a.actorRole}</small>}
                        </>
                      ) : a.actorType === 'system' ? (
                        'System'
                      ) : (
                        'Printer link'
                      )}
                    </td>
                    <td data-label="Details" className="message-cell">
                      {a.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            !loading && (
              <EmptyState
                icon="activity"
                title={activeFilters ? 'No events match your filters' : 'No activity yet'}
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
                  : 'Events appear here as designs are created, generated, reviewed and shared.'}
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
    </>
  );
}
