const { PrismaClient } = require('@prisma/client');
const {
  registerReader,
  payFineAndUnlockReader,
  softDeleteReader,
  getActiveReaders,
  getReaderWithFines,
  getReadersDisciplineRanking,
} = require('../src/services/readerFineService');

const prisma = new PrismaClient();

describe('Reader & Fine Service (Сценарії 1–5 + обробка помилок)', () => {
  beforeAll(async () => {
    await prisma.fine.deleteMany();
    await prisma.borrowing.deleteMany();
    await prisma.review.deleteMany();
    await prisma.copy.deleteMany();
    await prisma.book_author.deleteMany();
    await prisma.book.deleteMany();
    await prisma.author.deleteMany();
    await prisma.reader.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  test('1. Create: реєструє читача з першою видачею (reader + borrowing + copy) та робить ROLLBACK при помилках', async () => {
    const initialBook = await prisma.book.create({
      data: { title: 'Кобзар', isbn: '978-966-01-0001-5', year_of_publication: 2020 },
    });
    const initialCopy = await prisma.copy.create({
      data: { book_id: initialBook.book_id, status: 'available' },
    });

    const reader = await registerReader(prisma, {
      firstName: 'Олена',
      lastName: 'Коваленко',
      email: 'olena@kpi.ua',
      phone: '+380671234567',
      copyId: initialCopy.copy_id,
    });

    expect(reader.reader_id).toBeDefined();
    expect(reader.status).toBe('active');
    expect(reader.version).toBe(1);
    expect(reader.borrowing).toHaveLength(1);
    expect(reader.borrowing[0].copy_id).toBe(initialCopy.copy_id);
    expect(reader.borrowing[0].copy.book.title).toBe('Кобзар');

    const updatedCopy = await prisma.copy.findUnique({ where: { copy_id: initialCopy.copy_id } });
    expect(updatedCopy.status).toBe('borrowed');
    expect(updatedCopy.version).toBe(2);

    // Спроба зареєструвати читача на вже зайнятий примірник -> повний ROLLBACK
    await expect(
      registerReader(prisma, {
        firstName: 'Андрій',
        lastName: 'Савченко',
        email: 'andrii@kpi.ua',
        phone: '+380679998877',
        copyId: initialCopy.copy_id,
      })
    ).rejects.toThrow('ROLLBACK');

    const rolledBackReader = await prisma.reader.findFirst({ where: { email: 'andrii@kpi.ua' } });
    expect(rolledBackReader).toBeNull();

    // Дублікат email -> повний ROLLBACK
    await expect(
      registerReader(prisma, {
        firstName: 'Дублікат',
        lastName: 'Тест',
        email: 'olena@kpi.ua',
        phone: '+380991112233',
      })
    ).rejects.toThrow('ROLLBACK');
  });

  test('2. Update: оплата штрафу з Optimistic Locking (version) та перевіркою прострочень', async () => {
    const foundReader = await prisma.reader.findFirst({
      where: { email: 'olena@kpi.ua', deleted_at: null },
    });

    const reader = await prisma.reader.update({
      where: { reader_id: foundReader.reader_id },
      data: { status: 'blocked' },
    });

    const book = await prisma.book.create({
      data: { title: 'Бази даних', isbn: '978-966-01-1111-1', year_of_publication: 2024 },
    });

    const copy1 = await prisma.copy.create({ data: { book_id: book.book_id } });
    const copy2 = await prisma.copy.create({ data: { book_id: book.book_id } });

    const borrowing1 = await prisma.borrowing.create({
      data: {
        copy_id: copy1.copy_id,
        reader_id: reader.reader_id,
        borrow_date: new Date('2026-10-01'),
        due_date: new Date('2026-10-15'),
        return_date: new Date('2026-10-20'),
      },
    });

    const fine = await prisma.fine.create({
      data: { borrowing_id: borrowing1.borrowing_id, amount: 120.0, is_paid: false },
    });

    const overdueBorrowing = await prisma.borrowing.create({
      data: {
        copy_id: copy2.copy_id,
        reader_id: reader.reader_id,
        borrow_date: new Date('2026-11-01'),
        due_date: new Date('2026-11-15'),
        return_date: null,
      },
    });

    // Конфлікт версій (version = 999) -> ROLLBACK
    await expect(
      payFineAndUnlockReader(prisma, {
        fineId: fine.fine_id,
        readerId: reader.reader_id,
        expectedVersion: 999,
      })
    ).rejects.toThrow('Optimistic Lock');

    const fineAfterConflict = await prisma.fine.findUnique({ where: { fine_id: fine.fine_id } });
    expect(fineAfterConflict.is_paid).toBe(false);

    // Оплата з правильною версією, але є інша прострочена книга -> статус лишається blocked
    const resWithOverdue = await payFineAndUnlockReader(prisma, {
      fineId: fine.fine_id,
      readerId: reader.reader_id,
      expectedVersion: reader.version,
    });

    expect(resWithOverdue.fine.is_paid).toBe(true);
    expect(resWithOverdue.overdueBorrowingsCount).toBe(1);
    expect(resWithOverdue.reader.status).toBe('blocked');
    expect(resWithOverdue.reader.version).toBe(reader.version + 1);

    // Повертаємо прострочену книгу для наступних тестів
    await prisma.borrowing.update({
      where: { borrowing_id: overdueBorrowing.borrowing_id },
      data: { return_date: new Date('2026-12-01') },
    });
    await prisma.reader.update({
      where: { reader_id: reader.reader_id },
      data: { status: 'active' },
    });
  });

  test('3. SELECT: активні читачі (skip/take) та читач зі штрафами (JOIN)', async () => {
    const activeList = await getActiveReaders(prisma, { skip: 0, take: 5 });
    expect(activeList.total).toBe(1);
    expect(activeList.data[0].email).toBe('olena@kpi.ua');

    const profileWithFines = await getReaderWithFines(prisma, activeList.data[0].reader_id);
    expect(profileWithFines.fines).toHaveLength(1);
    expect(profileWithFines.fines[0].book_title).toBe('Бази даних');
  });

  test('4. Delete: Soft Delete приховує читача і дозволяє повторно зареєструвати той самий email', async () => {
    const tempReader = await registerReader(prisma, {
      firstName: 'Іван',
      lastName: 'Мельник',
      email: 'ivan@kpi.ua',
      phone: '+380501112233',
    });

    const deleted = await softDeleteReader(prisma, tempReader.reader_id);
    expect(deleted.deleted_at).not.toBeNull();

    const recreated = await registerReader(prisma, {
      firstName: 'Іван',
      lastName: 'Новий',
      email: 'ivan@kpi.ua',
      phone: '+380501112233',
    });

    expect(recreated.reader_id).not.toBe(tempReader.reader_id);
    expect(recreated.deleted_at).toBeNull();
  });

  test('5. Аналітика: рейтинг дисципліни читачів (CTE + COUNT, SUM + CASE)', async () => {
    const book = await prisma.book.findFirst();
    const copy3 = await prisma.copy.create({ data: { book_id: book.book_id } });
    const copy4 = await prisma.copy.create({ data: { book_id: book.book_id } });

    const exemplaryReader = await registerReader(prisma, {
      firstName: 'Марія',
      lastName: 'Бондаренко',
      email: 'maria@kpi.ua',
      phone: '+380631112233',
    });

    await prisma.borrowing.create({
      data: {
        copy_id: copy3.copy_id,
        reader_id: exemplaryReader.reader_id,
        borrow_date: new Date('2026-11-01'),
        due_date: new Date('2026-11-15'),
        return_date: new Date('2026-11-10'),
      },
    });

    const violatorReader = await registerReader(prisma, {
      firstName: 'Тарас',
      lastName: 'Шевченко',
      email: 'taras@kpi.ua',
      phone: '+380931112233',
    });

    const lateBorrowing = await prisma.borrowing.create({
      data: {
        copy_id: copy4.copy_id,
        reader_id: violatorReader.reader_id,
        borrow_date: new Date('2026-11-01'),
        due_date: new Date('2026-11-10'),
        return_date: new Date('2026-11-20'),
      },
    });

    await prisma.fine.create({
      data: {
        borrowing_id: lateBorrowing.borrowing_id,
        amount: 200.0,
        is_paid: false,
      },
    });

    const ranking = await getReadersDisciplineRanking(prisma);

    // У рейтинг потрапляють 4 активні читачі: перший "Іван Мельник" видалений через Soft Delete,
    // а в статистиці присутній перереєстрований "Іван Новий" із тим самим email (byEmail['ivan@kpi.ua'])
    expect(ranking).toHaveLength(4);

    const byEmail = Object.fromEntries(ranking.map((r) => [r.email, r]));

    expect(byEmail['maria@kpi.ua'].discipline_segment).toBe('Зразковий читач');
    expect(byEmail['olena@kpi.ua'].discipline_segment).toBe('Задовільно (штрафи погашені)');
    expect(byEmail['olena@kpi.ua'].total_fines_amount).toBe(120);
    expect(byEmail['ivan@kpi.ua'].discipline_segment).toBe('Новачок (без видач)');
    expect(byEmail['taras@kpi.ua'].discipline_segment).toBe('Порушник (є несплачені штрафи)');
    expect(byEmail['taras@kpi.ua'].total_fines_amount).toBe(200);
  });

  test('6. Валідація та помилки: невалідний email/телефон і заборона видалення читача з неповерненою книгою чи штрафом', async () => {
    await expect(
      registerReader(prisma, {
        firstName: 'Тест',
        lastName: 'Помилка',
        email: 'invalid-email-format',
        phone: '+380671110000',
      })
    ).rejects.toThrow('Некоректний формат електронної пошти');

    await expect(
      registerReader(prisma, {
        firstName: 'Тест',
        lastName: 'Помилка',
        email: 'valid@kpi.ua',
        phone: '123',
      })
    ).rejects.toThrow('Некоректний формат номера телефону');

    // Читач із неповерненою книгою (Олена має активну видачу "Кобзар" із Тесту 1)
    const olena = await prisma.reader.findFirst({ where: { email: 'olena@kpi.ua', deleted_at: null } });
    await expect(softDeleteReader(prisma, olena.reader_id)).rejects.toThrow(
      'у нього є неповернуті книги'
    );

    // Читач із неоплаченим штрафом (Тарас із Тесту 5)
    const taras = await prisma.reader.findFirst({ where: { email: 'taras@kpi.ua', deleted_at: null } });
    await expect(softDeleteReader(prisma, taras.reader_id)).rejects.toThrow(
      'у нього є неоплачені штрафи'
    );
  });
});