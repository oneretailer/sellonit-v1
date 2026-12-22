ALTER TABLE "Product"
  ADD COLUMN "archivedFromStatus" "ProductStatus";

UPDATE "Product"
SET "archivedFromStatus" = 'UNPUBLISHED'
WHERE "status" = 'ARCHIVED';

ALTER TABLE "Product"
  DROP CONSTRAINT "Product_businessId_fkey",
  ADD CONSTRAINT "Product_businessId_fkey"
    FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ProductVariant"
  DROP CONSTRAINT "ProductVariant_productId_fkey",
  DROP CONSTRAINT "ProductVariant_businessId_fkey",
  ADD CONSTRAINT "ProductVariant_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ProductVariant_businessId_fkey"
    FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PricingRule"
  DROP CONSTRAINT "PricingRule_productId_fkey",
  ADD CONSTRAINT "PricingRule_productId_fkey"
    FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Warehouse"
  DROP CONSTRAINT "Warehouse_businessId_fkey",
  ADD CONSTRAINT "Warehouse_businessId_fkey"
    FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "InventoryStock"
  DROP CONSTRAINT "InventoryStock_warehouseId_fkey",
  DROP CONSTRAINT "InventoryStock_variantId_fkey",
  ADD CONSTRAINT "InventoryStock_warehouseId_fkey"
    FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "InventoryStock_variantId_fkey"
    FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "InventoryLedger"
  DROP CONSTRAINT "InventoryLedger_stockId_fkey",
  ADD CONSTRAINT "InventoryLedger_stockId_fkey"
    FOREIGN KEY ("stockId") REFERENCES "InventoryStock"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AuditLog"
  DROP CONSTRAINT "AuditLog_businessId_fkey",
  ADD CONSTRAINT "AuditLog_businessId_fkey"
    FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
