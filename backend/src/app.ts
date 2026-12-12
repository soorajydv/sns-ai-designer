import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import garmentDesignRoutes from './modules/garmentDesign/garmentDesign.route';
import { requestLogger } from './utils/logger';

export const app = express();
app.use(helmet());
app.use(cors({ origin: env.frontendOrigin }));
app.use(requestLogger);
app.use(express.json({ limit: '1mb' }));
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.use('/api/garment-designs', garmentDesignRoutes);
app.use(errorHandler);
