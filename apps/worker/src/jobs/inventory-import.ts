import { randomUUID } from 'node:crypto';
import { parse } from 'csv-parse';
import { pipeline } from 'node:stream/promises';
import type { Pool, PoolClient } from 'pg';
import { UnrecoverableError } from 'bullmq';
import {
  createImportFileStorage,
  type ImportFileStorage,
  type InventoryImportJobData,
} from '@sellonit/queue';

const BATCH_SIZE = 200;
const MAX_STOCK_QUANTITY = 2_147_483_647;

type CsvRow = { rowNumber: number; fields: string[] };
type CsvRowError = { rowNumber: number; sku: string | null; message: string };
type InventoryImportRecord = {
  businessId: string;
  createdByUserId: string;
  storageKey: string;
  totalRows: number;
  lastProcessedRow: number;
  status: string;
};

export type InventoryCsvRowValidation =
  | { valid: true; sku: string; warehouseCode: string; quantity: number }
  | { valid: false; sku: string | null; message: string };

export function validateInventoryCsvRow(fields: string[]): InventoryCsvRowValidation {
  const sku = fields[0]?.trim() || null;
  if (fields.length !== 3) {
    return { valid: false, sku, message: 'Each row must contain exactly three columns.' };
  }
  const warehouseCode = fields[1]?.trim().toUpperCase() ?? '';
  const quantityText = fields[2]?.trim() ?? '';
  if (!sku) return { valid: false, sku: null, message: 'SKU is required.' };
  if (!warehouseCode) {
    return { valid: false, sku, message: 'Warehouse code is required.' };
  }
  if (!/^\d+$/.test(quantityText)) {
    return { valid: false, sku, message: 'Quantity must be a whole number of zero or more.' };
  }
  const quantity = Number(quantityText);
  if (!Number.isSafeInteger(quantity) || quantity > MAX_STOCK_QUANTITY) {
    return {
      valid: false,
      sku,
      message: `Quantity must be between 0 and ${MAX_STOCK_QUANTITY.toLocaleString('en-US')}.`,
    };
  }
  return { valid: true, sku, warehouseCode, quantity };
}

async function readImportRecord(
  pool: Pool,
  data: InventoryImportJobData,
): Promise<InventoryImportRecord | null> {
  const result = await pool.query<InventoryImportRecord>(
    `SELECT "businessId", "createdByUserId", "storageKey", "totalRows",
            "lastProcessedRow", "status"
       FROM "InventoryImportJob"
      WHERE "id" = $1`,
    [data.importJobId],
  );
  const record = result.rows[0];
  if (!record) return null;
  if (record.businessId !== data.businessId || record.storageKey !== data.storageKey) {
    throw new UnrecoverableError('Import job metadata did not match the queued job');
  }
  return record;
}

function recordRowFailure(
  errors: CsvRowError[],
  row: CsvRow,
  message: string,
  sku: string | null = row.fields[0]?.trim() || null,
): void {
  errors.push({ rowNumber: row.rowNumber, sku, message });
}

async function applyCsvRow(
  client: PoolClient,
  businessId: string,
  createdByUserId: string,
  row: CsvRow,
  errors: CsvRowError[],
): Promise<boolean> {
  const validated = validateInventoryCsvRow(row.fields);
  if (!validated.valid) {
    recordRowFailure(errors, row, validated.message, validated.sku);
    return false;
  }

  const warehouseResult = await client.query<{ id: string; status: string }>(
    `SELECT "id", "status"
       FROM "Warehouse"
      WHERE "businessId" = $1 AND "code" = $2
      FOR SHARE`,
    [businessId, validated.warehouseCode],
  );
  const warehouse = warehouseResult.rows[0];
  if (!warehouse) {
    recordRowFailure(errors, row, 'Warehouse code was not found in this business.');
    return false;
  }
  if (warehouse.status !== 'ACTIVE') {
    recordRowFailure(errors, row, 'Warehouse is suspended and cannot receive stock.');
    return false;
  }

  const variantResult = await client.query<{ id: string }>(
    `SELECT "id" FROM "ProductVariant"
      WHERE "businessId" = $1 AND "sku" = $2`,
    [businessId, validated.sku],
  );
  const variant = variantResult.rows[0];
  if (!variant) {
    recordRowFailure(errors, row, 'SKU was not found in this business.');
    return false;
  }

  await client.query(
    `INSERT INTO "InventoryStock"
       ("id", "warehouseId", "variantId", "status", "quantityOnHand",
        "quantityReserved", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, 'ACTIVE', 0, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
     ON CONFLICT ("warehouseId", "variantId") DO NOTHING`,
    [randomUUID(), warehouse.id, variant.id],
  );

  const stockResult = await client.query<{
    id: string;
    status: string;
    quantityOnHand: number;
    quantityReserved: number;
  }>(
    `SELECT "id", "status", "quantityOnHand", "quantityReserved"
       FROM "InventoryStock"
      WHERE "warehouseId" = $1 AND "variantId" = $2
      FOR UPDATE`,
    [warehouse.id, variant.id],
  );
  const stock = stockResult.rows[0];
  if (!stock) throw new Error('Inventory stock row could not be created');
  if (stock.status !== 'ACTIVE') {
    recordRowFailure(errors, row, 'Inventory for this SKU is suspended.');
    return false;
  }
  if (validated.quantity < stock.quantityReserved) {
    recordRowFailure(
      errors,
      row,
      `Quantity cannot be lower than the ${stock.quantityReserved} reserved units.`,
    );
    return false;
  }

  const delta = validated.quantity - stock.quantityOnHand;
  await client.query(
    `UPDATE "InventoryStock"
        SET "quantityOnHand" = $2, "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = $1`,
    [stock.id, validated.quantity],
  );
  if (delta !== 0) {
    await client.query(
      `INSERT INTO "InventoryLedger"
         ("id", "stockId", "actorUserId", "delta", "reason", "createdAt")
       VALUES ($1, $2, $3, $4, 'CSV_IMPORT', CURRENT_TIMESTAMP)`,
      [randomUUID(), stock.id, createdByUserId, delta],
    );
  }
  return true;
}

