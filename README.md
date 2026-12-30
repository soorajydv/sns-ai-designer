# AI Garment Studio

MERN TypeScript feature with separate `backend/` and `frontend/` applications. A customer uploads a jersey mockup and a brief; local AI reads both, and the worker lays the real artwork on flat pattern pieces and packages a layered Photoshop file (PSD) and a print-ready PDF. Designs can be reviewed, versioned, and shared with a printer through an expiring link. Every action is recorded in an activity log, and both designs and activity can be searched, filtered, sorted, paged, and exported to CSV.

## Run locally

1. Start MongoDB and your existing local Redis service.
2. In `backend/`, copy `.env.example` to `.env` if needed and run `npm install`.
3. Start Ollama and pull the vision model: `ollama pull qwen3-vl:4b`.
4. Keep `IMAGE_PROVIDER=mockup` (the default) in `backend/.env`. No image-generation app or API key is needed.
5. In one backend terminal run `npm run dev`; in another run `npm run worker:dev`.
6. In `frontend/`, copy `.env.example` to `.env` if needed, run `npm install`, then `npm run dev`.

In deployed environments, the host application's verified authentication middleware must populate `req.identity` before garment routes are used. The frontend can obtain an access token from the host via `window.garmentStudio.getAccessToken`.

For local preview, `backend/.env` sets `AUTH_MODE=demo`. The sign-in screen offers `customer@demo.local` and `admin@demo.local`; no password is needed. Demo identities are accepted only outside production. Use the host application's verified auth integration in deployed environments.

Both apps use Nodemon for development startup/restarts. The backend logs incoming HTTP method, path, status, and duration in color; the frontend logs outgoing API requests in the browser console during development. Request bodies, prompts, and authentication tokens are not logged.

## Redis queue

The backend connects to your existing Redis instance using `REDIS_HOST`, `REDIS_PORT`, `REDIS_USERNAME`, and `REDIS_PASSWORD` in `backend/.env`. The defaults use username `soorajydv` and an empty password. In separate backend terminals, run `npm run dev` for the API and `npm run worker:dev` for the BullMQ worker. Active designs are polled every two seconds and show progress written by the worker.

## How a mockup becomes print files

1. **Read** (`mockupVision.service.ts`). Ollama's `qwen3-vl:4b` finds the logos, sponsor text, player name and number on the mockup, and reads the brief for a size, a new name or number, colour changes and marks to remove. Everything runs locally.
2. **Flatten** (`mockupGeometry.ts`, `colorSeparation.ts`, `mockupCutout.service.ts`). The garment outline is measured, fabric shading is reduced to flat print colours, and the customer's own artwork is laid on front, back, sleeve and collar pieces at real size with 0.5 cm bleed. No image model redraws the design. Logos and text become separate layers and the artwork behind them is repaired.
3. **Package**. Each piece is a PSD group with one layer per colour, logo and text, plus a `Cut Lines` layer. The sheet can be exported as PSD, PNG, JPG and PDF.

### Size chart, logos and players

- **Size chart** (`#/sizes`, `sizeChart.ts`). Reviewers enter the factory's pattern measurements in cm, to the cutting line, for any number of sizes. Until then generic placeholder sizes are used and every sheet says so. Pieces are short-sleeve, round-neck shapes drawn from these numbers; DXF import is not supported.
- **Logo upload.** PNG, SVG, JPG or WebP, stored as PNG with an optional background removal. A logo added before generation replaces a "YOUR LOGO" placeholder automatically.
- **Fix logos & text** (design page). Move, resize, add or delete the boxes the AI found, then keep, remove, replace or place a logo. Saving rebuilds the files as a new version without AI, and the design needs approval again. Corrected boxes are kept when the same mockup is regenerated.
- **Players** (design page, `playerFiles.service.ts`). Type, paste or import up to 100 players, then make one PNG and/or PSD per player in the worker. Files download one by one or as a ZIP. Making a new set deletes the previous set.

The mockup should be a flat front, or front and back side by side, on a plain light background. Enter your factory's size chart before cutting.

`IMAGE_PROVIDER=drawthings` or `gemini` draws a new sheet with an image model instead, using these steps:

1. **Generate** (`ollamaVision.service.ts`, `drawThingsImage.service.ts`, `geminiImage.service.ts`). Draw Things creates a 768×768 sheet from a text description of the mockup; Gemini uses its hosted image model. The result is a draft that needs review.
2. **Cut out** (`cutoutExtraction.service.ts`). The sheet is split into pieces from its pixels: ink is grouped, each outline is closed and its interior filled, and every piece becomes its own transparent layer. Thin lines of text and small marks go to a `Labels & Notes` layer. If the sheet has a frame or overlapping parts, the PSD falls back to one sheet layer and the design says so.
3. **Name** (optional). The Gemini provider can use `GEMINI_VISION_MODEL` to label each piece. The local pipeline uses generic labels and makes no external AI requests.
4. **Package** (`psdExport.service.ts`, `pdfExport.service.ts`). The PSD contains the groups `Cutout Pieces`, `Finished Overview`, `Labels & Notes`, a hidden flattened AI sheet, a white `Paper` layer and a hidden `Original Reference` group. Pieces that still need review have orange layer colours; confirmed pieces are green. The PDF contains the full sheet, one page per piece, the production brief and the original mockup. Both files are written at `PRINT_DPI` and the PSD is read back to check its layers before it is saved.

