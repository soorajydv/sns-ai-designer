import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import { env } from '../../config/env';
import { requireHostIdentity } from '../../middleware/requireHostIdentity';
import {
  createDesign,
  deleteLogo,
  deleteSizeChart,
  downloadPlayerFile,
  downloadPlayerZip,
  getLogo,
  getMarks,
  getSizeChart,
  startPlayerFiles,
  stopPlayerFiles,
  updateMarks,
  updatePlayers,
  updateSizeChart,
  uploadLogo,
  controlProcessing,
  createShare,
  downloadOutput,
  downloadSharedFile,
  exportActivities,
  exportDesigns,
  getDesign,
  getSharedDesign,
  listActivities,
  listDesignActivities,
  listDesigns,
  regenerateDesign,
  reviewDesign,
  revokeShare,
  startProcessing,
  updateComponents,
  updateDesign,
  uploadImage,
} from './garmentDesign.controller';

const extensions: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

const uploadOf = (types: Record<string, string>, message: string) =>
  multer({
    storage: multer.diskStorage({
      destination: path.resolve(env.uploadDir),
      filename: (_req, file, callback) =>
        callback(null, `${randomUUID()}-source${types[file.mimetype] ?? ''}`),
    }),
    limits: { fileSize: env.maxUploadBytes, files: 1 },
    fileFilter: (_req, file, callback) => {
      if (!types[file.mimetype]) {
        return callback(
          Object.assign(new Error(message), {
            status: 400,
            code: 'INVALID_FILE_TYPE',
          }),
        );
      }
      callback(null, true);
    },
  });

const upload = uploadOf(extensions, 'Upload a JPG, PNG, or WebP image.');
const logoUpload = uploadOf(
  { ...extensions, 'image/svg+xml': '.svg' },
  'Upload a PNG, SVG, JPG, or WebP logo.',
);

const router = Router();
router.use(requireHostIdentity);

// Collection-level routes first so they are not captured by `/:id`.
router.get('/', listDesigns);
router.post('/', createDesign);
router.get('/export', exportDesigns);
router.get('/size-chart', getSizeChart);
router.put('/size-chart', updateSizeChart);
router.delete('/size-chart', deleteSizeChart);
router.get('/activities', listActivities);
router.get('/activities/export', exportActivities);

router.get('/:id', getDesign);
router.patch('/:id', updateDesign);
router.get('/:id/activities', listDesignActivities);
router.get('/:id/files/:type', downloadOutput);
router.post('/:id/images', upload.single('image'), uploadImage);
router.post('/:id/logos', logoUpload.single('image'), uploadLogo);
router.get('/:id/logos/:logoId', getLogo);
router.delete('/:id/logos/:logoId', deleteLogo);
router.get('/:id/marks', getMarks);
router.put('/:id/marks', updateMarks);
router.put('/:id/players', updatePlayers);
router.post('/:id/player-files', startPlayerFiles);
router.post('/:id/player-files/stop', stopPlayerFiles);
router.get('/:id/player-files/zip', downloadPlayerZip);
router.get('/:id/player-files/:index/:format', downloadPlayerFile);
router.post('/:id/process', startProcessing);
router.post('/:id/jobs/:action', controlProcessing);
router.post('/:id/regenerate', regenerateDesign);
router.post('/:id/review', reviewDesign);
router.patch('/:id/components', updateComponents);
router.post('/:id/shares', createShare);
router.delete('/:id/shares/:shareId', revokeShare);
export default router;

/** Public routes for share links. The unguessable token is the only credential. */
export const sharedRoutes = Router();
sharedRoutes.use((_req, res, next) => {
  // Allow the shared page (another origin) to embed the preview image directly.
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});
sharedRoutes.get('/:token', getSharedDesign);
sharedRoutes.get('/:token/files/:type', downloadSharedFile);
