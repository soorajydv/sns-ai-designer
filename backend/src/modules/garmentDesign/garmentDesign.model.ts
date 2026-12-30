import type { HydratedDocument, InferSchemaType, Model } from 'mongoose';
import { Schema, model, models } from 'mongoose';
import { COMPONENT_KINDS, DESIGN_STATUSES, PROGRESS_STAGES } from './garmentDesign.constants';

const assetSchema = new Schema(
  {
    originalName: { type: String, required: true },
    storageName: { type: String, required: true },
    thumbnailName: { type: String },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    width: { type: Number },
    height: { type: Number },
  },
  { _id: true, timestamps: true },
);

const boxSchema = new Schema(
  {
    left: { type: Number, required: true },
    top: { type: Number, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
  },
  { _id: false },
);

const componentSchema = new Schema(
  {
    label: { type: String, required: true },
    kind: { type: String, enum: COMPONENT_KINDS, default: 'other' },
    reviewRequired: { type: Boolean, default: true },
    box: { type: boxSchema },
    areaRatio: { type: Number },
    confidence: { type: Number, min: 0, max: 1 },
    labelSource: { type: String, enum: ['ai', 'auto', 'reviewer'], default: 'auto' },
  },
  { _id: true },
);

const progressSchema = new Schema(
  {
    percent: { type: Number, min: 0, max: 100, default: 0 },
    stage: { type: String, enum: PROGRESS_STAGES, default: 'not-started' },
    message: { type: String, default: 'Add a reference image and submit the design.' },
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const outputSchema = new Schema(
  {
    version: { type: Number, required: true, default: 1 },
    previewFilename: { type: String, required: true },
    psdFilename: { type: String, required: true },
    pdfFilename: { type: String },
    thumbnailFilename: { type: String },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    dpi: { type: Number },
    pieceCount: { type: Number, default: 0 },
    layeredPieces: { type: Boolean, default: false },
    model: { type: String, required: true },
    /** Plain-language remarks about how the sheet was made, shown to the reviewer. */
    notes: { type: [String], default: undefined },
    prompt: { type: String },
    reason: { type: String, enum: ['initial', 'regenerated', 'rebuilt'], default: 'initial' },
    generatedAt: { type: Date, required: true },
  },
  { _id: false },
);

const shareSchema = new Schema(
  {
    tokenHash: { type: String, required: true },
    label: { type: String, trim: true, maxlength: 80 },
    createdBy: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date },
    allowPsd: { type: Boolean, default: true },
    accessCount: { type: Number, default: 0 },
    lastAccessedAt: { type: Date },
  },
  { _id: true, timestamps: true },
);

const reviewSchema = new Schema(
  {
    decision: { type: String, enum: ['approved', 'revision-requested'], required: true },
    note: { type: String, trim: true, maxlength: 2000 },
    by: { type: String, required: true },
    role: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const logoSchema = new Schema(
  {
    name: { type: String, required: true },
    storageName: { type: String, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
  },
  { _id: true, timestamps: true },
);

const playerSchema = new Schema(
  {
    name: { type: String, default: '', trim: true, maxlength: 40 },
    number: { type: String, default: '', trim: true, maxlength: 6 },
    size: { type: String, required: true, trim: true, maxlength: 12 },
    quantity: { type: Number, default: 1, min: 1 },
  },
  { _id: false },
);

/** The latest set of per-player files. Kept apart from `status` so a batch never blocks review. */
const playerRunSchema = new Schema(
  {
    id: { type: String, required: true },
    jobId: { type: String },
    status: {
      type: String,
      enum: ['queued', 'running', 'done', 'failed', 'cancelled'],
      required: true,
    },
    formats: { type: [String], default: [] },
    version: { type: Number, required: true },
    done: { type: Number, default: 0 },
    total: { type: Number, default: 0 },
    message: { type: String },
    startedAt: { type: Date },
    files: [
      new Schema(
        {
          index: { type: Number, required: true },
          label: { type: String, required: true },
          stem: { type: String, required: true },
          png: { type: String },
          psd: { type: String },
          error: { type: String },
        },
        { _id: false },
      ),
    ],
  },
  { _id: false, id: false },
);

const garmentDesignSchema = new Schema(
  {
    organizationId: { type: String, required: true, index: true },
    customerId: { type: String, required: true, index: true },
    createdBy: { type: String, required: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    garmentType: { type: String, default: 'jersey', trim: true, maxlength: 60 },
    orderReference: { type: String, trim: true, maxlength: 100 },
    prompt: { type: String, required: true, trim: true, maxlength: 4000 },
    status: { type: String, enum: DESIGN_STATUSES, default: 'draft', index: true },
    progress: { type: progressSchema, default: () => ({}) },
    assets: { type: [assetSchema], default: [] },
    logos: { type: [logoSchema], default: [] },
    components: { type: [componentSchema], default: [] },
    players: { type: [playerSchema], default: [] },
    playerRun: { type: playerRunSchema },
    failureMessage: { type: String },
    processingJobId: { type: String },
    processingControl: { type: String, enum: ['running', 'paused', 'stopped'], default: 'running' },
    /** What the AI read from the mockup and brief; lets files be rebuilt without another AI call. */
    analysis: { type: Schema.Types.Mixed },
    output: { type: outputSchema },
    versions: { type: [outputSchema], default: [] },
    shares: { type: [shareSchema], default: [] },
    review: { type: reviewSchema },
  },
  { timestamps: true },
);

garmentDesignSchema.index({ organizationId: 1, customerId: 1, createdAt: -1 });
garmentDesignSchema.index({ organizationId: 1, status: 1, updatedAt: -1 });
garmentDesignSchema.index({ 'shares.tokenHash': 1 });

// Internal storage names and share token hashes never leave the API.
garmentDesignSchema.set('toJSON', {
  transform: (_doc, ret: Record<string, unknown>) => {
    ret.canCorrect = Boolean(ret.analysis);
    delete ret.analysis;
    (ret.logos as Array<Record<string, unknown>> | undefined)?.forEach((logo) => {
      delete logo.storageName;
    });
    const run = ret.playerRun as
      { jobId?: string; files?: Array<Record<string, unknown>> } | undefined;
    if (run) {
      delete run.jobId;
      run.files = run.files?.map(({ png, psd, ...file }) => ({
        ...file,
        png: Boolean(png),
        psd: Boolean(psd),
      }));
    }
    const assets = ret.assets as Array<Record<string, unknown>> | undefined;
    assets?.forEach((asset) => {
      delete asset.storageName;
      delete asset.thumbnailName;
    });
    const shares = ret.shares as Array<Record<string, unknown>> | undefined;
    shares?.forEach((share) => delete share.tokenHash);
    return ret;
  },
});

export type GarmentDesignFields = InferSchemaType<typeof garmentDesignSchema>;
export type GarmentDesignDocument = HydratedDocument<GarmentDesignFields>;
export type GarmentDesignOutput = InferSchemaType<typeof outputSchema>;
export const GarmentDesign: Model<GarmentDesignFields> =
  (models.GarmentDesign as Model<GarmentDesignFields>) ??
  model<GarmentDesignFields>('GarmentDesign', garmentDesignSchema);
