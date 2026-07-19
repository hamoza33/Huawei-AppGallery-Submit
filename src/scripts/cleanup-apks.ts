import { cleanupExpiredApks } from "../lib/cleanup";
import { prisma } from "../lib/db";

async function main() {
  const removed = await cleanupExpiredApks();
  console.log(`[cleanup] removed ${removed} expired APK file(s)`);
}

main()
  .catch((error) => {
    console.error("[cleanup] failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
