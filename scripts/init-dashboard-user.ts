import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/lib/auth";

const prisma = new PrismaClient();
const email = "ayoub.belajfa.007@gmail.com";

async function main() {
  const password = process.env.DASHBOARD_INITIAL_PASSWORD;
  if (!password) throw new Error("DASHBOARD_INITIAL_PASSWORD is required");
  const passwordHash = await hashPassword(password);
  await prisma.dashboardUser.upsert({
    where: { email },
    create: { email, passwordHash },
    update: { passwordHash },
  });
  console.log("Dashboard account initialized (password was not logged).");
}

main().finally(() => prisma.$disconnect());
