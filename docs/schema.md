# Схема бази даних «Бібліотека»

## ER-діаграма

```mermaid
erDiagram
    author {
        int author_id PK
        string author_first_name
        string author_last_name
        string country "nullable"
    }

    book {
        int book_id PK
        string title "INDEX"
        string isbn UK
        int year_of_publication "nullable, CHECK > 0"
        datetime deleted_at "nullable, Soft Delete"
    }

    book_author {
        int book_id PK "FK -> book"
        int author_id PK "FK -> author"
    }

    copy {
        int copy_id PK
        int book_id FK "INDEX"
        string condition "nullable"
        copy_status status "available | borrowed | discarded"
        int version "default 1, Optimistic Lock"
    }

    reader {
        int reader_id PK
        string reader_last_name
        string reader_first_name
        string phone_number "UK (partial)"
        string email "UK (partial)"
        date registration_date "default CURRENT_DATE"
        reader_status status "active | blocked"
        int version "default 1, Optimistic Lock"
        datetime deleted_at "nullable, Soft Delete"
    }

    borrowing {
        int borrowing_id PK
        int copy_id FK
        int reader_id FK
        date borrow_date "default CURRENT_DATE, INDEX"
        date due_date "CHECK >= borrow_date"
        date return_date "nullable, CHECK >= borrow_date"
    }

    fine {
        int fine_id PK
        int borrowing_id UK "FK -> borrowing"
        decimal amount "Decimal(8,2), CHECK >= 0"
        boolean is_paid "default false"
        datetime issued_at "default now()"
    }

    review {
        int review_id PK
        int rating "CHECK 1..5"
        string comment "nullable"
        boolean is_recommended "default true"
        int book_id FK
        int reader_id FK
    }

    author ||--o{ book_author : "написав"
    book ||--o{ book_author : "має авторів"
    book ||--o{ copy : "має примірники"
    book ||--o{ review : "отримує відгуки"
    reader ||--o{ borrowing : "оформлює видачі"
    reader ||--o{ review : "залишає відгуки"
    copy ||--o{ borrowing : "видається у"
    borrowing ||--o| fine : "нараховує штраф"
```

---

## Опис таблиць

### Таблиця: `author`

**Призначення:** Зберігає довідкову інформацію про авторів книг у каталозі бібліотеки.

**Стовпці:**

