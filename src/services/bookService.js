const { BookRepository } = require('../repositories/bookRepository');

const MAX_COPIES_PER_CREATE = 50;
const MAX_PAGE_SIZE = 100;
const MAX_TOP_N = 10;

const isPositiveInt = (v) => Number.isInteger(v) && v > 0;

class BookService {
  constructor(repository = new BookRepository()) {
    this.repository = repository;
  }

  async createBook({ title, isbn, yearOfPublication, authorIds, copiesCount = 1, condition } = {}) {
    if (typeof title !== 'string' || !title.trim()) {
      throw new Error('Назва книги є обов\u2019язковою');
    }
    if (typeof isbn !== 'string' || !isbn.trim()) {
      throw new Error('ISBN є обов\u2019язковим');
    }
    if (!Array.isArray(authorIds) || authorIds.length === 0 || !authorIds.every(isPositiveInt)) {
      throw new Error('Необхідно вказати хоча б одного автора (authorIds)');
    }
    if (new Set(authorIds).size !== authorIds.length) {
      throw new Error('Список авторів містить дублікати');
    }
    if (!isPositiveInt(copiesCount) || copiesCount > MAX_COPIES_PER_CREATE) {
      throw new Error(`Кількість примірників має бути від 1 до ${MAX_COPIES_PER_CREATE}`);
    }
    if (yearOfPublication != null && !isPositiveInt(yearOfPublication)) {
      throw new Error('Некоректний рік видання');
    }

    return await this.repository.createBookWithCopies({
      title: title.trim(),
      isbn: isbn.trim(),
      yearOfPublication,
      authorIds,
      copiesCount,
      condition,
    });
  }

  async updateBook(bookId, { title, isbn, yearOfPublication } = {}) {
    if (!isPositiveInt(bookId)) throw new Error('Необхідно вказати bookId');

    const data = {};
    if (title !== undefined) {
      if (typeof title !== 'string' || !title.trim()) throw new Error('Назва книги не може бути порожньою');
      data.title = title.trim();
    }
    if (isbn !== undefined) {
      if (typeof isbn !== 'string' || !isbn.trim()) throw new Error('ISBN не може бути порожнім');
      data.isbn = isbn.trim();
    }
    if (yearOfPublication !== undefined) {
      if (yearOfPublication !== null && !isPositiveInt(yearOfPublication)) {
        throw new Error('Некоректний рік видання');
      }
      data.year_of_publication = yearOfPublication;
    }
    if (Object.keys(data).length === 0) throw new Error('Немає полів для оновлення');

    return await this.repository.updateBook(bookId, data);
  }

  async updateReview(reviewId, { rating, comment, isRecommended } = {}, readerId) {
    if (!isPositiveInt(reviewId)) throw new Error('Необхідно вказати reviewId');

    const data = {};
    if (rating !== undefined) {
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        throw new Error('Оцінка має бути цілим числом від 1 до 5');
      }
      data.rating = rating;
    }
    if (comment !== undefined) data.comment = comment;
    if (isRecommended !== undefined) {
      if (typeof isRecommended !== 'boolean') throw new Error('is_recommended має бути boolean');
      data.is_recommended = isRecommended;
    }
    if (Object.keys(data).length === 0) throw new Error('Немає полів для оновлення');

    return await this.repository.updateReview(reviewId, data, readerId);
  }

  async archiveBook(bookId) {
    if (!isPositiveInt(bookId)) throw new Error('Необхідно вказати bookId');
    return await this.repository.softDeleteBook(bookId);
  }

  async deleteIncorrectReview(reviewId) {
    if (!isPositiveInt(reviewId)) throw new Error('Необхідно вказати reviewId');
    return await this.repository.hardDeleteReview(reviewId);
  }

  async searchBooks(query = '', page = 1, limit = 10) {
    if (!isPositiveInt(page)) throw new Error('page має бути додатним цілим числом');
    if (!isPositiveInt(limit) || limit > MAX_PAGE_SIZE) {
      throw new Error(`limit має бути від 1 до ${MAX_PAGE_SIZE}`);
    }
    return await this.repository.searchBooks({ query: String(query ?? ''), page, limit });
  }

  async getBookCard(bookId) {
    if (!isPositiveInt(bookId)) throw new Error('Необхідно вказати bookId');
    const card = await this.repository.getBookCard(bookId);
    if (!card) throw new Error('Книгу не знайдено');
    return card;
  }

  async getTopBooks(groupBy = 'country', topN = 3) {
    if (!isPositiveInt(topN) || topN > MAX_TOP_N) {
      throw new Error(`topN має бути від 1 до ${MAX_TOP_N}`);
    }
    if (groupBy === 'country') return await this.repository.getTopBooksByAuthorCountry(topN);
    if (groupBy === 'year') return await this.repository.getTopBooksByYear(topN);
    throw new Error("groupBy має бути 'country' або 'year'");
  }
}

module.exports = { BookService };
