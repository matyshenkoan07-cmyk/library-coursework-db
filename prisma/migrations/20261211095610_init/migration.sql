-- CreateEnum
CREATE TYPE "copy_status" AS ENUM ('available', 'borrowed', 'discarded');

-- CreateEnum
CREATE TYPE "reader_status" AS ENUM ('active', 'blocked');

-- CreateTable
CREATE TABLE "author" (
    "author_id" SERIAL NOT NULL,
    "author_first_name" TEXT NOT NULL,
    "author_last_name" TEXT NOT NULL,
    "country" TEXT,

    CONSTRAINT "author_pkey" PRIMARY KEY ("author_id")
);

-- CreateTable
CREATE TABLE "book" (
    "book_id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "isbn" TEXT NOT NULL,
    "year_of_publication" INTEGER,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "book_pkey" PRIMARY KEY ("book_id")
);

-- CreateTable
CREATE TABLE "book_author" (
    "book_id" INTEGER NOT NULL,
    "author_id" INTEGER NOT NULL,

    CONSTRAINT "book_author_pkey" PRIMARY KEY ("book_id","author_id")
);

-- CreateTable
CREATE TABLE "copy" (
    "copy_id" SERIAL NOT NULL,
    "book_id" INTEGER NOT NULL,
    "condition" TEXT,
    "status" "copy_status" NOT NULL DEFAULT 'available',
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "copy_pkey" PRIMARY KEY ("copy_id")
);

-- CreateTable
CREATE TABLE "reader" (
    "reader_id" SERIAL NOT NULL,
    "reader_last_name" TEXT NOT NULL,
    "reader_first_name" TEXT NOT NULL,
    "phone_number" TEXT,
    "email" TEXT,
    "registration_date" DATE NOT NULL DEFAULT CURRENT_DATE,
    "status" "reader_status" NOT NULL DEFAULT 'active',
    "version" INTEGER NOT NULL DEFAULT 1,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "reader_pkey" PRIMARY KEY ("reader_id")
);

-- CreateTable
CREATE TABLE "borrowing" (
    "borrowing_id" SERIAL NOT NULL,
    "copy_id" INTEGER NOT NULL,
    "reader_id" INTEGER NOT NULL,
    "borrow_date" DATE NOT NULL DEFAULT CURRENT_DATE,
    "due_date" DATE NOT NULL,
    "return_date" DATE,

    CONSTRAINT "borrowing_pkey" PRIMARY KEY ("borrowing_id")
);

-- CreateTable
CREATE TABLE "fine" (
    "fine_id" SERIAL NOT NULL,
    "borrowing_id" INTEGER NOT NULL,
    "amount" DECIMAL(8,2) NOT NULL DEFAULT 0.00,
    "is_paid" BOOLEAN NOT NULL DEFAULT false,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fine_pkey" PRIMARY KEY ("fine_id")
);

-- CreateTable
CREATE TABLE "review" (
    "review_id" SERIAL NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "is_recommended" BOOLEAN NOT NULL DEFAULT true,
    "book_id" INTEGER NOT NULL,
    "reader_id" INTEGER NOT NULL,

    CONSTRAINT "review_pkey" PRIMARY KEY ("review_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "book_isbn_key" ON "book"("isbn");

-- CreateIndex
CREATE INDEX "book_title_idx" ON "book"("title");

-- CreateIndex
CREATE INDEX "copy_book_id_idx" ON "copy"("book_id");

-- CreateIndex
CREATE UNIQUE INDEX "reader_email_key" ON "reader"("email");

-- CreateIndex
CREATE INDEX "borrowing_borrow_date_idx" ON "borrowing"("borrow_date");

-- CreateIndex
CREATE UNIQUE INDEX "fine_borrowing_id_key" ON "fine"("borrowing_id");

-- AddForeignKey
ALTER TABLE "book_author" ADD CONSTRAINT "book_author_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "author"("author_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "book_author" ADD CONSTRAINT "book_author_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "book"("book_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "copy" ADD CONSTRAINT "copy_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "book"("book_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "borrowing" ADD CONSTRAINT "borrowing_copy_id_fkey" FOREIGN KEY ("copy_id") REFERENCES "copy"("copy_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "borrowing" ADD CONSTRAINT "borrowing_reader_id_fkey" FOREIGN KEY ("reader_id") REFERENCES "reader"("reader_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "fine" ADD CONSTRAINT "fine_borrowing_id_fkey" FOREIGN KEY ("borrowing_id") REFERENCES "borrowing"("borrowing_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "review" ADD CONSTRAINT "review_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "book"("book_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "review" ADD CONSTRAINT "review_reader_id_fkey" FOREIGN KEY ("reader_id") REFERENCES "reader"("reader_id") ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "book" ADD CONSTRAINT "book_year_check" CHECK ("year_of_publication" > 0 AND "year_of_publication" <= EXTRACT(YEAR FROM CURRENT_DATE));
ALTER TABLE "borrowing" ADD CONSTRAINT "borrowing_due_date_check" CHECK ("due_date" >= "borrow_date");
ALTER TABLE "borrowing" ADD CONSTRAINT "borrowing_return_date_check" CHECK ("return_date" IS NULL OR "return_date" >= "borrow_date");
ALTER TABLE "fine" ADD CONSTRAINT "fine_amount_check" CHECK ("amount" >= 0.00);
ALTER TABLE "review" ADD CONSTRAINT "review_rating_check" CHECK ("rating" >= 1 AND "rating" <= 5);
CREATE UNIQUE INDEX "unique_active_borrow" ON "borrowing" ("reader_id", "copy_id") WHERE "return_date" IS NULL;