# Аналітичні SQL-запити

### Запит 1: Щомісячна динаміка книговидач та нарахованих штрафів (Олександра)

**Бізнес-питання:**  
Як змінюється активність читачів, середній час утримання книги та загальна сума штрафів по місяцях?

**SQL-запит:**
```sql
SELECT 
    DATE_TRUNC('month', br.borrow_date) AS borrow_month,
    COUNT(DISTINCT br.borrowing_id) AS total_borrowings,
    COUNT(DISTINCT br.reader_id) AS unique_readers,
    COALESCE(SUM(f.amount), 0.00) AS total_fines_amount,
    ROUND(AVG(COALESCE(br.return_date, CURRENT_DATE) - br.borrow_date), 1) AS avg_hold_days
FROM borrowing br
JOIN "copy" c ON br.copy_id = c.copy_id
JOIN book b ON c.book_id = b.book_id
LEFT JOIN fine f ON br.borrowing_id = f.borrowing_id
GROUP BY DATE_TRUNC('month', br.borrow_date)
HAVING COUNT(DISTINCT br.borrowing_id) >= 1
ORDER BY borrow_month DESC;