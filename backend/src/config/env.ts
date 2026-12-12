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
  imageProvider: process.env.IMAGE_PROVIDER ?? 'ollama',
  ollamaUrl: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434',
  ollamaVisionModel: process.env.OLLAMA_VISION_MODEL ?? 'qwen3-vl:4b',
  ollamaImageModel: process.env.OLLAMA_IMAGE_MODEL ?? 'x/flux2-klein:4b',
  ollamaImageSize: process.env.OLLAMA_IMAGE_SIZE ?? '768x768',
  comfyUiUrl: process.env.COMFYUI_URL ?? 'http://127.0.0.1:8188',
  comfyUiCheckpoint: process.env.COMFYUI_CHECKPOINT ?? 'instruct-pix2pix-00-22000.safetensors',
  comfyUiTimeoutMs: Number(process.env.COMFYUI_TIMEOUT_MS ?? 15 * 60 * 1000),
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  geminiImageModel: process.env.GEMINI_IMAGE_MODEL ?? 'gemini-nano-banana-3',
  /** Vision model that names detected pieces. Set to "off" to skip AI labelling. */
  geminiVisionModel: process.env.GEMINI_VISION_MODEL ?? 'gemini-2.5-flash',
  /** Resolution written into the PSD/PDF so print software sizes the sheet consistently. */
  printDpi: Number(process.env.PRINT_DPI ?? 150),
  /** Default lifetime of a share link, in days. */
  shareLinkDays: Number(process.env.SHARE_LINK_DAYS ?? 14),
};
