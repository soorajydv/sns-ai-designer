# AI Garment Studio

MERN TypeScript feature with separate `backend/` and `frontend/` applications. The current starter implements garment-design records, image upload, tenant-scoped access seams, and a customer-facing design submission screen.

## Run locally

1. Start MongoDB and your existing local Redis service.
2. In `backend/`, copy `.env.example` to `.env` if needed and run `npm install`.
3. In one backend terminal run `npm run dev`; in another run `npm run worker:dev`.
4. In `frontend/`, copy `.env.example` to `.env` if needed, run `npm install`, then `npm run dev`.

In deployed environments, the host application's verified authentication middleware must populate `req.identity` before garment routes are used. The frontend can obtain an access token from the host via `window.garmentStudio.getAccessToken`.

For local preview, `backend/.env` sets `AUTH_MODE=demo`. The sign-in screen offers `customer@demo.local` and `admin@demo.local`; no password is needed. Demo identities are accepted only outside production. Use the host application's verified auth integration in deployed environments.

Both apps use Nodemon for development startup/restarts. The backend logs incoming HTTP method, path, status, and duration in color; the frontend logs outgoing API requests in the browser console during development. Request bodies, prompts, and authentication tokens are not logged.

## Redis queue

The backend connects to your existing Redis instance using `REDIS_HOST`, `REDIS_PORT`, `REDIS_USERNAME`, and `REDIS_PASSWORD` in `backend/.env`. The defaults use username `soorajydv` and an empty password. In separate backend terminals, run `npm run dev` for the API and `npm run worker:dev` for the BullMQ worker. Active designs are polled every two seconds and show progress written by the worker.

The BullMQ worker uses `OPENAI_API_KEY` with the configured `OPENAI_IMAGE_MODEL` to generate a cutting-sheet PNG, then writes and validates a Photoshop document with the generated sheet and a hidden original-reference layer. The PSD currently contains the sheet as a single raster layer plus the hidden reference; separately editable pattern-piece layers are a later enhancement. The output is a visual tailor handoff, not a certified sewing pattern. Use only supplied measurements and require tailor review.

## Code style

Both applications use ESLint and Prettier. In each directory, run `npm run lint` to check code, `npm run format` to apply formatting, and `npm run format:check` to check formatting without changing files. Install the **Prettier - Code formatter** extension in VS Code; the workspace settings format on save and apply ESLint fixes on explicit save.

## Current implementation boundary

Design creation, private local image storage, listing, Redis-backed job queueing, worker progress, and demo authentication are implemented. AI component detection, PSD assembly, secure file downloads, and the production host-app auth adapter are still outstanding.
