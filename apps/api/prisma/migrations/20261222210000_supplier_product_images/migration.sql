CREATE TABLE "ProductImage" (
  "id" TEXT NOT NULL DEFAULT (gen_random_uuid()::text),
  "businessId" TEXT NOT NULL,
  "productId" TEXT,
  "objectKey" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "ProductImage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProductImage_businessId_fkey" FOREIGN KEY ("businessId")
    REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ProductImage_productId_fkey" FOREIGN KEY ("productId")
    REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ProductImage_objectKey_key" ON "ProductImage"("objectKey");
CREATE INDEX "ProductImage_businessId_productId_deletedAt_idx"
  ON "ProductImage"("businessId", "productId", "deletedAt");
