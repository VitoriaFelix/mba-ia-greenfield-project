---
kind: plan
phase: phase-03-videos
status: ready
validation: docs/phases/phase-03-videos/validation.md
library_refs: docs/phases/phase-03-videos/library-refs.md
---

# Phase 03 — Upload e Processamento de Vídeos

## Goal

Deliver the backend video lifecycle in `nestjs-project/`: authenticated channel ownership, draft creation, direct multipart upload to private S3-compatible storage, reliable asynchronous processing through BullMQ and a separate FFmpeg worker, metadata and thumbnail persistence, status retrieval, and authorized streaming/download URLs.

Frontend work is explicitly excluded.

## Global implementation constraints

- Preserve Phases 01 and 02. Do not rewrite existing auth, users, channels, mail, configuration or database foundations.
- Use TypeORM migrations; `synchronize` remains disabled.
- Keep API and worker as separate runtime processes/containers sharing the same domain modules and configuration.
- Never proxy the video binary through the API.
- Enforce a maximum object size of 10GB both from declared upload metadata and by inspecting the completed object in storage.
- Keep storage private. Return short-lived presigned URLs only after checking authenticated user → channel → video ownership.
- Treat BullMQ delivery as at-least-once; make dispatcher and worker idempotent.
- All internal container connections use Compose service DNS names, not `localhost`.
- Follow test suffix conventions: `*.spec.ts`, `*.integration-spec.ts`, `*.e2e-spec.ts`. DB/infrastructure tests run serially with `--runInBand`.
- Keep credentials out of source control and validate every new environment variable through the existing Joi configuration.
- Do not begin the next SI until the current SI has been reviewed and approved.

## Dependency graph

```mermaid
flowchart TD
  SI1[SI-03.1 Infrastructure and configuration]
  SI2[SI-03.2 Video domain, persistence and migration]
  SI3[SI-03.3 Multipart storage service and upload API]
  SI4[SI-03.4 Transactional Outbox and BullMQ dispatcher]
  SI5[SI-03.5 Isolated FFmpeg worker]
  SI6[SI-03.6 Status, playback and download API]
  SI7[SI-03.7 End-to-end coverage, docs and final verification]
  SI1 --> SI2
  SI1 --> SI3
  SI2 --> SI3
  SI2 --> SI4
  SI3 --> SI4
  SI4 --> SI5
  SI2 --> SI6
  SI5 --> SI6
  SI3 --> SI7
  SI4 --> SI7
  SI5 --> SI7
  SI6 --> SI7
```

## SI-03.1 — Infrastructure and validated configuration

**Objective:** Add the runtime dependencies and local infrastructure required by the chosen architecture without starting the API automatically as part of this SI's verification.

**Dependencies:** None.

**Scope / deliverables:**
- Add Redis service with persistent volume and healthcheck to Compose.
- Add local S3-compatible storage service and persistent data volume, plus bucket bootstrap/provisioning.
- Resolve the MinIO community-edition EOL/distribution caveat before pinning the image. Preserve the assignment's MinIO requirement; do not silently substitute another service. Record the approved image/build provenance and any local-only limitation.
- Add a dedicated worker Dockerfile/image with FFmpeg and ffprobe installed and version checks.
- Add validated configuration for Redis, S3 endpoint/region/credentials/bucket/path-style, presigned URL expiry, 10GB max size, worker concurrency/timeouts, and outbox polling/batch settings.
- Add compatible `@nestjs/bullmq@11.x` and BullMQ dependency versions, plus AWS SDK v3 S3 client and presigner. Resolve peer dependencies inside the container.
- Update `.env.example` and `nestjs-project/CLAUDE.md` with service topology and safe startup instructions.

**Acceptance criteria:**
- Compose config validates.
- Redis and local object storage report healthy; bucket is available.
- Worker image reports FFmpeg and ffprobe versions.
- API and worker configuration can be instantiated without hardcoded secrets.
- No Phase 01/02 behavior or API contract changes.

**Tests:**
- Configuration unit tests for missing/invalid values, endpoint parsing and 10GB bounds.
- Infrastructure smoke checks for Redis and S3-compatible bucket access.
- Dependency install/build smoke check inside the API container.

**Gate:** If a supported, trusted local MinIO distribution cannot be established, stop and report the blocker for user/course decision; do not silently swap technology.

## SI-03.2 — Video domain, persistence and migration

**Objective:** Establish the video aggregate, lifecycle and outbox persistence.

**Dependencies:** SI-03.1.

