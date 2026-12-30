import type {
  ActivityPage,
  FileType,
  GarmentDesign,
  DesignMark,
  DesignPage,
  Player,
  Session,
  ShareLink,
  SharedDesign,
  SizeChart,
  SizeSpec,
} from './types';
import { logger } from './logger';

export const apiUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api';
const DEMO_TOKEN_KEY = 'garment-studio-demo-token';

declare global {
  interface Window {
    garmentStudio?: { getAccessToken?: () => Promise<string> };
  }
}

export type Query = Record<string, string | number | boolean | string[] | undefined | null>;

export function toQueryString(query: Query = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (value.length) params.set(key, value.join(','));
    } else params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

async function authHeaders(): Promise<Headers> {
  const token =
    (await window.garmentStudio?.getAccessToken?.()) ??
    localStorage.getItem(DEMO_TOKEN_KEY) ??
    undefined;
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return headers;
}

async function timedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const requestPath = new URL(`${apiUrl}${path}`, window.location.origin).pathname;
  const startedAt = performance.now();
  try {
    const response = await fetch(`${apiUrl}${path}`, init);
    logger.api({
      method,
      path: requestPath,
      status: response.status,
      durationMs: Math.round(performance.now() - startedAt),
    });
    return response;
  } catch {
    logger.api({
      method,
      path: requestPath,
      status: 'ERROR',
      durationMs: Math.round(performance.now() - startedAt),
    });
    throw new Error('Cannot reach the server. Check your connection and try again.');
  }
}

async function errorMessage(response: Response, fallback: string): Promise<string> {
  const result = await response.json().catch(() => undefined);
  return result?.error?.message ?? fallback;
}

async function request<T>(path: string, init: RequestInit = {}, authed = true): Promise<T> {
  const headers = authed ? await authHeaders() : new Headers();
  new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  if (init.body && !(init.body instanceof FormData))
    headers.set('Content-Type', 'application/json');
  const response = await timedFetch(path, { ...init, headers });
  if (!response.ok) throw new Error(await errorMessage(response, 'Request failed.'));
  const result = await response.json();
  return result.data as T;
}

export interface DownloadedFile {
  blob: Blob;
  filename: string;
}

async function fetchFile(path: string, fallbackName: string): Promise<DownloadedFile> {
  const response = await timedFetch(path, { headers: await authHeaders() });
  if (!response.ok) throw new Error(await errorMessage(response, 'Could not download this file.'));
  const disposition = response.headers.get('Content-Disposition') ?? '';
  // The encoded form carries non-Latin names; the plain one is the fallback.
  const match =
    /filename\*=UTF-8''([^;]+)/i.exec(disposition) ?? /filename="?([^";]+)"?/i.exec(disposition);
  return {
    blob: await response.blob(),
    filename: match ? decodeURIComponent(match[1]) : fallbackName,
  };
}

export function saveFile({ blob, filename }: DownloadedFile): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function hasDemoToken(): boolean {
  return Boolean(localStorage.getItem(DEMO_TOKEN_KEY));
}
export function setDemoToken(token: string | null): void {
  if (token) localStorage.setItem(DEMO_TOKEN_KEY, token);
  else localStorage.removeItem(DEMO_TOKEN_KEY);
}

const designs = '/garment-designs';

