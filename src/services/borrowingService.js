const { BorrowingRepository } = require('../repositories/borrowingRepository');

class BorrowingService {
  constructor(repository = new BorrowingRepository()) {
    this.repository = repository;
  }

  calculateFineAmount(dueDate, returnDate, ratePerDay = 5.0) {
    const due = new Date(dueDate);
    const actual = new Date(returnDate);
    if (actual <= due) return 0;
    const diffDays = Math.ceil((actual - due) / (1000 * 60 * 60 * 24));
    return diffDays * ratePerDay;
  }

  async issueBookToReader(readerId, copyId, dueDate) {
    if (!readerId || !copyId || !dueDate) {
      throw new Error('Необхідно вказати readerId, copyId та dueDate');
    }
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (new Date(dueDate) < today) {
      throw new Error('Дата повернення не може бути в минулому');
    }
    return await this.repository.createBorrowing({ readerId, copyId, dueDate });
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