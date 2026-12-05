CREATE TYPE "WarehouseStatus" AS ENUM ('ACTIVE', 'SUSPENDED');
CREATE TYPE "InventoryStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

ALTER TABLE "Warehouse"
  ADD COLUMN "code" TEXT,
  ADD COLUMN "address" TEXT,
  ADD COLUMN "state" TEXT,
  ADD COLUMN "status" "WarehouseStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "statusReason" TEXT;

UPDATE "Warehouse" AS warehouse
SET "isDefault" = true
WHERE NOT EXISTS (
  SELECT 1 FROM "Warehouse" AS defaults
  WHERE defaults."businessId" = warehouse."businessId" AND defaults."isDefault" = true
)
AND warehouse."id" = (
  SELECT candidate."id"
  FROM "Warehouse" AS candidate
  WHERE candidate."businessId" = warehouse."businessId"
  ORDER BY candidate."createdAt" ASC, candidate."id" ASC
  LIMIT 1
);

UPDATE "Warehouse"
SET "code" = CASE
  WHEN "isDefault" THEN 'MAIN'
  ELSE 'WH-' || UPPER(SUBSTRING("id" FROM 1 FOR 8))
END;

ALTER TABLE "Warehouse" ALTER COLUMN "code" SET NOT NULL;
ALTER TABLE "Warehouse"
  ADD CONSTRAINT "Warehouse_default_active_check"
  CHECK (NOT "isDefault" OR "status" = 'ACTIVE');
ALTER TABLE "Warehouse"
  ADD CONSTRAINT "Warehouse_default_code_check"
  CHECK (NOT "isDefault" OR "code" = 'MAIN');
DROP INDEX "Warehouse_businessId_key";
CREATE UNIQUE INDEX "Warehouse_businessId_code_key" ON "Warehouse"("businessId", "code");
CREATE INDEX "Warehouse_businessId_status_idx" ON "Warehouse"("businessId", "status");
CREATE INDEX "Warehouse_businessId_isDefault_idx" ON "Warehouse"("businessId", "isDefault");
CREATE UNIQUE INDEX "Warehouse_one_default_per_business_key"
  ON "Warehouse"("businessId") WHERE "isDefault" = true;

INSERT INTO "Warehouse"
  ("id", "businessId", "name", "code", "isDefault", "status", "createdAt", "updatedAt")
SELECT
  gen_random_uuid()::text, business."id", 'MAIN', 'MAIN', true, 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Business" AS business
WHERE NOT EXISTS (
  SELECT 1 FROM "Warehouse" AS warehouse WHERE warehouse."businessId" = business."id"
);

ALTER TABLE "InventoryStock"
  ADD COLUMN "status" "InventoryStatus" NOT NULL DEFAULT 'ACTIVE';
CREATE INDEX "InventoryStock_warehouseId_status_idx" ON "InventoryStock"("warehouseId", "status");

ALTER TABLE "Plan"
  ADD COLUMN "maxWarehouses" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Plan"
  ADD CONSTRAINT "Plan_maxWarehouses_check" CHECK ("maxWarehouses" >= 1);

UPDATE "Plan" SET "maxWarehouses" = 1;
