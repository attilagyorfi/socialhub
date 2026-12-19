import * as Sentry from "@sentry/node";
import { Worker } from "bullmq";
import { scrubEvent, sentryOptions } from "../../../packages/core/telemetry";
import { pool } from "../../../packages/db";
import {
  redis,
  publishQueue,
  mediaQueue,
} from "../../../packages/server/queue";
import {
  executePublish,
  recoverInterruptedPublishes,
  syncAnalytics,
} from "../../../packages/server/publishing";
import {
  cleanupAbandonedUploads,
  processMedia,
  recoverMediaJobs,
} from "../../../packages/server/media-processing";
import { refreshDueMetaCredentials } from "../../../packages/server/meta";
import { runDueDatabaseBackup } from "../../../packages/server/backups";
import {
  processCommentWebhooks,
  syncDueComments,
} from "../../../packages/server/comments";
import {
  cleanupServiceHeartbeats,
  recordServiceHeartbeat,
  removeServiceHeartbeat,
} from "../../../packages/server/operations";
import {
  expireDueApprovals,
  processApprovalAutomations,
} from "../../../packages/server/approvals";
import { processPrivacyMaintenance } from "../../../packages/server/privacy";
import { syncPublishReconciliations } from "../../../packages/server/publish-reconciliation";
import { processWebhookDeliveries } from "../../../packages/server/webhooks";
import { processFirstComments } from "../../../packages/server/first-comments";
import { cleanupExpiredIdempotencyKeys } from "../../../packages/server/api-v1-posts";
import { runAlertChecks } from "../../../packages/server/alerts";

// Error reporting; disabled unless SENTRY_DSN is set.
Sentry.init({
  ...sentryOptions(process.env.SENTRY_DSN),
  beforeSend: (event) => scrubEvent(event),
});
Sentry.setTag("service", "worker");

const instanceId =
  process.env.WORKER_INSTANCE_ID ??
  process.env.HOSTNAME ??
  `worker-${crypto.randomUUID()}`;
const publishWorker = new Worker(
  "g2a-publish",
  async (job) => {
    const result = await executePublish(job.data.id);
    if (result)
      console.log(JSON.stringify({ event: "publish_attempt", ...result }));
  },
  { connection: redis(), concurrency: 4 },
);
const mediaWorker = new Worker(
  "g2a-media",
  async (job) => {
    const result = await processMedia(job.data.id);
    if (result)
      console.log(JSON.stringify({ event: "media_processing", ...result }));
  },
  { connection: redis(), concurrency: 2 },
);
publishWorker.on("error", () =>
  console.error(
    JSON.stringify({
      event: "worker_error",
      queue: "publish",
      code: "WORKER_CONNECTION_ERROR",
    }),
  ),
);
// Unexpected job failures (handled outcomes are recorded by the jobs).
for (const [queue, worker] of [
  ["publish", publishWorker],
  ["media", mediaWorker],
] as const)
  worker.on("failed", (_job, error) =>
    Sentry.captureException(error, { tags: { queue } }),
  );