| Стовпець | Тип | Обмеження | Опис |
|----------|-----|-----------|------|
| `author_id` | `SERIAL` | `PRIMARY KEY` | Унікальний ідентифікатор автора |
| `author_first_name` | `TEXT` | `NOT NULL` | Ім'я автора |
| `author_last_name` | `TEXT` | `NOT NULL` | Прізвище автора |
| `country` | `TEXT` | `NULL` | Країна походження автора (необов'язкове поле) |

**Індекси:**
- Первинний кластерний індекс `author_pkey` на `author_id`.

**Зв'язки:**
- Багато-до-багатьох із `book` через проміжну таблицю `book_author` (один автор може написати кілька книг, одна книга може мати кількох співавторів).

---

### Таблиця: `book`

**Призначення:** Зберігає бібліографічні дані про видання (назву, ISBN, рік публікації) та підтримує м'яке видалення застарілих чи списаних позицій каталогу.

**Стовпці:**

| Стовпець | Тип | Обмеження | Опис |
|----------|-----|-----------|------|
| `book_id` | `SERIAL` | `PRIMARY KEY` | Унікальний ідентифікатор книги в каталозі |
| `title` | `TEXT` | `NOT NULL` | Назва книги |
| `isbn` | `TEXT` | `UNIQUE, NOT NULL` | Міжнародний стандартний книжковий номер |
| `year_of_publication` | `INTEGER` | `NULL, CHECK (year_of_publication > 0)` | Рік видання книги |
| `deleted_at` | `TIMESTAMP` | `NULL` | Мітка часу м'якого видалення (`Soft Delete`) |

**Індекси:**
- Первинний індекс `book_pkey` на `book_id`.
- Унікальний індекс `book_isbn_key` на `isbn` (для швидкого пошуку та перевірки дублікатів видань).
- B-tree індекс на `title` (для прискорення пошуку та сортування книг за назвою).
- GIN-індекс `book_title_trgm_idx` (pg_trgm) на `title`.

**Зв'язки:**
- Багато-до-багатьох із `author` через `book_author`.
- Один-до-багатьох із `copy` (одне видання представлене в бібліотеці кількома фізичними примірниками).
- Один-до-багатьох із `review` (читачі можуть залишати відгуки на книгу).

---

### Таблиця: `book_author`

**Призначення:** Проміжна таблиця-зв'язка для реалізації відношення «багато-до-багатьох» між книгами та їхніми авторами.

**Стовпці:**

| Стовпець | Тип | Обмеження | Опис |
|----------|-----|-----------|------|
| `book_id` | `INTEGER` | `PRIMARY KEY, FOREIGN KEY -> book(book_id)` | Ідентифікатор книги |
| `author_id` | `INTEGER` | `PRIMARY KEY, FOREIGN KEY -> author(author_id)` | Ідентифікатор автора |

**Індекси:**
- Складений первинний індекс `book_author_pkey` на `(book_id, author_id)` (запобігає повторному прив'язуванню того самого автора до однієї книги).
- B-tree індекс `book_author_author_id_idx` на `author_id`.

**Зв'язки:**
- Багато-до-одного з `book` (`book_id`).
- Багато-до-одного з `author` (`author_id`).

---

### Таблиця: `copy`

**Призначення:** Зберігає облік конкретних фізичних примірників кожної книги, їхній фізичний стан, поточний статус доступності та версію запису для захисту від одночасного бронювання/видачі.

**Стовпці:**

| Стовпець | Тип | Обмеження | Опис |
|----------|-----|-----------|------|
| `copy_id` | `SERIAL` | `PRIMARY KEY` | Інвентарний ідентифікатор примірника |
| `book_id` | `INTEGER` | `NOT NULL, FOREIGN KEY -> book(book_id)` | Посилання на видання в каталозі |
| `condition` | `TEXT` | `NULL` | Опис фізичного стану примірника (нова, потерта тощо) |
| `status` | `copy_status` | `NOT NULL, DEFAULT 'available'` | Поточний статус (`available`, `borrowed`, `discarded`) |
| `version` | `INTEGER` | `NOT NULL, DEFAULT 1` | Лічильник версії для оптимістичного блокування (`Optimistic Lock`) |

**Індекси:**
- Первинний індекс `copy_pkey` на `copy_id`.
- B-tree індекс на `book_id` (для швидкого підрахунку доступних примірників конкретної книги).

**Зв'язки:**
- Багато-до-одного з `book` (`book_id`).
- Один-до-багатьох із `borrowing` (один примірник протягом часу може видаватися різним читачам).

---

### Таблиця: `reader`

**Призначення:** Зберігає облікові дані читачів бібліотеки, їхній статус доступу до абонемента (`active` або `blocked`), контактну інформацію та службові поля для `Soft Delete` і `Optimistic Locking`.

**Стовпці:**

| Стовпець | Тип | Обмеження | Опис |
|----------|-----|-----------|------|
| `reader_id` | `SERIAL` | `PRIMARY KEY` | Унікальний номер читацького квитка |
| `reader_last_name` | `TEXT` | `NOT NULL` | Прізвище читача |
| `reader_first_name` | `TEXT` | `NOT NULL` | Ім'я читача |
| `phone_number` | `TEXT` | `NULL, PARTIAL UNIQUE` | Контактний номер телефону (унікальний серед активних записів) |
| `email` | `TEXT` | `NULL, PARTIAL UNIQUE` | Електронна пошта читача (унікальна серед активних записів) |
| `registration_date` | `DATE` | `NOT NULL, DEFAULT CURRENT_DATE` | Дата реєстрації читача в бібліотеці |
| `status` | `reader_status` | `NOT NULL, DEFAULT 'active'` | Статус читача (`active` — може брати книги, `blocked` — заблокований через борги чи прострочення) |
| `version` | `INTEGER` | `NOT NULL, DEFAULT 1` | Лічильник версії для оптимістичного блокування (`Optimistic Lock`) |
| `deleted_at` | `TIMESTAMP` | `NULL` | Мітка часу м'якого видалення (`Soft Delete`) |

**Індекси:**
- Первинний індекс `reader_pkey` на `reader_id`.
- Частковий унікальний індекс `reader_email_active_unique` на `email WHERE deleted_at IS NULL` (гарантує унікальність email лише серед активних профілів і дозволяє повторну реєстрацію після `Soft Delete`).
- Частковий унікальний індекс `reader_phone_active_unique` на `phone_number WHERE deleted_at IS NULL` (аналогічно забезпечує унікальність телефону серед активних читачів).

**Зв'язки:**
- Один-до-багатьох із `borrowing` (читач може оформлювати багато видач книг).
- Один-до-багатьох із `review` (читач може залишати відгуки на прочитані книги).

---

### Таблиця: `borrowing`

**Призначення:** Фіксує факти видачі примірників книг читачам, плановий термін повернення (`due_date`) та фактичну дату повернення (`return_date`).

**Стовпці:**

| Стовпець | Тип | Обмеження | Опис |
|----------|-----|-----------|------|
| `borrowing_id` | `SERIAL` | `PRIMARY KEY` | Унікальний ідентифікатор операції видачі |
| `copy_id` | `INTEGER` | `NOT NULL, FOREIGN KEY -> copy(copy_id)` | Ідентифікатор виданого примірника |
| `reader_id` | `INTEGER` | `NOT NULL, FOREIGN KEY -> reader(reader_id)` | Ідентифікатор читача, який отримав книгу |
| `borrow_date` | `DATE` | `NOT NULL, DEFAULT CURRENT_DATE` | Дата видачі книги |
| `due_date` | `DATE` | `NOT NULL, CHECK (due_date >= borrow_date)` | Гранична дата повернення книги |
| `return_date` | `DATE` | `NULL, CHECK (return_date >= borrow_date)` | Фактична дата повернення (`NULL`, якщо книга ще на руках у читача) |

**Індекси:**
- Первинний індекс `borrowing_pkey` на `borrowing_id`.
- B-tree індекс на `borrow_date` (для хронологічних вибірок і аналітичних звітів по видачах).
- Частковий унікальний індекс `unique_active_borrow` на `(copy_id) WHERE return_date IS NULL` (на рівні БД гарантує, що один фізичний примірник не може бути одночасно виданий двом читачам).

**Зв'язки:**
- Багато-до-одного з `copy` (`copy_id`).
- Багато-до-одного з `reader` (`reader_id`).
- Один-до-одного (опціонально) з `fine` (прострочена видача може мати один нарахований штраф).

---

### Таблиця: `fine`

**Призначення:** Зберігає нараховані читачам штрафи за прострочення повернення книг та відмітку про їх оплату.

**Стовпці:**

| Стовпець | Тип | Обмеження | Опис |
|----------|-----|-----------|------|
| `fine_id` | `SERIAL` | `PRIMARY KEY` | Унікальний ідентифікатор штрафу |
| `borrowing_id` | `INTEGER` | `UNIQUE, NOT NULL, FOREIGN KEY -> borrowing(borrowing_id)` | Посилання на прострочену видачу (одна видача — максимум один штраф) |
| `amount` | `DECIMAL(8,2)` | `NOT NULL, CHECK (amount >= 0)` | Сума штрафу в грошових одиницях |
| `is_paid` | `BOOLEAN` | `NOT NULL, DEFAULT false` | Статус оплати (`false` — не сплачено, `true` — сплачено) |
| `issued_at` | `TIMESTAMP` | `NOT NULL, DEFAULT NOW()` | Дата та час виставлення штрафу |

**Індекси:**
- Первинний індекс `fine_pkey` на `fine_id`.
- Унікальний індекс `fine_borrowing_id_key` на `borrowing_id` (забезпечує зв'язок 1:1 із таблицею видач).

**Зв'язки:**
- Один-до-одного з `borrowing` (`borrowing_id`).

---

### Таблиця: `review`

**Призначення:** Зберігає оцінки та текстові відгуки читачів про книги каталогу.

**Стовпці:**

| Стовпець | Тип | Обмеження | Опис |
|----------|-----|-----------|------|
| `review_id` | `SERIAL` | `PRIMARY KEY` | Унікальний ідентифікатор відгуку |
| `rating` | `INTEGER` | `NOT NULL, CHECK (rating >= 1 AND rating <= 5)` | Оцінка книги за 5-бальною шкалою |
| `comment` | `TEXT` | `NULL` | Текст відгуку читача |
| `is_recommended` | `BOOLEAN` | `NOT NULL, DEFAULT true` | Прапорець, чи рекомендує читач цю книгу іншим |
| `book_id` | `INTEGER` | `NOT NULL, FOREIGN KEY -> book(book_id)` | Ідентифікатор оцінюваної книги |
| `reader_id` | `INTEGER` | `NOT NULL, FOREIGN KEY -> reader(reader_id)` | Ідентифікатор автора відгуку |

**Індекси:**
- Первинний індекс `review_pkey` на `review_id`.
- B-tree індекс `review_book_id_idx` на `book_id`.

**Зв'язки:**
- Багато-до-одного з `book` (`book_id`).
- Багато-до-одного з `reader` (`reader_id`).

---

## Рішення щодо дизайну

### 1. Чому обрано таку структуру схеми
- **Розділення видання (`book`) та фізичного примірника (`copy`):** у бібліотеці може зберігатися кілька екземплярів однієї книги в різному фізичному стані (`condition`) та з різним статусом (`available`, `borrowed`, `discarded`). Винесення `copy` в окрему сутність дозволяє відстежувати рух кожного фізичного примірника без дублювання бібліографічних даних (`title`, `isbn`, автори).
- **Виділення штрафів (`fine`) в окрему таблицю:** не кожна видача (`borrowing`) завершується порушенням терміну, тому винесення атрибутів штрафу (`amount`, `is_paid`, `issued_at`) у дочірню таблицю зі зв'язком `1:0..1` позбавляє основну таблицю видач великої кількості `NULL`-значень і спрощує фінансову звітність.
- **Перелічувані типи (`ENUM`):** використання `copy_status` та `reader_status` на рівні PostgreSQL гарантує сувору типізацію станів бізнес-об'єктів без потреби у додаткових довідкових таблицях.

### 2. Досягнутий рівень нормалізації
Схема приведена до **третьої нормальної форми (3НФ)**, а для довідникових та зв'язувальних сутностей відповідає **нормальній формі Бойса — Кодда (BCNF)**:
- **1НФ:** усі атрибути атомарні, повторювані групи винесені в окремі таблиці (`book_author`, `copy`, `borrowing`, `review`), кожен рядок має первинний ключ.
- **2НФ:** усі неключові атрибути повністю функціонально залежать від усього первинного ключа (зокрема у `book_author` відсутні часткові залежності від частини складеного ключа).
- **3НФ:** усунуто транзитивні залежності — наприклад, інформація про книгу (`title`, `isbn`) не дублюється у примірниках чи видачах, а дані читача (`email`, `phone_number`) зберігаються виключно в `reader`.

### 3. Зроблені компроміси (Trade-offs)
- **Кешовані статуси (`copy.status` та `reader.status`) поряд з історією операцій:** формально доступність примірника можна визначити через наявність запису в `borrowing` із `return_date IS NULL`, а блокування читача — через неоплачені штрафи в `fine` або прострочені дати. Збереження полів `status` є свідомою контрольованою денормалізацією, яка дозволяє миттєво фільтрувати вільні книги чи активних читачів без важких `JOIN`-запитів. Узгодженість підтримується виконанням усіх змін у межах ACID-транзакцій.
- **Оптимістичне блокування (`version`) замість песимістичного (`SELECT ... FOR UPDATE`):** для захисту від одночасного оновлення статусу примірника чи розблокування читача обрано лічильник `version`. Це зменшує навантаження на блокування рядків у PostgreSQL і запобігає взаємним блокуванням (`deadlocks`), хоча й вимагає перевірки кількості оновлених рядків (`count === 0`) і відкату транзакції на рівні застосунку.
- **`Soft Delete` (`deleted_at`) замість фізичного `DELETE`:** для `book` та `reader` видалення реалізовано через встановлення мітки часу `deleted_at`. Це ускладнює запити вибірки (потрібна постійна фільтрація `WHERE deleted_at IS NULL` та часткові унікальні індекси), проте зберігає цілісність історичних даних про видачі, штрафи та відгуки для аналітики.

### 4. Стратегія індексування
- **Первинні та унікальні ключі:** автоматичні B-tree індекси на сурогатні первинні ключі (`*_id`) та природні унікальні ідентифікатори (`book.isbn`, `fine.borrowing_id`) для швидкого з'єднання таблиць (`JOIN`) і пошуку за ID.
- **B-tree індекси для пошуку та фільтрації:** індекси на `book.title`, `copy.book_id` та `borrowing.borrow_date` прискорюють пошук у каталозі, підрахунок вільних примірників та вибірки видач за період.
- **Часткові унікальні індекси (`Partial Unique Indexes`):**
  - `unique_active_borrow ON borrowing(copy_id) WHERE return_date IS NULL` — індексує лише активні видачі (невелику частку від усієї історії), економлячи пам'ять і гарантуючи неможливість подвійної видачі одного примірника;
  - `reader_email_active_unique` та `reader_phone_active_unique` (`WHERE deleted_at IS NULL`) — забезпечують унікальність контактних даних лише серед не видалених читачів.