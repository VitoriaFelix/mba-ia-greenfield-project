import { registerAs } from '@nestjs/config';

export default registerAs('videoProcessing', () => ({
  maxSizeBytes: parseInt(process.env.VIDEO_MAX_SIZE_BYTES || '10000000000', 10),
  multipartPartSizeBytes: parseInt(
    process.env.VIDEO_MULTIPART_PART_SIZE_BYTES || '67108864',
    10,
  ),
  maxMultipartParts: parseInt(process.env.VIDEO_MAX_MULTIPART_PARTS || '10000', 10),
  workerConcurrency: parseInt(process.env.VIDEO_WORKER_CONCURRENCY || '2', 10),
  processingTimeoutMs: parseInt(
    process.env.VIDEO_PROCESSING_TIMEOUT_MS || '600000',
    10,
  ),
  outboxPollIntervalMs: parseInt(process.env.OUTBOX_POLL_INTERVAL_MS || '5000', 10),
  outboxBatchSize: parseInt(process.env.OUTBOX_BATCH_SIZE || '50', 10),
}));
