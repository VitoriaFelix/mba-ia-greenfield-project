import {
  CreateBucketCommand,
  HeadBucketCommand,
  S3Client,
} from '@aws-sdk/client-s3';

const endpoint = process.env.S3_ENDPOINT ?? 'http://minio:9000';
const region = process.env.S3_REGION ?? 'us-east-1';
const bucket = process.env.S3_BUCKET ?? 'streamtube-videos';
const accessKeyId = process.env.S3_ACCESS_KEY_ID ?? 'streamtube';
const secretAccessKey =
  process.env.S3_SECRET_ACCESS_KEY ?? 'streamtube-local-secret';

const client = new S3Client({
  endpoint,
  region,
  forcePathStyle: true,
  credentials: { accessKeyId, secretAccessKey },
});

const sleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

try {
  let lastError;
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
      console.log(`Bucket "${bucket}" already exists.`);
      process.exitCode = 0;
      break;
    } catch (error) {
      lastError = error;
      const statusCode = error?.$metadata?.httpStatusCode;
      if (statusCode === 404 || error?.name === 'NotFound' || error?.name === 'NoSuchBucket') {
        await client.send(new CreateBucketCommand({ Bucket: bucket }));
        console.log(`Bucket "${bucket}" created.`);
        process.exitCode = 0;
        break;
      }
      if (attempt === 30) {
        throw lastError;
      }
      await sleep(2000);
    }
  }
} catch (error) {
  console.error('Could not initialize the S3 bucket:', error?.message ?? error);
  process.exitCode = 1;
} finally {
  client.destroy();
}
