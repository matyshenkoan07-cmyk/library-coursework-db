-- DropIndex
DROP INDEX "reader_email_key";

-- Унікальність email та телефону лише серед не видалених читачів
CREATE UNIQUE INDEX "reader_email_active_unique" ON "reader"("email") WHERE "deleted_at" IS NULL;
CREATE UNIQUE INDEX "reader_phone_active_unique" ON "reader"("phone_number") WHERE "deleted_at" IS NULL;

-- Один фізичний примірник (copy_id) може мати лише одну активну видачу одночасно
DROP INDEX IF EXISTS "unique_active_borrow";
CREATE UNIQUE INDEX "unique_active_borrow" ON "borrowing"("copy_id") WHERE "return_date" IS NULL;