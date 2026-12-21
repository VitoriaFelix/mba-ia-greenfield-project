---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-21T23:45:34.7018030Z"
  docs/decisions/technical-decisions-phase-01-configuracao-base.md: "2026-12-21T23:45:34.6826835Z"
  docs/decisions/technical-decisions-phase-02-auth.md: "2026-12-21T23:45:34.6840990Z"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-21T23:45:34.6851047Z"
  docs/phases/phase-02-auth/context.md: "2026-12-21T23:45:34.6988008Z"
  docs/phases/phase-02-auth/phase-02-auth.md: "2026-12-21T23:45:34.6998011Z"
  docs/phases/phase-02-auth/progress.md: "2026-12-21T23:45:34.6998011Z"
  CLAUDE.md: "2026-12-21T23:45:34.5270009Z"
  nestjs-project/CLAUDE.md: "2026-12-21T23:45:34.7188006Z"
  nestjs-project/compose.yaml: "2026-12-21T23:45:34.7208005Z"
  nestjs-project/package.json: "2026-12-21T23:45:34.7248459Z"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Objective:** Entregar no backend o fluxo de upload resiliente de vídeos de até 10GB, armazenamento de objetos, processamento assíncrono por worker, geração de metadados e thumbnail, identificador público único, streaming e download.

**Capabilities (source: `docs/project-plan.md`, Fase 03, supplemented by the official assignment):**

- Serviço de armazenamento de arquivos (vídeos e thumbnails).
- Serviço de processamento em segundo plano (filas).
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance.
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload.
- Processamento automático do vídeo após upload (extração de duração e metadados).
- Geração automática de thumbnail a partir de um frame do vídeo.
- URL única por vídeo, sem conflito com outros vídeos.
- Reprodução via streaming sem exigir download completo.
- Download do vídeo pelo usuário.

**Explicit constraints from the assignment:**

- This is a backend challenge. The frontend upload/player interface is out of scope.
- Object storage is not an open choice: use S3-compatible storage; MinIO runs locally in Docker Compose and production may use Amazon S3.
- The queue technology is an open technical decision and must be researched and justified.
- Video processing uses a separate worker and FFmpeg/ffprobe.
- Uploading a 10GB object through the API request body is not acceptable.
- The video resource belongs to the authenticated user's channel.
- Existing Phases 01 and 02 must remain intact.

**Out of scope:** Next.js UI, video management/publication workflows from Phase 04, player page and recommendations from Phase 05, comments/likes/subscriptions from Phase 06, and any frontend implementation.

**Affected subprojects:** `nestjs-project/`.

**Deferred subprojects:** `next-frontend/` — no frontend changes in Phase 03.

**Dependencies:** Phase 01 (Docker, NestJS, PostgreSQL, configuration, migrations) and Phase 02 (users, channels, JWT authentication, guards, domain errors).

## Existing Architecture and Code

- Backend: NestJS 11 + TypeScript + TypeORM 0.3 + PostgreSQL 17 in `nestjs-project/`.
- Existing modules: `auth/`, `users/`, `channels/`, `mail/`, `common/`, `config/`, `database/`, and Swagger/OpenAPI.
- Each user has one channel (one-to-one relation); each video is owned by a channel.
- Global JWT guard protects routes by default; public routes opt out through the established `@Public()` convention.
- Global ValidationPipe, domain exception filter, validation exception filter, rate limiting, versioned migrations and seeds already exist.
- Docker Compose currently runs `nestjs-api`, `db` (PostgreSQL) and `mailpit`.
- The architecture diagram already includes API, Video Worker (FFmpeg), PostgreSQL, S3/MinIO and Message Queue; the queue is marked TBD.
- Current backend package manifest does not yet include BullMQ, Redis client integration, AWS SDK S3 packages, or video module dependencies.
- The current channel entity uses UUID `id` and `user_id`; ownership checks must resolve through this relation rather than inventing a separate user-video ownership model.

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | technical-decisions-phase-03-videos.md | Backend / Infra | Queue technology | decided | BullMQ + Redis | @nestjs/bullmq, bullmq |
| phase-03-videos/TD-02 | technical-decisions-phase-03-videos.md | Cross-layer | Large upload strategy | decided | Direct multipart upload to S3/MinIO with presigned URLs | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
| phase-03-videos/TD-03 | technical-decisions-phase-03-videos.md | Backend / Infra | Worker and media processing | decided | Separate NestJS worker container with FFmpeg/ffprobe | ffmpeg, ffprobe |
| phase-03-videos/TD-04 | technical-decisions-phase-03-videos.md | Backend / Cross-layer | Streaming and download | decided | Short-lived presigned GET URLs; object storage serves Range requests | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
| phase-03-videos/TD-05 | technical-decisions-phase-03-videos.md | Backend | Public ID and lifecycle | decided | UUID public ID; DRAFT → PROCESSING → READY / FAILED | — |
| phase-03-videos/TD-06 | technical-decisions-phase-03-videos.md | Backend | DB-to-queue consistency | decided | Transactional Outbox + BullMQ dispatcher | TypeORM, @nestjs/bullmq, bullmq |

## Capability Coverage

| Capability | Covered by |
|------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | Fixed assignment constraint: S3-compatible storage, MinIO local; TD-02, TD-03, TD-04 |
| Serviço de processamento em segundo plano (filas) | TD-01, TD-03, TD-06 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | TD-02 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | TD-05, TD-02 |
| Processamento automático após upload (duração e metadados) | TD-01, TD-03, TD-06 |
| Geração automática de thumbnail a partir de um frame | TD-03 |
| URL única por vídeo, sem conflito | TD-05 |
| Reprodução via streaming sem download completo | TD-04 |
| Download do vídeo pelo usuário | TD-04 |

