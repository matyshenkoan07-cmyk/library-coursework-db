# Аналітичні SQL-запити

### Запит 1: Щомісячна динаміка книговидач та нарахованих штрафів (Олександра)

**Бізнес-питання:**
Як змінюється активність читачів по місяцях: скільки видач, скільки різних читачів і різних книг, скільки штрафів нараховано та скільки днів у середньому книга перебуває на руках?

**SQL-запит:**

```sql
SELECT
    DATE_TRUNC('month', br.borrow_date)::date      AS borrow_month,
    COUNT(*)                                       AS total_borrowings,
    COUNT(DISTINCT br.reader_id)                   AS unique_readers,
    COUNT(DISTINCT b.book_id)                      AS distinct_books,
    COALESCE(SUM(f.amount), 0.00)                  AS total_fines_amount,
    ROUND(AVG(br.return_date - br.borrow_date), 1) AS avg_hold_days
FROM borrowing br
JOIN "copy" c ON br.copy_id = c.copy_id
JOIN book b ON c.book_id = b.book_id
LEFT JOIN fine f ON br.borrowing_id = f.borrowing_id
GROUP BY DATE_TRUNC('month', br.borrow_date)
HAVING COUNT(*) >= 2
ORDER BY borrow_month DESC;
```

**Пояснення:**

- З'єднуємо чотири таблиці: `borrowing` (видачі), `copy` (примірники), `book` (книги) і `fine` (штрафи). `JOIN` залишає лише видачі з існуючим примірником і книгою, а `LEFT JOIN fine` зберігає й видачі без штрафу (для них `amount` = NULL, тому суму обгорнуто в `COALESCE`). Зв'язок `borrowing` - `fine` один-до-одного (`fine.borrowing_id` UNIQUE), тому `SUM` не дублюється.
- Групуємо за місяцем видачі: `DATE_TRUNC('month', borrow_date)`.
- Для кожного місяця рахуємо: `COUNT(*)` - кількість видач, `COUNT(DISTINCT reader_id)` - різних читачів, `COUNT(DISTINCT book_id)` - різних книг, `SUM(amount)` - суму штрафів, `AVG(return_date - borrow_date)` - середню кількість днів на руках.
- `AVG` ігнорує ще не повернуті книги (`return_date IS NULL`), тому результат не залежить від поточної дати.
- `HAVING COUNT(*) >= 2` відсікає місяці з однією видачею (у прикладі нижче це червень 2026).
- Результат відсортовано від новіших місяців до старіших.

**Приклад виводу** (демонстраційні дані):

| borrow_month | total_borrowings | unique_readers | distinct_books | total_fines_amount | avg_hold_days |
|--------------|------------------|----------------|----------------|--------------------|---------------|
| 2026-09-01   | 3                | 2              | 2              | 0.00               | 5.0           |
| 2026-08-01   | 3                | 2              | 2              | 50.00              | 15.0          |
| 2026-07-01   | 3                | 2              | 2              | 45.00              | 16.3          |

---

### Запит 2: Рейтинг дисципліни читачів (Анастасія)

**Бізнес-питання:**
Який рівень читацької дисципліни у кожного активного користувача бібліотеки, скільки книг він узяв за весь час, яка загальна сума його штрафів і до якої категорії ризику він належить (порушник із боргами, читач із погашеними штрафами, зразковий читач чи новачок)?

**SQL-запит:**

```sql
WITH reader_stats AS (
    SELECT
        r.reader_id,
        r.reader_first_name || ' ' || r.reader_last_name                      AS full_name,
        r.email,
        r.status,
        COUNT(DISTINCT b.borrowing_id)::int                                   AS total_borrowings,
        COUNT(DISTINCT f.fine_id)::int                                        AS fines_count,
        COUNT(DISTINCT CASE WHEN f.is_paid = false THEN f.fine_id END)::int   AS unpaid_fines_count,
        COALESCE(SUM(f.amount), 0)::float                                     AS total_fines_amount
    FROM reader r
    LEFT JOIN borrowing b ON r.reader_id = b.reader_id
    LEFT JOIN fine f ON b.borrowing_id = f.borrowing_id
    WHERE r.deleted_at IS NULL
    GROUP BY r.reader_id, r.reader_first_name, r.reader_last_name, r.email, r.status
)
SELECT
    reader_id,
    full_name,
    email,
    status,
    total_borrowings,
    fines_count,
    unpaid_fines_count,
    total_fines_amount,
    CASE
        WHEN unpaid_fines_count > 0 THEN 'Порушник (є несплачені штрафи)'
        WHEN fines_count > 0        THEN 'Задовільно (штрафи погашені)'
        WHEN total_borrowings > 0   THEN 'Зразковий читач'
        ELSE 'Новачок (без видач)'
    END AS discipline_segment
FROM reader_stats
ORDER BY
    unpaid_fines_count ASC,
    total_fines_amount ASC,
    total_borrowings DESC,
    reader_id ASC;
```