**Scope / deliverables:**
- Add Video module with entity, repository, service and domain types following existing module patterns.
- Persist internal UUID, unique public UUID, channel owner, title/original filename, MIME type, declared size, storage object key, multipart upload ID, status, duration, dimensions/codec metadata, thumbnail key, safe failure code, timestamps and processing fields as appropriate.
- Status lifecycle: `DRAFT → PROCESSING → READY | FAILED`; enforce legal transitions in domain/service layer.
- Add transactional outbox entity/table with event UUID, aggregate/video UUID, event type, JSON payload, created/published/attempt timestamps and bounded error metadata.
- Add indexes and unique constraints for public ID, object key and dispatcher lookup.
- Add TypeORM migration and rollback.
- Resolve channel ownership through existing Channel relation; never accept a client-supplied channel ID as proof of ownership.

**Acceptance criteria:**
- Migration applies and rolls back.
- Video creation always assigns a unique public UUID and DRAFT status.
- Invalid transitions are rejected.
- A video is associated with the authenticated user's existing channel.
- Outbox event can be inserted in the same DB transaction as the video transition.

**Tests:**
- Unit tests for lifecycle rules, public ID/key generation and ownership policy.
- Integration tests for constraints, relations, migration and atomic video/outbox persistence.

## SI-03.3 — Multipart storage service and upload API

**Objective:** Implement secure, resumable direct-to-storage multipart upload.

**Dependencies:** SI-03.1, SI-03.2.

**Scope / deliverables:**
- Add storage abstraction and S3 implementation using AWS SDK v3.
- Endpoint to create a DRAFT video and initiate multipart upload; return video public ID, upload ID and presigned UploadPart URLs.
- Endpoint to request/sign additional part URLs for the same authenticated upload when needed; never sign arbitrary bucket/key supplied by the client.
- Endpoint to complete multipart upload using a validated part-number/ETag manifest; verify expected part ordering/range, ownership, state and upload ID.
- Endpoint to cancel/abort an incomplete upload.
- Validate MIME type allowlist, filename normalization, declared size > 0 and <= 10GB, part count <= 10,000 and configured part sizing.
- After completion, inspect object via HeadObject and validate actual size/type before marking upload complete and creating the processing intent.
- Configure local storage CORS for required methods/headers and expose ETag to browser clients.
- Make completion and abort requests idempotent and handle duplicate requests safely.

**Acceptance criteria:**
- Binary payload never passes through the NestJS API.
- Only the authenticated channel owner can initiate, sign, complete or abort their upload.
- A different user receives the established domain error response and cannot learn another user's storage key/upload ID.
- Completion is rejected if manifest, object size, upload state or ownership is invalid.
- Incomplete uploads can be aborted; cleanup behavior is documented and observable.

**Tests:**
- Unit tests for part manifest validation, size limits, key generation and upload state.
- Integration tests against real local object storage for create/upload-part/complete/abort/HeadObject and CORS-relevant headers.
- E2E tests for authenticated initiation, ownership denial, invalid size/type and completion idempotency.

## SI-03.4 — Transactional Outbox and BullMQ dispatcher

**Objective:** Reliably publish processing jobs without losing the DB-to-queue intent.

**Dependencies:** SI-03.1, SI-03.2, SI-03.3.

**Scope / deliverables:**
- Add BullMQ queue registration and shared connection configuration.
- On successful upload completion, atomically transition the video to PROCESSING and insert a VIDEO_PROCESSING_REQUESTED outbox event in one PostgreSQL transaction.
- Add dispatcher service that claims unpublished events safely across multiple instances (transactional row locking/claim strategy), publishes to BullMQ, then marks the event published.
- Use stable job IDs derived from event/video identity; make repeated dispatch harmless.
- Configure bounded attempts and exponential backoff; persist dispatch errors and avoid deleting the only durable event.
- Add graceful shutdown and connection lifecycle handling.

**Acceptance criteria:**
- A DB rollback leaves no visible processing intent.
- A dispatcher crash after enqueue but before marking published can safely enqueue again without duplicate side effects.
- Multiple dispatcher instances do not permanently claim or lose events.
- Pending events are retried after restart.

**Tests:**
- Unit tests for event mapping, stable job ID and retry policy.
- Integration tests with real PostgreSQL and Redis for transaction/dispatch/restart/duplicate behavior.
- Concurrency test for two dispatchers claiming the same pending set.

## SI-03.5 — Isolated FFmpeg worker

**Objective:** Process videos asynchronously outside the API process.

**Dependencies:** SI-03.1, SI-03.2, SI-03.4.

