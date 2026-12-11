const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  await prisma.$connect();
  console.log('Успішне підключення до бази даних Бібліотека!');
}

main()
  .catch((e) => {
    console.error('Помилка підключення:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });