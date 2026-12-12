export type DesignStatus = 'draft' | 'queued' | 'processing' | 'ready-for-review' | 'failed';
export interface GarmentDesign {
  _id: string;
  title: string;
  garmentType: string;
  orderReference?: string;
  prompt: string;
  status: DesignStatus;
  failureMessage?: string;
  processingJobId?: string;
  output?: {
    previewFilename: string;
    psdFilename: string;
    width: number;
    height: number;
    model: string;
    generatedAt: string;
  };
  progress?: {
    percent: number;
    stage:
      | 'not-started'
      | 'queued'
      | 'analyzing'
      | 'extracting'
      | 'assembling-psd'
      | 'complete'
      | 'failed';
    message: string;
    updatedAt: string;
  };
  assets: Array<{ _id: string; originalName: string; mimeType: string; size: number }>;
  createdAt: string;
}
