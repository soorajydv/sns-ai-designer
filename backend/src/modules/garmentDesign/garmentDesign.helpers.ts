import type { Request } from 'express';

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