Reviewers (admin or designer) can rename or reclassify pieces and mark them confirmed. Saving rebuilds the PSD and PDF as a new version without another AI call. **Regenerate** runs the AI again, optionally with an updated brief or a new mockup. Every version is kept and can still be downloaded.

The output is a visual handoff, not a certified sewing pattern. Only measurements supplied in the brief are used; pieces stay flagged until a reviewer confirms them.

## Sharing with a printer

On a generated design, **Share with printer** creates a link (`#/share/<token>`) that is valid for 1 to 90 days. Including the PSD in the link is optional. The printer opens the link without an account. They can view the sheet, print it, open or download the PDF, and download the PNG or PSD. Only a hash of the token is stored, so the link is shown once when it is created. Links can be revoked at any time. Every visit and download is counted on the link and recorded in the activity log.

## Records and activity

- **Designs** (`#/designs`): full-text search across title, order reference, brief and ID; status chips with counts; filters for garment type, files present and date range; sorting; page size; pagination; CSV export. Filters are kept in the URL, so filtered views can be bookmarked and shared.
- **Design detail**: cutout and original previews, pieces table (reviewer editing), versions, share links, approve or request a revision, regenerate, and a timeline of that design's activity.
- **Activity** (`#/activity`): an append-only audit trail of creation, uploads, queueing, generation, failures, piece edits, rebuilds, reviews, downloads and share-link events. It can be searched, filtered by event group or type, actor and date range, sorted, paged and exported to CSV.

Customers see only their own designs and activity. Admins and designers see all designs in their organization.

## API

All routes below `/api/garment-designs` require the host identity. List endpoints accept `page`, `pageSize`, `q`, `from`, `to` and `sort`.

| Method                    | Path                                                                      | Purpose                                                                                          |
| ------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `GET`                     | `/api/session`                                                            | Current identity and role                                                                        |
| `GET`                     | `/garment-designs`                                                        | Paged list (`status`, `garmentType`, `hasOutput`, `customerId` for reviewers) with status counts |
| `GET`                     | `/garment-designs/export`                                                 | CSV of the same filtered list                                                                    |
| `POST` / `GET` / `PATCH`  | `/garment-designs`, `/garment-designs/:id`                                | Create, read, edit details                                                                       |
| `POST`                    | `/garment-designs/:id/images`                                             | Upload mockup (validated, thumbnail created)                                                     |
| `POST`                    | `/garment-designs/:id/process`                                            | Queue first generation                                                                           |
| `POST`                    | `/garment-designs/:id/regenerate`                                         | New AI version, optional new `prompt`                                                            |
| `POST`                    | `/garment-designs/:id/review`                                             | `approved` or `revision-requested` (reviewers)                                                   |
| `PATCH`                   | `/garment-designs/:id/components`                                         | Rename or confirm pieces and rebuild the PSD (reviewers)                                         |
| `GET`                     | `/garment-designs/:id/files/:type`                                        | `psd`, `pdf`, `preview` (PNG), `jpg`, `thumbnail`, `original`; `?version=` and `?inline=1`       |
| `GET` / `PUT` / `DELETE`  | `/garment-designs/size-chart`                                             | Read, save (reviewers) or reset the size chart                                                   |
| `POST` / `GET` / `DELETE` | `/garment-designs/:id/logos[/:logoId]`                                    | Upload, read or delete a logo                                                                    |
| `GET` / `PUT`             | `/garment-designs/:id/marks`                                              | Read or correct logo and text boxes; `PUT` rebuilds the files                                    |
| `PUT`                     | `/garment-designs/:id/players`                                            | Save the player list                                                                             |
| `POST`                    | `/garment-designs/:id/player-files[/stop]`                                | Make one file per player, or stop                                                                |
| `GET`                     | `/garment-designs/:id/player-files/zip`, `.../:index/:format`             | Download player files                                                                            |
| `POST` / `DELETE`         | `/garment-designs/:id/shares[/:shareId]`                                  | Create or revoke a printer link                                                                  |
| `GET`                     | `/garment-designs/activities[/export]`, `/garment-designs/:id/activities` | Activity log (`action`, `actorType`, `actorId`, `designId`)                                      |
| `GET`                     | `/api/shared/:token`, `/api/shared/:token/files/:type`                    | Public printer view and downloads                                                                |

## Interface

Plain CSS in `frontend/src/ui/styles.css`, with colours and sizes defined as variables at the top. Barlow and Barlow Condensed are bundled, so no font is loaded from the internet. Layouts change at 1100, 1000, 860 and 700 px; below 700 px navigation moves to a bottom bar, `table-stack` tables become cards (each cell needs a `data-label`) and dialogs open as bottom sheets.

The PDF is a reduced A4 overview. The PNG, JPG and PSD are the full-size files to print from.

## Code style

Both applications use ESLint and Prettier. In each directory, run `npm run lint` to check code, `npm run format` to apply formatting, and `npm run format:check` to check formatting without changing files. Install the **Prettier - Code formatter** extension in VS Code; the workspace settings format on save and apply ESLint fixes on explicit save.

## Current implementation boundary

Implemented: mockup upload with validation, AI cutout generation, automatic piece extraction, layered PSD and print PDF, versioning, reviewer piece correction, approval and revision, printer share links, an activity audit trail, and the records and activity explorers. Still outstanding: the production host-app auth adapter, object storage for files (they are currently written to `UPLOAD_DIR`), and per-piece boundary editing (reviewers can rename and confirm pieces but cannot redraw them).
