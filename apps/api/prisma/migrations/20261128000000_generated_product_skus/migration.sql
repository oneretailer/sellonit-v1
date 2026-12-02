ALTER TABLE "ProductVariant"
  ADD COLUMN "supplierSku" TEXT;

UPDATE "ProductVariant"
SET "supplierSku" = "sku";

CREATE UNIQUE INDEX "ProductVariant_businessId_supplierSku_key"
  ON "ProductVariant"("businessId", "supplierSku");
