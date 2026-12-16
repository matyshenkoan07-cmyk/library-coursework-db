// Юніт-тести валідації BookService: репозиторій замінено заглушкою, БД не потрібна
jest.mock('../src/repositories/bookRepository', () => ({ BookRepository: class {} }));
const { BookService } = require('../src/services/bookService');

const makeService = () => {
  const repo = {
    createBookWithCopies: jest.fn(async (a) => a),
    updateBook: jest.fn(async (id, d) => ({ id, ...d })),
    updateReview: jest.fn(async (id, d, r) => ({ id, ...d, r })),
    softDeleteBook: jest.fn(),
    hardDeleteReview: jest.fn(),
    searchBooks: jest.fn(async (a) => a),
    getBookCard: jest.fn(async () => null),
    getTopBooksByAuthorCountry: jest.fn(async () => ['country']),
    getTopBooksByYear: jest.fn(async () => ['year']),
  };
  return { repo, service: new BookService(repo) };
};

describe('BookService: валідація (unit)', () => {
  test('createBook: обов\u2019язкові поля та ліміти', async () => {
    const { service, repo } = makeService();
    const ok = { title: ' Кобзар ', isbn: ' I1 ', authorIds: [1] };
    await expect(service.createBook({ ...ok, title: ' ' })).rejects.toThrow('Назва');
    await expect(service.createBook({ ...ok, isbn: '' })).rejects.toThrow('ISBN');
    await expect(service.createBook({ ...ok, authorIds: [] })).rejects.toThrow('автора');
    await expect(service.createBook({ ...ok, authorIds: [1, 1] })).rejects.toThrow('дублікати');
    await expect(service.createBook({ ...ok, copiesCount: 0 })).rejects.toThrow('примірників');
    await expect(service.createBook({ ...ok, copiesCount: 51 })).rejects.toThrow('примірників');
    await expect(service.createBook({ ...ok, yearOfPublication: -5 })).rejects.toThrow('рік');
    expect(repo.createBookWithCopies).not.toHaveBeenCalled();

    await service.createBook(ok);
    expect(repo.createBookWithCopies).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Кобзар', isbn: 'I1', copiesCount: 1 })
    );
  });

  test('updateBook / updateReview: порожнє оновлення та некоректні значення', async () => {
    const { service } = makeService();
    await expect(service.updateBook(1, {})).rejects.toThrow('Немає полів');
    await expect(service.updateBook(1, { title: ' ' })).rejects.toThrow('порожньою');
    await expect(service.updateReview(1, { rating: 6 })).rejects.toThrow('від 1 до 5');
    await expect(service.updateReview(1, { rating: 2.5 })).rejects.toThrow('від 1 до 5');
    await expect(service.updateReview(1, { isRecommended: 'yes' })).rejects.toThrow('boolean');
    await expect(service.updateReview(1, {})).rejects.toThrow('Немає полів');
  });

  test('updateBook мапить поля на колонки БД', async () => {
    const { service, repo } = makeService();
    await service.updateBook(3, { yearOfPublication: 2001 });
    expect(repo.updateBook).toHaveBeenCalledWith(3, { year_of_publication: 2001 });
  });

  test('searchBooks / getTopBooks: пагінація та вибір режиму', async () => {
    const { service, repo } = makeService();
    await expect(service.searchBooks('x', 0, 10)).rejects.toThrow('page');
    await expect(service.searchBooks('x', 1, 101)).rejects.toThrow('limit');
    await expect(service.getTopBooks('month')).rejects.toThrow('groupBy');
    await expect(service.getTopBooks('year', 0)).rejects.toThrow('topN');
    expect(await service.getTopBooks('country')).toEqual(['country']);
    expect(await service.getTopBooks('year', 3)).toEqual(['year']);
    expect(repo.getTopBooksByYear).toHaveBeenCalledWith(3);
  });

  test('getBookCard: відсутня книга → помилка', async () => {
    const { service } = makeService();
    await expect(service.getBookCard(99)).rejects.toThrow('не знайдено');
  });
});
