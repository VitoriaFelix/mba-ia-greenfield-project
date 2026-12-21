import { registerAs } from '@nestjs/config';

export default registerAs('storage', () => ({
  endpoint:
    process.env.S3_ENDPOINT ||
    (process.env.NODE_ENV === 'production' ? undefined : 'http://minio:9000'),
  publicEndpoint:
    process.env.S3_PUBLIC_ENDPOINT ||
    process.env.S3_ENDPOINT ||
    (process.env.NODE_ENV === 'production' ? undefined : 'http://localhost:9000'),
  region: process.env.S3_REGION || 'us-east-1',
  credentials:
    process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY
      ? {
          accessKeyId: process.env.S3_ACCESS_KEY_ID,
          secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
        }
      : undefined,
  bucket: process.env.S3_BUCKET || 'streamtube-videos',
  forcePathStyle:
    process.env.S3_FORCE_PATH_STYLE !== undefined
      ? process.env.S3_FORCE_PATH_STYLE === 'true'
      : process.env.NODE_ENV !== 'production',
  presignedUrlExpiresSeconds: parseInt(
    process.env.S3_PRESIGNED_URL_EXPIRES_SECONDS || '900',
    10,
  ),
}));
