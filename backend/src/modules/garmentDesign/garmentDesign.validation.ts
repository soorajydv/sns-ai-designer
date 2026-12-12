import { z } from 'zod';

export const createDesignSchema = z.object({
  title: z.string().trim().min(1).max(120),
  garmentType: z.string().trim().min(1).max(60).default('jersey'),
  orderReference: z.string().trim().max(100).optional(),
  prompt: z.string().trim().min(1).max(4000),
});

export const componentUpdateSchema = z.object({
  components: z
    .array(
      z.object({
        id: z.string().optional(),
        label: z.string().trim().min(1).max(80),
        kind: z
          .enum(['front', 'back', 'left-sleeve', 'right-sleeve', 'collar', 'cuff', 'other'])
          .default('other'),
        reviewRequired: z.boolean().default(true),
      }),
    )
    .max(40),
});
