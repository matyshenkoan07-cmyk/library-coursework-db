const fs = require('fs');
const path = require('path');

const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^([^#=]+)=(.*)$/);
    if (match) {
      const key = match[1].trim();
      const val = match[2].trim().replace(/^["']|["']$/g, '');
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
}

const { prisma } = require('../src/repositories/borrowingRepository');

async function resetDatabase() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE review, fine, borrowing, book_author, "copy", reader, author, book 
    RESTART IDENTITY CASCADE;
  `);
}

afterAll(async () => {
  await prisma.$disconnect();
});

module.exports = { resetDatabase, prisma };