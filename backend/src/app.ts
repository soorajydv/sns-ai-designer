import { mkdirSync } from 'node:fs';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import { requireHostIdentity } from './middleware/requireHostIdentity';
import garmentDesignRoutes, { sharedRoutes } from './modules/garmentDesign/garmentDesign.route';
import { requestLogger } from './utils/logger';

mkdirSync(env.uploadDir, { recursive: true });

export const app = express();
app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: env.frontendOrigin, exposedHeaders: ['Content-Disposition'] }));
app.use(requestLogger);
app.use(express.json({ limit: '1mb' }));
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.get('/api/session', requireHostIdentity, (req, res) => res.json({ data: req.identity }));
app.use('/api/garment-designs', garmentDesignRoutes);
app.use('/api/shared', sharedRoutes);
app.use((_req, res) =>
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } }),
);
app.use(errorHandler);