**Scope / deliverables:**
- Add a worker bootstrap and dedicated Compose service using the same domain/config providers but a worker-only application context.
- Register BullMQ processor for VIDEO_PROCESSING_REQUESTED.
- Download/read source object to bounded temporary storage; do not load a multi-GB file into memory.
- Run ffprobe with safe argument arrays and bounded timeout to extract duration, dimensions, codecs and container metadata.
- Generate a representative thumbnail with FFmpeg and upload it to the private object store.
- Persist metadata and thumbnail key, then transition PROCESSING → READY.
- On terminal processing failure, transition to FAILED with a safe public failure code; do not expose command lines, stack traces or internal paths.
- Make processing idempotent: READY jobs no-op safely; repeated attempts clean/replace temporary artifacts deterministically.
- Ensure temporary files are removed on success, failure and shutdown; configure worker concurrency/resource limits.

**Acceptance criteria:**
- API remains responsive while worker processes media.
- Valid fixture video reaches READY with duration, technical metadata and thumbnail.
- Invalid/corrupt fixture reaches FAILED after bounded retries.
- Duplicate job delivery does not duplicate records or corrupt status.
- Worker crash/restart allows BullMQ recovery.

**Tests:**
- Unit tests for processor orchestration, status idempotency, failure mapping and temporary-file cleanup.
- Integration tests with real Redis, PostgreSQL, storage and FFmpeg against small valid/corrupt fixtures.

## SI-03.6 — Status, playback and download API

**Objective:** Expose the public video resource and authorized access to media.

**Dependencies:** SI-03.2, SI-03.5.

**Scope / deliverables:**
- Add authenticated video status/detail endpoint using public UUID.
- Return lifecycle status and metadata only when available; never expose internal storage key, multipart upload ID, credentials or raw processing errors.
- Add authorized streaming URL endpoint that returns short-lived presigned GET URL for the source object only when status is READY.
- Add authorized thumbnail URL endpoint if needed by the API contract.
- Add authorized download URL endpoint with attachment content-disposition and safe filename.
- Verify ownership using authenticated user → channel → video for every private operation.
- Rely on S3-compatible storage for HTTP Range/206 behavior; do not proxy media bytes through the API.

**Acceptance criteria:**
- Unknown IDs return established not-found response.
- Non-owner cannot access status/details or obtain media URLs.
- DRAFT/PROCESSING/FAILED videos do not return playable URLs.
- READY video returns a short-lived URL; range requests against storage support partial content.
- Download uses a safe attachment filename and private object remains inaccessible without a valid URL.

**Tests:**
- Unit tests for authorization and URL eligibility.
- Integration tests for presigner parameters and expiration.
- E2E tests for status lifecycle, owner/non-owner access, URL generation and download headers.
- Storage HTTP test for Range request behavior and 206 response.

## SI-03.7 — Full regression, documentation and final verification

**Objective:** Prove the phase works end-to-end and leave the repository ready for review.

**Dependencies:** SI-03.1 through SI-03.6.

**Scope / deliverables:**
- Complete E2E scenario: initiate → upload parts directly to storage → complete → outbox dispatch → worker processing → READY → status → streaming/download URL.
- Add negative paths: unauthorized user, invalid type/size, missing/invalid parts, duplicate completion, storage outage, Redis outage, worker crash, corrupt video, retry exhaustion and abort cleanup.
- Update OpenAPI documentation, `nestjs-project/CLAUDE.md`, root project docs and Phase 03 progress.
- Document environment variables, Compose services, local test fixtures, troubleshooting and the MinIO distribution decision.
- Review security: private bucket, short URL TTL, safe filenames, no secret/key leakage, bounded FFmpeg invocation and cleanup.
- Run full regression in the required containers.

**Acceptance criteria / final verification:**
- All unit tests pass.
- All integration tests pass serially with `--runInBand`.
- All E2E tests pass serially with `--runInBand`.
- `npx tsc --noEmit` passes.
- `npm run build` passes.
- `npm run lint` passes; inspect any autofixes before committing.
- Compose infrastructure and worker startup checks pass.
- Existing Phase 01/02 tests and contracts remain green.
- No secrets or generated media fixtures are accidentally committed.
- Progress and docs accurately record executed commands/results; no unexecuted verification is marked complete.

## Progress protocol

Create/update `docs/phases/phase-03-videos/progress.md` after each SI with:
- SI status and commit references;
- files changed;
- commands actually executed and their results;
- known issues and deviations;
- next SI readiness.

Implement one SI at a time. After each SI, stop for review and ask whether to proceed to the next SI. After SI-03.7, stop and ask whether to run final verification if it has not already been run.
