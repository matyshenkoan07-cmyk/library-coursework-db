const { BookService } = require('../src/services/bookService');
const { prisma } = require('../src/repositories/bookRepository');

let seq = 0;
const createAuthor = (over = {}) => {
  seq += 1;
  return prisma.author.create({
    data: { author_first_name: 'Ім\u2019я', author_last_name: `Автор${seq}`, country: 'Україна', ...over },
  });
};
const createReader = () => {
  seq += 1;
  return prisma.reader.create({
    data: { reader_first_name: 'Тест', reader_last_name: `Читач${seq}`, email: `r${seq}@test.com` },
  });
};
const createBook = (over = {}) => {
  seq += 1;
  return prisma.book.create({ data: { title: `Книга ${seq}`, isbn: `ISBN-${seq}`, ...over } });
};
const createCopy = (bookId, over = {}) => prisma.copy.create({ data: { book_id: bookId, ...over } });
const link = (bookId, authorId) => prisma.book_author.create({ data: { book_id: bookId, author_id: authorId } });
const loan = (copyId, readerId, borrow, ret = null) =>
  prisma.borrowing.create({
    data: {
      copy_id: copyId,
      reader_id: readerId,
      borrow_date: new Date(borrow),
      due_date: new Date(borrow),
      return_date: ret ? new Date(ret) : null,
    },
  });

