import type { FastifyInstance } from "fastify";
import { Prisma } from "@prisma/client";
import type { PrismaClient } from "@prisma/client";
import type { z } from "zod";
import { AppError } from "src/lib/errors/app-error";
import { buildPageMeta, parseSort } from "src/lib/http/pagination";
import { COMPANY_REF_SELECT } from "src/modules/operating-companies/company-ref";
import {
  assertFieldUnchanged,
  assertVinUnchanged,
  conflictError,
  inactiveReferenceError,
  invalidParentError,
  normalizeExternalId,
  normalizePlateNumber,
  normalizeVin,
} from "src/lib/master-data/code";
import {
  operationalStatusFromDto,
  operationalStatusToDto,
  deriveVehicleReservation,
  isVehicleBookable,
  fleetVehicleTypeLabel,
  normalizeFleetTypeKey,
  resolvePrimaryImage,
  toVehicleImage,
  toVehicleVideo,
  vehicleDisplayName,
} from "src/modules/vehicles/vehicles.mapper";
import { loadCurrentRentalsByVehicleIds } from "src/modules/contracts/current-rental";
import { loadPrePaymentFollowUpsByVehicleIds } from "src/modules/contracts/pre-payment-follow-up";
import { ACTIVE_MAINTENANCE_STATUSES } from "src/modules/maintenance/maintenance.constants";
import {
  resolveFleetAttentionTier,
  sortFleetVehicleIds,
  type FleetSortRow,
} from "src/modules/vehicles/vehicle-fleet-sort";
import { vehicleHasBlockingContract } from "src/modules/contracts/vehicle-rental-guard";
import { assertVehicleOperationalStatusAllowedWithActiveMaintenance } from "src/modules/maintenance/maintenance-vehicle-guard";
import type { AuthUser } from "src/lib/context/auth-context";
import { assertVehicleUpdateAuthorized } from "src/lib/rbac/functional-permissions/vehicle-enforcement";
import type {
  CreateVehicleSchema,
  FleetVehicleTypeOption,
  ListVehiclesQuerySchema,
  UpdateVehicleSchema,
  VehicleCard,
  VehicleDetail,
  VehiclePublic,
} from "src/modules/vehicles/vehicles.schema";
import { env } from "src/config/env";
import { findVehicleOpenTarsAgreement } from "src/modules/integrations/tars/tars-vehicle-custody-warning";

const VEHICLE_SORTABLE = [
  "vin",
  "plateNumber",
  "modelYear",
  "dailyRate",
  "monthlyRate",
  "operationalStatus",
  "createdAt",
  "isActive",
] as const;

const VEHICLE_CARD_INCLUDE = {
  company: { select: COMPANY_REF_SELECT },
  model: { select: { id: true, code: true, name: true } },
  photos: {
    orderBy: [
      { isPrimary: "desc" as const },
      { sortOrder: "asc" as const },
      { createdAt: "asc" as const },
    ],
    include: { attachment: { select: { mimeType: true } } },
  },
} satisfies Prisma.VehicleInclude;

type VehicleCardRow = Prisma.VehicleGetPayload<{ include: typeof VEHICLE_CARD_INCLUDE }>;

function vinConflict(): AppError {
  return conflictError("vehicle", "vin", "A vehicle with this VIN already exists");
}
function externalIdConflict(): AppError {
  return conflictError(
    "vehicle",
    "externalId",
    "This external identifier is already in use",
  );
}
function plateConflict(): AppError {
  return conflictError(
    "vehicle",
    "plateNumber",
    "A vehicle with this plate number already exists",
  );
}

function rentedVehicleLocked(): AppError {
  return AppError.conflict("Vehicle is rented and cannot be modified", [
    {
      resource: "vehicle",
      field: "operationalStatus",
      message: "Vehicle is rented",
    },
  ]);
}

async function assertVehicleMutableForFleetOps(
  prisma: PrismaClient,
  vehicle: { id: number; operationalStatus: string },
): Promise<void> {
  if (vehicle.operationalStatus === "RENTED") throw rentedVehicleLocked();
  if (await vehicleHasBlockingContract(prisma, vehicle.id)) throw rentedVehicleLocked();
}

