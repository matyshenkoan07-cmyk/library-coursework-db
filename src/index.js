const { PrismaClient } = require('@prisma/client');
const { getActiveReaders } = require('./services/readerFineService');

const prisma = new PrismaClient();

async function main() {
  await prisma.$connect();
  const { total } = await getActiveReaders(prisma, { skip: 0, take: 10 });
  console.log(`Підключення до БД успішне. Активних читачів у системі: ${total}`);
}

main()
  .catch((e) => {
    console.error('Помилка підключення:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });