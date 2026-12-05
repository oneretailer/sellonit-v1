import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createImportFileStorage } from './import-storage.js';

describe('local import file storage', () => {
  const originalDriver = process.env.IMPORT_STORAGE_DRIVER;
  const originalDirectory = process.env.IMPORT_LOCAL_STORAGE_DIR;
  let temporaryDirectory: string | undefined;

  afterEach(async () => {
    if (temporaryDirectory) {
      await rm(temporaryDirectory, { recursive: true, force: true });
      temporaryDirectory = undefined;
    }
    if (originalDriver === undefined) delete process.env.IMPORT_STORAGE_DRIVER;
    else process.env.IMPORT_STORAGE_DRIVER = originalDriver;
    if (originalDirectory === undefined) delete process.env.IMPORT_LOCAL_STORAGE_DIR;
    else process.env.IMPORT_LOCAL_STORAGE_DIR = originalDirectory;
    vi.restoreAllMocks();
  });

  it('stores and streams files under the configured directory', async () => {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'sellonit-import-storage-'));
    process.env.IMPORT_STORAGE_DRIVER = 'local';
    process.env.IMPORT_LOCAL_STORAGE_DIR = temporaryDirectory;
    const storage = createImportFileStorage();
    const contents = Buffer.from('sku,warehouse_code,quantity\nRICE-50,MAIN,120');

    await storage.save('business/job.csv', contents);
    const stream = await storage.open('business/job.csv');
    let streamed = '';
    for await (const chunk of stream) streamed += chunk.toString();

    expect(streamed).toBe(contents.toString());
    expect(await readFile(join(temporaryDirectory, 'business', 'job.csv'), 'utf8')).toBe(
      contents.toString(),
    );
    await expect(storage.save('../outside.csv', contents)).rejects.toThrow(
      'Import storage key escapes the configured storage directory',
    );
  });
});
