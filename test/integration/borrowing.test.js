const { BorrowingService } = require('../../src/services/borrowingService');
const { resetDatabase, prisma } = require('../setup');

describe('Borrowing Module (Unit & Integration Tests)', () => {
  const service = new BorrowingService();

  beforeEach(async () => {
    await resetDatabase();
  });

  test('Unit: коректний розрахунок суми штрафу при простроченні', () => {
    expect(service.calculateFineAmount('2026-10-01', '2026-10-05')).toBe(20.0);
    expect(service.calculateFineAmount('2026-10-10', '2026-10-05')).toBe(0);
  });

  test('Integration (CREATE): успішна видача книги оновлює статус примірника на borrowed', async () => {
    const reader = await prisma.reader.create({
      data: { reader_first_name: 'Олександра', reader_last_name: 'Кондратюк', email: 'alex@test.com' },
    });
    const book = await prisma.book.create({
      data: { title: 'Clean Code', isbn: '978-0132350884', year_of_publication: 2008 },
    });
    const copy = await prisma.copy.create({
      data: { book_id: book.book_id, condition: 'new', status: 'available' },
    });

    const result = await service.issueBookToReader(reader.reader_id, copy.copy_id, '2026-12-30');
    expect(result.borrowing_id).toBeDefined();

    const updatedCopy = await prisma.copy.findUnique({ where: { copy_id: copy.copy_id } });
    expect(updatedCopy.status).toBe('borrowed');
  });

  test('Integration (ROLLBACK): заблокований читач не може взяти книгу, стан БД не змінюється', async () => {
    const blockedReader = await prisma.reader.create({
      data: { reader_first_name: 'Каріна', reader_last_name: 'Осадча', status: 'blocked' },
    });
    const book = await prisma.book.create({
      data: { title: '1984', isbn: '978-0451524935', year_of_publication: 1949 },
    });
    const copy = await prisma.copy.create({
      data: { book_id: book.book_id, status: 'available' },
    });

    await expect(
      service.issueBookToReader(blockedReader.reader_id, copy.copy_id, '2026-12-30')
    ).rejects.toThrow('Читач заблокований');

    expect(await prisma.borrowing.count()).toBe(0);
    const untouchedCopy = await prisma.copy.findUnique({ where: { copy_id: copy.copy_id } });
    expect(untouchedCopy.status).toBe('available');
  });

  test('Integration (UPDATE + FOR UPDATE): повернення після терміну створює штраф і звільняє примірник', async () => {
    const reader = await prisma.reader.create({
      data: { reader_first_name: 'Анастасія', reader_last_name: 'Матюшенко' },
    });
    const book = await prisma.book.create({
      data: { title: 'Кобзар', isbn: '978-966-03-8000-0', year_of_publication: 1840 },
    });
    const copy = await prisma.copy.create({
      data: { book_id: book.book_id, status: 'borrowed' },
    });
    const borrowing = await prisma.borrowing.create({
      data: {
        reader_id: reader.reader_id,
        copy_id: copy.copy_id,
        borrow_date: new Date('2026-12-01'),
        due_date: new Date('2026-12-05'),
      },
    });

    const { fine } = await service.processBookReturn(borrowing.borrowing_id, '2026-12-08');
    expect(Number(fine.amount)).toBe(15.0);

    const updatedCopy = await prisma.copy.findUnique({ where: { copy_id: copy.copy_id } });
    expect(updatedCopy.status).toBe('available');
  });

  test('Integration (HARD DELETE): видалення помилкової видачі повертає примірник у available', async () => {
    const reader = await prisma.reader.create({
      data: { reader_first_name: 'Тест', reader_last_name: 'Читач' },
    });
    const book = await prisma.book.create({
      data: { title: 'Dune', isbn: '978-0441172719', year_of_publication: 1965 },
    });
    const copy = await prisma.copy.create({
      data: { book_id: book.book_id, status: 'borrowed' },
    });
    const borrowing = await prisma.borrowing.create({
      data: {
        reader_id: reader.reader_id,
        copy_id: copy.copy_id,
        due_date: new Date('2026-12-30'),
      },
    });

    await service.cancelBorrowing(borrowing.borrowing_id);

    expect(await prisma.borrowing.count()).toBe(0);
    const updatedCopy = await prisma.copy.findUnique({ where: { copy_id: copy.copy_id } });
    expect(updatedCopy.status).toBe('available');
  });

  test('Integration (SELECT & Analytics): вибірка активних видач та щомісячний звіт працюють коректно', async () => {
    const reader = await prisma.reader.create({
      data: { reader_first_name: 'Олександра', reader_last_name: 'Кондратюк' },
    });
    const book = await prisma.book.create({
      data: { title: 'Refactoring', isbn: '978-0134757599', year_of_publication: 2018 },
    });
    const copy = await prisma.copy.create({
      data: { book_id: book.book_id, status: 'available' },
    });

    await service.issueBookToReader(reader.reader_id, copy.copy_id, '2026-12-30');

    const active = await service.listActiveBorrowings(1, 10);
    expect(active).toHaveLength(1);
    expect(active[0].copy.book.title).toBe('Refactoring');

    const history = await service.fetchCopyHistory(copy.copy_id);
    expect(history).toHaveLength(1);

    const report = await service.getMonthlyAnalytics(1);
    expect(report).toHaveLength(1);
    expect(report[0].total_borrowings).toBe(1);
  });
});