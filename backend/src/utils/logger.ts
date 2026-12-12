import type { NextFunction, Request, Response } from 'express';

type LogLevel = 'INFO' | 'WARN' | 'ERROR';
type ColorName = 'cyan' | 'green' | 'yellow' | 'red' | 'gray';

const colors: Record<ColorName, string> = {
  cyan: '\u001b[36m',
  green: '\u001b[32m',
  yellow: '\u001b[33m',
  red: '\u001b[31m',
  gray: '\u001b[90m',
};
const reset = '\u001b[0m';
const useColors = Boolean(process.stdout.isTTY) && process.env.NO_COLOR === undefined;

function paint(value: string, color: ColorName): string {
  return useColors ? `${colors[color]}${value}${reset}` : value;
}

function write(level: LogLevel, message: string, color: ColorName): void {
  const timestamp = new Date().toISOString();
  const line = `${paint(timestamp, 'gray')} ${paint(level.padEnd(5), color)} ${message}`;
  if (level === 'ERROR') console.error(line);
  else console.log(line);
}

export const logger = {
  info: (message: string) => write('INFO', message, 'green'),
  warn: (message: string) => write('WARN', message, 'yellow'),
  error: (message: string) => write('ERROR', message, 'red'),
  request(method: string, path: string, status: number, durationMs: number) {
    const color: ColorName = status >= 500 ? 'red' : status >= 400 ? 'yellow' : 'cyan';
    write('INFO', `${paint(method.padEnd(7), color)} ${path} ${status} ${durationMs}ms`, 'gray');
  },
};

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const startedAt = performance.now();
  res.on('finish', () => {
    const durationMs = Math.round(performance.now() - startedAt);
    logger.request(req.method, req.path, res.statusCode, durationMs);
  });
  next();
}
