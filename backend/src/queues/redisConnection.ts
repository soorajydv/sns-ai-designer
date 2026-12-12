import IORedis from 'ioredis';
import { env } from '../config/env';
import { logger } from '../utils/logger';

export function createRedisConnection(): IORedis {
  const connection = new IORedis({
    host: env.redisHost,
    port: env.redisPort,
    username: env.redisUsername,
    password: env.redisPassword,
    maxRetriesPerRequest: null,
  });

  connection.on('error', (error) => {
    logger.error(`Redis connection error: ${error.message}`);
  });

  return connection;
}
