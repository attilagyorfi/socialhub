# Implementation status

## Implemented baseline

- Next.js/TypeScript monorepo and PostgreSQL schema/migrations.
- Better Auth password and magic-link configuration; server-side organization/client authorization.
- Client creation, mock account connection/disconnection and encrypted credentials.
- Brand profile, draft creation/editing, version snapshots, network captions/media overrides and capability warnings.
- Browser-direct private S3-compatible uploads, durable processing jobs, full image decoding, H.264 MP4 metadata/posters, client media library and signed previews.
- Configurable internal, external or internal-to-client review, expiring/rotatable external links, decisions/comments and revision invalidation.
- Named internal reviewer assignment, reassignment, rate-limited email reminders,
  durable expiry, seven-day renewal and per-post approval history.
- Workflow-level automatic internal reminders and overdue-review escalation,
  backed by a retrying/cancellable email outbox and Operations visibility.
- Change-request resubmission and cancellation of unpublished scheduled posts.
- UTC scheduling, per-target durable jobs, BullMQ worker, mock deduplication and retries.
- Personal IANA timezone settings across calendar, scheduling, post and audit
  timestamps, with UTC persistence and daylight-saving gap/overlap rejection.
- Independent date-range calendar views with server-side platform/status/author
  filters and safe revision-checked form/drag-and-drop rescheduling; server-side
  post search/filtering with stable cursor pagination; basic mock charts,
  notifications and audit display.
- Independent Analytics API with bounded custom and 7/30/90-day ranges,
  equal-period KPI comparison, daily trends, network breakdown and top-content
  ranking from the latest stored post metrics.
