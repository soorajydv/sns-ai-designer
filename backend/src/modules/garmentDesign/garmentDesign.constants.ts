export const DESIGN_STATUSES = [
  'draft',
  'queued',
  'processing',
  'paused',
  'cancelled',
  'ready-for-review',
  'revision-requested',
  'approved',
  'failed',
] as const;
export type DesignStatus = (typeof DESIGN_STATUSES)[number];

export const PROGRESS_STAGES = [
  'not-started',
  'queued',
  'analyzing',
  'generating',
  'extracting',
  'assembling-psd',
  'complete',
  'failed',
] as const;
export type ProgressStage = (typeof PROGRESS_STAGES)[number];

export const COMPONENT_KINDS = [
  'front',
  'back',
  'left-sleeve',
  'right-sleeve',
  'sleeve',
  'collar',
  'cuff',
  'side-panel',
  'overview',
  'notes',
  'other',
] as const;
export type ComponentKind = (typeof COMPONENT_KINDS)[number];

export const ACTIVITY_ACTIONS = [
  'design.created',
  'design.updated',
  'design.image-uploaded',
  'design.queued',
  'design.processing-started',
  'design.generated',
  'design.failed',
  'design.components-updated',
  'design.psd-rebuilt',
  'design.logo-uploaded',
  'design.marks-updated',
  'players.requested',
  'players.generated',
  'design.approved',
  'design.revision-requested',
  'design.regenerated',
  'file.downloaded',
  'share.created',
  'share.revoked',
  'share.viewed',
  'share.downloaded',
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

export const OUTPUT_FILE_TYPES = ['psd', 'preview', 'jpg', 'pdf', 'thumbnail', 'original'] as const;
export type OutputFileType = (typeof OUTPUT_FILE_TYPES)[number];
