# library-coursework-db

Курсова робота з баз даних: система управління бібліотекою.

## Опис проєкту

Проєкт моделює роботу бібліотеки: каталог книг і авторів, фізичні примірники, читачі, видача та повернення книг, штрафи за прострочення та відгуки читачів. Основний акцент зроблено на роботі з реляційною БД: ACID-транзакції, обмеження цілісності (`CHECK`, часткові унікальні індекси), Soft Delete, оптимістичні та песимістичні блокування, а також аналітичні SQL-запити (CTE, віконні функції, агрегації).

Детальний опис схеми — у [docs/schema.md](docs/schema.md), аналітичні запити — у [docs/queries.md](docs/queries.md), сценарії каталогу — у [docs/book_scenarios.md](docs/book_scenarios.md), внесок учасників — у [docs/CONTRIBUTIONS.md](docs/CONTRIBUTIONS.md).

## Команда

| Учасниця | Модуль |
|----------|--------|
| Матюшенко Анастасія | читачі, штрафи, аналітика дисципліни, інфраструктура |
| Кондратюк Олександра | видача та повернення книг |
| Осадча Каріна | каталог: книги, автори, відгуки |

## Технологічний стек

- **Мова:** JavaScript (Node.js 20 LTS; версія вказана в `Dockerfile`)
- **СУБД:** PostgreSQL 16
- **ORM:** Prisma 5.22 (`@prisma/client`) + сирі SQL-запити через `$queryRaw` для аналітики
- **Тестування:** Jest 29
- **Контейнеризація:** Docker, Docker Compose

## Налаштування

Потрібні: [Git](https://git-scm.com), [Node.js](https://nodejs.org) (LTS), [Docker Desktop](https://www.docker.com/products/docker-desktop/).

1. Клонуйте репозиторій і перейдіть у папку проєкту:
   ```bash
   git clone https://github.com/matyshenkoan07-cmyk/library-coursework-db.git
   cd library-coursework-db
   ```
2. Створіть локальний файл із налаштуваннями (`.env` не зберігається в Git):
   ```bash
   cp .env.example .env
   ```
3. Встановіть залежності та згенеруйте Prisma Client:
   ```bash
   npm install
   npx prisma generate
   ```
4. Запустіть PostgreSQL у Docker (база буде доступна на порту `5433`):
   ```bash
   docker compose up -d db
   ```
5. Застосуйте міграції:
   ```bash
   npx prisma migrate deploy
   ```

> Щоб запустити і базу, і застосунок повністю в Docker (міграції застосовуються автоматично): `docker compose up -d`.

## Запуск застосунку

```bash
node src/index.js
```

Скрипт перевіряє підключення до БД і виводить кількість активних читачів. Те саме робить `npm start`.

## Запуск тестів

Інтеграційні тести працюють із реальною БД, тому спершу має працювати контейнер `db` і бути застосовані міграції (кроки 4–5 вище).

> ⚠️ Перед кожним інтеграційним тестом таблиці очищаються (`TRUNCATE`). Запускайте тести лише на локальній навчальній базі.

- Усі тести:
  ```bash
  npm test
  ```
- Конкретний файл:
  ```bash
  npx jest tests/book.test.js --runInBand
  ```
- Лише юніт-тести без БД:
  ```bash
  npx jest tests/bookService.unit.test.js
  ```

## Структура проєкту

```
.
├── prisma/
│   ├── schema.prisma        # модель даних
│   └── migrations/          # SQL-міграції (схема, індекси, CHECK-обмеження)
├── src/
│   ├── index.js             # точка входу, перевірка підключення до БД
│   ├── repositories/        # доступ до даних (Prisma + сирий SQL)
│   │   ├── bookRepository.js
│   │   └── borrowingRepository.js
│   ├── services/            # бізнес-логіка та валідація
│   │   ├── bookService.js
│   │   ├── borrowingService.js
│   │   └── readerFineService.js
│   └── utils/dates.js       # робота з датами, розрахунок штрафу
├── tests/                   # Jest: юніт- та інтеграційні тести
├── docs/                    # схема БД, аналітичні запити, сценарії, внески
├── Dockerfile
├── docker-compose.yml       # PostgreSQL 16 + застосунок
└── .env.example             # шаблон змінних середовища
```

Шари: **service** перевіряє вхідні дані, **repository** виконує транзакції та запити до БД. Тести лежать в `tests/`, документація — в `docs/`.

## Приклади використання

```js
const { BookService } = require('./src/services/bookService');
const service = new BookService();

// Create: книга + автори + 3 примірники в одній транзакції
const book = await service.createBook({
  title: 'Кобзар', isbn: '978-966-03-0001-1', yearOfPublication: 1840,
  authorIds: [1], copiesCount: 3, condition: 'нова',
});

// Update: заборонено для архівної книги
await service.updateBook(book.book_id, { title: 'Кобзар (академічне видання)' });

// Soft Delete (deleted_at) та Hard Delete некоректного відгуку
await service.archiveBook(book.book_id);
await service.deleteIncorrectReview(42);

// SELECT: пошук ILIKE за назвою/автором з пагінацією
const page = await service.searchBooks('шевч', 1, 10);
// { items: [...], total, page, limit, totalPages }

// SELECT: картка книги з авторами та відгуками (JOIN)
const card = await service.getBookCard(1);

// Аналітика: топ-3 книг за видачами в кожній країні автора або за роками
const byCountry = await service.getTopBooks('country', 3);
const byYear = await service.getTopBooks('year', 3);
```

Видача та повернення книг:

```js
const { BorrowingService } = require('./src/services/borrowingService');
const borrowing = new BorrowingService();

await borrowing.issueBookToReader(readerId, copyId, '2027-01-15');
await borrowing.processBookReturn(borrowingId, '2027-01-20');
const report = await borrowing.getMonthlyAnalytics(2);
```
