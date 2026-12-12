import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export const env = {
  port: Number(process.env.PORT ?? 4000),
  mongoUri: required('MONGODB_URI'),
  frontendOrigin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173',
  uploadDir: process.env.UPLOAD_DIR ?? './uploads',
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB ?? 15) * 1024 * 1024,
  authMode: process.env.AUTH_MODE ?? 'host',
  redisHost: process.env.REDIS_HOST ?? '127.0.0.1',
  redisPort: Number(process.env.REDIS_PORT ?? 6379),
  redisUsername: process.env.REDIS_USERNAME ?? 'soorajydv',
  redisPassword: process.env.REDIS_PASSWORD ?? '',
  redisQueueName: process.env.REDIS_QUEUE_NAME ?? 'garment-design-processing',
  openaiApiKey: process.env.OPENAI_API_KEY ?? '',
  openaiImageModel: process.env.OPENAI_IMAGE_MODEL ?? 'gpt-image-2.6-sunburst',
  openaiImageSize: process.env.OPENAI_IMAGE_SIZE ?? '1536x1024',
  /** Vision model that names the detected cutout pieces. Set to "off" to skip AI labelling. */
  openaiVisionModel: process.env.OPENAI_VISION_MODEL ?? 'gpt-5.4-mini',
  /** Resolution written into the PSD/PDF so print software sizes the sheet consistently. */
  printDpi: Number(process.env.PRINT_DPI ?? 150),
  /** Default lifetime of a share link, in days. */
  shareLinkDays: Number(process.env.SHARE_LINK_DAYS ?? 14),
};
