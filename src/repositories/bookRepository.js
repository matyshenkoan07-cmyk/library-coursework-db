const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

// Екранування спецсимволів LIKE/ILIKE (%, _, \), щоб ввід користувача шукався як звичайний текст
const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&');

class BookRepository {
  // 1. CREATE: нова книга + прив'язка авторів (book_author) + перші примірники (copy) в одній транзакції
  async createBookWithCopies({ title, isbn, yearOfPublication, authorIds, copiesCount, condition }) {
    try {
      return await prisma.$transaction(async (tx) => {
        const authors = await tx.author.findMany({ where: { author_id: { in: authorIds } } });
        if (authors.length !== authorIds.length) {
          throw new Error('Один або кілька авторів не знайдені');
        }

        const existing = await tx.book.findUnique({ where: { isbn } });
        if (existing) {
          throw new Error(
            existing.deleted_at
              ? 'Книга з таким ISBN є в архіві; відновіть її замість створення нової'
              : 'Книга з таким ISBN вже існує'
          );
        }

        const book = await tx.book.create({
          data: { title, isbn, year_of_publication: yearOfPublication ?? null },
        });

        await tx.book_author.createMany({
          data: authorIds.map((authorId) => ({ book_id: book.book_id, author_id: authorId })),
        });

        await tx.copy.createMany({
          data: Array.from({ length: copiesCount }, () => ({
            book_id: book.book_id,
            condition: condition ?? null,
            status: 'available',
          })),
        });

        return await tx.book.findUnique({
          where: { book_id: book.book_id },
          include: {
            book_author: { include: { author: true } },
            copy: { orderBy: { copy_id: 'asc' } },
          },
        });
      });
    } catch (e) {
      // гонка двох одночасних створень з однаковим ISBN: UNIQUE повертає P2002
      if (e.code === 'P2002') throw new Error('Книга з таким ISBN вже існує');
      // порушення CHECK (наприклад, рік у майбутньому) — повідомлення від БД про constraint
      if (/check constraint/i.test(e.message || '')) throw new Error('Некоректний рік видання');
      throw e;
    }
  }