mediaWorker.on("error", () =>
  console.error(
    JSON.stringify({
      event: "worker_error",
      queue: "media",
      code: "WORKER_CONNECTION_ERROR",
    }),
  ),
);
let stopping = false;
const lastRun = new Map<string, number>();
// Each maintenance task fails independently so one broken task cannot starve
// the others; a failure waits for the task's normal interval before retrying.
async function periodic(
  task: string,
  intervalMs: number,
  run: () => Promise<void>,
) {
  if (Date.now() - (lastRun.get(task) ?? 0) <= intervalMs) return;
  lastRun.set(task, Date.now());
  try {
    await run();
  } catch (error) {
    Sentry.captureException(error, { tags: { task } });
    console.error(
      JSON.stringify({
        event: "maintenance_error",
        task,
        code: "MAINTENANCE_FAILED",
      }),
    );
  }
}
async function dispatchQueued() {
  const jobs = (
    await pool.query(
      "SELECT id,attempts FROM publish_jobs WHERE status IN ('PENDING','RETRY') AND run_at<=now() ORDER BY run_at LIMIT 100",
    )
  ).rows;
  for (const j of jobs) {
    const jobId = `${j.id}-${j.attempts}`;
    const existing = await publishQueue().getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === "failed" || state === "completed") await existing.remove();
      else continue;
    }
    await publishQueue().add("publish", { id: j.id }, { jobId });
  }
  const mediaJobs = (
    await pool.query(
      "SELECT id,attempts FROM media_processing_jobs WHERE status IN ('PENDING','RETRY') AND run_at<=now() ORDER BY run_at LIMIT 100",
    )
  ).rows;
  for (const j of mediaJobs) {
    const jobId = `${j.id}-${j.attempts}`;
    const existing = await mediaQueue().getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === "failed" || state === "completed") await existing.remove();
      else continue;
    }
    await mediaQueue().add("process", { id: j.id }, { jobId });
  }
}
async function dispatch() {
  if (stopping) return;
  try {
    await periodic("heartbeat", 10_000, () =>
      recordServiceHeartbeat("worker", instanceId, {
        pid: process.pid,
        revision: process.env.APP_REVISION ?? "development",
      }),
    );
    try {
      await dispatchQueued();
    } catch {
      console.error(
        JSON.stringify({ event: "dispatcher_error", code: "DISPATCH_FAILED" }),
      );
    }
    await periodic("publishRecovery", 60_000, async () => {
      const recovered = await recoverInterruptedPublishes();
      if (recovered)
        console.log(JSON.stringify({ event: "publish_recovered", recovered }));
    });
    await periodic("analytics", 60_000, async () => {
      const analytics = await syncAnalytics();
      if (analytics.retried || analytics.failed)
        console.log(JSON.stringify({ event: "analytics_sync", ...analytics }));
    });
    await periodic("publishReconciliation", 60_000, async () => {
      const reconciliation = await syncPublishReconciliations();
      if (
        reconciliation.queued ||
        reconciliation.recovered ||
        reconciliation.confirmed ||
        reconciliation.retried ||
        reconciliation.unresolved
      )
        console.log(
          JSON.stringify({
            event: "publish_reconciliation",
            ...reconciliation,
          }),
        );
    });
    await periodic("webhooks", 5_000, async () => {
      const webhooks = await processWebhookDeliveries();
      if (
        webhooks.delivered ||
        webhooks.retried ||
        webhooks.failed ||
        webhooks.skipped
      )
        console.log(JSON.stringify({ event: "webhook_delivery", ...webhooks }));
    });
    await periodic("firstComments", 5_000, async () => {
      const comments = await processFirstComments();
      if (
        comments.sent ||
        comments.retried ||
        comments.failed ||
        comments.uncertain
      )
        console.log(JSON.stringify({ event: "first_comments", ...comments }));
    });
    await periodic("approvalAutomation", 60_000, async () => {
      const automation = await processApprovalAutomations();
      if (automation.queued || automation.sent || automation.failed)
        console.log(
          JSON.stringify({ event: "approval_automation", ...automation }),
        );
    });
    await periodic("approvalExpiry", 60_000, async () => {
      await expireDueApprovals();
    });
    await periodic("mediaRecovery", 60_000, recoverMediaJobs);
    await periodic("uploadCleanup", 60_000, async () => {
      await cleanupAbandonedUploads();
    });
    await periodic("privacy", 60_000, async () => {
      const privacy = await processPrivacyMaintenance();
      if (
        privacy.erasures.completed ||
        privacy.erasures.failed ||
        privacy.retention.failed
      )
        console.log(
          JSON.stringify({ event: "privacy_maintenance", ...privacy }),
        );
    });
    await periodic("commentWebhooks", 15_000, async () => {
      const webhooks = await processCommentWebhooks();
      if (webhooks.events)
        console.log(JSON.stringify({ event: "comment_webhooks", ...webhooks }));
    });
    await periodic("commentSync", 60_000, async () => {
      const sync = await syncDueComments();
      if (sync.inserted)
        console.log(JSON.stringify({ event: "comment_sync", ...sync }));
    });
    await periodic("alerts", 5 * 60_000, async () => {
      const alerts = await runAlertChecks();
      if (alerts.new || alerts.resolved)
        console.log(JSON.stringify({ event: "operational_alerts", ...alerts }));
    });
    await periodic("databaseBackup", 60 * 60 * 1000, async () => {
      const backup = await runDueDatabaseBackup();
      if (backup.status === "created")
        console.log(JSON.stringify({ event: "database_backup", ...backup }));
    });
    await periodic("metaCredentials", 60 * 60 * 1000, async () => {
      await refreshDueMetaCredentials();
    });
    await periodic("heartbeatCleanup", 60 * 60 * 1000, async () => {
      await cleanupServiceHeartbeats();
      const idempotencyKeys = await cleanupExpiredIdempotencyKeys();
      if (idempotencyKeys)
        console.log(
          JSON.stringify({ event: "idempotency_cleanup", idempotencyKeys }),
        );
    });
  } finally {
    if (!stopping) setTimeout(dispatch, 2000);
  }
}
void dispatch();
async function stop() {
  stopping = true;
  try {
    await removeServiceHeartbeat("worker", instanceId);
  } catch {
    console.error(
      JSON.stringify({
        event: "worker_heartbeat_remove_failed",
        code: "HEARTBEAT_REMOVE_FAILED",
      }),
    );
  }
  await publishWorker.close();
  await mediaWorker.close();
  await publishQueue().close();
  await mediaQueue().close();
  await redis().quit();
  await pool.end();
}
process.on("SIGTERM", () => void stop());
process.on("SIGINT", () => void stop());
console.log(
  JSON.stringify({
    event: "worker_started",
    instanceId,
    revision: process.env.APP_REVISION ?? "development",
  }),
);