## Decisions Detail

### phase-03-videos/TD-01 — BullMQ + Redis

**Recommendation:** BullMQ + Redis. The NestJS integration is maintained/documented for the framework, supports a separately deployed worker and provides retries, backoff and stalled-job recovery. The worker must be idempotent because delivery is at-least-once. Redis is added as an explicit Compose service with persistent storage.

**Decision:** BullMQ + Redis.

**Libraries:** `@nestjs/bullmq`, `bullmq`.

### phase-03-videos/TD-02 — Multipart upload direct to object storage

**Recommendation:** S3 multipart upload with presigned URLs. API creates a DRAFT row, initiates multipart upload, signs part URLs, and finalizes the multipart upload after receiving part numbers and ETags. The binary payload never traverses the API. The API must enforce the 10GB limit and verify upload ownership/state before completion.

**Decision:** Multipart direct-to-MinIO/S3 using presigned URLs.

**Libraries:** `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`.

### phase-03-videos/TD-03 — Separate NestJS worker with FFmpeg/ffprobe

**Recommendation:** Run a separate worker container with its own Nest application context and the same domain providers/configuration. FFprobe extracts duration and technical metadata; FFmpeg generates a thumbnail. The worker writes metadata and thumbnail to PostgreSQL/S3 and transitions the video to READY. Retries are bounded; terminal failures transition to FAILED.

**Decision:** Separate NestJS worker container with FFmpeg/ffprobe.

**Runtime:** FFmpeg and FFprobe binaries in the worker image; BullMQ consumer.

### phase-03-videos/TD-04 — Presigned GET for streaming/download

**Recommendation:** Keep the bucket private and return short-lived presigned GET URLs after authorization. The browser/player reads the object directly from MinIO/S3; object storage serves HTTP Range requests, including 206 Partial Content. This matches the existing architecture diagram (frontend streams from Object Storage) and prevents the API becoming a bandwidth proxy.

**Decision:** Presigned GET URL direct to private storage, with Range support from S3/MinIO.

**Libraries:** `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`.

### phase-03-videos/TD-06 — Transactional Outbox

**Recommendation:** Persist the video state transition and a pending outbox event in the same PostgreSQL transaction. A dispatcher publishes pending events to BullMQ and marks them published. Retries use stable event/video identifiers; duplicate delivery is safe because the worker checks the persisted video state and is idempotent.

**Decision:** Transactional Outbox in PostgreSQL with a BullMQ dispatcher.

**Libraries:** TypeORM (existing), `@nestjs/bullmq`, `bullmq`.

### phase-03-videos/TD-05 — UUID public identifier and status lifecycle

**Recommendation:** Generate a UUID public identifier before upload and enforce a UNIQUE constraint. Persist states DRAFT, PROCESSING, READY and FAILED. A completed multipart upload triggers a deterministic processing job. Duplicate completion requests must be safe. After bounded retries, persist FAILED and a safe failure code/message; do not expose stack traces. Incomplete multipart uploads need cleanup/abort handling.

**Decision:** UUID public ID and DRAFT → PROCESSING → READY / FAILED.

**Libraries:** —.

## Inherited Decisions and Conventions

### Phase 01

- NestJS configuration uses `@nestjs/config` with namespaced `registerAs()` config factories.
- Environment variables are validated at startup with Joi.
- Config factories are shared with TypeORM CLI where applicable.
- Docker Compose service names are used as internal hosts; never use `localhost` between containers.
- PostgreSQL schema changes use versioned TypeORM migrations; `synchronize` remains disabled.

### Phase 02

- The authenticated user is available through the existing JWT guard/request principal.
- Channel is a separate domain module and is the owner of channel persistence and behavior.
- Domain errors use the established custom exception/filter response contract `{ statusCode, error, message }`.
- DTO validation uses `class-validator` + `class-transformer` and the global ValidationPipe.
- Testing suffixes are contractual: `*.spec.ts` unit, `*.integration-spec.ts` real database/services, `*.e2e-spec.ts` full HTTP via Supertest.
- Integration and E2E tests share the Compose test database and must run with `--runInBand`.
- New code must follow module boundaries, repository pattern, migration conventions and strict TypeScript.

## Testing Requirements

- Unit tests for video domain rules, ownership policy, upload state transitions, key generation, queue producer behavior and worker idempotency/error handling.
- Integration tests against real PostgreSQL and real MinIO/Redis services for persistence, multipart lifecycle, queue processing and object metadata.
- E2E tests through Supertest for authenticated upload initiation, ownership denial, upload completion, status retrieval, streaming/download URL generation, validation and error responses.
- Use real Compose services where the test is intended to validate infrastructure; do not mock MinIO/Redis for their integration tests.
- Tests that share the database must run sequentially with `--runInBand`.
- Before phase completion, run all unit/integration tests, E2E tests, `npx tsc --noEmit`, `npm run build` and `npm run lint` inside the container.

## Non-UI / Deferred Capabilities

| Capability | Rationale |
|------------|-----------|
| Upload and playback interface in `next-frontend/` | Backend-only scope explicitly excludes frontend UI; API contracts are delivered for later frontend phases. |

## Source Snapshot

This context was consolidated from the repository branch snapshot at commit `8459b2f3a9c0dcad4bd0f31972761c00c52609a1` (2026-08-07) plus the Phase 03 decisions document created for this run. The GitHub connector does not expose filesystem `stat` timestamps; `sources_mtime` therefore records the inspected repository snapshot timestamp, not a local filesystem mtime. Re-run the planning pipeline in the local repository to refresh literal filesystem mtimes before invoking the repository's automated staleness gates.
