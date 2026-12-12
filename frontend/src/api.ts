import type { GarmentDesign } from './types';
import { logger } from './logger';

const apiUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api';
declare global {
  interface Window {
    garmentStudio?: { getAccessToken?: () => Promise<string> };
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const requestPath = new URL(`${apiUrl}${path}`, window.location.origin).pathname;
  const startedAt = performance.now();
  let receivedResponse = false;
  const token =
    (await window.garmentStudio?.getAccessToken?.()) ??
    localStorage.getItem('garment-studio-demo-token') ??
    undefined;
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData))
    headers.set('Content-Type', 'application/json');
  try {
    const response = await fetch(`${apiUrl}${path}`, { ...init, headers });
    receivedResponse = true;
    logger.api({
      method,
      path: requestPath,
      status: response.status,
      durationMs: Math.round(performance.now() - startedAt),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message ?? 'Request failed.');
    return result.data as T;
  } catch (error) {
    if (!receivedResponse) {
      logger.api({
        method,
        path: requestPath,
        status: 'ERROR',
        durationMs: Math.round(performance.now() - startedAt),
      });
    }
    throw error;
  }
}

export const api = {
  list: () => request<GarmentDesign[]>('/garment-designs'),
  create: (input: {
    title: string;
    garmentType: string;
    orderReference?: string;
    prompt: string;
  }) => request<GarmentDesign>('/garment-designs', { method: 'POST', body: JSON.stringify(input) }),
  upload: (id: string, file: File) => {
    const form = new FormData();
    form.append('image', file);
    return request<GarmentDesign>(`/garment-designs/${id}/images`, { method: 'POST', body: form });
  },
  queue: (id: string) =>
    request<GarmentDesign>(`/garment-designs/${id}/process`, { method: 'POST' }),
  async download(id: string, type: 'psd' | 'preview'): Promise<Blob> {
    const token =
      (await window.garmentStudio?.getAccessToken?.()) ??
      localStorage.getItem('garment-studio-demo-token') ??
      undefined;
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const path = `/garment-designs/${id}/files/${type}`;
    const startedAt = performance.now();
    try {
      const response = await fetch(`${apiUrl}${path}`, { headers });
      logger.api({
        method: 'GET',
        path,
        status: response.status,
        durationMs: Math.round(performance.now() - startedAt),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => undefined);
        throw new Error(result?.error?.message ?? 'Could not download this file.');
      }
      return response.blob();
    } catch (error) {
      if (error instanceof TypeError) {
        logger.api({
          method: 'GET',
          path,
          status: 'ERROR',
          durationMs: Math.round(performance.now() - startedAt),
        });
      }
      throw error;
    }
  },
};
