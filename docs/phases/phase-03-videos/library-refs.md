---
kind: library-refs
phase: phase-03-videos
researched_at: "2026-12-21"
---

# Phase 03 — Library References

## Research method and limitation

The repository's preferred Context7 lookup was not available in the connected tool environment. References below were checked against official project documentation, AWS documentation, package release metadata, and MinIO documentation available on 2026-12-21. Confirm exact resolved package versions and peer dependencies from inside the project container before implementation is considered complete.

## Runtime dependencies

| Dependency | Purpose | Version / compatibility guidance | Official reference |
|---|---|---|---|
| `@nestjs/bullmq` | NestJS module, queue registration and processors | Pin `11.0.5` for this NestJS 11 application. The 12.x line aligns with Nest 12 and has a different ESM packaging baseline. | https://docs.bullmq.io/guide/nestjs/ ; https://github.com/nestjs/bull/releases |
| `bullmq` | Redis-backed queue implementation | Use BullMQ `^6.3.4`; `@nestjs/bullmq@11.0.5` explicitly supports BullMQ v6. Confirm actual resolution in the lockfile/container install. | https://docs.bullmq.io/ |
| `@aws-sdk/client-s3` | S3 operations: multipart create/upload-part/complete/abort, HeadObject, GetObject, DeleteObject | AWS SDK for JavaScript v3 modular client. Keep all AWS SDK v3 packages on a compatible release set. | https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/javascript_s3_code_examples.html |
| `@aws-sdk/s3-request-presigner` | Generate short-lived presigned URLs for UploadPart and GetObject | AWS SDK for JavaScript v3 package. | https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/Package/-aws-sdk-s3-request-presigner/ |
| `ioredis` | Redis connection client, only if direct client access is needed beyond BullMQ configuration | BullMQ uses Redis; prefer the connection conventions documented by BullMQ/Nest integration and avoid a second independently configured client unless needed. | https://docs.bullmq.io/guide/connections |

## Infrastructure and runtime binaries

| Component | Purpose | Guidance | Reference |
|---|---|---|---|
| Redis | BullMQ persistence and coordination | Add a persistent Redis service to Compose and use the service DNS name from containers. | https://docs.bullmq.io/guide/connections |
| MinIO AIStor Free / S3-compatible endpoint | Local object storage for development and tests | Use the actively maintained official AIStor container image `quay.io/minio/aistor/minio:latest` under the no-cost single-node Free tier. It requires obtaining and mounting a license file; redistribution is prohibited. The original MinIO OSS codebase is archived/unmaintained, so do not use its legacy image as a maintained dependency. Production target remains Amazon S3. | https://docs.min.io/aistor/installation/container/install/ ; https://www.min.io/pricing ; https://github.com/minio/minio |
| FFmpeg + ffprobe | Thumbnail generation and media metadata extraction | Install OS binaries in the dedicated worker image; these are not npm dependencies. Pin a reproducible image/package version and verify `ffmpeg -version` and `ffprobe -version` in the worker container. | https://ffmpeg.org/documentation.html |

## Verified technical constraints relevant to implementation

- S3 multipart uploads support up to 10,000 parts; each non-final part must be at least 5 MiB and each part can be at most 5 GiB. A 10GB upload is within these limits. The last part may be smaller than 5 MiB. The API must enforce part count and configured part size. Reference: https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html
- Multipart completion requires the upload ID plus each part number and its corresponding ETag. Persist/validate the client-reported part manifest and do not trust arbitrary object keys or upload IDs. Reference: https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html
- Incomplete multipart uploads must be explicitly aborted or covered by a cleanup strategy; AWS documents that uploaded parts continue to incur storage charges until completion or abort. Reference: https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html
- NestJS documents `@nestjs/bullmq` as its BullMQ integration. Reference: https://docs.nestjs.com/techniques/queues
- BullMQ supports retry attempts and fixed/exponential backoff. Reference: https://docs.bullmq.io/guide/retrying-failing-jobs
- BullMQ delivery can be repeated after worker crashes/stalls; processors must be idempotent. Reference: https://docs.bullmq.io/patterns/idempotent-jobs and https://docs.bullmq.io/guide/jobs/stalled
- Presigned S3 URLs are generated from the v3 S3 client and request presigner. Reference: https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/Package/-aws-sdk-s3-request-presigner/
- MinIO AIStor documents S3 multipart APIs including CreateMultipartUpload, UploadPart, CompleteMultipartUpload and AbortMultipartUpload. Reference: https://docs.min.io/aistor/developers/s3-api-compatibility/

## Implementation guardrails

1. Use path-style S3 addressing for the local endpoint unless compatibility testing proves otherwise; configure endpoint, region, credentials, bucket and force-path-style through validated environment config.
2. Never expose S3 credentials to clients. Presign only the exact object key and operation authorized for the authenticated channel owner.
3. Browser multipart upload requires CORS configuration that permits the required methods/headers and exposes ETag; this belongs in local storage bootstrap/configuration and integration tests.
4. Keep the bucket private. Streaming/download authorization occurs in the API before returning a short-lived presigned GET URL; the object store handles byte-range requests.
5. The API must validate declared file size and the finalized object's actual size (HeadObject) against the 10GB limit before scheduling processing.
6. Use a stable queue job ID derived from the outbox event/video identity and idempotent worker transitions to tolerate retries and duplicate dispatch.
7. Keep FFmpeg execution outside the API process. Apply bounded execution time, safe argument construction (no shell interpolation), temporary-file cleanup and resource limits in the worker.

## Deferred verification

- Exact dependency resolution and lockfile updates must be checked by `npm install` in the repository's `nestjs-api` container.
- AIStor Free license acquisition is a one-time manual prerequisite. Store the downloaded license at `nestjs-project/minio/minio.license` (ignored by Git) or set `MINIO_LICENSE_PATH` in `.env`. The service is isolated behind the `object-storage` Compose profile until the license exists.
