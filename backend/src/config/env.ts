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
};
