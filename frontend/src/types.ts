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

export type FileType = 'psd' | 'pdf' | 'preview' | 'thumbnail' | 'original';
export type Role = 'customer' | 'admin' | 'designer';

export interface Session {
  userId: string;
  organizationId: string;
  customerId?: string;
  role: Role;
}

export interface DesignOutput {
  version: number;
  width: number;
  height: number;
  dpi?: number;
  pieceCount?: number;
  layeredPieces?: boolean;
  model: string;
  prompt?: string;
  reason?: 'initial' | 'regenerated' | 'rebuilt';
  generatedAt: string;
}

export interface DesignComponent {
  _id: string;
  label: string;
  kind: ComponentKind;
  reviewRequired: boolean;
  confidence?: number;
  labelSource?: 'ai' | 'auto' | 'reviewer';
  areaRatio?: number;
}

export interface ShareLink {
  _id: string;
  label?: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  revokedAt?: string;
  allowPsd: boolean;
  accessCount: number;
  lastAccessedAt?: string;
}

export interface GarmentDesign {
  _id: string;
  title: string;
  garmentType: string;
  orderReference?: string;
  prompt?: string;
  status: DesignStatus;
  customerId: string;
  createdBy: string;
  failureMessage?: string;
  processingJobId?: string;
  output?: DesignOutput;
  versions?: DesignOutput[];
  components?: DesignComponent[];
  shares?: ShareLink[];
  review?: {
    decision: 'approved' | 'revision-requested';
    note?: string;
    by: string;
    role: string;
    at: string;
  };
  progress?: {
    percent: number;
    stage:
      | 'not-started'
      | 'queued'
      | 'analyzing'
      | 'generating'
      | 'extracting'
      | 'assembling-psd'
      | 'complete'
      | 'failed';
    message: string;
    updatedAt: string;
  };
  assets: Array<{
    _id: string;
    originalName: string;
    mimeType: string;
    size: number;
    width?: number;
    height?: number;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface DesignPage extends Paged<GarmentDesign> {
  statusCounts: Partial<Record<DesignStatus, number>>;
  garmentTypes: string[];
}

export interface Activity {
  _id: string;
  designId: string;
  designTitle: string;
  action: ActivityAction;
  actorType: 'user' | 'system' | 'share-link';
  actorId: string;
  actorRole?: string;
  message: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface ActivityPage extends Paged<Activity> {
  actionCounts: Partial<Record<ActivityAction, number>>;
}

export interface SharedDesign {
  title: string;
  garmentType: string;
  orderReference?: string;
  prompt: string;
  status: DesignStatus;
  review?: { decision: string; note?: string; at: string };
  output: {
    version: number;
    width: number;
    height: number;
    dpi?: number;
    pieceCount?: number;
    layeredPieces?: boolean;
    generatedAt: string;
  };
  components: Array<{ label: string; kind: ComponentKind; reviewRequired: boolean }>;
  share: { label?: string; expiresAt: string; allowPsd: boolean };
}
