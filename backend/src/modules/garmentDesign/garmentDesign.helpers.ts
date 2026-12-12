import type { Request } from 'express';

export type Scope = {
  organizationId: string;
  userId: string;
  customerId: string;
  role: 'customer' | 'admin' | 'designer';
};

export function getIdentity(req: Request) {
  if (!req.identity)
    throw Object.assign(new Error('Authentication required.'), {
      status: 401,
      code: 'AUTH_REQUIRED',
    });
  return req.identity;
}

export function getCustomerId(identity: NonNullable<Request['identity']>): string {
  return identity.customerId ?? identity.userId;
}

export function getScope(req: Request): Scope {
  const identity = getIdentity(req);
  return {
    organizationId: identity.organizationId,
    userId: identity.userId,
    customerId: getCustomerId(identity),
    role: identity.role,
  };
}

export function getRouteParam(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value !== 'string') {
    throw Object.assign(new Error(`Invalid route parameter: ${name}`), {
      status: 400,
      code: 'INVALID_ROUTE_PARAM',
    });
  }
  return value;
}

export function isReviewer(role: string): boolean {
  return role === 'admin' || role === 'designer';
}

export function httpError(status: number, code: string, message: string): Error {
  return Object.assign(new Error(message), { status, code });
}

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `YYYY-MM-DD` bounds cover the whole day; full timestamps are used as given. */
export function dateRange(from?: string, to?: string) {
  const range: { $gte?: Date; $lt?: Date } = {};
  if (from) range.$gte = new Date(from);
  if (to) {
    const end = new Date(to);
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) end.setUTCDate(end.getUTCDate() + 1);
    range.$lt = end;
  }
  return Object.keys(range).length ? range : undefined;
}

export function safeFileStem(value: string): string {
  return (
    value
      .replace(/[^a-z0-9-_]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'design'
  );
}

export function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const cell = (value: unknown) => {
    if (value === undefined || value === null) return '';
    let text = value instanceof Date ? value.toISOString() : String(value);
    // Neutralise spreadsheet formula injection.
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [headers, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
}
