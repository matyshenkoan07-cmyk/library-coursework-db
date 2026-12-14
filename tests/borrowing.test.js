const { BorrowingService } = require('../src/services/borrowingService');
const { prisma } = require('../src/repositories/borrowingRepository');
const { toDateOnly } = require('../src/utils/dates');

let seq = 0;
const iso = (d) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);
const day = (offset = 0) => iso(new Date(toDateOnly().getTime() + offset * 86400000));

const createReader = (over = {}) => {
  seq += 1;
  return prisma.reader.create({
    data: { reader_first_name: 'Тест', reader_last_name: `Читач${seq}`, email: `r${seq}@test.com`, ...over },
  });
};

const createCopy = async (copyOver = {}, bookOver = {}) => {
  seq += 1;
  const book = await prisma.book.create({ data: { title: `Книга ${seq}`, isbn: `ISBN-${seq}`, ...bookOver } });
  return prisma.copy.create({ data: { book_id: book.book_id, status: 'available', ...copyOver } });
};

async function createLoan({ readerId, copyId, borrow, due, ret = null }) {
  const loan = await prisma.borrowing.create({
    data: {
      reader_id: readerId,
      copy_id: copyId,
      borrow_date: new Date(borrow),
      due_date: new Date(due),
      return_date: ret ? new Date(ret) : null,
    },
  });
  await prisma.copy.update({ where: { copy_id: copyId }, data: { status: ret ? 'available' : 'borrowed' } });
  return loan;
}

const statusOf = async (copyId) => (await prisma.copy.findUnique({ where: { copy_id: copyId } })).status;

