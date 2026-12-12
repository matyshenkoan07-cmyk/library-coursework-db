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

## Нові службові поля та обмеження цілісності (рівень курсової)

* **Soft Delete (`deleted_at`):** додано до таблиць `book` та `reader` для м'якого видалення записів без втрати історії видач, штрафів і відгуків.
* **Оптимістичне блокування (`version`):** додано до таблиць `copy` та `reader` (початкове значення `1`) для запобігання конфліктам при одночасному оновленні стану примірника чи розблокуванні читача.
* **Статуси та оплата (`status`, `is_paid`, `issued_at`):**
  * `copy.status` (`available`, `borrowed`, `discarded`) контролює доступність примірника;
  * `reader.status` (`active`, `blocked`) блокує читача за наявності прострочень або несплачених штрафів;
  * `fine.is_paid` та `fine.issued_at` фіксують факт і час погашення штрафу.
* **Бізнес-правила та індекси в БД:**
  * унікальний частковий індекс `unique_active_borrow` на `(copy_id) WHERE return_date IS NULL` забороняє одночасну видачу одного примірника різним читачам;
  * часткові унікальні індекси `reader_email_active_unique` та `reader_phone_active_unique` на `(email)` і `(phone_number) WHERE deleted_at IS NULL` забезпечують унікальність контактів лише серед активних читачів;
  * `CHECK`-обмеження перевіряють рік видання книги, коректність дат повернення, невід'ємну суму штрафу та діапазон оцінки у відгуку (`1..5`).