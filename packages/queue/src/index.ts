import { Queue, type JobsOptions } from 'bullmq';
import { Redis } from 'ioredis';
export { createImportFileStorage } from './import-storage.js';
export type { ImportFileStorage } from './import-storage.js';

export const INVENTORY_IMPORT_QUEUE = 'inventory-csv-import';
export const INVENTORY_IMPORT_JOB = 'process-inventory-csv';

export type InventoryImportJobData = {
  importJobId: string;
  businessId: string;
  storageKey: string;
};

export const inventoryImportJobOptions: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1_000 },
  removeOnComplete: 100,
  removeOnFail: 500,
};

export function createRedisConnection(): Redis {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) throw new Error('REDIS_URL is required for inventory import jobs');
  return new Redis(redisUrl, { maxRetriesPerRequest: null });
}

export function createInventoryImportQueue(): Queue<InventoryImportJobData> {
  return new Queue<InventoryImportJobData>(INVENTORY_IMPORT_QUEUE, {
    connection: createRedisConnection(),
    defaultJobOptions: inventoryImportJobOptions,
  });
}
