import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { createVehicleMatchService } from "src/modules/road-liabilities/matching/vehicle-match.service";

test("number-only plates do not match when multiple fleet vehicles share the number", async () => {
  const prisma = {
    vehicle: {
      findUnique: async () => null,
      findMany: async () => [
        { id: 1, plateNumber: "A 12345" },
        { id: 2, plateNumber: "B 12345" },
      ],
    },
  };
  const svc = createVehicleMatchService(prisma as never);
  const result = await svc.matchVehicle({ plateNumber: "12345" });
  assert.equal(result.vehicleId, null);
  assert.equal(result.ambiguous, true);
});