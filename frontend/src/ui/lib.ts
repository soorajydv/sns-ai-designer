import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActivityAction, DesignStatus } from '../types';

// ---------- Hash routing: #/path?query keeps filters in the URL (shareable, back button works) ----------

export interface Route {
  path: string;
  segments: string[];
  params: URLSearchParams;
}

function parseHash(): Route {
  const raw = window.location.hash.replace(/^#/, '') || '/designs';
  const [path, query = ''] = raw.split('?');
  return {
    path,
    segments: path.split('/').filter(Boolean).map(decodeURIComponent),
    params: new URLSearchParams(query),
  };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const onChange = () => setRoute(parseHash());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export function navigate(path: string, params?: URLSearchParams, replace = false): void {
  const query = params?.toString();
  const hash = `#${path}${query ? `?${query}` : ''}`;
  if (replace) {
    window.history.replaceState(null, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else window.location.hash = hash;
}

/** Read/write a set of filters stored in the current route's query string. */
export function useQueryState(route: Route) {
  const set = useCallback(
    (updates: Record<string, string | number | undefined | null>, resetPage = true) => {
      const params = new URLSearchParams(route.params);
      for (const [key, value] of Object.entries(updates)) {
        if (value === undefined || value === null || value === '') params.delete(key);
        else params.set(key, String(value));
      }
      if (resetPage && !('page' in updates)) params.delete('page');
      navigate(route.path, params, true);
    },
    [route],
  );
  const get = (key: string, fallback = '') => route.params.get(key) ?? fallback;
  return { get, set };
}

// ---------- Hooks ----------

export function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** True while the screen matches a media query; updates when it is resized or rotated. */
export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const onChange = () => setMatches(list.matches);
    onChange();
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** Runs `callback` every `ms` while `active`; always calls the latest callback. */
export function useInterval(callback: () => void, ms: number, active: boolean): void {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  }, [callback]);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => saved.current(), ms);
    return () => window.clearInterval(timer);
  }, [ms, active]);
}

// ---------- Formatting ----------

export const statusLabel: Record<DesignStatus, string> = {
  draft: 'Draft',
  queued: 'In queue',
  processing: 'Generating',
  paused: 'Paused',
  cancelled: 'Stopped',
  'ready-for-review': 'Ready for review',
  'revision-requested': 'Changes requested',
  approved: 'Approved',
  failed: 'Failed',
};

export type Tone = 'neutral' | 'info' | 'progress' | 'warning' | 'success' | 'danger';

export const statusTone: Record<DesignStatus, Tone> = {
  draft: 'neutral',
  queued: 'progress',
  processing: 'progress',
  paused: 'neutral',
  cancelled: 'neutral',
  'ready-for-review': 'info',
  'revision-requested': 'warning',
  approved: 'success',
  failed: 'danger',
};

/** Status tabs on the designs list: plain-language buckets instead of every raw status. */
export const STATUS_GROUPS: Array<{ key: string; label: string; statuses: DesignStatus[] }> = [
  { key: 'progress', label: 'In progress', statuses: ['queued', 'processing', 'paused'] },
  { key: 'review', label: 'To review', statuses: ['ready-for-review', 'revision-requested'] },
  { key: 'approved', label: 'Approved', statuses: ['approved'] },
  { key: 'attention', label: 'Needs attention', statuses: ['failed', 'cancelled'] },
  { key: 'draft', label: 'Drafts', statuses: ['draft'] },
];

export const actionLabel: Record<ActivityAction, string> = {
  'design.created': 'Design created',
  'design.updated': 'Details updated',
  'design.image-uploaded': 'Mockup uploaded',
  'design.queued': 'Queued',
  'design.processing-started': 'Generation started',
  'design.generated': 'Cutouts generated',
  'design.failed': 'Generation failed',
  'design.components-updated': 'Pieces edited',
  'design.psd-rebuilt': 'PSD rebuilt',
  'design.logo-uploaded': 'Logo uploaded',
  'design.marks-updated': 'Logo and text boxes corrected',
  'players.requested': 'Player files requested',
  'players.generated': 'Player files made',
  'design.approved': 'Approved',
  'design.revision-requested': 'Changes requested',
  'design.regenerated': 'Regeneration requested',
  'file.downloaded': 'File downloaded',
  'share.created': 'Share link created',
  'share.revoked': 'Share link revoked',
  'share.viewed': 'Share link opened',
  'share.downloaded': 'Shared file downloaded',
};

export function actionTone(action: ActivityAction): string {
  if (action === 'design.failed') return 'bad';
  if (['design.approved', 'design.generated', 'players.generated'].includes(action)) return 'good';
  if (action.startsWith('share.')) return 'share';
  if (action === 'file.downloaded') return 'file';
  if (action === 'design.revision-requested') return 'warn';
  return 'neutral';
}

export const isActive = (status: DesignStatus) =>
  status === 'queued' || status === 'processing' || status === 'paused';

export function formatDate(value?: string | Date): string {
  if (!value) return '—';
  return new Date(value).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDay(value?: string | Date): string {
  if (!value) return '—';
  return new Date(value).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function timeAgo(value?: string | Date): string {
  if (!value) return '—';
  const seconds = Math.round((Date.now() - new Date(value).getTime()) / 1000);
  if (seconds < 45) return 'just now';
  const units: Array<[number, Intl.RelativeTimeFormatUnit]> = [
    [60, 'minute'],
    [3600, 'hour'],
    [86400, 'day'],
    [604800, 'week'],
    [2629800, 'month'],
    [31557600, 'year'],
  ];
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  let unit: Intl.RelativeTimeFormatUnit = 'minute';
  let size = 60;
  for (const [limit, name] of units) {
    if (seconds >= limit) {
      unit = name;
      size = limit;
    }
  }
  return format.format(-Math.round(seconds / size), unit);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function shareUrl(token: string): string {
  return `${window.location.origin}${window.location.pathname}#/share/${token}`;
}
