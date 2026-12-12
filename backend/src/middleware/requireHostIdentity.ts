import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';

/**
 * Integration seam: mount the host application's verified auth middleware before these routes
 * and populate req.identity from its trusted session/token. Never populate this from raw client IDs.
 */
export function requireHostIdentity(req: Request, res: Response, next: NextFunction): void {
  if (!req.identity && env.authMode === 'demo' && process.env.NODE_ENV !== 'production') {
    const token = req.header('authorization')?.replace(/^Bearer\s+/i, '');
    const demoUsers = {
      'demo-customer': {
        userId: 'demo-customer',
        customerId: 'demo-customer',
        organizationId: 'demo-organization',
        role: 'customer' as const,
      },
      'demo-admin': {
        userId: 'demo-admin',
        organizationId: 'demo-organization',
        role: 'admin' as const,
      },
    };
    const identity = token ? demoUsers[token as keyof typeof demoUsers] : undefined;
    if (identity) req.identity = identity;
  }

  if (!req.identity) {
    res.status(401).json({
      error: { code: 'AUTH_REQUIRED', message: 'Sign in through the connected application.' },
    });
    return;
  }
  next();
}
