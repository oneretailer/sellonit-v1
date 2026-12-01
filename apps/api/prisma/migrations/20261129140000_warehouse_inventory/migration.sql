DROP INDEX "Warehouse_businessId_isDefault_idx";
CREATE UNIQUE INDEX "Warehouse_businessId_key" ON "Warehouse"("businessId");

CREATE TABLE "InventoryStock" (
  "id" TEXT NOT NULL,
  "warehouseId" TEXT NOT NULL,
  "variantId" TEXT NOT NULL,
  "quantityOnHand" INTEGER NOT NULL DEFAULT 0,
  "quantityReserved" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InventoryStock_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryStock_quantityOnHand_check" CHECK ("quantityOnHand" >= 0),
  CONSTRAINT "InventoryStock_quantityReserved_check" CHECK ("quantityReserved" >= 0),
  CONSTRAINT "InventoryStock_reserved_lte_onHand_check" CHECK ("quantityReserved" <= "quantityOnHand"),
  CONSTRAINT "InventoryStock_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "InventoryStock_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "InventoryStock_warehouseId_variantId_key" ON "InventoryStock"("warehouseId", "variantId");
CREATE INDEX "InventoryStock_variantId_idx" ON "InventoryStock"("variantId");

CREATE TABLE "InventoryLedger" (
  "id" TEXT NOT NULL,
  "stockId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "delta" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InventoryLedger_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryLedger_stockId_fkey" FOREIGN KEY ("stockId") REFERENCES "InventoryStock"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "InventoryLedger_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "InventoryLedger_stockId_createdAt_idx" ON "InventoryLedger"("stockId", "createdAt");
