import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { workerDatabase } from '../db.js';
import { processInventoryImport } from './inventory-import.js';

describe('inventory CSV import worker', () => {
  const suffix = randomUUID();
  const userId = randomUUID();
  const businessId = randomUUID();
  const productId = randomUUID();
  const variantId = randomUUID();
  const warehouseId = randomUUID();
  const importJobId = randomUUID();
  const resumeJobId = randomUUID();
  const storageKey = `inventory-imports/${businessId}/${importJobId}.csv`;
  let created = false;

  beforeAll(async () => {
    await workerDatabase.query(
      `INSERT INTO "User" ("id", "firstName", "lastName", "email", "passwordHash", "updatedAt")
       VALUES ($1, 'Import', 'Worker', $2, 'unused', CURRENT_TIMESTAMP)`,
      [userId, `inventory-import-${suffix}@example.test`],
    );
    await workerDatabase.query(
      `INSERT INTO "Business" ("id", "name", "slug", "ownerId", "type", "updatedAt")
       VALUES ($1, 'CSV Import Test', $2, $3, 'SUPPLIER', CURRENT_TIMESTAMP)`,
      [businessId, `csv-import-${suffix}`, userId],
    );
    await workerDatabase.query(
      `INSERT INTO "Product" ("id", "businessId", "name", "updatedAt")
       VALUES ($1, $2, 'CSV import test product', CURRENT_TIMESTAMP)`,
      [productId, businessId],
    );
    await workerDatabase.query(
      `INSERT INTO "ProductVariant" ("id", "productId", "businessId", "sku", "basePriceKobo")
       VALUES ($1, $2, $3, 'AFR-RICE-50KG', 100)`,
      [variantId, productId, businessId],
    );
    await workerDatabase.query(
      `INSERT INTO "Warehouse" ("id", "businessId", "name", "code", "isDefault", "updatedAt")
       VALUES ($1, $2, 'MAIN', 'MAIN', true, CURRENT_TIMESTAMP)`,
      [warehouseId, businessId],
    );
    await workerDatabase.query(
      `INSERT INTO "InventoryStock"
         ("id", "warehouseId", "variantId", "quantityOnHand", "quantityReserved", "updatedAt")
       VALUES ($1, $2, $3, 5, 2, CURRENT_TIMESTAMP)`,
      [randomUUID(), warehouseId, variantId],
    );
    created = true;
  });

  afterAll(async () => {
    if (created) {
      await workerDatabase.query(`DELETE FROM "InventoryImportJob" WHERE "businessId" = $1`, [
        businessId,
      ]);
      await workerDatabase.query(
        `DELETE FROM "InventoryLedger"
          WHERE "stockId" IN (
            SELECT "id" FROM "InventoryStock" WHERE "warehouseId" = $1
          )`,
        [warehouseId],
      );
      await workerDatabase.query(`DELETE FROM "InventoryStock" WHERE "warehouseId" = $1`, [
        warehouseId,
      ]);
      await workerDatabase.query(`DELETE FROM "ProductVariant" WHERE "businessId" = $1`, [
        businessId,
      ]);
      await workerDatabase.query(`DELETE FROM "Product" WHERE "businessId" = $1`, [businessId]);
      await workerDatabase.query(`DELETE FROM "Warehouse" WHERE "id" = $1`, [warehouseId]);
      await workerDatabase.query(`DELETE FROM "Business" WHERE "id" = $1`, [businessId]);
      await workerDatabase.query(`DELETE FROM "User" WHERE "id" = $1`, [userId]);
    }
    await workerDatabase.end();
  });

  it('sets absolute counts, isolates row errors, writes deltas, and resumes from a committed checkpoint', async () => {
    const csv = [
      'sku,warehouse_code,quantity',
      'AFR-RICE-50KG,MAIN,9',
      'AFR-RICE-50KG,UNKNOWN-WAREHOUSE,4',
      'UNKNOWN-SKU,MAIN,12',
      'AFR-RICE-50KG,MAIN,1',
      'AFR-RICE-50KG,MAIN,9',
    ].join('\n');
    await workerDatabase.query(
      `INSERT INTO "InventoryImportJob"
         ("id", "businessId", "createdByUserId", "originalName", "storageKey",
          "totalRows", "updatedAt")
       VALUES ($1, $2, $3, 'first.csv', $4, 5, CURRENT_TIMESTAMP)`,
      [importJobId, businessId, userId, storageKey],
    );
    const storage = {
      open: () => Promise.resolve(Readable.from([Buffer.from(csv)])),
      save: () => Promise.resolve(),
      delete: () => Promise.resolve(),
    };
    await processInventoryImport({ importJobId, businessId, storageKey }, workerDatabase, storage);

    const completed = await workerDatabase.query<{
      status: string;
      processedRows: number;
      successfulRows: number;
      errorRows: number;
      lastProcessedRow: number;
    }>(
      `SELECT "status", "processedRows", "successfulRows", "errorRows", "lastProcessedRow"
         FROM "InventoryImportJob" WHERE "id" = $1`,
      [importJobId],
    );
    expect(completed.rows[0]).toMatchObject({
      status: 'COMPLETED_WITH_ERRORS',
      processedRows: 5,
      successfulRows: 2,
      errorRows: 3,
      lastProcessedRow: 6,
    });
    const stockRows = await workerDatabase.query<{
      code: string;
      quantityOnHand: number;
      quantityReserved: number;
    }>(
      `SELECT warehouse."code", stock."quantityOnHand", stock."quantityReserved"
         FROM "InventoryStock" stock
         JOIN "Warehouse" warehouse ON warehouse."id" = stock."warehouseId"
        WHERE stock."variantId" = $1 ORDER BY warehouse."code"`,
      [variantId],
    );
    expect(stockRows.rows).toEqual([{ code: 'MAIN', quantityOnHand: 9, quantityReserved: 2 }]);
    const rowErrors = await workerDatabase.query<{ rowNumber: number }>(
      `SELECT "rowNumber" FROM "InventoryImportRowError"
        WHERE "jobId" = $1 ORDER BY "rowNumber"`,
      [importJobId],
    );
    expect(rowErrors.rows.map((row) => row.rowNumber)).toEqual([3, 4, 5]);
    const ledger = await workerDatabase.query<{ delta: number }>(
      `SELECT "delta" FROM "InventoryLedger"
        WHERE "stockId" IN (
          SELECT "id" FROM "InventoryStock" WHERE "variantId" = $1
        )
        ORDER BY "delta"`,
      [variantId],
    );
    expect(ledger.rows.map((row) => row.delta)).toEqual([4]);

    const resumeCsv = [
      'sku,warehouse_code,quantity',
      'AFR-RICE-50KG,MAIN,9',
      'AFR-RICE-50KG,MAIN,8',
    ].join('\n');
    await workerDatabase.query(
      `INSERT INTO "InventoryImportJob"
         ("id", "businessId", "createdByUserId", "originalName", "storageKey",
          "totalRows", "processedRows", "successfulRows", "lastProcessedRow", "updatedAt")
       VALUES ($1, $2, $3, 'resume.csv', $4, 2, 1, 1, 2, CURRENT_TIMESTAMP)`,
      [resumeJobId, businessId, userId, `${storageKey}.resume`],
    );
    await processInventoryImport(
      {
        importJobId: resumeJobId,
        businessId,
        storageKey: `${storageKey}.resume`,
      },
      workerDatabase,
      {
        ...storage,
        open: () => Promise.resolve(Readable.from([Buffer.from(resumeCsv)])),
      },
    );
    const resumed = await workerDatabase.query<{
      status: string;
      processedRows: number;
      successfulRows: number;
      lastProcessedRow: number;
    }>(
      `SELECT "status", "processedRows", "successfulRows", "lastProcessedRow"
         FROM "InventoryImportJob" WHERE "id" = $1`,
      [resumeJobId],
    );
    expect(resumed.rows[0]).toMatchObject({
      status: 'COMPLETED',
      processedRows: 2,
      successfulRows: 2,
      lastProcessedRow: 3,
    });
    const finalStock = await workerDatabase.query<{ quantityOnHand: number }>(
      `SELECT "quantityOnHand" FROM "InventoryStock"
        WHERE "warehouseId" = $1 AND "variantId" = $2`,
      [warehouseId, variantId],
    );
    expect(finalStock.rows[0]?.quantityOnHand).toBe(8);
  });
});
