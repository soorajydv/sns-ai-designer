import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  void _next;
  if (error instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Check the submitted fields.',
        details: error.flatten(),
      },
    });
    return;
  }
  if (error?.code === 'LIMIT_FILE_SIZE') {
    res
      .status(413)
      .json({ error: { code: 'FILE_TOO_LARGE', message: 'The image exceeds the upload limit.' } });
    return;
  }
  const status = Number(error?.status) || 500;
  res.status(status).json({
    error: {
      code: error?.code ?? 'INTERNAL_ERROR',
      message: status === 500 ? 'Something went wrong.' : error.message,
    },
  });
};