async function applyBatch(
  pool: Pool,
  importJobId: string,
  businessId: string,
  createdByUserId: string,
  rows: CsvRow[],
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const businessResult = await client.query<{ status: string }>(
      `SELECT "status" FROM "Business" WHERE "id" = $1 FOR SHARE`,
      [businessId],
    );
    if (!businessResult.rows[0]) {
      throw new UnrecoverableError('The supplier business no longer exists');
    }

    const rowErrors: CsvRowError[] = [];
    let successfulRows = 0;
    if (businessResult.rows[0].status !== 'ACTIVE') {
      for (const row of rows) {
        recordRowFailure(rowErrors, row, 'Supplier business is suspended.');
      }
    } else {
      for (const row of rows) {
        if (await applyCsvRow(client, businessId, createdByUserId, row, rowErrors)) {
          successfulRows += 1;
        }
      }
    }

    for (const error of rowErrors) {
      await client.query(
        `INSERT INTO "InventoryImportRowError" ("id", "jobId", "rowNumber", "sku", "message")
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT ("jobId", "rowNumber") DO NOTHING`,
        [randomUUID(), importJobId, error.rowNumber, error.sku, error.message],
      );
    }

    const lastProcessedRow = rows[rows.length - 1]!.rowNumber;
    await client.query(
      `UPDATE "InventoryImportJob"
          SET "processedRows" = "processedRows" + $2,
              "successfulRows" = "successfulRows" + $3,
              "errorRows" = "errorRows" + $4,
              "lastProcessedRow" = $5,
              "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = $1`,
      [importJobId, rows.length, successfulRows, rowErrors.length, lastProcessedRow],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function markCompleted(pool: Pool, importJobId: string): Promise<void> {
  await pool.query(
    `UPDATE "InventoryImportJob"
        SET "status" = CASE WHEN "errorRows" = 0
                            THEN 'COMPLETED'::"InventoryImportStatus"
                            ELSE 'COMPLETED_WITH_ERRORS'::"InventoryImportStatus"
                       END,
            "completedAt" = CURRENT_TIMESTAMP,
            "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = $1 AND "status" = 'PROCESSING'`,
    [importJobId],
  );
}

export async function processInventoryImport(
  data: InventoryImportJobData,
  pool: Pool,
  storage: ImportFileStorage = createImportFileStorage(),
): Promise<void> {
  const record = await readImportRecord(pool, data);
  if (!record) throw new UnrecoverableError('Import job record was not found');
  if (['COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED'].includes(record.status)) return;

  await pool.query(
    `UPDATE "InventoryImportJob"
        SET "status" = 'PROCESSING',
            "startedAt" = COALESCE("startedAt", CURRENT_TIMESTAMP),
            "failureMessage" = NULL,
            "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = $1`,
    [data.importJobId],
  );

  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    max_record_size: 16_384,
  });
  const source = await storage.open(record.storageKey);
  const pipelineResult = pipeline(source, parser).then(
    () => null,
    (error: unknown) => {
      parser.destroy(error instanceof Error ? error : new Error(String(error)));
      return error;
    },
  );

  let headerRead = false;
  let csvRowNumber = 1;
  let batch: CsvRow[] = [];
  try {
    for await (const fields of parser as AsyncIterable<string[]>) {
      if (!headerRead) {
        headerRead = true;
        const header = fields.map((cell) => cell.trim().toLowerCase());
        if (
          header.length !== 3 ||
          header[0] !== 'sku' ||
          header[1] !== 'warehouse_code' ||
          header[2] !== 'quantity'
        ) {
          throw new UnrecoverableError('CSV header is invalid');
        }
        continue;
      }

      csvRowNumber += 1;
      if (csvRowNumber <= record.lastProcessedRow) continue;
      batch.push({ rowNumber: csvRowNumber, fields });
      if (batch.length === BATCH_SIZE) {
        await applyBatch(pool, data.importJobId, record.businessId, record.createdByUserId, batch);
        batch = [];
      }
    }
    const streamError = await pipelineResult;
    if (streamError) {
      throw streamError instanceof Error
        ? streamError
        : new Error(typeof streamError === 'string' ? streamError : 'CSV stream failed');
    }
  } catch (error) {
    source.destroy();
    if (error instanceof UnrecoverableError) throw error;
    if (error instanceof Error && error.name === 'CsvError') {
      throw new UnrecoverableError(
        'CSV contains a malformed row; correct the file and upload again',
      );
    }
    throw error;
  }

  if (!headerRead || csvRowNumber - 1 !== record.totalRows) {
    throw new UnrecoverableError('The stored CSV file did not match its validated row count');
  }
  if (batch.length > 0) {
    await applyBatch(pool, data.importJobId, record.businessId, record.createdByUserId, batch);
  }
  await markCompleted(pool, data.importJobId);

  try {
    await storage.delete(record.storageKey);
  } catch (error) {
    console.error('[inventory-import] Completed job file cleanup failed', error);
  }
}