function toVehiclePublic(row: VehicleCardRow): VehiclePublic {
  return {
    id: row.id,
    company: row.company,
    vin: row.vin,
    vehicleName: row.vehicleName,
    modelId: row.modelId,
    modelYear: row.modelYear,
    color: row.color,
    plateNumber: row.plateNumber,
    dailyRate: row.dailyRate,
    hourlyRate: row.hourlyRate,
    weeklyRate: row.weeklyRate,
    monthlyRate: row.monthlyRate,
    operationalStatus: operationalStatusToDto(row.operationalStatus),
    externalId: row.externalId,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toVehicleCard(
  row: VehicleCardRow,
  currentRental: VehicleCard["currentRental"],
  prePaymentFollowUps: VehicleCard["prePaymentFollowUps"],
): VehicleCard {
  const fleetAttentionTier = resolveFleetAttentionTier(
    {
      operationalStatus: row.operationalStatus,
      isActive: row.isActive,
    },
    currentRental,
    prePaymentFollowUps,
  );
  return {
    ...toVehiclePublic(row),
    displayName: vehicleDisplayName({
      vehicleName: row.vehicleName,
      modelName: row.model?.name ?? null,
      modelYear: row.modelYear,
      plateNumber: row.plateNumber,
    }),
    model: row.model,
    primaryImage: resolvePrimaryImage(row.id, row.photos),
    currentRental,
    reservation: deriveVehicleReservation(currentRental),
    isBookable: isVehicleBookable(row.operationalStatus, row.isActive, currentRental),
    fleetAttentionTier,
    prePaymentFollowUps,
  };
}

function toVehicleDetail(
  row: VehicleCardRow,
  currentRental: VehicleCard["currentRental"],
  prePaymentFollowUps: VehicleCard["prePaymentFollowUps"],
  activeMaintenanceOrder: VehicleDetail["activeMaintenanceOrder"],
  video: VehicleDetail["video"],
): VehicleDetail {
  const card = toVehicleCard(row, currentRental, prePaymentFollowUps);
  return {
    ...card,
    gallery: row.photos.map((p) => toVehicleImage(row.id, p)),
    video,
    activeMaintenanceOrder,
  };
}

export function createVehiclesService(fastify: FastifyInstance) {
  const prisma = fastify.prisma;

  async function loadActiveMaintenanceOrderForVehicle(
    vehicleId: number,
  ): Promise<VehicleDetail["activeMaintenanceOrder"]> {
    const row = await prisma.maintenanceOrder.findFirst({
      where: {
        vehicleId,
        status: { in: ACTIVE_MAINTENANCE_STATUSES },
      },
      select: { id: true, status: true },
      orderBy: { createdAt: "desc" },
    });
    if (!row) return null;
    if (
      row.status !== "SCHEDULED" &&
      row.status !== "IN_SERVICE" &&
      row.status !== "READY_FOR_PICKUP"
    ) {
      return null;
    }
    return { id: row.id, status: row.status };
  }

  async function loadOrThrow(id: number) {
    const vehicle = await prisma.vehicle.findUnique({
      where: { id },
      include: VEHICLE_CARD_INCLUDE,
    });
    if (!vehicle) throw AppError.notFound("Vehicle not found");
    return vehicle;
  }

  async function assertVinFree(vin: string, exceptId?: number) {
    const existing = await prisma.vehicle.findUnique({ where: { vin } });
    if (existing && existing.id !== exceptId) throw vinConflict();
  }

  /** externalId is unique per company, so the check always carries a company. */
  async function assertExternalIdFree(
    companyId: number,
    externalId: string,
    exceptId?: number,
  ) {
    const existing = await prisma.vehicle.findUnique({
      where: { companyId_externalId: { companyId, externalId } },
    });
    if (existing && existing.id !== exceptId) throw externalIdConflict();
  }

  /** A vehicle may only belong to an EXISTING, ACTIVE operating company. */
  async function assertActiveCompany(companyId: number) {
    const company = await prisma.operatingCompany.findUnique({
      where: { id: companyId },
      select: { id: true, isActive: true },
    });
    if (!company) throw invalidParentError("companyId");
    if (!company.isActive) throw inactiveReferenceError("companyId");
  }

  async function assertPlateFree(plateNumber: string, exceptId?: number) {
    const existing = await prisma.vehicle.findUnique({ where: { plateNumber } });
    if (existing && existing.id !== exceptId) throw plateConflict();
  }

  /** A vehicle may only reference an EXISTING, ACTIVE vehicle model when modelId is set. */
  async function assertActiveModel(modelId: number) {
    const model = await prisma.vehicleModel.findUnique({
      where: { id: modelId },
      select: { id: true, isActive: true },
    });
    if (!model) throw invalidParentError("modelId");
    if (!model.isActive) throw inactiveReferenceError("modelId");
  }

  function throwOnUnique(err: unknown): never {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const target = err.meta?.target;
      const fields = Array.isArray(target)
        ? target.map(String)
        : typeof target === "string"
          ? [target]
          : [];
      if (fields.some((f) => f.toLowerCase().includes("vin"))) throw vinConflict();
      if (fields.some((f) => f.toLowerCase().includes("platenumber")))
        throw plateConflict();
      throw externalIdConflict();
    }
    throw err;
  }

  async function list(query: z.infer<typeof ListVehiclesQuerySchema>) {
    // Fleet type and free-text search are both OR groups. They must sit in
    // separate AND entries: spreading two `OR` keys into one object silently
    // drops the first, which used to lose the type filter whenever a search ran.
    const anyOf: Prisma.VehicleWhereInput[] = [];
    if (query.vehicleType) {
      anyOf.push({
        OR: [
          { vehicleName: { equals: query.vehicleType, mode: "insensitive" as const } },
          {
            vehicleName: null,
            model: {
              name: { equals: query.vehicleType, mode: "insensitive" as const },
            },
          },
        ],
      });
    }

    const where: Prisma.VehicleWhereInput = {
      ...(env.CODESPACES_GPS_FLEET_PRESENTATION
        ? { gpsBinding: { isActive: true } }
        : {}),
      ...(query.active !== undefined ? { isActive: query.active } : {}),
      ...(query.companyId !== undefined ? { companyId: query.companyId } : {}),
      ...(query.modelId !== undefined ? { modelId: query.modelId } : {}),
      ...(query.status && query.status !== "all"
        ? { operationalStatus: operationalStatusFromDto(query.status) }
        : {}),
      ...(anyOf.length ? { AND: anyOf } : {}),
      ...(query.search
        ? {
            OR: [
              { vehicleName: { contains: query.search, mode: "insensitive" } },
              { vin: { contains: query.search, mode: "insensitive" } },
              { externalId: { contains: query.search, mode: "insensitive" } },
              { plateNumber: { contains: query.search, mode: "insensitive" } },
              { model: { name: { contains: query.search, mode: "insensitive" } } },
            ],
          }
        : {}),
    };
    const { field, direction } = parseSort(query.sort, VEHICLE_SORTABLE, {
      field: "createdAt",
      direction: "desc",
    });
    const sortRows = await prisma.vehicle.findMany({
      where,
      select: {
        id: true,
        createdAt: true,
        dailyRate: true,
        monthlyRate: true,
        modelYear: true,
        plateNumber: true,
        vin: true,
        operationalStatus: true,
        isActive: true,
      },
    });

    const allIds = sortRows.map((row) => row.id);
    const [rentals, followUps] = await Promise.all([
      loadCurrentRentalsByVehicleIds(prisma, allIds, {
        onDuplicate: (info) =>
          fastify.log.error(info, "multiple blocking contracts for vehicle"),
      }),
      loadPrePaymentFollowUpsByVehicleIds(prisma, allIds),
    ]);

    const sortedIds = sortFleetVehicleIds(
      sortRows as FleetSortRow[],
      rentals,
      followUps,
      field,
      direction,
    );

    const total = sortedIds.length;
    const skip = (query.page - 1) * query.pageSize;
    const pageIds = sortedIds.slice(skip, skip + query.pageSize);

    if (pageIds.length === 0) {
      return { data: [], meta: buildPageMeta(query.page, query.pageSize, total) };
    }

    const rows = await prisma.vehicle.findMany({
      where: { id: { in: pageIds } },
      include: VEHICLE_CARD_INCLUDE,
    });
    const rowById = new Map(rows.map((row) => [row.id, row]));
    const orderedRows = pageIds
      .map((id) => rowById.get(id))
      .filter((row): row is VehicleCardRow => row != null);

    return {
      data: orderedRows.map((row) =>
        toVehicleCard(row, rentals.get(row.id) ?? null, followUps.get(row.id) ?? []),
      ),
      meta: buildPageMeta(query.page, query.pageSize, total),
    };
  }

  async function listFilterOptions(): Promise<FleetVehicleTypeOption[]> {
    const rows = await prisma.vehicle.findMany({
      where: { isActive: true },
      select: {
        vehicleName: true,
        model: { select: { name: true } },
      },
    });
    const byKey = new Map<string, string>();
    for (const row of rows) {
      const label = fleetVehicleTypeLabel(row.vehicleName, row.model?.name ?? null);
      if (!label) continue;
      const key = normalizeFleetTypeKey(label);
      if (!byKey.has(key)) byKey.set(key, label);
    }
    return [...byKey.values()]
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
      .map((label) => ({ value: label, label }));
  }

  async function get(id: number): Promise<VehicleDetail> {
    const row = await loadOrThrow(id);
    const [rentals, followUps, activeMaintenanceOrder, videoRow] = await Promise.all([
      loadCurrentRentalsByVehicleIds(prisma, [id], {
        onDuplicate: (info) =>
          fastify.log.error(info, "multiple blocking contracts for vehicle"),
      }),
      loadPrePaymentFollowUpsByVehicleIds(prisma, [id]),
      loadActiveMaintenanceOrderForVehicle(id),
      prisma.vehicleVideo.findUnique({
        where: { vehicleId: id },
        include: { attachment: { select: { mimeType: true, size: true } } },
      }),
    ]);
    const video = videoRow ? toVehicleVideo(id, videoRow) : null;
    return toVehicleDetail(
      row,
      rentals.get(id) ?? null,
      followUps.get(id) ?? [],
      activeMaintenanceOrder,
      video,
    );
  }

  async function create(
    input: z.infer<typeof CreateVehicleSchema>,
  ): Promise<VehiclePublic> {
    await assertActiveCompany(input.companyId);
    if (input.modelId != null) await assertActiveModel(input.modelId);
    const vehicleName = input.vehicleName ?? null;
    const vin = input.vin ? normalizeVin(input.vin) : null;
    if (vin) await assertVinFree(vin);
    const externalId = input.externalId ? normalizeExternalId(input.externalId) : null;
    if (externalId) await assertExternalIdFree(input.companyId, externalId);
    const plateNumber = input.plateNumber
      ? normalizePlateNumber(input.plateNumber)
      : null;
    if (plateNumber) await assertPlateFree(plateNumber);
    try {
      const row = await prisma.vehicle.create({
        data: {
          companyId: input.companyId,
          vehicleName,
          vin,
          modelId: input.modelId ?? null,
          modelYear: input.modelYear ?? null,
          color: input.color ?? null,
          plateNumber,
          hourlyRate: input.hourlyRate ?? null,
          dailyRate: input.dailyRate ?? null,
          weeklyRate: input.weeklyRate ?? null,
          monthlyRate: input.monthlyRate ?? null,
          operationalStatus: "AVAILABLE",
          externalId,
        },
        include: VEHICLE_CARD_INCLUDE,
      });
      return toVehiclePublic(row);
    } catch (err) {
      throwOnUnique(err);
    }
  }

  async function update(
    id: number,
    input: z.infer<typeof UpdateVehicleSchema>,
    actor?: AuthUser,
  ): Promise<VehiclePublic> {
    if (actor) {
      assertVehicleUpdateAuthorized(actor, input);
    }
    const existing = await loadOrThrow(id);
    await assertVehicleMutableForFleetOps(prisma, existing);
    // The operating company is WRITE-ONCE: it is chosen at Add Vehicle and there
    // is no transfer workflow. Re-sending the same id is a no-op; any other value
    // is rejected (422 `immutable_field`) rather than silently ignored. `data`
    // never carries companyId, so no update path can move a vehicle.
    assertFieldUnchanged("companyId", existing.companyId, input.companyId);
    const data: Prisma.VehicleUncheckedUpdateInput = {};

    if (input.vin !== undefined) {
      assertVinUnchanged(existing.vin, input.vin);
      const vin = input.vin ? normalizeVin(input.vin) : null;
      if (vin && vin !== existing.vin) await assertVinFree(vin, id);
      data.vin = vin;
    }
    if (input.vehicleName !== undefined) data.vehicleName = input.vehicleName;
    if (input.modelId !== undefined) {
      if (input.modelId !== null) await assertActiveModel(input.modelId);
      data.modelId = input.modelId;
    }
    if (input.modelYear !== undefined) data.modelYear = input.modelYear;
    if (input.color !== undefined) data.color = input.color;
    if (input.plateNumber !== undefined) {
      if (input.plateNumber !== null) {
        const plateNumber = normalizePlateNumber(input.plateNumber);
        if (plateNumber !== existing.plateNumber) await assertPlateFree(plateNumber, id);
        data.plateNumber = plateNumber;
      } else {
        data.plateNumber = null;
      }
    }
    if (input.hourlyRate !== undefined) data.hourlyRate = input.hourlyRate;
    if (input.dailyRate !== undefined) data.dailyRate = input.dailyRate;
    if (input.weeklyRate !== undefined) data.weeklyRate = input.weeklyRate;
    if (input.monthlyRate !== undefined) data.monthlyRate = input.monthlyRate;
    if (input.operationalStatus !== undefined) {
      const requested = operationalStatusFromDto(input.operationalStatus);
      await assertVehicleOperationalStatusAllowedWithActiveMaintenance(
        prisma,
        id,
        existing.operationalStatus,
        requested,
      );
      data.operationalStatus = requested;
    }
    if (input.externalId !== undefined) {
      if (input.externalId !== null) {
        const externalId = normalizeExternalId(input.externalId);
        // Scoped to the vehicle's permanent company — it can never change.
        await assertExternalIdFree(existing.companyId, externalId, id);
        data.externalId = externalId;
      } else {
        data.externalId = null;
      }
    }
    try {
      const row = await prisma.vehicle.update({
        where: { id },
        data,
        include: VEHICLE_CARD_INCLUDE,
      });
      return toVehiclePublic(row);
    } catch (err) {
      throwOnUnique(err);
    }
  }

  async function setActive(id: number, isActive: boolean): Promise<VehiclePublic> {
    const existing = await loadOrThrow(id);
    if (!isActive) await assertVehicleMutableForFleetOps(prisma, existing);
    const row = await prisma.vehicle.update({
      where: { id },
      data: { isActive },
      include: VEHICLE_CARD_INCLUDE,
    });
    return toVehiclePublic(row);
  }

  async function activeFleetStatusCounts(companyId?: number) {
    const rows = await prisma.vehicle.groupBy({
      by: ["operationalStatus"],
      where: { isActive: true, ...(companyId != null ? { companyId } : {}) },
      _count: { _all: true },
    });
    const fleet = { available: 0, rented: 0, service: 0, total: 0 };
    for (const row of rows) {
      const count = row._count._all;
      fleet.total += count;
      if (row.operationalStatus === "AVAILABLE") fleet.available = count;
      else if (row.operationalStatus === "RENTED") fleet.rented = count;
      else if (row.operationalStatus === "SERVICE") fleet.service = count;
    }
    return fleet;
  }

  async function getTarsOpenAgreement(
    id: number,
    options: { excludeContractId?: string },
  ) {
    const vehicle = await loadOrThrow(id);
    return findVehicleOpenTarsAgreement(prisma, {
      companyId: vehicle.companyId,
      vehicleId: id,
      excludeContractId: options.excludeContractId,
    });
  }

  return {
    list,
    listFilterOptions,
    get,
    create,
    update,
    setActive,
    activeFleetStatusCounts,
    getTarsOpenAgreement,
  };
}