describe('Borrowing Module (Integration Tests)', () => {
  const service = new BorrowingService();

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE review, fine, borrowing, book_author, "copy", reader, author, book RESTART IDENTITY CASCADE'
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // ── 1. CREATE & ROLLBACK ──
  test('CREATE: видача кількох книг створює записи та змінює статус примірників на borrowed', async () => {
    const reader = await createReader();
    const copies = [await createCopy(), await createCopy()];

    const result = await service.issueBooksToReader(reader.reader_id, copies.map((c) => c.copy_id), day(14));

    expect(result).toHaveLength(2);
    expect(result[0].reader.reader_id).toBe(reader.reader_id);
    expect(result[0].copy.book.title).toBeDefined();
    expect(await statusOf(copies[0].copy_id)).toBe('borrowed');
    expect(await statusOf(copies[1].copy_id)).toBe('borrowed');
  });

  test('ROLLBACK: при збої (недоступний примірник або заблокований читач) транзакція відкочується', async () => {
    const reader = await createReader();
    const good = await createCopy();
    const discarded = await createCopy({ status: 'discarded' });

    await expect(
      service.issueBooksToReader(reader.reader_id, [good.copy_id, discarded.copy_id], day(14))
    ).rejects.toThrow('недоступний');

    const blocked = await createReader({ status: 'blocked' });
    await expect(service.issueBookToReader(blocked.reader_id, good.copy_id, day(14))).rejects.toThrow('заблокований');

    expect(await prisma.borrowing.count()).toBe(0);
    expect(await statusOf(good.copy_id)).toBe('available');
  });

  test('CREATE & RACE: ліміт 5 книг та одночасна видача одного примірника двом читачам', async () => {
    const reader = await createReader();
    for (let i = 0; i < 5; i += 1) {
      await service.issueBookToReader(reader.reader_id, (await createCopy()).copy_id, day(14));
    }
    await expect(
      service.issueBookToReader(reader.reader_id, (await createCopy()).copy_id, day(14))
    ).rejects.toThrow('Перевищено ліміт');

    const [r1, r2] = [await createReader(), await createReader()];
    const copy = await createCopy();
    const results = await Promise.allSettled([
      service.issueBookToReader(r1.reader_id, copy.copy_id, day(14)),
      service.issueBookToReader(r2.reader_id, copy.copy_id, day(14)),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.borrowing.count({ where: { copy_id: copy.copy_id, return_date: null } })).toBe(1);
  });

  // ── 2. UPDATE (FOR UPDATE) ──
  test('UPDATE: вчасне повернення без штрафу, прострочене — зі штрафом, повторне — відхиляється', async () => {
    const reader = await createReader();
    const [c1, c2] = [await createCopy(), await createCopy()];
    const onTime = await createLoan({ readerId: reader.reader_id, copyId: c1.copy_id, borrow: '2026-12-01', due: '2026-12-05' });
    const overdue = await createLoan({ readerId: reader.reader_id, copyId: c2.copy_id, borrow: '2026-12-01', due: '2026-12-05' });

    const res1 = await service.processBookReturn(onTime.borrowing_id, new Date('2026-12-05T12:00:00Z'));
    expect(res1.fine).toBeNull();
    expect(await statusOf(c1.copy_id)).toBe('available');

    const res2 = await service.processBookReturn(overdue.borrowing_id, '2026-12-08');
    expect(Number(res2.fine.amount)).toBe(15.0);
    await expect(service.processBookReturn(overdue.borrowing_id, '2026-12-09')).rejects.toThrow('вже була повернута');
  });

  test('RACE UPDATE: два паралельні повернення — успішне лише одне, штраф один', async () => {
    const reader = await createReader();
    const copy = await createCopy();
    const loan = await createLoan({ readerId: reader.reader_id, copyId: copy.copy_id, borrow: '2026-12-01', due: '2026-12-05' });

    const results = await Promise.allSettled([
      service.processBookReturn(loan.borrowing_id, '2026-12-08'),
      service.processBookReturn(loan.borrowing_id, '2026-12-08'),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.fine.count()).toBe(1);
  });

  // ── 3. HARD DELETE ──
  test('DELETE: видалення помилкової видачі повертає примірник у available, закриту видалити не можна', async () => {
    const reader = await createReader();
    const [c1, c2] = [await createCopy(), await createCopy()];
    const active = await service.issueBookToReader(reader.reader_id, c1.copy_id, day(14));

    await service.cancelBorrowing(active.borrowing_id);
    expect(await statusOf(c1.copy_id)).toBe('available');

    const closed = await createLoan({
      readerId: reader.reader_id,
      copyId: c2.copy_id,
      borrow: '2026-12-01',
      due: '2026-12-05',
      ret: '2026-12-04',
    });
    await expect(service.cancelBorrowing(closed.borrowing_id)).rejects.toThrow('закриту історію');
  });

  // ── 4. SELECT #1 & #2 ──
  test('SELECT #1: активні видачі з JOIN-даними та пагінацією', async () => {
    const reader = await createReader();
    const loans = [];
    for (let i = 0; i < 3; i += 1) {
      loans.push(await createLoan({ readerId: reader.reader_id, copyId: (await createCopy()).copy_id, borrow: day(-2), due: day(7) }));
    }

    const page1 = await service.listActiveBorrowings(1, 2);
    const page2 = await service.listActiveBorrowings(2, 2);

    expect(page1).toHaveLength(2);
    expect(page1[0].copy.book.title).toBeDefined();
    expect([...page1, ...page2].map((b) => b.borrowing_id)).toEqual(loans.map((l) => l.borrowing_id));
  });

  test('SELECT #2: історія примірника від новіших до старіших зі штрафом', async () => {
    const [r1, r2] = [await createReader(), await createReader()];
    const copy = await createCopy();
    const first = await createLoan({ readerId: r1.reader_id, copyId: copy.copy_id, borrow: '2026-01-01', due: '2026-01-10', ret: '2026-01-12' });
    await prisma.fine.create({ data: { borrowing_id: first.borrowing_id, amount: 10 } });
    await createLoan({ readerId: r2.reader_id, copyId: copy.copy_id, borrow: '2026-02-01', due: '2026-02-10', ret: '2026-02-05' });

    const history = await service.fetchCopyHistory(copy.copy_id);

    expect(history).toHaveLength(2);
    expect(iso(history[0].borrow_date)).toBe('2026-02-01');
    expect(history[1].fine).not.toBeNull();
  });

  // ── 5. ANALYTICS ──
  test('ANALYTICS: щомісячний звіт рахує агрегації та фільтрує через HAVING', async () => {
    const [r1, r2] = [await createReader(), await createReader()];
    const [a1, a2, b1] = [await createCopy(), await createCopy(), await createCopy()];
    const l1 = await createLoan({ readerId: r1.reader_id, copyId: a1.copy_id, borrow: '2026-01-05', due: '2026-01-10', ret: '2026-01-12' });
    await createLoan({ readerId: r1.reader_id, copyId: a2.copy_id, borrow: '2026-01-10', due: '2026-01-20', ret: '2026-01-14' });
    await createLoan({ readerId: r2.reader_id, copyId: b1.copy_id, borrow: '2026-01-20', due: '2026-01-30', ret: '2026-01-21' });
    await prisma.fine.create({ data: { borrowing_id: l1.borrowing_id, amount: 10 } });
    await createLoan({ readerId: r2.reader_id, copyId: b1.copy_id, borrow: '2026-02-03', due: '2026-02-20' });

    const [feb, jan] = await service.getMonthlyAnalytics(1);
    expect(feb).toMatchObject({ total_borrowings: 1, total_fines_amount: 0, avg_hold_days: null });
    expect(jan).toMatchObject({ total_borrowings: 3, unique_readers: 2, distinct_books: 3, total_fines_amount: 10, avg_hold_days: 4 });

    const filtered = await service.getMonthlyAnalytics(2);
    expect(filtered).toHaveLength(1);
    expect(iso(filtered[0].borrow_month)).toBe('2026-01-01');
  });

  // ── 6. DB CONSTRAINTS ──
  test('DB CONSTRAINTS: унікальний частковий індекс та CHECK на дати', async () => {
    const [r1, r2] = [await createReader(), await createReader()];
    const copy = await createCopy();
    await createLoan({ readerId: r1.reader_id, copyId: copy.copy_id, borrow: '2026-12-01', due: '2026-12-10' });

    await expect(
      prisma.borrowing.create({
        data: { reader_id: r2.reader_id, copy_id: copy.copy_id, borrow_date: new Date('2026-12-02'), due_date: new Date('2026-12-12') },
      })
    ).rejects.toThrow();

    await expect(
      prisma.borrowing.create({
        data: { reader_id: r1.reader_id, copy_id: (await createCopy()).copy_id, borrow_date: new Date('2026-12-10'), due_date: new Date('2026-12-01') },
      })
    ).rejects.toThrow();
  });
});