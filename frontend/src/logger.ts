type ApiLog = {
  method: string;
  path: string;
  status: number | 'ERROR';
  durationMs: number;
};

const enabled = import.meta.env.DEV;

export const logger = {
  api({ method, path, status, durationMs }: ApiLog): void {
    if (!enabled) return;
    const failed = status === 'ERROR' || status >= 400;
    const color = failed ? '#c84a3d' : '#328253';
    console.info(
      `%c[API] ${method} ${path} ${status} ${durationMs}ms`,
      `color:${color};font-weight:600`,
    );
  },
  error(message: string): void {
    if (enabled) console.error(`%c[APP] ${message}`, 'color:#c84a3d;font-weight:600');
  },
};
