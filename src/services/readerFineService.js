const { Prisma } = require('@prisma/client');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^\+?[0-9]{10,15}$/;

/**
 * Сценарій 1 (Create): Реєстрація читача з валідацією email/телефону
 * та автоматичним ROLLBACK транзакції у разі дубліката серед активних профілів.
 */
async function registerReader(prisma, { firstName, lastName, email, phone }) {
  if (!firstName || !lastName) {
    throw new Error("Ім'я та прізвище читача є обов'язковими.");
  }

  const normalizedEmail = email ? email.trim().toLowerCase() : null;
  const normalizedPhone = phone ? phone.trim() : null;

  if (normalizedEmail && !EMAIL_REGEX.test(normalizedEmail)) {
    throw new Error('Некоректний формат електронної пошти.');
  }

  if (normalizedPhone && !PHONE_REGEX.test(normalizedPhone)) {
    throw new Error('Некоректний формат номера телефону (очікується 10–15 цифр, можна з +).');
  }

  try {
    return await prisma.$transaction(async (tx) => {
      if (normalizedEmail) {
        const existingEmail = await tx.reader.findFirst({
          where: { email: normalizedEmail, deleted_at: null },
        });
        if (existingEmail) {
          throw new Error('ROLLBACK: Активний читач із таким email вже існує.');
        }
      }

      if (normalizedPhone) {
        const existingPhone = await tx.reader.findFirst({
          where: { phone_number: normalizedPhone, deleted_at: null },
        });
        if (existingPhone) {
          throw new Error('ROLLBACK: Активний читач із таким номером телефону вже існує.');
        }
      }

      return await tx.reader.create({
        data: {
          reader_first_name: firstName.trim(),
          reader_last_name: lastName.trim(),
          email: normalizedEmail,
          phone_number: normalizedPhone,
        },
      });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new Error('ROLLBACK: Порушення унікальності email або телефону серед активних читачів.');
    }
    throw error;
  }
}

/**
 * Сценарій 2 (Update): Оплата штрафу в транзакції + розблокування читача
 * із перевіркою оптимістичного блокування (version), інших штрафів та прострочених книг.
 */
async function payFineAndUnlockReader(prisma, { fineId, readerId, expectedVersion }) {
  if (!fineId || !readerId || typeof expectedVersion !== 'number') {
    throw new Error('Необхідно передати fineId, readerId та числове значення expectedVersion.');
  }

  return await prisma.$transaction(async (tx) => {
    const fineRecord = await tx.fine.findUnique({
      where: { fine_id: fineId },
      include: { borrowing: true },
    });

    if (!fineRecord) {
      throw new Error(`Штраф з ID ${fineId} не знайдено.`);
    }

    if (fineRecord.borrowing.reader_id !== readerId) {
      throw new Error('Цей штраф належить іншому читачу.');
    }

    if (fineRecord.is_paid) {
      throw new Error('Цей штраф уже було оплачено раніше.');
    }

    const updatedFine = await tx.fine.update({
      where: { fine_id: fineId },
      data: { is_paid: true },
    });

    const remainingUnpaidFines = await tx.fine.count({
      where: {
        is_paid: false,
        borrowing: { reader_id: readerId },
      },
    });

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const overdueBorrowingsCount = await tx.borrowing.count({
      where: {
        reader_id: readerId,
        return_date: null,
        due_date: { lt: today },
      },
    });

    const nextStatus =
      remainingUnpaidFines === 0 && overdueBorrowingsCount === 0 ? 'active' : 'blocked';

    const updateResult = await tx.reader.updateMany({
      where: {
        reader_id: readerId,
        version: expectedVersion,
        deleted_at: null,
      },
      data: {
        status: nextStatus,
        version: { increment: 1 },
      },
    });

    if (updateResult.count === 0) {
      throw new Error(
        'ROLLBACK (Optimistic Lock): Дані читача вже були змінені іншою транзакцією.'
      );
    }

    const updatedReader = await tx.reader.findUnique({
      where: { reader_id: readerId },
    });

    return {
      fine: updatedFine,
      reader: updatedReader,
      remainingUnpaidFines,
      overdueBorrowingsCount,
    };
  });
}

/**
 * Сценарій 3 (Delete): Soft Delete читача (deleted_at = NOW())
 * із перевіркою відсутності активних видач та неоплачених штрафів.
 */
async function softDeleteReader(prisma, readerId) {
  if (!readerId) {
    throw new Error('Необхідно вказати readerId.');
  }

  return await prisma.$transaction(async (tx) => {
    const reader = await tx.reader.findFirst({
      where: { reader_id: readerId, deleted_at: null },
    });

    if (!reader) {
      throw new Error(`Активного читача з ID ${readerId} не знайдено або його вже видалено.`);
    }

    const activeBorrowingsCount = await tx.borrowing.count({
      where: { reader_id: readerId, return_date: null },
    });

    if (activeBorrowingsCount > 0) {
      throw new Error('Неможливо видалити читача: у нього є неповернуті книги.');
    }

    const unpaidFinesCount = await tx.fine.count({
      where: {
        is_paid: false,
        borrowing: { reader_id: readerId },
      },
    });

    if (unpaidFinesCount > 0) {
      throw new Error('Неможливо видалити читача: у нього є неоплачені штрафи.');
    }

    return await tx.reader.update({
      where: { reader_id: readerId },
      data: {
        deleted_at: new Date(),
        version: { increment: 1 },
      },
    });
  });
}

/**
 * Сценарій 4.1 (SELECT 1): Активні читачі з фільтрацією (status = 'active', deleted_at IS NULL)
 * та пагінацією (skip / take).
 */
async function getActiveReaders(prisma, { skip = 0, take = 10 } = {}) {
  const whereCondition = {
    status: 'active',
    deleted_at: null,
  };

  const [readers, total] = await prisma.$transaction([
    prisma.reader.findMany({
      where: whereCondition,
      skip,
      take,
      orderBy: { reader_id: 'asc' },
    }),
    prisma.reader.count({ where: whereCondition }),
  ]);

  return {
    data: readers,
    total,
    skip,
    take,
  };
}

/**
 * Сценарій 4.2 (SELECT 2): Профіль читача разом із його штрафами (JOIN через borrowing -> fine).
 */
async function getReaderWithFines(prisma, readerId) {
  const reader = await prisma.reader.findFirst({
    where: {
      reader_id: readerId,
      deleted_at: null,
    },
    include: {
      borrowing: {
        where: {
          fine: { isNot: null },
        },
        include: {
          fine: true,
          copy: {
            include: { book: true },
          },
        },
      },
    },
  });

  if (!reader) {
    throw new Error(`Читача з ID ${readerId} не знайдено.`);
  }

  const fines = reader.borrowing.map((b) => ({
    fine_id: b.fine.fine_id,
    amount: b.fine.amount,
    is_paid: b.fine.is_paid,
    issued_at: b.fine.issued_at,
    book_title: b.copy.book.title,
    due_date: b.due_date,
    return_date: b.return_date,
  }));

  return {
    reader_id: reader.reader_id,
    full_name: `${reader.reader_first_name} ${reader.reader_last_name}`,
    email: reader.email,
    status: reader.status,
    fines,
  };
}

/**
 * Сценарій 5 (Аналітика): Рейтинг дисципліни читачів
 * (CTE + агрегації COUNT, SUM + сегментація CASE).
 */
async function getReadersDisciplineRanking(prisma) {
  const ranking = await prisma.$queryRaw`
    WITH reader_stats AS (
      SELECT
        r.reader_id,
        r.reader_first_name || ' ' || r.reader_last_name AS full_name,
        r.email,
        r.status,
        COUNT(DISTINCT b.borrowing_id)::int AS total_borrowings,
        COUNT(DISTINCT f.fine_id)::int AS fines_count,
        COUNT(DISTINCT CASE WHEN f.is_paid = false THEN f.fine_id END)::int AS unpaid_fines_count,
        COALESCE(SUM(f.amount), 0)::float AS total_fines_amount
      FROM reader r
      LEFT JOIN borrowing b ON r.reader_id = b.reader_id
      LEFT JOIN fine f ON b.borrowing_id = f.borrowing_id
      WHERE r.deleted_at IS NULL
      GROUP BY r.reader_id, r.reader_first_name, r.reader_last_name, r.email, r.status
    )
    SELECT
      reader_id,
      full_name,
      email,
      status,
      total_borrowings,
      fines_count,
      unpaid_fines_count,
      total_fines_amount,
      CASE
        WHEN unpaid_fines_count > 0 THEN 'Порушник (є несплачені штрафи)'
        WHEN fines_count > 0 THEN 'Задовільно (штрафи погашені)'
        WHEN total_borrowings > 0 THEN 'Зразковий читач'
        ELSE 'Новачок (без видач)'
      END AS discipline_segment
    FROM reader_stats
    ORDER BY
      unpaid_fines_count ASC,
      total_fines_amount ASC,
      total_borrowings DESC,
      reader_id ASC;
  `;

  return ranking;
}

module.exports = {
  registerReader,
  payFineAndUnlockReader,
  softDeleteReader,
  getActiveReaders,
  getReaderWithFines,
  getReadersDisciplineRanking,
};