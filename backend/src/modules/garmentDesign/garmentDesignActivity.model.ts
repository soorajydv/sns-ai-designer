import type { InferSchemaType, Model } from 'mongoose';
import { Schema, model, models } from 'mongoose';
import { ACTIVITY_ACTIONS } from './garmentDesign.constants';

/**
 * Append-only audit trail. Every user, worker and share-link action on a design is recorded here
 * so the activity explorer can page, filter and search the full history.
 */
const garmentDesignActivitySchema = new Schema(
  {
    organizationId: { type: String, required: true },
    customerId: { type: String, required: true },
    designId: { type: Schema.Types.ObjectId, ref: 'GarmentDesign', required: true },
    designTitle: { type: String, required: true },
    action: { type: String, enum: ACTIVITY_ACTIONS, required: true },
    actorType: { type: String, enum: ['user', 'system', 'share-link'], required: true },
    actorId: { type: String, required: true },
    actorRole: { type: String },
    message: { type: String, required: true, maxlength: 1000 },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

garmentDesignActivitySchema.index({ organizationId: 1, createdAt: -1 });
garmentDesignActivitySchema.index({ organizationId: 1, customerId: 1, createdAt: -1 });
garmentDesignActivitySchema.index({ designId: 1, createdAt: -1 });
garmentDesignActivitySchema.index({ organizationId: 1, action: 1, createdAt: -1 });

export type GarmentDesignActivityFields = InferSchemaType<typeof garmentDesignActivitySchema>;
export const GarmentDesignActivity: Model<GarmentDesignActivityFields> =
  (models.GarmentDesignActivity as Model<GarmentDesignActivityFields>) ??
  model<GarmentDesignActivityFields>('GarmentDesignActivity', garmentDesignActivitySchema);
