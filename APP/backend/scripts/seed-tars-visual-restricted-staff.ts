/**
 * Visual E2E only: staff user who can read contracts but cannot operate TARS.
 * Invoked from run-tars-visual-e2e.ts against haidara_test.
 */
import dotenv from "dotenv";
import path from "node:path";

const backendRoot = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(backendRoot, ".env") });

const EMAIL = "tars-restricted@diamond.test";
const PASSWORD = process.env.PLAYWRIGHT_RESTRICTED_PASSWORD ?? "Diamond123!";
const ROLE_KEY = "tars_visual_restricted";
const PERMISSIONS = ["dashboard.read", "contracts.read", "vehicles.read"] as const;

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }

  const { PrismaClient } = await import("@prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { hashPassword } = await import("src/lib/security/password");
  const { normalizeEmail } = await import("src/lib/security/normalize");

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
  try {
    const email = normalizeEmail(EMAIL);
    const role = await prisma.role.upsert({
      where: { key: ROLE_KEY },
      update: { name: "TARS visual restricted staff" },
      create: { key: ROLE_KEY, name: "TARS visual restricted staff" },
    });
    for (const key of PERMISSIONS) {
      const perm = await prisma.permission.upsert({
        where: { key },
        update: {},
        create: { key, category: key.split(".")[0]!, description: key },
      });
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
        update: {},
        create: { roleId: role.id, permissionId: perm.id },
      });
    }
    const passwordHash = await hashPassword(PASSWORD);
    const user = await prisma.user.upsert({
      where: { email },
      update: { status: "ACTIVE", passwordHash, name: "TARS restricted staff" },
      create: {
        email,
        name: "TARS restricted staff",
        status: "ACTIVE",
        passwordHash,
      },
    });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: user.id, roleId: role.id } },
      update: {},
      create: { userId: user.id, roleId: role.id },
    });
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
