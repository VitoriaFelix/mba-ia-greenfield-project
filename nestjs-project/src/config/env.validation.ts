import * as Joi from 'joi';

const TEN_GIB = 10 * 1024 * 1024 * 1024;
const MIN_MULTIPART_PART_SIZE = 5 * 1024 * 1024;
const MAX_MULTIPART_PART_SIZE = 5 * 1024 * 1024 * 1024;
const isProduction = { is: 'production' };

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'production', 'test')
    .default('development'),
  PORT: Joi.number().port().default(3000),
  DB_HOST: Joi.string().default('localhost'),
  DB_PORT: Joi.number().default(5432),
  DB_USERNAME: Joi.string().required(),
  DB_PASSWORD: Joi.string().required(),
  DB_NAME: Joi.string().required(),
  JWT_SECRET: Joi.string().required(),
  JWT_REFRESH_SECRET: Joi.string().required(),
  JWT_ACCESS_EXPIRATION: Joi.string().default('15m'),
  JWT_REFRESH_EXPIRATION: Joi.string().default('7d'),
  CONFIRMATION_TOKEN_EXPIRATION_HOURS: Joi.number().default(1),
  PASSWORD_RESET_TOKEN_EXPIRATION_HOURS: Joi.number().default(1),
  APP_URL: Joi.string().uri().default('http://localhost:3000'),
  MAIL_HOST: Joi.string().default('mailpit'),
  MAIL_PORT: Joi.number().default(1025),
  MAIL_FROM: Joi.string().default('"StreamTube" <noreply@streamtube.com>'),
  SWAGGER_ENABLED: Joi.string().valid('true', 'false').default('false'),

  // Redis / BullMQ
  REDIS_HOST: Joi.string().hostname().default('redis'),
  REDIS_PORT: Joi.number().port().default(6379),
  REDIS_PASSWORD: Joi.string().allow('').optional(),

  // S3-compatible object storage. AWS SDK's default credential chain is used
  // in production when explicit credentials are not supplied.
  S3_ENDPOINT: Joi.when('NODE_ENV', {
    is: isProduction,
    then: Joi.string().uri({ scheme: ['http', 'https'] }).optional(),
    otherwise: Joi.string()
      .uri({ scheme: ['http', 'https'] })
      .default('http://minio:9000'),
  }),
  S3_PUBLIC_ENDPOINT: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .optional(),
  S3_REGION: Joi.string().default('us-east-1'),
  S3_ACCESS_KEY_ID: Joi.when('NODE_ENV', {
    is: isProduction,
    then: Joi.string().min(3).optional(),
    otherwise: Joi.string().min(3).default('streamtube'),
  }),
  S3_SECRET_ACCESS_KEY: Joi.when('NODE_ENV', {
    is: isProduction,
    then: Joi.string().min(16).optional(),
    otherwise: Joi.string().min(16).default('streamtube-local-secret'),
  }),
  S3_BUCKET: Joi.string()
    .pattern(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/)
    .default('streamtube-videos'),
  S3_FORCE_PATH_STYLE: Joi.when('NODE_ENV', {
    is: isProduction,
    then: Joi.boolean().default(false),
    otherwise: Joi.boolean().default(true),
  }),
  S3_PRESIGNED_URL_EXPIRES_SECONDS: Joi.number()
    .integer()
    .min(60)
    .max(3600)
    .default(900),

  // Upload and media processing limits
  VIDEO_MAX_SIZE_BYTES: Joi.number().integer().min(1).max(TEN_GIB).default(TEN_GIB),
  VIDEO_MULTIPART_PART_SIZE_BYTES: Joi.number()
    .integer()
    .min(MIN_MULTIPART_PART_SIZE)
    .max(MAX_MULTIPART_PART_SIZE)
    .default(64 * 1024 * 1024),
  VIDEO_MAX_MULTIPART_PARTS: Joi.number().integer().min(1).max(10000).default(10000),
  VIDEO_WORKER_CONCURRENCY: Joi.number().integer().min(1).max(8).default(2),
  VIDEO_PROCESSING_TIMEOUT_MS: Joi.number().integer().min(1000).max(3600000).default(600000),
  OUTBOX_POLL_INTERVAL_MS: Joi.number().integer().min(500).max(60000).default(5000),
  OUTBOX_BATCH_SIZE: Joi.number().integer().min(1).max(1000).default(50),

  // Local AIStor license file (never commit the license).
  MINIO_LICENSE_PATH: Joi.string().default('./minio/minio.license'),
  MINIO_ROOT_USER: Joi.string().min(3).default('streamtube'),
  MINIO_ROOT_PASSWORD: Joi.string().min(16).default('streamtube-local-secret'),
});
