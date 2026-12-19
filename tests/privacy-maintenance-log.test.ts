import { describe, expect, it, vi } from "vitest";

vi.mock("../packages/db", () => ({ pool: {} }));

const { privacyMaintenanceWorthLogging } = await import(
  "../packages/server/privacy"
);

const run = (
  erasures = { completed: 0, failed: 0 },
  retention = { failed: 0 },
  accessRequests = 0,
) =>
  ({ erasures, retention, accessRequests }) as Parameters<
    typeof privacyMaintenanceWorthLogging
  >[0];

describe("privacy maintenance log", () => {
  it("stays quiet when nothing happened", () => {
    expect(privacyMaintenanceWorthLogging(run())).toBe(false);
  });

  it("logs a run that only purged handled access requests", () => {
    expect(privacyMaintenanceWorthLogging(run(undefined, undefined, 2))).toBe(
      true,
    );
  });

  it("logs erasures and failures", () => {
    expect(
      privacyMaintenanceWorthLogging(run({ completed: 1, failed: 0 })),
    ).toBe(true);
    expect(
      privacyMaintenanceWorthLogging(run({ completed: 0, failed: 1 })),
    ).toBe(true);
    expect(privacyMaintenanceWorthLogging(run(undefined, { failed: 1 }))).toBe(
      true,
    );
  });
});
