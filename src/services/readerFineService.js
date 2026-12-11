const { Prisma } = require('@prisma/client');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^\+?[0-9]{10,15}$/;

/**
 * Сценарій 1 (Create): Реєстрація читача з валідацією email/телефону
 * та автоматичним ROLLBACK транзакції у разі дубліката.
 */
async function registerReader(prisma, { firstName, lastName, email, phone }) {
  if (!firstName || !lastName) {
    throw new Error("Ім'я та прізвище читача є обов'язковими.");
  }

  if (email && !EMAIL_REGEX.test(email)) {
    throw new Error('Некоректний формат електронної пошти.');
  }

  if (phone && !PHONE_REGEX.test(phone)) {
    throw new Error('Некоректний формат номера телефону (очікується 10–15 цифр, можна з +).');
  }

  try {
    const newReader = await prisma.$transaction(async (tx) => {
      if (phone) {
        const existingPhone = await tx.reader.findFirst({
          where: { phone_number: phone, deleted_at: null },
        });
        if (existingPhone) {
          throw new Error('Читач із таким номером телефону вже зареєстрований.');
        }
      }

      return await tx.reader.create({
        data: {
          reader_first_name: firstName.trim(),
          reader_last_name: lastName.trim(),
          email: email ? email.trim().toLowerCase() : null,
          phone_number: phone ? phone.trim() : null,
        },
      });
    });

    return newReader;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new Error('ROLLBACK: Читач із таким email вже існує в базі даних.');
    }
    throw error;
  }
}

/**
 * Сценарій 2 (Update): Оплата штрафу в транзакції + розблокування читача
 * із перевіркою оптимістичного блокування (version).
 */
async function payFineAndUnlockReader(prisma, { fineId, readerId, expectedVersion }) {
  if (!fineId || !readerId || typeof expectedVersion !== 'number') {
    throw new Error('Необхідно передати fineId, readerId та числове значення expectedVersion.');
  }

  return await prisma.$transaction(async (tx) => {
    // 1. Знаходимо штраф разом із пов'язаною видачею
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

    // 2. Позначаємо штраф як оплачений
    const updatedFine = await tx.fine.update({
      where: { fine_id: fineId },
      data: { is_paid: true },
    });

    // 3. Перевіряємо, чи не залишилося у читача інших неоплачених штрафів
    const remainingUnpaidFines = await tx.fine.count({
      where: {
        is_paid: false,
        borrowing: {
          reader_id: readerId,
        },
      },
    });

    const nextStatus = remainingUnpaidFines === 0 ? 'active' : 'blocked';

    // 4. Оновлюємо читача з перевіркою версії (Optimistic Locking)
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

    // Якщо версія не збіглася — скасовуємо всю транзакцію (включно з оплатою штрафу)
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
    };
  });
}

module.exports = {
  registerReader,
  payFineAndUnlockReader,
};