/**
 * One-time production bootstrap: create the first ACTIVE system_admin when no users exist.
 * Refuses when SEED_DEV_ADMIN is enabled, when users already exist, or when NODE_ENV is development.
 *
 * Usage (on host with DATABASE_URL pointing at production DB):
 *   NODE_ENV=production SEED_DEV_ADMIN=false \
 *   INITIAL_ADMIN_EMAIL=ops@example.com INITIAL_ADMIN_PASSWORD='...' INITIAL_ADMIN_NAME='Ops Lead' \
 *   npx tsx scripts/create-initial-system-admin.ts
 */
import path from "node:path";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword } from "src/lib/security/password";
import { normalizeEmail } from "src/lib/security/normalize";

dotenv.config({ path: path.resolve(__dirname, "../.env") });

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== "production") {
    console.error("Refusing: NODE_ENV must be production");
    process.exit(1);
  }
  if (process.env.SEED_DEV_ADMIN === "true") {
    console.error("Refusing: SEED_DEV_ADMIN must be false on production bootstrap");
    process.exit(1);
  }
  const email = normalizeEmail(process.env.INITIAL_ADMIN_EMAIL ?? "");
  const password = process.env.INITIAL_ADMIN_PASSWORD ?? "";
  const name = (process.env.INITIAL_ADMIN_NAME ?? "System Administrator").trim();
  if (!email || password.length < 12) {
    console.error("Set INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_PASSWORD (min 12 chars)");
    process.exit(1);
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }

  const adapter = new PrismaPg({ connectionString: databaseUrl });
  const prisma = new PrismaClient({ adapter });
  try {
    const existing = await prisma.user.count();
    if (existing > 0) {
      console.error(`Refusing: ${existing} user(s) already exist`);
      process.exit(1);
    }
    const adminRole = await prisma.role.findUnique({ where: { key: "system_admin" } });
    if (!adminRole) {
      console.error("Refusing: system_admin role missing — run npm run db:seed first");
      process.exit(1);
    }
    const passwordHash = await hashPassword(password);
    const user = await prisma.user.create({
      data: { email, name, status: "ACTIVE", passwordHash },
    });
    await prisma.userRole.create({ data: { userId: user.id, roleId: adminRole.id } });
    console.log(`Created initial system_admin user id=${user.id} email=${email}`);
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});