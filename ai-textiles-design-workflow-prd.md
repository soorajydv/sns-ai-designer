# AI Garment Design Workflow

**Purpose:** Let customers and administrators submit a jersey mockup and its design/size details, then prepare a concise, tailor-friendly cutting-pattern sheet as an editable Photoshop file.

## The simple workflow

1. A user signs in through the existing application. The garment tool identifies the user, role, customer, and organization through that application's authenticated API; users do not create a second account.
2. The user starts a design, uploads the jersey mockup, and enters one prompt with the requested jersey details, size, player name/number, logo placement, supplied measurements, fabric, and cutting notes. They can optionally add an order number and garment type.
3. The system checks the image and prompt, shows a preview of the detected garment pieces, and flags anything unclear. The user can correct names or boundaries before processing.
4. AI-assisted processing prepares the requested design while preserving details that the prompt did not ask to change. The original upload is kept unchanged.
5. The system creates one layered Photoshop document (`.psd`) arranged like a cutting-sheet handoff: front and back body pieces, sleeves, collar/cuffs, optional side panels, key dimensions and cutting notes. It also includes an overview of the finished jersey.
6. The user reviews the result. An administrator or designer can request corrections or mark it reviewed. The user downloads the PSD from the existing application.

**Typical jersey groups:** `Overview`, `Front Body`, `Back Body`, `Left Sleeve`, `Right Sleeve`, `Collar Rib`, `Sleeve Cuff Rib`, `Side Panels`, `Size and Measurements`, `Cutting Notes`, and `Original Reference`. Include only applicable pieces and details. Use plain, consistent labels and keep the source mockup in its own hidden group.

## What the PSD should look like

- One Photoshop file for each submitted design/version.
- A `Cutting Sheet` overview with the garment title/order reference, supplied size, and only the useful production details.
- Separate, clearly named layers for the front/back body, sleeves, collar, cuffs, and any specified additional panels.
- Pattern piece outlines and the original jersey artwork positioned on the relevant piece, with labels and dimensions only when provided or independently verified.
- Cutting notes for supplied seam allowance, fabric, grain direction, and piece counts.
- A small finished-jersey overview so the tailor can compare the cut pieces with the intended front/back design.
- An optional `Original Reference` group, hidden by default, so the source can be compared with the result.
- Layers ordered consistently and named in language a tailor can understand.
- Uncertain or reconstructed areas visibly marked for review; never present hidden garment details as confirmed.

The PSD is an editable visual handoff, not a certified sewing pattern. The system must not infer exact measurements, seam allowances, grading, or hidden construction from a rendered jersey mockup. Use values supplied in the prompt; mark missing or uncertain dimensions clearly and require tailor review before production.

## Roles and access

### Customer

- Create a design with image(s) and prompt.
- See processing status, preview, review notes, and their own design history.
- Download outputs allowed by the existing application's permissions.
- Request a revision by submitting an updated prompt or reference.

### Administrator / designer

- See designs permitted by the existing application.
- Review detected cutouts, correct labels or boundaries, and request revisions.
- Download the PSD and source assets.
- View processing errors and retry eligible jobs.

The existing application remains the source of truth for users, roles, organizations, customers, orders, and permissions. Every API request and stored design must be scoped to the authenticated organization and authorized customer. Do not build a second user directory, subscription system, credit wallet, or billing workflow for this feature unless the host application explicitly requires it.

## Minimum screens

1. **My Designs:** list, status, order reference, and `New Design` action.
2. **New Design:** required jersey mockup upload, one guided prompt for artwork/size/measurements/cutting notes, optional order reference, and submit.
3. **Design Result:** input mockup, cutting-sheet preview, piece list, status/review notes, and PSD download.
4. **Admin Review:** permitted work queue, cutout/label correction, request revision, and download.

Keep advanced generation controls, pricing, and technical settings out of the customer flow. Show a clear error and next action when an upload or job fails.

## API integration

Integrate with the existing application's API for authentication and business context. The host application should provide a trusted identity token or server-to-server credential; never accept a customer or organization ID from the browser as proof of access. Verify authorization on every read, upload, job, and download.

Suggested feature API (adapt paths and conventions to the host project):

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/garment-designs` | Create a design with prompt, garment type, and optional order reference |
| `POST` | `/api/garment-designs/{id}/images` | Upload reference image(s) |
| `POST` | `/api/garment-designs/{id}/process` | Start analysis, extraction, and PSD creation |
| `GET` | `/api/garment-designs` | List designs visible to the current user |
| `GET` | `/api/garment-designs/{id}` | Get status, preview, detected pieces, and review notes |
| `PATCH` | `/api/garment-designs/{id}/components` | Correct component labels or boundaries (authorized reviewers) |
| `POST` | `/api/garment-designs/{id}/revision` | Request a new version with prompt/reference updates |
| `GET` | `/api/garment-designs/{id}/files` | Get authorized, short-lived download links |

Processing runs asynchronously. `POST /process` returns a design/job ID; the client polls the design endpoint or uses the host application's existing notification mechanism. Keep original prompt, inputs, generated version, status, actor, and timestamps for traceability. Never overwrite an earlier version.

## Processing outline

1. Authenticate and authorize through the host application.
2. Validate file type, file size, and image dimensions; store the original privately.
3. Analyze the image and propose visible garment-piece boundaries and labels.
4. Extract each accepted piece as a transparent image. Preserve source pixels where possible and flag low-confidence or occluded regions.
5. Apply prompt-requested AI edits only to the relevant pieces. Keep unchanged pieces from the source. Use deterministic overlays for exact text, numbers, and logos where supplied; route uncertain results to review.
6. Assemble a preview and a genuine layered PSD from the individual piece assets. Do not treat a flattened image renamed `.psd` as a Photoshop file.
7. Validate that the PSD can be opened/read and that its layer manifest matches the output, then make authorized files available.

If a garment part is hidden, cropped out, or too unclear to isolate, ask for a better image or mark it as needing review. Do not invent a supposedly original cutout.

## MVP scope

Build only what supports the core handoff:

- Existing-app authentication and tenant/customer authorization.
- Required jersey mockup, one prompt, garment/order metadata, and asynchronous job status.
- Detection and review/correction of body, sleeve, collar, cuff, and optional panel pieces.
- A cutting-sheet overview, finished-jersey reference, supplied size/dimensions/notes, and one layered PSD.
- Version history, basic admin review, and secure downloads.

Defer subscriptions, credits, coupons, analytics dashboards, multi-model controls, automatic measurements, vector/CAD patterns, and print-production certification.

## MVP acceptance checks

- An existing customer can submit a jersey image and prompt without creating a new account.
- An administrator can access only designs allowed by the existing application's permissions.
- The output presents the front/back body, sleeves, collar/cuffs, and applicable panels as individually selectable, clearly named PSD groups/layers.
- The PSD includes a concise cutting-sheet overview, finished-jersey reference, and only supplied/verified measurements and notes; it retains the original mockup separately.
- Source images and previous versions remain unchanged.
- Unclear boundaries and AI-proposed/reconstructed details are flagged for review.
- Unauthorized users cannot view or download another customer's files.
- A failed job reports a useful status and does not expose partial or unauthorized assets.