describe('Book module (Integration Tests)', () => {
  const service = new BookService();

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE review, fine, borrowing, book_author, "copy", reader, author, book RESTART IDENTITY CASCADE'
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // ── CREATE ──
  test('CREATE: книга + автори + примірники в одній транзакції', async () => {
    const a1 = await createAuthor();
    const a2 = await createAuthor();
    const book = await service.createBook({
      title: 'Нова книга', isbn: '978-1', yearOfPublication: 2020,
      authorIds: [a1.author_id, a2.author_id], copiesCount: 3, condition: 'нова',
    });
    expect(book.book_author).toHaveLength(2);
    expect(book.copy).toHaveLength(3);
    expect(book.copy.every((c) => c.status === 'available' && c.condition === 'нова')).toBe(true);
  });

  test('CREATE ROLLBACK: неіснуючий автор або дубль ISBN — нічого не створюється', async () => {
    const a = await createAuthor();
    await expect(
      service.createBook({ title: 'X', isbn: 'R1', authorIds: [a.author_id, 9999], copiesCount: 2 })
    ).rejects.toThrow('не знайдені');
    expect(await prisma.book.count()).toBe(0);
    expect(await prisma.copy.count()).toBe(0);

    await service.createBook({ title: 'A', isbn: 'DUP', authorIds: [a.author_id] });
    await expect(
      service.createBook({ title: 'B', isbn: 'DUP', authorIds: [a.author_id], copiesCount: 2 })
    ).rejects.toThrow('вже існує');
    expect(await prisma.book.count()).toBe(1);
    expect(await prisma.copy.count()).toBe(1);
  });

  test('CREATE: ISBN архівної книги дає окреме повідомлення', async () => {
    const a = await createAuthor();
    await createBook({ isbn: 'ARCH', deleted_at: new Date() });
    await expect(service.createBook({ title: 'B', isbn: 'ARCH', authorIds: [a.author_id] })).rejects.toThrow('архіві');
  });

  // ── UPDATE ──
  test('UPDATE: оновлення книги; архівну книгу редагувати заборонено', async () => {
    const book = await createBook();
    const updated = await service.updateBook(book.book_id, { title: '  Змінена  ', yearOfPublication: 1999 });
    expect(updated.title).toBe('Змінена');
    expect(updated.year_of_publication).toBe(1999);

    const archived = await createBook({ deleted_at: new Date() });
    await expect(service.updateBook(archived.book_id, { title: 'Z' })).rejects.toThrow('Архівну');
    await expect(service.updateBook(9999, { title: 'Z' })).rejects.toThrow('не знайдено');
  });

  test('UPDATE: відгук — власний, не на архівну книгу', async () => {
    const book = await createBook();
    const reader = await createReader();
    const other = await createReader();
    const review = await prisma.review.create({ data: { rating: 3, book_id: book.book_id, reader_id: reader.reader_id } });

    const upd = await service.updateReview(review.review_id, { rating: 5, comment: 'Чудово' }, reader.reader_id);
    expect(upd.rating).toBe(5);
    await expect(service.updateReview(review.review_id, { rating: 4 }, other.reader_id)).rejects.toThrow('власний');

    await prisma.book.update({ where: { book_id: book.book_id }, data: { deleted_at: new Date() } });
    await expect(service.updateReview(review.review_id, { rating: 1 })).rejects.toThrow('архівну');
  });

  // ── DELETE ──
  test('SOFT DELETE: книга архівується, рядок і примірники лишаються; повторно / з активною видачею — помилка', async () => {
    const book = await createBook();
    const copy = await createCopy(book.book_id);
    const reader = await createReader();
    const active = await loan(copy.copy_id, reader.reader_id, '2026-01-01');

    await expect(service.archiveBook(book.book_id)).rejects.toThrow('на руках');

    await prisma.borrowing.update({ where: { borrowing_id: active.borrowing_id }, data: { return_date: new Date('2026-01-02') } });
    const archived = await service.archiveBook(book.book_id);
    expect(archived.deleted_at).not.toBeNull();
    expect(await prisma.copy.count({ where: { book_id: book.book_id } })).toBe(1);
    await expect(service.archiveBook(book.book_id)).rejects.toThrow('вже в архіві');
  });

  test('HARD DELETE: некоректний відгук видаляється фізично', async () => {
    const book = await createBook();
    const reader = await createReader();
    const review = await prisma.review.create({ data: { rating: 1, book_id: book.book_id, reader_id: reader.reader_id } });

    expect(await service.deleteIncorrectReview(review.review_id)).toEqual({ deletedId: review.review_id });
    expect(await prisma.review.count()).toBe(0);
    await expect(service.deleteIncorrectReview(review.review_id)).rejects.toThrow('не знайдено');
  });

  // ── SELECT ──
  test('SELECT #1: пошук ILIKE за назвою/автором, пагінація, архівні приховані, % екранується', async () => {
    const shevchenko = await createAuthor({ author_first_name: 'Тарас', author_last_name: 'Шевченко' });
    const b1 = await createBook({ title: 'Кобзар' });
    const b2 = await createBook({ title: 'Гайдамаки' });
    const b3 = await createBook({ title: '100% правда' });
    const hidden = await createBook({ title: 'Кобзар архівний', deleted_at: new Date() });
    await link(b1.book_id, shevchenko.author_id);
    await link(b2.book_id, shevchenko.author_id);
    await link(hidden.book_id, shevchenko.author_id);

    const byAuthor = await service.searchBooks('шевч', 1, 1);
    expect(byAuthor.total).toBe(2);
    expect(byAuthor.totalPages).toBe(2);
    expect(byAuthor.items).toHaveLength(1);
    expect(byAuthor.items[0].title).toBe('Гайдамаки');
    expect(byAuthor.items[0].authors).toContain('Тарас Шевченко');

    expect((await service.searchBooks('КОБЗАР')).items.map((i) => i.book_id)).toEqual([b1.book_id]);
    expect((await service.searchBooks('100%')).items.map((i) => i.book_id)).toEqual([b3.book_id]);
    expect((await service.searchBooks('%')).total).toBe(1); // лише книга зі знаком %
  });

  test('SELECT #2: картка книги з авторами й відгуками', async () => {
    const a1 = await createAuthor({ author_last_name: 'Аааа' });
    const a2 = await createAuthor({ author_last_name: 'Яяяя' });
    const book = await createBook();
    await link(book.book_id, a1.author_id);
    await link(book.book_id, a2.author_id);
    const r1 = await createReader();
    const r2 = await createReader();
    await prisma.review.create({ data: { rating: 5, comment: 'ок', book_id: book.book_id, reader_id: r1.reader_id } });
    await prisma.review.create({ data: { rating: 2, book_id: book.book_id, reader_id: r2.reader_id } });

    const card = await service.getBookCard(book.book_id);
    expect(card.authors.map((a) => a.last_name)).toEqual(['Аааа', 'Яяяя']);
    expect(card.reviews_count).toBe(2);
    expect(card.average_rating).toBe(3.5);

    const bare = await createBook();
    const bareCard = await service.getBookCard(bare.book_id);
    expect(bareCard.authors).toEqual([]);
    expect(bareCard.average_rating).toBeNull();

    await prisma.book.update({ where: { book_id: bare.book_id }, data: { deleted_at: new Date() } });
    await expect(service.getBookCard(bare.book_id)).rejects.toThrow('не знайдено');
  });

  // ── АНАЛІТИКА ──
  test('АНАЛІТИКА: топ-3 за країною автора (CTE + ROW_NUMBER), співавтори з однієї країни не дублюють видачі', async () => {
    const ua1 = await createAuthor({ country: 'Україна' });
    const ua2 = await createAuthor({ country: 'Україна' });
    const us = await createAuthor({ country: 'США' });
    const reader = await createReader();

    const books = [];
    for (let i = 0; i < 4; i += 1) books.push(await createBook({ title: `UA ${i}` }));
    await link(books[0].book_id, ua1.author_id);
    await link(books[0].book_id, ua2.author_id); // співавтор з тієї ж країни
    for (const b of books.slice(1)) await link(b.book_id, ua1.author_id);
    const usBook = await createBook({ title: 'US' });
    await link(usBook.book_id, us.author_id);

    const counts = [3, 2, 1, 1];
    for (let i = 0; i < books.length; i += 1) {
      const copy = await createCopy(books[i].book_id);
      for (let k = 0; k < counts[i]; k += 1) await loan(copy.copy_id, reader.reader_id, `2026-0${k + 1}-01`, `2026-0${k + 1}-02`);
    }
    await loan((await createCopy(usBook.book_id)).copy_id, reader.reader_id, '2026-05-01', '2026-05-02');

    const rows = await service.getTopBooks('country', 3);
    const ua = rows.filter((r) => r.country === 'Україна');
    expect(ua.map((r) => [r.rank, r.borrow_count])).toEqual([[1, 3], [2, 2], [3, 1]]);
    expect(ua[0].title).toBe('UA 0');
    expect(rows.filter((r) => r.country === 'США')).toHaveLength(1);
  });

  test('АНАЛІТИКА: топ-3 за роками', async () => {
    const reader = await createReader();
    const books = [await createBook(), await createBook(), await createBook(), await createBook()];
    const copies = [];
    for (const b of books) copies.push(await createCopy(b.book_id));
    const plan = [[0, 2025, 2], [1, 2025, 1], [2, 2025, 1], [3, 2025, 1], [3, 2026, 1]];
    for (const [i, year, n] of plan) {
      for (let k = 0; k < n; k += 1) await loan(copies[i].copy_id, reader.reader_id, `${year}-0${k + 1}-10`, `${year}-0${k + 1}-11`);
    }
    const rows = await service.getTopBooks('year', 3);
    expect(rows.filter((r) => r.borrow_year === 2025)).toHaveLength(3);
    expect(rows.filter((r) => r.borrow_year === 2025)[0].book_id).toBe(books[0].book_id);
    expect(rows.filter((r) => r.borrow_year === 2026)).toHaveLength(1);
    expect(rows[0].borrow_year).toBe(2026); // новіші роки першими
  });
});
