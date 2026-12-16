-- Індекси для сценаріїв book / author / book_author / review

-- JOIN-и картки книги та аналітики по авторах (PK book_author покриває лише book_id)
CREATE INDEX IF NOT EXISTS "book_author_author_id_idx" ON "book_author"("author_id");

-- Відгуки конкретної книги
CREATE INDEX IF NOT EXISTS "review_book_id_idx" ON "review"("book_id");

-- Пошук ILIKE '%текст%' по назві: звичайний B-tree тут не працює, потрібен trigram GIN
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS "book_title_trgm_idx" ON "book" USING GIN ("title" gin_trgm_ops);
