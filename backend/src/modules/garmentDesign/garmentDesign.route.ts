import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import { env } from '../../config/env';
import { requireHostIdentity } from '../../middleware/requireHostIdentity';
import {
  createDesign,
  downloadOutput,
  getDesign,
  listDesigns,
  startProcessing,
  updateComponents,
  uploadImage,
} from './garmentDesign.controller';

const router = Router();
const upload = multer({
  dest: path.resolve(env.uploadDir),
  limits: { fileSize: env.maxUploadBytes, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      return callback(
        Object.assign(new Error('Upload a JPG, PNG, or WebP image.'), {
          status: 400,
          code: 'INVALID_FILE_TYPE',
        }),
      );
    }
    callback(null, true);
  },
});
router.use(requireHostIdentity);
router.get('/', listDesigns);
router.post('/', createDesign);
router.get('/:id/files/:type', downloadOutput);
router.get('/:id', getDesign);
router.post('/:id/images', upload.single('image'), uploadImage);
router.post('/:id/process', startProcessing);
router.patch('/:id/components', updateComponents);
export default router;
