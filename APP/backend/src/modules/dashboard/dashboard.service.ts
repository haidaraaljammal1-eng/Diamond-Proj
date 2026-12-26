import type { FastifyInstance } from "fastify";
import { env } from "src/config/env";
import { hasPermission, type AuthUser } from "src/lib/context/auth-context";
import { FN } from "src/lib/rbac/functional-permissions/keys";
import {
  hasFunctionalCapability,
  isFunctionalRbacV2Enabled,
} from "src/lib/rbac/functional-permissions/enforcement";
import { PERMISSIONS } from "src/constants/permissions";
import { FINANCE_CURRENCY } from "src/modules/finance/finance.constants";
import type { FinanceCompanyScope } from "src/modules/finance/finance-company-scope";
import { createFinanceAnalyticsService } from "src/modules/finance/finance-analytics.service";
import { createGpsService } from "src/modules/gps/gps.service";
import { createVehiclesService } from "src/modules/vehicles/vehicles.service";
import { vehicleDisplayName } from "src/modules/vehicles/vehicles.mapper";
import { COMPANY_REF_SELECT } from "src/modules/operating-companies/company-ref";
import {
  resolveBusinessDay,
  resolveLastNCalendarDays,
} from "src/modules/reports/periods";
import {
  ACTIVE_RENTAL_STATUSES,
  DASHBOARD_TODAY_CONTRACTS_LIMIT,
  DASHBOARD_WEEK_DAYS,
  PENDING_LINK_STATUSES,
  READY_FOR_DELIVERY_STATUS,
  TODAY_DELIVERY_STATUSES,
} from "src/modules/dashboard/dashboard.constants";
import { buildWeeklyRentalActivity } from "src/modules/dashboard/dashboard.projection";

const P = PERMISSIONS;

const VEHICLE_NAME_SELECT = {
  vehicleName: true,
  modelYear: true,
  plateNumber: true,
  model: { select: { name: true } },
} as const;

/**
 * Diamond home dashboard aggregator. Composes existing domain services and
 * bounded Prisma counts — never HTTP calls to /finance, /contracts, or
 * /vehicles. Each section is permission-gated and error-isolated.
 */
