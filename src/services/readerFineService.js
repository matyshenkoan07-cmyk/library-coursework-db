const { Prisma } = require('@prisma/client');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^\+?[0-9]{10,15}$/;

/**
 * Сценарій 1 (Create): Реєстрація читача з валідацією email/телефону
 * та автоматичним ROLLBACK транзакції у разі дубліката.
 */
async function registerReader(prisma, { firstName, lastName, email, phone }) {
  // 1. Валідація обов'язкових полів
  if (!firstName || !lastName) {
    throw new Error("Ім'я та прізвище читача є обов'язковими.");
  }

  // 2. Валідація формату email та телефону до звернення до БД
  if (email && !EMAIL_REGEX.test(email)) {
    throw new Error('Некоректний формат електронної пошти.');
  }

  if (phone && !PHONE_REGEX.test(phone)) {
    throw new Error('Некоректний формат номера телефону (очікується 10–15 цифр, можна з +).');
  }

  try {
    // 3. Виконання всередині інтерактивної транзакції:
    // якщо всередині виникне помилка (наприклад, дублікат email),
    // PostgreSQL автоматично виконає ROLLBACK.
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
    // P2002 — стандартний код помилки Prisma при порушенні UNIQUE-обмеження в PostgreSQL
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new Error('ROLLBACK: Читач із таким email вже існує в базі даних.');
    }
    throw error;
  }
}

module.exports = {
  registerReader,
};