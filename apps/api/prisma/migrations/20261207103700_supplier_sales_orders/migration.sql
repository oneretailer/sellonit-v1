CREATE TYPE "SupplierSalesOrderStatus" AS ENUM ('NEW', 'PAID', 'COMPLETED', 'CANCELLED');

CREATE TABLE "SupplierSalesOrder" (
  "id" TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "sourceOrderId" TEXT NOT NULL,
  "orderNumber" TEXT NOT NULL,
  "retailerBusinessId" TEXT,
  "retailerName" TEXT NOT NULL,
  "retailerLocation" TEXT,
  "status" "SupplierSalesOrderStatus" NOT NULL DEFAULT 'NEW',
  "totalKobo" BIGINT NOT NULL,
  "orderedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "paidAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SupplierSalesOrder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SupplierSalesOrder_totalKobo_check" CHECK ("totalKobo" >= 0),
  CONSTRAINT "SupplierSalesOrder_businessId_fkey"
    FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SupplierSalesOrder_retailerBusinessId_fkey"
    FOREIGN KEY ("retailerBusinessId") REFERENCES "Business"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "SupplierSalesOrderItem" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "productId" TEXT,
  "variantId" TEXT,
  "productName" TEXT NOT NULL,
  "sku" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "unitPriceKobo" BIGINT NOT NULL,
  "totalKobo" BIGINT NOT NULL,
  CONSTRAINT "SupplierSalesOrderItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SupplierSalesOrderItem_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "SupplierSalesOrderItem_unitPriceKobo_check" CHECK ("unitPriceKobo" >= 0),
  CONSTRAINT "SupplierSalesOrderItem_totalKobo_check" CHECK ("totalKobo" >= 0),
  CONSTRAINT "SupplierSalesOrderItem_orderId_fkey"
    FOREIGN KEY ("orderId") REFERENCES "SupplierSalesOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "SupplierSalesOrder_businessId_sourceOrderId_key"
  ON "SupplierSalesOrder"("businessId", "sourceOrderId");
CREATE INDEX "SupplierSalesOrder_businessId_orderedAt_idx"
  ON "SupplierSalesOrder"("businessId", "orderedAt");
CREATE INDEX "SupplierSalesOrder_businessId_status_orderedAt_idx"
  ON "SupplierSalesOrder"("businessId", "status", "orderedAt");
CREATE INDEX "SupplierSalesOrder_businessId_paidAt_idx"
  ON "SupplierSalesOrder"("businessId", "paidAt");
CREATE INDEX "SupplierSalesOrderItem_orderId_idx"
  ON "SupplierSalesOrderItem"("orderId");
