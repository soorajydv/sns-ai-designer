import { z } from 'zod';
import {
  ACTIVITY_ACTIONS,
  COMPONENT_KINDS,
  DESIGN_STATUSES,
  OUTPUT_FILE_TYPES,
} from './garmentDesign.constants';

export const createDesignSchema = z.object({
  title: z.string().trim().min(1).max(120),
  garmentType: z.string().trim().min(1).max(60).default('jersey'),
  orderReference: z.string().trim().max(100).optional(),
  prompt: z.string().trim().min(1).max(4000),
});

export const updateDesignSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    garmentType: z.string().trim().min(1).max(60).optional(),
    orderReference: z.string().trim().max(100).optional(),
    prompt: z.string().trim().min(1).max(4000).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Nothing to update.' });

export const componentUpdateSchema = z.object({
  components: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().trim().min(1).max(80),
        kind: z.enum(COMPONENT_KINDS).default('other'),
        reviewRequired: z.boolean().default(true),
      }),
    )
    .max(60),
});

export const reviewSchema = z.object({
  decision: z.enum(['approved', 'revision-requested']),
  note: z.string().trim().max(2000).optional(),
});

export const regenerateSchema = z.object({
  prompt: z.string().trim().min(1).max(4000).optional(),
});

export const createShareSchema = z.object({
  label: z.string().trim().max(80).optional(),
  expiresInDays: z.coerce.number().int().min(1).max(90).optional(),
  allowPsd: z.boolean().default(true),
});

export const fileQuerySchema = z.object({
  type: z.enum(OUTPUT_FILE_TYPES),
  version: z.coerce.number().int().min(1).optional(),
  inline: z
    .enum(['1', 'true', '0', 'false'])
    .optional()
    .transform((value) => value === '1' || value === 'true'),
});

/** Accepts `a,b` or repeated `?x=a&x=b` and validates each entry. */
const csvList = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((value) =>
      (Array.isArray(value) ? value : value ? value.split(',') : [])
        .map((v) => v.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(values)));

const dateString = z
  .string()
  .trim()
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Invalid date.')
  .optional();

const paging = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
  q: z.string().trim().max(200).optional(),
  from: dateString,
  to: dateString,
};

export const designListQuerySchema = z.object({
  ...paging,
  status: csvList(DESIGN_STATUSES),
  garmentType: z.string().trim().max(60).optional(),
  customerId: z.string().trim().max(120).optional(),
  hasOutput: z.enum(['true', 'false']).optional(),
  sort: z
    .enum(['-createdAt', 'createdAt', '-updatedAt', 'updatedAt', 'title', '-title', 'status'])
    .default('-createdAt'),
});
export type DesignListQuery = z.infer<typeof designListQuerySchema>;

export const activityListQuerySchema = z.object({
  ...paging,
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  action: csvList(ACTIVITY_ACTIONS),
  actorType: csvList(['user', 'system', 'share-link'] as const),
  actorId: z.string().trim().max(120).optional(),
  designId: z.string().trim().max(40).optional(),
  sort: z.enum(['-createdAt', 'createdAt']).default('-createdAt'),
});
export type ActivityListQuery = z.infer<typeof activityListQuerySchema>;