**Пояснення:**

- **CTE `reader_stats` (`WITH`):** формує проміжну агреговану вибірку по всіх активних читачах (`WHERE r.deleted_at IS NULL`).
- **`LEFT JOIN` із `borrowing` та `fine`:** дозволяє включити до звіту не лише читачів зі штрафами, а й сумлінних читачів без порушень та нових користувачів без жодної видачі (`total_borrowings = 0`).
- **Агрегації:** `COUNT(DISTINCT ...)` підраховує унікальні видачі, усі штрафи та несплачені штрафи без дублювання при об'єднанні таблиць, а `COALESCE(SUM(f.amount), 0)` обчислює загальну суму штрафів.
- **Сегментація `CASE` та сортування:** класифікує читачів на 4 категорії дисципліни та впорядковує від найбільш дисциплінованих користувачів до порушників.

**Приклад виводу:**

| reader_id | full_name        | email        | status | total_borrowings | fines_count | unpaid_fines_count | total_fines_amount | discipline_segment             |
|-----------|------------------|--------------|--------|------------------|-------------|--------------------|--------------------|--------------------------------|
| 3         | Марія Бондаренко | maria@kpi.ua | active | 1                | 0           | 0                  | 0                  | Зразковий читач                |
| 2         | Іван Новий       | ivan@kpi.ua  | active | 0                | 0           | 0                  | 0                  | Новачок (без видач)            |
| 1         | Олена Коваленко  | olena@kpi.ua | active | 2                | 1           | 0                  | 120                | Задовільно (штрафи погашені) |
| 4         | Тарас Шевченко   | taras@kpi.ua | active | 1                | 1           | 1                  | 200                | Порушник (є несплачені штрафи) |

---

### Запит 3: Топ-3 найпопулярніші книги за кількістю видач у кожній країні автора (Каріна)

**Бізнес-питання:**
Які книги найчастіше беруть читачі в розрізі країн походження авторів? Для кожної країни потрібно побачити три книги з найбільшою кількістю видач.

**SQL-запит:**

```sql
WITH country_loans AS (
    -- DISTINCT: співавтори з однієї країни не дублюють одну й ту саму видачу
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
WHERE r.rank <= 3
ORDER BY r.country ASC, r.rank ASC;
```

**Пояснення:**

- **CTE `country_loans`:** з'єднує п'ять таблиць (`borrowing`, `copy`, `book`, `book_author`, `author`) і зводить кожну видачу до пар «країна автора - книга». Якщо в книги кілька авторів з різних країн, вона потрапляє в кожну з цих країн. `DISTINCT` потрібен, щоб співавтори з однієї країни не рахувалися двічі за одну видачу. Автори без вказаної країни (`country IS NULL`) пропускаються.
- **CTE `book_counts`:** рахує кількість видач для кожної пари «країна - книга» через `GROUP BY` і `COUNT(*)`.
- **CTE `ranked` і віконна функція:** `ROW_NUMBER() OVER (PARTITION BY country ORDER BY borrow_count DESC, book_id ASC)` нумерує книги всередині кожної країни від найпопулярнішої. Рівні значення впорядковуються за `book_id`, тому результат завжди однозначний і містить не більше трьох рядків на країну.
- **Фінальний `SELECT`:** `WHERE rank <= 3` залишає топ-3 і підтягує назву та ISBN з таблиці `book`.
- До підрахунку входять усі видачі, зокрема за книгами, які пізніше були архівовані (`deleted_at IS NOT NULL`), бо це історія читацької активності.
- Варіант за роками: замість країни групуємо за `EXTRACT(YEAR FROM br.borrow_date)` без з'єднання з `author`, а `PARTITION BY` береться за роком. Реалізовано в `getTopBooksByYear`.

**Приклад виводу** (демонстраційні дані):

| country | rank | book_id | title        | isbn | borrow_count |
|---------|------|---------|--------------|------|--------------|
| США     | 1    | 3       | It           | I3   | 2            |
| США     | 2    | 4       | Сяйво        | I4   | 1            |
| Україна | 1    | 1       | Кобзар       | I1   | 3            |
| Україна | 2    | 2       | Лісова пісня | I2   | 1            |
| Україна | 3    | 5       | Архівна      | I5   | 1            |