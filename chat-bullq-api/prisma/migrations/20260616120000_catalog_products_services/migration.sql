-- CreateEnum
CREATE TYPE "ProductType" AS ENUM ('PRODUCT', 'SERVICE');

-- AlterTable: products — tipo + preço numérico + moeda
ALTER TABLE "products" ADD COLUMN "type" "ProductType" NOT NULL DEFAULT 'PRODUCT';
ALTER TABLE "products" ADD COLUMN "price_amount" DECIMAL(14,2);
ALTER TABLE "products" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'BRL';

-- AlterTable: cards — override manual do valor
ALTER TABLE "cards" ADD COLUMN "value_override" DECIMAL(14,2);

-- CreateTable: card_items (carrinho do card, com snapshot)
CREATE TABLE "card_items" (
    "id" TEXT NOT NULL,
    "card_id" TEXT NOT NULL,
    "product_id" TEXT,
    "name_snapshot" TEXT NOT NULL,
    "unit_amount_snapshot" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BRL',
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "card_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "card_items_card_id_idx" ON "card_items"("card_id");

-- AddForeignKey
ALTER TABLE "card_items" ADD CONSTRAINT "card_items_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "card_items" ADD CONSTRAINT "card_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;
