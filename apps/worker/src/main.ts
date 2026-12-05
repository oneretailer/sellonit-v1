import { UnrecoverableError, Worker } from 'bullmq';
import {
  createImportFileStorage,
  createRedisConnection,
  INVENTORY_IMPORT_QUEUE,
  type InventoryImportJobData,
} from '@sellonit/queue';
import { workerDatabase } from './db.js';
import { processInventoryImport } from './jobs/inventory-import.js';

const worker = new Worker<InventoryImportJobData>(
  INVENTORY_IMPORT_QUEUE,
  (job) => processInventoryImport(job.data, workerDatabase),
  { connection: createRedisConnection(), concurrency: 4 },
);

worker.on('completed', (job) => {
  process.stdout.write(`Inventory import ${job.data.importJobId} completed\n`);
});

worker.on('failed', (job, error) => {
  if (!job) return;
  const isFinalFailure =
    error instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
  const status = isFinalFailure ? 'FAILED' : 'QUEUED';
  void workerDatabase
    .query(
      `UPDATE "InventoryImportJob"
          SET "status" = $2::"InventoryImportStatus",
              "failureMessage" = $3,
              "completedAt" = CASE WHEN $2 = 'FAILED' THEN CURRENT_TIMESTAMP ELSE NULL END,
              "updatedAt" = CURRENT_TIMESTAMP
        WHERE "id" = $1 AND "status" NOT IN ('COMPLETED', 'COMPLETED_WITH_ERRORS')`,
      [job.data.importJobId, status, error.message.slice(0, 1000)],
    )
    .catch((databaseError: unknown) => {
      console.error('[inventory-import] Could not persist failed job state', databaseError);
    });
  if (isFinalFailure) {
    void (async () => {
      try {
        await createImportFileStorage().delete(job.data.storageKey);
      } catch (storageError) {
        console.error('[inventory-import] Failed job file cleanup failed', storageError);
      }
    })();
  }
});

worker.on('error', (error) => {
  console.error('[inventory-import] Worker error', error);
});

process.stdout.write('Inventory import worker started\n');

let closing = false;
async function shutdown(): Promise<void> {
  if (closing) return;
  closing = true;
  try {
    await worker.close();
    await workerDatabase.end();
  } catch (error) {
    console.error('[inventory-import] Worker shutdown failed', error);
    process.exitCode = 1;
  }
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
