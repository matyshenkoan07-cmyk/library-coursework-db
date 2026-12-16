# Сценарії роботи з каталогом: `book`, `author`, `book_author`, `review`

Реалізація: `src/repositories/bookRepository.js` (SQL/Prisma), `src/services/bookService.js` (валідація).
Тести: `tests/bookService.unit.test.js` (без БД), `tests/book.test.js` (інтеграційні, потрібен PostgreSQL).

Під «архівною» книгою розуміється книга з `deleted_at IS NOT NULL` (Soft Delete).

## 1. Create — нова книга з авторами та примірниками

`BookService.createBook({ title, isbn, yearOfPublication, authorIds, copiesCount = 1, condition })`

В одній транзакції (`prisma.$transaction`): перевірка, що всі автори існують → перевірка ISBN → `INSERT book` → `INSERT book_author` для кожного автора → `INSERT copy` × `copiesCount` зі статусом `available`.
Будь-яка помилка (автор не знайдений, дубль ISBN, ISBN архівної книги, рік поза `CHECK`) відкочує всю транзакцію: ні книги, ні зв'язків, ні примірників не лишається.
Одночасне створення двох книг з однаковим ISBN ловиться унікальним індексом (`P2002`).

## 2. Update — книга або відгук із перевіркою стану

- `updateBook(bookId, { title, isbn, yearOfPublication })` — рядок блокується `SELECT … FOR UPDATE`; якщо `deleted_at IS NOT NULL` → «Архівну книгу редагувати заборонено». Оновлюються лише передані поля.
- `updateReview(reviewId, { rating, comment, isRecommended }, readerId?)` — заборонено, якщо книга відгуку архівна; якщо передано `readerId`, редагувати можна лише власний відгук. Оцінка 1–5 перевіряється і в сервісі, і `CHECK` у БД.

## 3. Delete

- **Soft Delete:** `archiveBook(bookId)` → `UPDATE book SET deleted_at = now()`. Не можна архівувати книгу, примірники якої зараз на руках (`borrowing.return_date IS NULL`), і книгу, яка вже в архіві. Видачі, примірники й відгуки зберігаються для історії та аналітики.
- **Hard Delete:** `deleteIncorrectReview(reviewId)` → фізичний `DELETE FROM review`.

## 4. SELECT

**#1. Пошук книг** — `searchBooks(query, page, limit)`: `ILIKE` за назвою **або** за іменем автора («Ім'я Прізвище» чи «Прізвище Ім'я»), лише неархівні книги, `ORDER BY title, book_id`, `LIMIT/OFFSET`. Повертає `items` (з переліком авторів і кількістю вільних примірників), `total`, `totalPages`. Спецсимволи `%`, `_`, `\` у запиті екрануються.

**#2. Картка книги** — `getBookCard(bookId)`: `book LEFT JOIN book_author LEFT JOIN author` + `review JOIN reader`; повертає авторів, відгуки (найновіші першими), кількість відгуків і середню оцінку. Для архівної або неіснуючої книги — помилка «Книгу не знайдено».

## 5. Аналітика — топ-3 найпопулярніші книги за кількістю видач

`getTopBooks('country' | 'year', topN = 3)`

**Бізнес-питання:** які книги найчастіше беруть читачі у розрізі країни автора та у розрізі років?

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
    SELECT bc.*,
           ROW_NUMBER() OVER (PARTITION BY bc.country
                              ORDER BY bc.borrow_count DESC, bc.book_id ASC) AS rank
    FROM book_counts bc
)
SELECT r.country, r.rank, b.book_id, b.title, b.isbn, r.borrow_count
FROM ranked r
JOIN book b ON b.book_id = r.book_id
WHERE r.rank <= 3
ORDER BY r.country, r.rank;
```

**Пояснення:** CTE `country_loans` зводить видачі до пар «країна автора — книга» (книга з авторами з різних країн потрапляє в обидві); `book_counts` рахує видачі; у `ranked` віконна функція `ROW_NUMBER() OVER (PARTITION BY country …)` нумерує книги всередині кожної країни. Рівні значення впорядковуються за `book_id`, тому «топ-3» завжди містить рівно ≤ 3 рядки на групу. У підрахунок входять усі видачі, зокрема за книгами, які потім були архівовані.

Варіант за роками відрізняється лише першими двома CTE: `EXTRACT(YEAR FROM br.borrow_date)` замість країни і відсутність з'єднання з `author`; `PARTITION BY borrow_year`.

**Приклад виводу** (демонстраційні дані):

| country | rank | title        | borrow_count |
|---------|------|--------------|--------------|
| США     | 1    | It           | 2            |
| США     | 2    | Сяйво        | 1            |
| Україна | 1    | Кобзар       | 3            |
| Україна | 2    | Лісова пісня | 1            |
| Україна | 3    | Архівна      | 1            |

## Індекси під ці сценарії

Міграція `20261215120000_book_review_indexes`: `book_author(author_id)`, `review(book_id)` — для JOIN-ів картки й аналітики; `GIN (title gin_trgm_ops)` (розширення `pg_trgm`) — щоб `ILIKE '%…%'` по назві міг використовувати індекс.
