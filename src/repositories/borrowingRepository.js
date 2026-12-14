const { PrismaClient } = require('@prisma/client');
const { toDateOnly, calculateFineAmount } = require('../utils/dates');

const prisma = new PrismaClient();
const MAX_ACTIVE_BORROWS = 5;

class BorrowingRepository {
  // 1. CREATE: видача однієї або кількох книг читачу в одній транзакції
  async createBorrowing({ readerId, copyIds, dueDate }) {
    const sortedIds = [...copyIds].sort((a, b) => a - b);

    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT reader_id FROM reader WHERE reader_id = ${readerId} FOR UPDATE`;

      const reader = await tx.reader.findFirst({
        where: { reader_id: readerId, deleted_at: null },
      });
      if (!reader) {
        throw new Error('Читача не знайдено або акаунт деактивовано');
      }
      if (reader.status !== 'active') {
        throw new Error('Читач заблокований і не може брати книги');
      }

      const activeBorrowsCount = await tx.borrowing.count({
        where: { reader_id: readerId, return_date: null },
      });
      if (activeBorrowsCount + sortedIds.length > MAX_ACTIVE_BORROWS) {
        throw new Error(`Перевищено ліміт активних книг на одного читача (макс. ${MAX_ACTIVE_BORROWS})`);
      }

      const created = [];
      for (const copyId of sortedIds) {
        const copy = await tx.copy.findFirst({
          where: { copy_id: copyId, book: { deleted_at: null } },
        });
        if (!copy) {
          throw new Error('Примірник недоступний для видачі');
        }

        const claimed = await tx.copy.updateMany({
          where: { copy_id: copyId, status: 'available' },
          data: { status: 'borrowed', version: { increment: 1 } },
        });
        if (claimed.count !== 1) {
          throw new Error('Примірник недоступний для видачі');
        }

        created.push(
          await tx.borrowing.create({
            data: { reader_id: readerId, copy_id: copyId, due_date: new Date(dueDate) },
            include: {
              reader: true,
              copy: { include: { book: true } },
            },
          })
        );
      }
      return created;
    });
  }

  // 2. UPDATE: Повернення книги з песимістичним блокуванням (FOR UPDATE)
  async returnBook(borrowingId, returnDate) {
    const actualReturn = toDateOnly(returnDate);

    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT borrowing_id FROM borrowing WHERE borrowing_id = ${borrowingId} FOR UPDATE
      `;

      const borrowing = await tx.borrowing.findUnique({
        where: { borrowing_id: borrowingId },
      });
      if (!borrowing) {
        throw new Error('Запис про видачу не знайдено');
      }
      if (borrowing.return_date !== null) {
        throw new Error('Ця книга вже була повернута раніше');
      }
      if (actualReturn < borrowing.borrow_date) {
        throw new Error('Дата повернення не може бути раніше дати видачі');
      }

      const updatedBorrowing = await tx.borrowing.update({
        where: { borrowing_id: borrowingId },
        data: { return_date: actualReturn },
      });

      await tx.copy.update({
        where: { copy_id: borrowing.copy_id },
        data: { status: 'available', version: { increment: 1 } },
      });

      const amount = calculateFineAmount(borrowing.due_date, actualReturn);
      let fine = null;
      if (amount > 0) {
        fine = await tx.fine.upsert({
          where: { borrowing_id: borrowingId },
          create: { borrowing_id: borrowingId, amount },
          update: { amount },
        });
      }

      return { borrowing: updatedBorrowing, fine };
    });
  }

  // 3. DELETE (Hard Delete): Фізичне видалення помилково оформленої видачі
  async deleteErroneousBorrowing(borrowingId) {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT borrowing_id FROM borrowing WHERE borrowing_id = ${borrowingId} FOR UPDATE
      `;

      const borrowing = await tx.borrowing.findUnique({
        where: { borrowing_id: borrowingId },
        include: { fine: true },
      });
      if (!borrowing) {
        throw new Error('Видачу не знайдено');
      }
      if (borrowing.return_date !== null) {
        throw new Error('Неможливо видалити вже закриту історію видачі');
      }
      if (borrowing.fine) {
        throw new Error('Неможливо видалити видачу, за якою вже виписано штраф');
      }

      await tx.borrowing.delete({
        where: { borrowing_id: borrowingId },
      });

      await tx.copy.update({
        where: { copy_id: borrowing.copy_id },
        data: { status: 'available', version: { increment: 1 } },
      });

      return { deletedId: borrowingId };
    });
  }

  // 4.1. SELECT #1: Активні видачі з JOIN на читача та книгу + пагінація
  async getActiveBorrowings({ page = 1, limit = 10 } = {}) {
    const skip = (page - 1) * limit;
    return await prisma.borrowing.findMany({
      where: { return_date: null },
      include: {
        reader: {
          select: { reader_first_name: true, reader_last_name: true, email: true },
        },
        copy: {
          include: {
            book: { select: { title: true, isbn: true } },
          },
        },
      },
      orderBy: [{ due_date: 'asc' }, { borrowing_id: 'asc' }],
      skip,
      take: limit,
    });
  }

  // 4.2. SELECT #2: Історія видач конкретного фізичного примірника
  async getCopyHistory(copyId) {
    return await prisma.borrowing.findMany({
      where: { copy_id: copyId },
      include: {
        reader: {
          select: { reader_first_name: true, reader_last_name: true },
        },
        fine: true,
      },
      orderBy: [{ borrow_date: 'desc' }, { borrowing_id: 'desc' }],
    });
  }

  // 5. АНАЛІТИКА: Щомісячна статистика видач (4 таблиці, DATE_TRUNC, GROUP BY, HAVING)
  async getMonthlyBorrowingReport(minBorrows = 1) {
    return await prisma.$queryRaw`
      SELECT
        DATE_TRUNC('month', br.borrow_date)::date             AS borrow_month,
        COUNT(*)::int                                         AS total_borrowings,
        COUNT(DISTINCT br.reader_id)::int                     AS unique_readers,
        COUNT(DISTINCT b.book_id)::int                        AS distinct_books,
        COALESCE(SUM(f.amount), 0.00)::float                  AS total_fines_amount,
        ROUND(AVG(br.return_date - br.borrow_date), 1)::float AS avg_hold_days
      FROM borrowing br
      JOIN "copy" c ON br.copy_id = c.copy_id
      JOIN book b ON c.book_id = b.book_id
      LEFT JOIN fine f ON br.borrowing_id = f.borrowing_id
      GROUP BY DATE_TRUNC('month', br.borrow_date)
      HAVING COUNT(*) >= ${minBorrows}
      ORDER BY borrow_month DESC
    `;
  }
}

module.exports = { BorrowingRepository, prisma };