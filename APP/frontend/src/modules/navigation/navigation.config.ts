import { ROLES_PAGE_PERMISSIONS } from "@/modules/roles/roles.permissions";
import { USERS_PAGE_PERMISSIONS } from "@/modules/users/users.permissions";
import { VEHICLES_PAGE_PERMISSIONS } from "@/modules/vehicles/vehicles.permissions";
import { CONTRACTS_PAGE_PERMISSIONS } from "@/modules/contracts/contracts.permissions";
import { ARCHIVE_PAGE_PERMISSIONS } from "@/modules/archive/archive.permissions";
import { MAINTENANCE_PAGE_PERMISSIONS } from "@/modules/maintenance/maintenance.permissions";
import { FINANCE_PAGE_PERMISSIONS } from "@/modules/finance/finance.permissions";
import { INVOICES_PAGE_PERMISSIONS } from "@/modules/invoices/invoices.permissions";
import type { NavigationConfig } from "./navigation.types";

/**
 * Central navigation configuration — Diamond operational rail
 * (order, labels, icons, admin-only owners). WhatsApp is a real Inbox route.
 *
 * Permission notes:
 * - `dashboard.read`, the Staff entry (`users.read`), the Roles entry
 *   (`roles.read` + `permissions.read`), Vehicles (`vehicles.read`),
 *   Contracts (`contracts.read`), Maintenance (`maintenance.read`),
 *   GPS (`gps.read`), Violations & Salik (`violations.read`),
 *   Finance (`finance.read`), Invoices (`invoices.read`), and WhatsApp (`whatsapp.read`) map to permissions
 *   that exist in the Backend catalog.
 * - Remaining Demo pages with no matching Backend permission declare none
 *   (never invented).
 * - `adminOnly` mirrors the Demo `adminonly` owner/employee behavior.
 */
export const navigationConfig: NavigationConfig = [
  {
    key: "main",
    labelKey: "home",
    items: [
      {
        key: "dashboard",
        type: "link",
        labelKey: "dashboard",
        href: "/dashboard",
        icon: "dashboard",
        permission: "dashboard.read",
        functionalPageId: "dashboard",
      },
      {
        key: "cars",
        type: "link",
        labelKey: "cars",
        href: "/vehicles",
        icon: "cars",
        permissions: [...VEHICLES_PAGE_PERMISSIONS],
        functionalPageId: "vehicles",
      },
      {
        key: "gps",
        type: "link",
        labelKey: "gps",
        href: "/gps",
        icon: "gps",
        permission: "gps.read",
        functionalPageId: "gps",
      },
      {
        key: "maintenance",
        type: "link",
        labelKey: "maintenance",
        href: "/maintenance",
        icon: "maintenance",
        permissions: [...MAINTENANCE_PAGE_PERMISSIONS],
        functionalPageId: "maintenance",
      },
      {
        key: "archive",
        type: "link",
        labelKey: "archive",
        href: "/archive",
        icon: "archive",
        permissions: [...ARCHIVE_PAGE_PERMISSIONS],
        functionalPageId: "archive",
      },
      {
        key: "violations",
        type: "link",
        labelKey: "violations",
        href: "/violations",
        icon: "violations",
        permission: "violations.read",
        functionalPageId: "violations",
      },
      {
        key: "finance",
        type: "link",
        labelKey: "finance",
        href: "/finance",
        icon: "finance",
        permissions: [...FINANCE_PAGE_PERMISSIONS],
        functionalPageId: "finance",
      },
      {
        key: "invoices",
        type: "link",
        labelKey: "invoices",
        href: "/invoices",
        icon: "invoices",
        permissions: [...INVOICES_PAGE_PERMISSIONS],
        functionalPageId: "invoices",
      },
      {
        key: "contracts",
        type: "link",
        labelKey: "contracts",
        href: "/contracts",
        icon: "contracts",
        permissions: [...CONTRACTS_PAGE_PERMISSIONS],
        functionalPageId: "contracts",
      },
      {
        key: "chats",
        type: "link",
        labelKey: "chats",
        href: "/whatsapp",
        icon: "chats",
        permission: "whatsapp.read",
        functionalPageId: "whatsapp",
      },
    ],
  },
  {
    key: "admin",
    labelKey: "admin",
    adminOnly: true,
    items: [
      {
        key: "team",
        type: "link",
        labelKey: "team",
        href: "/team",
        icon: "team",
        adminOnly: true,
        permissions: [...USERS_PAGE_PERMISSIONS],
        functionalPageId: "users",
      },
      {
        // Permission-driven: the page reads `GET /roles` and `GET /permissions`,
        // so both Backend permissions are required to see the entry.
        key: "roles",
        type: "link",
        labelKey: "roles",
        href: "/roles",
        icon: "roles",
        permissions: [...ROLES_PAGE_PERMISSIONS],
        functionalPageId: "roles",
      },
      {
        key: "tarsPortal",
        type: "link",
        labelKey: "tarsPortal",
        href: "/integrations/tars",
        icon: "roles",
        permissions: ["tars.operate", "tars.manage"],
        functionalPageId: "tars-portal",
      },
    ],
  },
];