  // 2.1. UPDATE книги: заборона редагувати архівну (soft-deleted) книгу
  async updateBook(bookId, data) {
    try {
      return await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT book_id FROM book WHERE book_id = ${bookId} FOR UPDATE`;

        const book = await tx.book.findUnique({ where: { book_id: bookId } });
        if (!book) {
          throw new Error('Книгу не знайдено');
        }
        if (book.deleted_at !== null) {
          throw new Error('Архівну книгу редагувати заборонено');
        }

        return await tx.book.update({ where: { book_id: bookId }, data });
      });
    } catch (e) {
      if (e.code === 'P2002') throw new Error('Книга з таким ISBN вже існує');
      if (/check constraint/i.test(e.message || '')) throw new Error('Некоректний рік видання');
      throw e;
    }
  }

  // 2.2. UPDATE відгуку: перевірка стану — книга не в архіві, (за потреби) відгук належить читачу
  async updateReview(reviewId, data, readerId) {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT review_id FROM review WHERE review_id = ${reviewId} FOR UPDATE`;

      const review = await tx.review.findUnique({
        where: { review_id: reviewId },
        include: { book: { select: { deleted_at: true } } },
      });
      if (!review) {
        throw new Error('Відгук не знайдено');
      }
      if (readerId !== undefined && review.reader_id !== readerId) {
        throw new Error('Редагувати можна лише власний відгук');
      }
      if (review.book.deleted_at !== null) {
        throw new Error('Відгук на архівну книгу редагувати заборонено');
      }

      return await tx.review.update({ where: { review_id: reviewId }, data });
    });
  }

  // 3.1. DELETE (Soft Delete): архівація книги через deleted_at
  async softDeleteBook(bookId) {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT book_id FROM book WHERE book_id = ${bookId} FOR UPDATE`;

      const book = await tx.book.findUnique({ where: { book_id: bookId } });
      if (!book) {
        throw new Error('Книгу не знайдено');
      }
      if (book.deleted_at !== null) {
        throw new Error('Книга вже в архіві');
      }

      const activeLoans = await tx.borrowing.count({
        where: { return_date: null, copy: { book_id: bookId } },
      });
      if (activeLoans > 0) {
        throw new Error('Неможливо архівувати книгу: є примірники на руках у читачів');
      }

      return await tx.book.update({
        where: { book_id: bookId },
        data: { deleted_at: new Date() },
      });
    });
  }

  // 3.2. DELETE (Hard Delete): фізичне видалення некоректного відгуку
  async hardDeleteReview(reviewId) {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT review_id FROM review WHERE review_id = ${reviewId} FOR UPDATE`;

      const review = await tx.review.findUnique({ where: { review_id: reviewId } });
      if (!review) {
        throw new Error('Відгук не знайдено');
      }

      await tx.review.delete({ where: { review_id: reviewId } });
      return { deletedId: reviewId };
    });
  }

  // 4.1. SELECT #1: пошук за назвою/автором (ILIKE) + пагінація, лише неархівні книги
  async searchBooks({ query = '', page = 1, limit = 10 } = {}) {
    const pattern = `%${escapeLike(query.trim())}%`;
    const offset = (page - 1) * limit;

    const [rows, totalRows] = await Promise.all([
      prisma.$queryRaw`
        SELECT
          b.book_id,
          b.title,
          b.isbn,
          b.year_of_publication,
          (
            SELECT string_agg(a.author_first_name || ' ' || a.author_last_name, ', '
                              ORDER BY a.author_last_name, a.author_first_name)
            FROM book_author ba
            JOIN author a ON a.author_id = ba.author_id
            WHERE ba.book_id = b.book_id
          )                                                         AS authors,
          (
            SELECT COUNT(*)::int FROM "copy" c
            WHERE c.book_id = b.book_id AND c.status = 'available'
          )                                                         AS available_copies
        FROM book b
        WHERE b.deleted_at IS NULL
          AND (
            b.title ILIKE ${pattern}
            OR EXISTS (
              SELECT 1
              FROM book_author ba
              JOIN author a ON a.author_id = ba.author_id
              WHERE ba.book_id = b.book_id
                AND (
                  (a.author_first_name || ' ' || a.author_last_name) ILIKE ${pattern}
                  OR (a.author_last_name || ' ' || a.author_first_name) ILIKE ${pattern}
                )
            )
          )
        ORDER BY b.title ASC, b.book_id ASC
        LIMIT ${limit} OFFSET ${offset}
      `,
      prisma.$queryRaw`
        SELECT COUNT(*)::int AS total
        FROM book b
        WHERE b.deleted_at IS NULL
          AND (
            b.title ILIKE ${pattern}
            OR EXISTS (
              SELECT 1
              FROM book_author ba
              JOIN author a ON a.author_id = ba.author_id
              WHERE ba.book_id = b.book_id
                AND (
                  (a.author_first_name || ' ' || a.author_last_name) ILIKE ${pattern}
                  OR (a.author_last_name || ' ' || a.author_first_name) ILIKE ${pattern}
                )
            )
          )
      `,
    ]);

    const total = totalRows[0].total;
    return { items: rows, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // 4.2. SELECT #2: картка книги з авторами та відгуками (JOIN book–book_author–author, review–reader)
  async getBookCard(bookId) {
    const [bookRows, reviewRows] = await Promise.all([
      prisma.$queryRaw`
        SELECT
          b.book_id, b.title, b.isbn, b.year_of_publication,
          a.author_id, a.author_first_name, a.author_last_name, a.country
        FROM book b
        LEFT JOIN book_author ba ON ba.book_id = b.book_id
        LEFT JOIN author a       ON a.author_id = ba.author_id
        WHERE b.book_id = ${bookId} AND b.deleted_at IS NULL
        ORDER BY a.author_last_name, a.author_first_name
      `,
      prisma.$queryRaw`
        SELECT
          rv.review_id, rv.rating, rv.comment, rv.is_recommended,
          r.reader_id, r.reader_first_name, r.reader_last_name
        FROM review rv
        JOIN reader r ON r.reader_id = rv.reader_id
        WHERE rv.book_id = ${bookId}
        ORDER BY rv.review_id DESC
      `,
    ]);

    if (bookRows.length === 0) return null;

    const { book_id, title, isbn, year_of_publication } = bookRows[0];
    const authors = bookRows
      .filter((r) => r.author_id !== null)
      .map((r) => ({
        author_id: r.author_id,
        first_name: r.author_first_name,
        last_name: r.author_last_name,
        country: r.country,
      }));

    const ratingSum = reviewRows.reduce((sum, r) => sum + r.rating, 0);
    return {
      book_id,
      title,
      isbn,
      year_of_publication,
      authors,
      reviews: reviewRows,
      reviews_count: reviewRows.length,
      average_rating: reviewRows.length ? Math.round((ratingSum / reviewRows.length) * 100) / 100 : null,
    };
  }

  // 5.1. АНАЛІТИКА: топ-N книг за кількістю видач у кожній країні автора (CTE + ROW_NUMBER)
  async getTopBooksByAuthorCountry(topN = 3) {
    return await prisma.$queryRaw`
      WITH country_loans AS (
        -- DISTINCT: якщо у книги двоє авторів з однієї країни, видача рахується в країні один раз
        SELECT DISTINCT a.country, b.book_id, br.borrowing_id
        FROM borrowing br
        JOIN "copy" c       ON c.copy_id = br.copy_id
        JOIN book b         ON b.book_id = c.book_id
        JOIN book_author ba ON ba.book_id = b.book_id
        JOIN author a       ON a.author_id = ba.author_id
        WHERE a.country IS NOT NULL
      ),
      book_counts AS (
        SELECT country, book_id, COUNT(*)::int AS borrow_count
        FROM country_loans
        GROUP BY country, book_id
      ),
      ranked AS (
        SELECT
          bc.*,
          ROW_NUMBER() OVER (
            PARTITION BY bc.country
            ORDER BY bc.borrow_count DESC, bc.book_id ASC
          ) AS rank
        FROM book_counts bc
      )
      SELECT r.country, r.rank::int AS rank, b.book_id, b.title, b.isbn, r.borrow_count
      FROM ranked r
      JOIN book b ON b.book_id = r.book_id
      WHERE r.rank <= ${topN}
      ORDER BY r.country ASC, r.rank ASC
    `;
  }

  // 5.2. АНАЛІТИКА: топ-N книг за кількістю видач у кожному році (CTE + ROW_NUMBER)
  async getTopBooksByYear(topN = 3) {
    return await prisma.$queryRaw`
      WITH year_counts AS (
        SELECT
          EXTRACT(YEAR FROM br.borrow_date)::int AS borrow_year,
          c.book_id,
          COUNT(*)::int                          AS borrow_count
        FROM borrowing br
        JOIN "copy" c ON c.copy_id = br.copy_id
        GROUP BY EXTRACT(YEAR FROM br.borrow_date), c.book_id
      ),
      ranked AS (
        SELECT
          yc.*,
          ROW_NUMBER() OVER (
            PARTITION BY yc.borrow_year
            ORDER BY yc.borrow_count DESC, yc.book_id ASC
          ) AS rank
        FROM year_counts yc
      )
      SELECT r.borrow_year, r.rank::int AS rank, b.book_id, b.title, b.isbn, r.borrow_count
      FROM ranked r
      JOIN book b ON b.book_id = r.book_id
      WHERE r.rank <= ${topN}
      ORDER BY r.borrow_year DESC, r.rank ASC
    `;
  }
}

module.exports = { BookRepository, prisma };