- Durable AI generation history with preallocated IDs, provider/model and token/cost metadata, brand-profile snapshots, explicit apply actions and addressable records.
- Brand guardrails for required/forbidden terminology, prohibited claims, required disclaimers and platform length limits, with composer feedback and approval blocking.
- Durable attempt records, interrupted-attempt tracking and recovery of completed Redis jobs when database work remains pending.
- Owner/admin team management, expiring email invitations, role and client assignment, access revocation and audit events.
- Fail-closed Meta OAuth, encrypted Page/Instagram credentials, scheduled token refresh, signed webhook ingestion, Facebook/Instagram single-media publishing, durable provider receipts and bounded uncertain-delivery reconciliation.
- Liveness/readiness endpoints, persistent worker heartbeat, container healthcheck and owner/admin operations summary for queue, token and uncertain-delivery signals.
- Authenticated personal-data export; cancellable 24-hour account and 72-hour organization erasure; provider-revocation guard; object cleanup; daily configurable retention; and durable privacy audit evidence.
- Durable daily analytics jobs, seven-day automatic catch-up, administrator-triggered reconciliation, Operations visibility and current Facebook/Instagram metric normalization with retained raw source data.
- Fail-closed Meta staging verifier for public configuration, granted scopes, connected identity, provider content, receipt-backed publication and live profile/post insights.
- Integration API v1, first slice: organization API keys (SHA-256 hash only, shown once, revocable, audited) managed by owners/admins in Settings, Bearer-key authentication and read-only `GET /api/v1/clients`.
- Integration API v1, second slice: `POST /api/v1/clients/{id}/drafts` (atomic batch of up to 50 DRAFT posts; suggested time, media URLs, pillar and source kept as metadata; required organization-scoped `Idempotency-Key` with stored replay) and `GET /api/v1/posts` (contract status categories plus raw status, per-target results, `client`/`since` filters, cursor paging).
- Integration API v1, third slice: client `external_ref` (organization-unique, owner/admin-editable in Clients, audited, returned by `GET /api/v1/clients`) and read-only `GET /api/v1/clients/{id}/metrics` (stored daily account metrics and latest per-target post metrics for a required UTC range of at most 92 days; no provider calls).
- Integration API v1, fourth slice: `PUT /api/v1/clients/{id}/brand-profile` (migration 027: `brand_profiles.synced_*` columns; Growth Engine owns the synced profile, local additions stay in `profile`; strict validation, full replacement, hash-based idempotency in one locked transaction, `brand.synced` audit with changed fields). Synced forbidden/required phrases, disclaimer, voice and pillars apply to AI generation and approval checks through one shared `effectiveBrandRules`; Clients shows them read-only with source and sync date. All Growth Engine → Social Hub endpoints of the v1 contract are done; the signed webhooks followed in the fifth slice.
- Integration API v1, fifth slice: signed webhooks (migration 028: `webhook_endpoints`, `webhook_deliveries` outbox) for `post.approved`, `post.changes_requested`, `post.published` (including reconciled deliveries) and final `post.failed`, written in the state-change transaction; owner/admin endpoint management in Settings (HTTPS only, SSRF-checked, encrypted secret shown once, rotation, revocation, audit, 10 active per organization); HMAC-SHA256 signed worker delivery with exponential backoff, `DEAD` after 12 attempts and Operations visibility.
- Integration API v1 hardening: webhook deliveries pinned to the checked public addresses (custom `lookup` on `node:https`, original SNI/Host, default TLS verification) against DNS rebinding; Redis rate limits on `/api/v1` (120 requests/min per key, 20 failed authentications/min per IP, `429 RATE_LIMITED` with `Retry-After`, `503` when Redis is down); 24-hour `Idempotency-Key` replay window with batched hourly cleanup in the worker.
- Calendar import in the UI: a month's drafts from a JSON (the exact `POST /api/v1/clients/{id}/drafts` body) or CSV file (UTF-8 with or without BOM, `,`/`;` detected, RFC 4180 quoting), up to 1 MB and 200 rows. A server-side preview lists every row as OK or with a Hungarian error by line; only an error-free file imports, in one transaction, through the same validator and draft core as the API. Every post is a `DRAFT` with `source = "import"`, `post.created` audit per post plus one `calendar.imported`; no jobs or webhooks.
- Facebook/Instagram video publishing (H.264 MP4, FFmpeg transcoding in the worker image) next to single images and carousels.
- Comments inbox: Facebook Page and Instagram comments synchronized per client (scheduled sync for both, webhooks for Facebook Pages), with open/done status; replying and hiding need publish rights. The Meta permissions are listed in APP_REVIEW.md.
- Hungarian and English interface (`apps/web/i18n`, every Hungarian key type-checked against English), guided product tour and self-service password reset.
- Meta App Review support: public legal pages (privacy, terms, data deletion; the "Tervezet"/draft label removed after legal review, PR #57), signed data-deletion callback with status page and the checklist in `APP_REVIEW.md`, checked against the code on 2026-12-18 (PR #50).
- Error monitoring with Sentry (web, worker, browser) with token/email/IP scrubbing and an administrator test action.
- Worker-run daily `pg_dump` backups to object storage with retention, `npm run backup:now`, and the `npm run restore:drill` restore check with same-database guards (see OPERATIONS.md).
- Operational alerts: a five-minute worker check (`packages/server/alerts.ts`, migration 023 `operational_alerts`) emails new problems once to `ALERT_EMAIL` and reports them to Sentry: uncertain or dead publishing, unresolved reconciliation, dead media/analytics/webhook jobs, stuck queue, failed approval emails, uncertain first comments and unhealthy tokens (PR #51).
- Hosting: production web and worker on Railway (`Dockerfile.web`, `Dockerfile.worker`), staging web on Vercel; GitHub Actions CI for typecheck, lint, unit tests, both Docker images and the browser tests. See DEPLOYMENT.md.
- Fictional seed, domain/schema regression tests and browser workflow tests.

## Verification — 2026-12-19

- TypeScript typecheck and ESLint: passed.
- Optimized Next.js production build: passed.
- Unit/schema tests: 487 passed and 3 skipped in 41 files, including all 31 migration files applied in order to an in-memory PostgreSQL (PGlite).
- Browser tests were not re-run in this check; CI runs them against PostgreSQL, Redis, MinIO and Mailpit on every pull request.

## Verification — 2026-09-30

- TypeScript typecheck and ESLint: passed.
- Optimized Next.js production build: passed.
- Unit/schema tests: 63 passed, including all eighteen migrations, timezone and daylight-saving semantics, privacy evidence preservation, approval-delivery and AI-generation tenant constraints, brand-rule semantics, analytics range/aggregation and current Meta metric normalization semantics, exact-window Meta publication matching, fail-closed public staging preflight, post-list cursor/query validation, reviewer-scope constraints, readiness policy, service heartbeats, safe calendar rescheduling, Meta OAuth/webhook/publishing behavior, provider/reconciliation evidence tenant constraints, media-job tenant constraints and cross-organization invitation constraints.
- Standard browser tests: 19 passed and the opt-in FFmpeg case was skipped in the standard run, against the local web server, healthy worker container, PostgreSQL, Redis, MinIO and Mailpit. The opt-in FFmpeg media test passed in its latest dedicated run.
- Covered flows: safe liveness/readiness output; login and password change; personal timezone persistence, validation and audit; personal export without secrets; cancellable account and organization erasure with sole-owner protection; worker execution and bounded retention; team invitation, scoped access, acceptance and revocation; browser-direct image upload → processing → persisted mock AI preview/apply → draft → review → background publishing; brand-rule explanation and approval blocking; automatic approval reminder delivery, SMTP retry scheduling, reassignment cancellation and administrator escalation; independent calendar range loading and idempotency-preserving rescheduling; server-side post search/filtering and multi-page cursor traversal; Analytics period comparison, network filtering, top-content ranking, durable backfill, deduplication and Operations visibility; exact-match uncertain Meta delivery reconciliation with durable receipt, target/post recovery, audit and administrator recheck; secret-safe Meta staging preflight and Graph permission transport; valid H.264 MP4 metadata/poster extraction; invalid-video rejection and object cleanup; tenant isolation/viewer restrictions/CSRF; retry and partial failure; assigned internal-to-external approvals, email reminder cooldown, expiry/renewal, link rotation, revision invalidation and scheduled cancellation; desktop/mobile navigation, admin Operations and dialog Escape handling.
- Desktop and 390px mobile screenshots inspected for the workspace and the Settings/Operations layout.
- This verifies the local mock workflow. Real social APIs and production hosting remain unverified.

## Outstanding requested scope

### SOCIAL_HUB_TERV F0

- [ ] Meta App Review: the code-side checklist is done (PR #50); the submission and screencasts are Attila's task in the Meta App Dashboard.
- [x] Legal pages final: the "Tervezet"/draft label removed after legal review (PR #57).
- [x] Operational alerts in code (`DEAD` jobs, uncertain Meta delivery, stuck queue; a stale worker heartbeat makes `/api/health/ready` fail) and the restore-drill script (PR #51). Still open for the operator: the external uptime monitor on `/api/health/ready`, `ALERT_EMAIL` on the production worker and the first drill recorded in the OPERATIONS.md drill log.
- [ ] Loading the own partners (MMI, VIBA-TEAM, Ste-Ba, InnoK, G2A): the client import from CSV/JSON is ready (PR #52, see OPERATIONS.md); the real partner data still has to be loaded.

### SOCIAL_HUB_TERV F1

- [x] Integration API v1 (`/api/v1`): keys, clients, drafts, posts, metrics, brand profile, signed webhooks, hardening.
- [x] JSON/CSV calendar import in the UI too ("JSON/CSV naptárimport a felületen is").
- [x] LinkedIn adapter, personal profile: `w_member_social` OAuth, text and single-image posts, receipts, manual reconciliation of uncertain deliveries.
- [ ] LinkedIn company pages (Community Management API), later round.

### SOCIAL_HUB_TERV F2

- [x] Monthly approval ("Havi jóváhagyás"): the client sees the whole period on one secret link and approves all posts at once or decides post by post (migration 029, `/approve/bundle/[token]`).
- [x] Instagram carousel and Facebook multi-photo post (2–10 images, kept in `media_ids` order, reorderable in the composer, shown in order on both approval pages); several images on LinkedIn/Google are rejected when saving. No migration. See SOCIAL_PROVIDERS.md.
- [x] Automatic first comment and per-client hashtag sets: optional first comment per target (Facebook Page posts and Instagram; part of the approval snapshot), posted by a durable, idempotent worker job after confirmed publication; named hashtag sets in the client settings, inserted into the caption or first comment with one click (migration 030). See SOCIAL_PROVIDERS.md.
- [x] Instagram grid preview and calendar PDF export: a 3-column profile preview next to the calendar (published posts by `published_at`, planned ones by `scheduled_at`, newest first, planned posts marked, carousel cover = first image) built only from stored data, also on the public monthly approval page through a token-bound image endpoint; a PDF of one client's period (every channel: date, channel, text, first comment, JPEG/PNG thumbnail, status and approval) with the UI language, rendered in pure JavaScript (pdf-lib + embedded DejaVu Sans). No migration.

### SOCIAL_HUB_TERV F3

- [x] Client portal: a signed-in client reviewer (`CLIENT_REVIEWER`) uploads images and videos with a note in their own "Materials" view; the files arrive undecided and the team accepts or rejects them in the media library ("From the client"). Undecided and rejected files cannot be used in any post (migration 032). No secret upload link, documents (PDF) or e-mail notification.
- [ ] Second Meta App Review for `ads_read`, ad metrics in the `metrics` endpoint.
- [x] Comments: reply templates per client (inserted into the local reply draft only, optional `{név}` placeholder; sending stays a separate action with publish rights) and assignment of a thread to one team member (assign, move, remove, `all`/`me`/`none` filter, conflict check, audit) (migration 031). No e-mail notification.

### SOCIAL_HUB_TERV F4

- [ ] TikTok Content Posting API (private posts only until TikTok's audit).
- [ ] Pilot with 2–3 external agencies.
- [ ] Billing and plans, with the Growth Engine Stripe code as a model (backlog: blocked until the April 2027 phase, needs approval).

### Delivery priority

1. **Completed locally:** team administration, invitations, role/client assignment, access revocation and audit coverage.
2. **Completed locally:** production media pipeline, direct private uploads, video metadata/posters, FFmpeg processing and abandoned-upload cleanup.
3. **Implemented locally:** Meta OAuth, token refresh, webhook verification, Facebook/Instagram single-media publishing, durable receipts, explicit uncertain-delivery handling, bounded read-only reconciliation and an automated staging verifier. Real app credentials, app approval and execution against a public staging account remain open.
4. **Operational foundation implemented:** health probes, worker heartbeat/healthcheck, admin queue/token visibility, daily backups, the restore-drill script, worker alerts by email and Sentry, Railway production and Vercel staging. The external uptime monitor on `/api/health/ready`, `ALERT_EMAIL` on the production worker and the first recorded restore drill are operator tasks that remain open.
5. **In progress:** product depth. Independent calendar range loading, safe
   form/drag-and-drop rescheduling, full post-library queries, the stored
   metrics Analytics dashboard, AI generation governance/brand guardrails and
   personal timezone handling, privacy workflows and provider metric mappings
   are implemented locally; live Meta analytics still requires approved scopes
   and staging verification.

- Meta app review/staging verification, live reconciliation validation, additional provider adapters and optional Ayrshare adapter.
- Live-provider AI prompt evaluation, model-specific cost configuration and production usage monitoring.
- Verify live Meta analytics mappings, rate limits and historical availability against an approved staging application.
- Legal/privacy review, processor inventory and production backup-expiry verification.
- Production deployment verification, monitoring and failure/recovery tests.

Mock functionality must remain clearly labeled. Incomplete live paths must continue to fail closed.
