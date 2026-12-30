import type { InferSchemaType, Model } from 'mongoose';
import { Schema, model, models } from 'mongoose';
import { z } from 'zod';
import type { SizeChart, SizeSpec } from './flatPattern';
import { GENERIC_CHART, MEASUREMENTS, sizeProblem } from './flatPattern';
import type { Scope } from './garmentDesign.helpers';
import { httpError, isReviewer } from './garmentDesign.helpers';

/** One size chart per organization, used by every design it generates. */
const sizeChartSchema = new Schema(
  {
    organizationId: { type: String, required: true, unique: true },
    sizes: [
      new Schema(
        {
          label: { type: String, required: true },
          ...Object.fromEntries(MEASUREMENTS.map((key) => [key, { type: Number, required: true }])),
        },
        { _id: false },
      ),
    ],
    updatedBy: { type: String, required: true },
  },
  { timestamps: true },
);
type SizeChartFields = InferSchemaType<typeof sizeChartSchema>;
const SizeChartModel: Model<SizeChartFields> =
  (models.SizeChart as Model<SizeChartFields>) ??
  model<SizeChartFields>('SizeChart', sizeChartSchema);

const cm = z.coerce.number().min(0.5).max(200);
export const sizeChartInput = z.object({
  sizes: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(12),
        ...(Object.fromEntries(MEASUREMENTS.map((key) => [key, cm])) as Record<
          (typeof MEASUREMENTS)[number],
          typeof cm
        >),
      }),
    )
    .min(1)
    .max(30),
});

export async function loadSizeChart(organizationId: string) {
  const saved = await SizeChartModel.findOne({ organizationId }).lean();
  if (!saved) return { ...GENERIC_CHART };
  return {
    confirmed: true,
    sizes: saved.sizes as unknown as SizeSpec[],
    updatedAt: saved.updatedAt,
    updatedBy: saved.updatedBy,
  } satisfies SizeChart & Record<string, unknown>;
}

export async function saveSizeChart(scope: Scope, input: z.infer<typeof sizeChartInput>) {
  if (!isReviewer(scope.role)) throw httpError(403, 'FORBIDDEN', 'Reviewer access required.');
  const seen = new Set<string>();
  for (const size of input.sizes) {
    const key = size.label.toUpperCase();
    if (seen.has(key)) throw httpError(400, 'INVALID_SIZE', `Size ${size.label} is listed twice.`);
    seen.add(key);
    const problem = sizeProblem(size);
    if (problem) throw httpError(400, 'INVALID_SIZE', `Size ${size.label}: ${problem}.`);
  }
  await SizeChartModel.findOneAndUpdate(
    { organizationId: scope.organizationId },
    { $set: { sizes: input.sizes, updatedBy: scope.userId } },
    { upsert: true },
  );
  return loadSizeChart(scope.organizationId);
}

/** Goes back to the generic placeholder sizes. */
export async function resetSizeChart(scope: Scope) {
  if (!isReviewer(scope.role)) throw httpError(403, 'FORBIDDEN', 'Reviewer access required.');
  await SizeChartModel.deleteOne({ organizationId: scope.organizationId });
  return loadSizeChart(scope.organizationId);
}