export function createDashboardService(fastify: FastifyInstance) {
  const prisma = fastify.prisma;
  const vehicles = createVehiclesService(fastify);
  const financeAnalytics = createFinanceAnalyticsService(prisma);
  const gps = createGpsService(fastify);

  async function overview(
    viewer: AuthUser,
    queryOrNow: { companyId?: number } | Date = {},
    now = new Date(),
  ) {
    // Unit callers still pass the clock as the second argument. A query object
    // is the company scope; a Date is the clock and means All Companies.
    const query = queryOrNow instanceof Date ? {} : queryOrNow;
    const clock = queryOrNow instanceof Date ? queryOrNow : now;
    const companyId = query.companyId;
    // Absent companyId is All Companies: no predicate, so weekly finance still
    // includes GENERAL (`companyId IS NULL`). A selected company never does.
    const contractWhere = companyId != null ? { companyId } : {};
    const financeScope: FinanceCompanyScope =
      companyId != null ? { kind: "COMPANY", companyId } : { kind: "ALL" };
    const mayReadSection = (legacyPerm: string): boolean => {
      if (isFunctionalRbacV2Enabled()) {
        if (viewer.isSystemAdmin) return true;
        return hasFunctionalCapability(viewer, FN.dashboard.full);
      }
      return hasPermission(viewer, legacyPerm);
    };
    const runSection = async <T>(label: string, perm: string, fn: () => Promise<T>): Promise<T | null> => {
      if (!mayReadSection(perm)) return null;
      try {
        return await fn();
      } catch (err) {
        fastify.log.error({ err, section: label }, "dashboard section failed");
        return null;
      }
    };

    const offsetMinutes = env.BUSINESS_TIMEZONE_OFFSET_MINUTES;
    const week = resolveLastNCalendarDays(clock, offsetMinutes, DASHBOARD_WEEK_DAYS);
    const today = resolveBusinessDay(clock, offsetMinutes);

    const [fleetStatus, rentedToday, contractKpis, weeklyFinance, weeklyRentalActivity, todayDeliveries, todayContracts, gpsOnline, roadLiabilities] =
      await Promise.all([
        runSection("fleetStatus", P.VEHICLES_READ, () => vehicles.activeFleetStatusCounts(companyId)),
        runSection("rentedToday", P.CONTRACTS_READ, async () => {
          const rows = await prisma.contractCarOut.findMany({
            where: {
              occurredAt: { gte: today.from, lt: today.to },
              ...(companyId != null ? { contract: { companyId } } : {}),
            },
            select: { contract: { select: { vehicleId: true } } },
          });
          return new Set(rows.map((row) => row.contract.vehicleId)).size;
        }),
        runSection("kpis", P.CONTRACTS_READ, async () => {
          const [activeRentals, pendingLinks, deliveries, readyForDelivery, contractsTotal] = await Promise.all([
            prisma.contract.count({ where: { status: { in: [...ACTIVE_RENTAL_STATUSES] }, ...contractWhere } }),
            prisma.contract.count({ where: { status: { in: [...PENDING_LINK_STATUSES] }, ...contractWhere } }),
            prisma.contract.count({
              where: {
                status: { in: [...TODAY_DELIVERY_STATUSES] },
                startAt: { gte: today.from, lt: today.to },
                ...contractWhere,
              },
            }),
            prisma.contract.count({
              where: {
                status: READY_FOR_DELIVERY_STATUS,
                startAt: { gte: today.from, lt: today.to },
                ...contractWhere,
              },
            }),
            prisma.contract.count({ where: contractWhere }),
          ]);
          return { activeRentals, pendingLinks, deliveriesToday: deliveries, readyForDelivery, contractsTotal };
        }),
        runSection("weeklyFinance", P.FINANCE_READ, async () => {
          const period = { from: week.from, to: week.to };
          const [collected, expenses, breakdown] = await Promise.all([
            financeAnalytics.sumCollected(period, financeScope),
            financeAnalytics.sumExpenses(period, financeScope),
            financeAnalytics.movementBreakdown(period, financeScope),
          ]);
          return {
            from: week.from,
            to: week.to,
            collected,
            expenses,
            netMovement: collected - expenses,
            currency: FINANCE_CURRENCY,
            breakdown: breakdown.filter((slice) => slice.amount > 0),
          };
        }),
        runSection("weeklyRentalActivity", P.CONTRACTS_READ, async () => {
          const [outs, ins] = await Promise.all([
            prisma.contractCarOut.findMany({
              where: {
                occurredAt: { gte: week.from, lt: week.to },
                ...(companyId != null ? { contract: { companyId } } : {}),
              },
              select: { occurredAt: true },
            }),
            prisma.contractCarIn.findMany({
              where: {
                occurredAt: { gte: week.from, lt: week.to },
                ...(companyId != null ? { contract: { companyId } } : {}),
              },
              select: { occurredAt: true },
            }),
          ]);
          return buildWeeklyRentalActivity(
            week.days,
            outs.map((row) => row.occurredAt),
            ins.map((row) => row.occurredAt),
            offsetMinutes,
          );
        }),
        runSection("todayDeliveries", P.CONTRACTS_READ, async () => {
          const rows = await prisma.contract.findMany({
            where: {
              status: { in: [...TODAY_DELIVERY_STATUSES] },
              startAt: { gte: today.from, lt: today.to },
              ...contractWhere,
            },
            orderBy: { startAt: "asc" },
            select: {
              id: true,
              contractNumber: true,
              status: true,
              startAt: true,
              // Contract.company, never the Vehicle's current one: the Contract is
              // the authoritative historical company for everything it produces.
              company: { select: COMPANY_REF_SELECT },
              customer: { select: { name: true } },
              vehicle: { select: VEHICLE_NAME_SELECT },
            },
          });
          return rows.map((row) => ({
            id: row.id,
            contractNumber: row.contractNumber,
            customerName: row.customer?.name ?? null,
            vehicleName: vehicleDisplayName({
              vehicleName: row.vehicle.vehicleName,
              modelName: row.vehicle.model?.name ?? null,
              modelYear: row.vehicle.modelYear,
              plateNumber: row.vehicle.plateNumber,
            }),
            startAt: row.startAt!,
            status: row.status,
            company: row.company,
          }));
        }),
        runSection("todayContracts", P.CONTRACTS_READ, async () => {
          const rows = await prisma.contract.findMany({
            where: {
              createdAt: { gte: today.from, lt: today.to },
              ...contractWhere,
            },
            orderBy: { createdAt: "desc" },
            take: DASHBOARD_TODAY_CONTRACTS_LIMIT,
            select: {
              id: true,
              status: true,
              createdAt: true,
              company: { select: COMPANY_REF_SELECT },
              vehicle: { select: VEHICLE_NAME_SELECT },
            },
          });
          return rows.map((row) => ({
            id: row.id,
            vehicleName: vehicleDisplayName({
              vehicleName: row.vehicle.vehicleName,
              modelName: row.vehicle.model?.name ?? null,
              modelYear: row.vehicle.modelYear,
              plateNumber: row.vehicle.plateNumber,
            }),
            createdAt: row.createdAt,
            status: row.status,
            company: row.company,
          }));
        }),
        runSection("gpsOnline", P.GPS_READ, async () => {
          const summary = await gps.summary(companyId);
          return summary.online;
        }),
        runSection("roadLiabilities", P.VIOLATIONS_READ, async () => {
          const companyWhere =
            companyId != null
              ? {
                  OR: [
                    { attributedContract: { companyId } },
                    { attributedContractId: null, vehicle: { companyId } },
                  ],
                }
              : {};
          const openWhere = {
            AND: [
              {
                confirmationStatus: "CONFIRMED" as const,
                collectionStatus: "OPEN" as const,
                OR: [{ amount: null }, { amount: { gt: 0 } }],
              },
              companyWhere,
            ],
          };
          const [charged, uncharged, outstandingCount, exceptionCount] = await Promise.all([
            prisma.roadLiabilityCustomerCharge.aggregate({
              where: { roadLiability: openWhere },
              _sum: { customerChargeAmount: true },
            }),
            prisma.roadLiability.aggregate({
              where: { ...openWhere, customerCharge: null },
              _sum: { amount: true },
            }),
            prisma.roadLiability.count({ where: openWhere }),
            prisma.salikCanonicalEvent.count({
              where: {
                ...(companyId != null ? { companyId } : {}),
                OR: [
                  { attachStatus: { in: ["BLOCKED", "DEFERRED"] } },
                  { eligibility: "REVIEW" },
                ],
              },
            }),
          ]);
          return {
            outstandingAmount:
              (charged._sum.customerChargeAmount ?? 0) + (uncharged._sum.amount ?? 0),
            outstandingCount,
            exceptionCount,
          };
        }),
      ]);

    return {
      generatedAt: clock,
      range: { from: week.from, to: week.to },
      today: { from: today.from, to: today.to, offsetMinutes },
      kpis: {
        activeRentals: contractKpis?.activeRentals ?? null,
        fleetTotal: fleetStatus?.total ?? null,
        fleetRented: fleetStatus?.rented ?? null,
        fleetAvailable: fleetStatus?.available ?? null,
        fleetService: fleetStatus?.service ?? null,
        rentedToday: rentedToday ?? null,
        pendingLinks: contractKpis?.pendingLinks ?? null,
        deliveriesToday: contractKpis?.deliveriesToday ?? null,
        readyForDelivery: contractKpis?.readyForDelivery ?? null,
        contractsTotal: contractKpis?.contractsTotal ?? null,
      },
      weeklyFinance,
      weeklyRentalActivity,
      fleetStatus,
      todayDeliveries,
      todayContracts,
      gpsOnline,
      roadLiabilities,
    };
  }

  return { overview };
}
