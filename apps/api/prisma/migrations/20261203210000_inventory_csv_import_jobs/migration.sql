CREATE TYPE "InventoryImportStatus" AS ENUM (
  'QUEUED',
  'PROCESSING',
  'COMPLETED',
  'COMPLETED_WITH_ERRORS',
  'FAILED'
);

CREATE TABLE "InventoryImportJob" (
  "id" TEXT NOT NULL,
  "businessId" TEXT NOT NULL,
  "createdByUserId" TEXT NOT NULL,
  "originalName" TEXT NOT NULL,
  "storageKey" TEXT NOT NULL,
  "status" "InventoryImportStatus" NOT NULL DEFAULT 'QUEUED',
  "totalRows" INTEGER NOT NULL,
  "processedRows" INTEGER NOT NULL DEFAULT 0,
  "lastProcessedRow" INTEGER NOT NULL DEFAULT 1,
  "successfulRows" INTEGER NOT NULL DEFAULT 0,
  "errorRows" INTEGER NOT NULL DEFAULT 0,
  "failureMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "startedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),

  CONSTRAINT "InventoryImportJob_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryImportJob_totalRows_check" CHECK ("totalRows" > 0),
  CONSTRAINT "InventoryImportJob_progress_check" CHECK (
    "processedRows" >= 0
    AND "processedRows" <= "totalRows"
    AND "lastProcessedRow" >= 1
    AND "lastProcessedRow" <= "totalRows" + 1
    AND "successfulRows" >= 0
    AND "errorRows" >= 0
    AND "successfulRows" + "errorRows" = "processedRows"
  ),
  CONSTRAINT "InventoryImportJob_businessId_fkey"
    FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "InventoryImportJob_createdByUserId_fkey"
    FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "InventoryImportJob_storageKey_key"
  ON "InventoryImportJob"("storageKey");
CREATE INDEX "InventoryImportJob_businessId_createdAt_idx"
  ON "InventoryImportJob"("businessId", "createdAt");
CREATE INDEX "InventoryImportJob_status_createdAt_idx"
  ON "InventoryImportJob"("status", "createdAt");

CREATE TABLE "InventoryImportRowError" (
  "id" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "rowNumber" INTEGER NOT NULL,
  "sku" TEXT,
  "message" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "InventoryImportRowError_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InventoryImportRowError_rowNumber_check" CHECK ("rowNumber" >= 2),
  CONSTRAINT "InventoryImportRowError_jobId_fkey"
    FOREIGN KEY ("jobId") REFERENCES "InventoryImportJob"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "InventoryImportRowError_jobId_rowNumber_key"
  ON "InventoryImportRowError"("jobId", "rowNumber");
