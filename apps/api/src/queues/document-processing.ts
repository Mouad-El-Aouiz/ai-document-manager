import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export const QUEUE_DOCUMENT_PROCESSING = 'document-processing';

export interface ProcessVersionJobData {
  versionId: string;
  organizationId: string;
}

export function createDocumentProcessingQueue(redis: Redis): Queue<ProcessVersionJobData> {
  return new Queue(QUEUE_DOCUMENT_PROCESSING, { connection: redis });
}
