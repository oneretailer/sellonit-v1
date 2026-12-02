-- DropForeignKey
ALTER TABLE "SupplierReviewEvent" DROP CONSTRAINT "SupplierReviewEvent_actorUserId_fkey";

-- AlterTable
ALTER TABLE "AuditLog" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "PricingRule" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Product" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "ProductVariant" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Warehouse" ALTER COLUMN "id" DROP DEFAULT;

-- AddForeignKey
ALTER TABLE "SupplierReviewEvent" ADD CONSTRAINT "SupplierReviewEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
