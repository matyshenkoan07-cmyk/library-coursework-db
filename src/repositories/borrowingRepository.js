const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

class BorrowingRepository {
  // 1. CREATE: Видача книги читачу в одній транзакції
  async createBorrowing({ readerId, copyId, dueDate }) {
    return await prisma.$transaction(async (tx) => {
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
      if (activeBorrowsCount >= 5) {
        throw new Error('Перевищено ліміт активних книг на одного читача (макс. 5)');
      }

      const copy = await tx.copy.findFirst({
        where: {
          copy_id: copyId,
          book: { deleted_at: null },
        },
      });
      if (!copy || copy.status !== 'available') {
        throw new Error('Примірник недоступний для видачі');
      }

      const borrowing = await tx.borrowing.create({
        data: {
          reader_id: readerId,
          copy_id: copyId,
          due_date: new Date(dueDate),
        },
        include: {
          reader: true,
          copy: { include: { book: true } },
        },
      });

      await tx.copy.update({
        where: { copy_id: copyId },
        data: { status: 'borrowed' },
      });

      return borrowing;
    });
  }

  // 2. UPDATE: Повернення книги з песимістичним блокуванням (FOR UPDATE)
  async returnBook(borrowingId, returnDate = new Date()) {
    return await prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw`
        SELECT borrowing_id, copy_id, due_date, return_date
        FROM borrowing
        WHERE borrowing_id = ${borrowingId}
        FOR UPDATE
      `;

      const borrowing = lockedRows[0];
      if (!borrowing) {
        throw new Error('Запис про видачу не знайдено');
      }
      if (borrowing.return_date !== null) {
        throw new Error('Ця книга вже була повернута раніше');
      }

      const actualReturn = new Date(returnDate);
      const due = new Date(borrowing.due_date);

      const updatedBorrowing = await tx.borrowing.update({
        where: { borrowing_id: borrowingId },
        data: { return_date: actualReturn },
      });

      await tx.copy.update({
        where: { copy_id: borrowing.copy_id },
        data: { status: 'available' },
      });

      let fine = null;
      if (actualReturn > due) {
        const diffDays = Math.ceil((actualReturn - due) / (1000 * 60 * 60 * 24));
        const amount = diffDays * 5.0;
        fine = await tx.fine.create({
          data: {
            borrowing_id: borrowingId,
            amount,
          },
        });
      }

      return { borrowing: updatedBorrowing, fine };
    });
  }

  // 3. DELETE (Hard Delete): Фізичне видалення помилково оформленої видачі
  async deleteErroneousBorrowing(borrowingId) {
    return await prisma.$transaction(async (tx) => {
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
        data: { status: 'available' },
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
      orderBy: { due_date: 'asc' },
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
      orderBy: { borrow_date: 'desc' },
    });
  }

  // 5. АНАЛІТИКА: Щомісячна статистика видач та штрафів (4 таблиці, DATE_TRUNC, GROUP BY, HAVING)
  async getMonthlyBorrowingReport(minBorrows = 1) {
    return await prisma.$queryRaw`
      SELECT 
        DATE_TRUNC('month', br.borrow_date) AS borrow_month,
        COUNT(DISTINCT br.borrowing_id)::int AS total_borrowings,
        COUNT(DISTINCT br.reader_id)::int AS unique_readers,
        COALESCE(SUM(f.amount), 0.00)::float AS total_fines_amount,
        ROUND(AVG(COALESCE(br.return_date, CURRENT_DATE) - br.borrow_date), 1)::float AS avg_hold_days
      FROM borrowing br
      JOIN "copy" c ON br.copy_id = c.copy_id
      JOIN book b ON c.book_id = b.book_id
      LEFT JOIN fine f ON br.borrowing_id = f.borrowing_id
      GROUP BY DATE_TRUNC('month', br.borrow_date)
      HAVING COUNT(DISTINCT br.borrowing_id) >= ${minBorrows}
      ORDER BY borrow_month DESC;
    `;
  }
}

module.exports = { BorrowingRepository, prisma };