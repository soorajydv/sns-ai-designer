import type { InferSchemaType, Model } from 'mongoose';
import { Schema, model, models } from 'mongoose';

const assetSchema = new Schema(
  {
    originalName: { type: String, required: true },
    storageName: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
  },
  { _id: true, timestamps: true },
);

const componentSchema = new Schema(
  {
    label: { type: String, required: true },
    kind: {
      type: String,
      enum: ['front', 'back', 'left-sleeve', 'right-sleeve', 'collar', 'cuff', 'other'],
      default: 'other',
    },
    reviewRequired: { type: Boolean, default: true },
  },
  { _id: true },
);

const progressSchema = new Schema(
  {
    percent: { type: Number, min: 0, max: 100, default: 0 },
    stage: {
      type: String,
      enum: [
        'not-started',
        'queued',
        'analyzing',
        'extracting',
        'assembling-psd',
        'complete',
        'failed',
      ],
      default: 'not-started',
    },
    message: { type: String, default: 'Add a reference image and submit the design.' },
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const outputSchema = new Schema(
  {
    previewFilename: { type: String, required: true },
    psdFilename: { type: String, required: true },
    width: { type: Number, required: true },
    height: { type: Number, required: true },
    model: { type: String, required: true },
    generatedAt: { type: Date, required: true },
  },
  { _id: false },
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
    status: {
      type: String,
      enum: ['draft', 'queued', 'processing', 'ready-for-review', 'failed'],
      default: 'draft',
      index: true,
    },
    progress: { type: progressSchema, default: () => ({}) },
    assets: { type: [assetSchema], default: [] },
    components: { type: [componentSchema], default: [] },
    failureMessage: { type: String },
    processingJobId: { type: String },
    output: { type: outputSchema },
  },
  { timestamps: true },
);

garmentDesignSchema.index({ organizationId: 1, customerId: 1, createdAt: -1 });
export type GarmentDesignDocument = InferSchemaType<typeof garmentDesignSchema>;
export const GarmentDesign: Model<GarmentDesignDocument> =
  (models.GarmentDesign as Model<GarmentDesignDocument>) ??
  model<GarmentDesignDocument>('GarmentDesign', garmentDesignSchema);
