const { BorrowingService } = require('../src/services/borrowingService');
const { toDateOnly } = require('../src/utils/dates');

describe('BorrowingService.calculateFineAmount (unit)', () => {
  const service = new BorrowingService({});

  test('прострочення: 5.00 за кожен день', () => {
    expect(service.calculateFineAmount('2026-10-01', '2026-10-05')).toBe(20.0);
  });

  test('повернення вчасно або раніше - без штрафу', () => {
    expect(service.calculateFineAmount('2026-10-10', '2026-10-05')).toBe(0);
    expect(service.calculateFineAmount('2026-10-10', '2026-10-10')).toBe(0);
  });

  test('повернення в день терміну, але з часом (12:00), не штрафується', () => {
    expect(service.calculateFineAmount('2026-12-05', new Date('2026-12-05T12:00:00Z'))).toBe(0);
    expect(service.calculateFineAmount(new Date('2026-12-05T00:00:00Z'), new Date('2026-12-05T12:00:00Z'))).toBe(0);
  });

  test('toDateOnly відкидає час', () => {
    expect(toDateOnly('2026-12-08T15:30:00Z').toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });
});

describe('BorrowingService: валідація (unit)', () => {
  const service = new BorrowingService({});

  test('не вказано обов\u2019язкові поля', async () => {
    await expect(service.issueBookToReader(undefined, 1, '2999-01-01')).rejects.toThrow('Необхідно вказати');
  });

  test('дата повернення в минулому', async () => {
    await expect(service.issueBookToReader(1, 1, '2000-01-01')).rejects.toThrow('в минулому');
  });

  test('дублікати примірників', async () => {
    await expect(service.issueBooksToReader(1, [3, 3], '2999-01-01')).rejects.toThrow('дублікати');
  });
});