export const api = {
  session: () => request<Session>('/session'),

  list: (query: Query) => request<DesignPage>(`${designs}${toQueryString(query)}`),
  get: (id: string) => request<GarmentDesign>(`${designs}/${id}`),
  create: (input: {
    title: string;
    garmentType: string;
    orderReference?: string;
    prompt: string;
  }) => request<GarmentDesign>(designs, { method: 'POST', body: JSON.stringify(input) }),
  update: (
    id: string,
    input: { title?: string; garmentType?: string; orderReference?: string; prompt?: string },
  ) => request<GarmentDesign>(`${designs}/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  upload: (id: string, file: File) => {
    const form = new FormData();
    form.append('image', file);
    return request<GarmentDesign>(`${designs}/${id}/images`, { method: 'POST', body: form });
  },
  sizeChart: () => request<SizeChart>(`${designs}/size-chart`),
  saveSizeChart: (sizes: SizeSpec[]) =>
    request<SizeChart>(`${designs}/size-chart`, { method: 'PUT', body: JSON.stringify({ sizes }) }),
  resetSizeChart: () => request<SizeChart>(`${designs}/size-chart`, { method: 'DELETE' }),

  uploadLogo: (id: string, file: File, removeBackground: boolean) => {
    const form = new FormData();
    form.append('removeBackground', String(removeBackground));
    form.append('image', file);
    return request<GarmentDesign>(`${designs}/${id}/logos`, { method: 'POST', body: form });
  },
  logo: (id: string, logoId: string) => fetchFile(`${designs}/${id}/logos/${logoId}`, 'logo.png'),
  deleteLogo: (id: string, logoId: string) =>
    request<GarmentDesign>(`${designs}/${id}/logos/${logoId}`, { method: 'DELETE' }),
  marks: (id: string) =>
    request<{ marks: DesignMark[] | null; reviewed: boolean }>(`${designs}/${id}/marks`),
  saveMarks: (id: string, marks: DesignMark[]) =>
    request<GarmentDesign>(`${designs}/${id}/marks`, {
      method: 'PUT',
      body: JSON.stringify({ marks }),
    }),

  savePlayers: (id: string, players: Player[]) =>
    request<GarmentDesign>(`${designs}/${id}/players`, {
      method: 'PUT',
      body: JSON.stringify({ players }),
    }),
  startPlayerFiles: (id: string, formats: Array<'png' | 'psd'>) =>
    request<GarmentDesign>(`${designs}/${id}/player-files`, {
      method: 'POST',
      body: JSON.stringify({ formats }),
    }),
  stopPlayerFiles: (id: string) =>
    request<GarmentDesign>(`${designs}/${id}/player-files/stop`, { method: 'POST' }),
  playerFile: (id: string, index: number, format: 'png' | 'psd') =>
    fetchFile(`${designs}/${id}/player-files/${index}/${format}`, `player-${index + 1}.${format}`),
  playerZip: (id: string) => fetchFile(`${designs}/${id}/player-files/zip`, 'players.zip'),

  queue: (id: string) => request<GarmentDesign>(`${designs}/${id}/process`, { method: 'POST' }),
  controlJob: (id: string, action: 'pause' | 'resume' | 'stop') =>
    request<GarmentDesign>(`${designs}/${id}/jobs/${action}`, { method: 'POST' }),
  regenerate: (id: string, prompt?: string) =>
    request<GarmentDesign>(`${designs}/${id}/regenerate`, {
      method: 'POST',
      body: JSON.stringify({ prompt }),
    }),
  review: (id: string, decision: 'approved' | 'revision-requested', note?: string) =>
    request<GarmentDesign>(`${designs}/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision, note }),
    }),
  updateComponents: (
    id: string,
    components: Array<{ id: string; label: string; kind: string; reviewRequired: boolean }>,
  ) =>
    request<GarmentDesign>(`${designs}/${id}/components`, {
      method: 'PATCH',
      body: JSON.stringify({ components }),
    }),
  createShare: (id: string, input: { label?: string; expiresInDays: number; allowPsd: boolean }) =>
    request<{ design: GarmentDesign; share: ShareLink; token: string }>(`${designs}/${id}/shares`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  revokeShare: (id: string, shareId: string) =>
    request<GarmentDesign>(`${designs}/${id}/shares/${shareId}`, { method: 'DELETE' }),

  activities: (query: Query) =>
    request<ActivityPage>(`${designs}/activities${toQueryString(query)}`),
  designActivities: (id: string, query: Query) =>
    request<ActivityPage>(`${designs}/${id}/activities${toQueryString(query)}`),

  file: (id: string, type: FileType, options: { version?: number; inline?: boolean } = {}) =>
    fetchFile(
      `${designs}/${id}/files/${type}${toQueryString({
        version: options.version,
        inline: options.inline ? 1 : undefined,
      })}`,
      `design-${type}`,
    ),
  exportDesigns: (query: Query) =>
    fetchFile(`${designs}/export${toQueryString(query)}`, 'designs.csv'),
  exportActivities: (query: Query) =>
    fetchFile(`${designs}/activities/export${toQueryString(query)}`, 'activity.csv'),

  shared: (token: string) =>
    request<SharedDesign>(`/shared/${encodeURIComponent(token)}`, {}, false),
  sharedFileUrl: (token: string, type: FileType, inline = false) =>
    `${apiUrl}/shared/${encodeURIComponent(token)}/files/${type}${inline ? '?inline=1' : ''}`,
};
