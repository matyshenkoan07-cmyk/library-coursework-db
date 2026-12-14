const { BorrowingRepository } = require('../repositories/borrowingRepository');
const { toDateOnly, calculateFineAmount } = require('../utils/dates');

class BorrowingService {
  constructor(repository = new BorrowingRepository()) {
    this.repository = repository;
  }

  calculateFineAmount(dueDate, returnDate, ratePerDay = 5.0) {
    return calculateFineAmount(dueDate, returnDate, ratePerDay);
  }

  async issueBookToReader(readerId, copyId, dueDate) {
    const [borrowing] = await this.issueBooksToReader(readerId, [copyId], dueDate);
    return borrowing;
  }

  async issueBooksToReader(readerId, copyIds, dueDate) {
    if (!readerId || !Array.isArray(copyIds) || copyIds.length === 0 || !dueDate) {
      throw new Error('Необхідно вказати readerId, copyId(s) та dueDate');
    }
    if (new Set(copyIds).size !== copyIds.length) {
      throw new Error('Список примірників містить дублікати');
    }
    if (toDateOnly(dueDate) < toDateOnly()) {
      throw new Error('Дата повернення не може бути в минулому');
    }
    return await this.repository.createBorrowing({ readerId, copyIds, dueDate });
  }

  async processBookReturn(borrowingId, returnDate) {
    return await this.repository.returnBook(borrowingId, returnDate);
  }

  async cancelBorrowing(borrowingId) {
    return await this.repository.deleteErroneousBorrowing(borrowingId);
  }

  async listActiveBorrowings(page, limit) {
    return await this.repository.getActiveBorrowings({ page, limit });
  }

  async fetchCopyHistory(copyId) {
    return await this.repository.getCopyHistory(copyId);
  }

  async getMonthlyAnalytics(minBorrows) {
    return await this.repository.getMonthlyBorrowingReport(minBorrows);
  }
}

module.exports = { BorrowingService };