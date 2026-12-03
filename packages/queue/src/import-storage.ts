import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createReadStream, promises as fs } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';

export interface ImportFileStorage {
  save(key: string, contents: Uint8Array): Promise<void>;
  open(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
}

function safeLocalPath(root: string, key: string): string {
  if (isAbsolute(key)) throw new Error('Import storage keys must be relative');
  const path = resolve(root, ...key.split('/'));
  const pathFromRoot = relative(root, path);
  if (pathFromRoot === '..' || pathFromRoot.startsWith(`..${sep}`) || isAbsolute(pathFromRoot)) {
    throw new Error('Import storage key escapes the configured storage directory');
  }
  return path;
}

class LocalImportFileStorage implements ImportFileStorage {
  constructor(private readonly root: string) {}

  async save(key: string, contents: Uint8Array): Promise<void> {
    const path = safeLocalPath(this.root, key);
    await fs.mkdir(dirname(path), { recursive: true });
    await fs.writeFile(path, contents, { flag: 'wx', mode: 0o600 });
  }

  open(key: string): Promise<Readable> {
    return Promise.resolve(createReadStream(safeLocalPath(this.root, key)));
  }

  async delete(key: string): Promise<void> {
    await fs.rm(safeLocalPath(this.root, key), { force: true });
  }
}

class S3ImportFileStorage implements ImportFileStorage {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor() {
    this.bucket = process.env.IMPORT_S3_BUCKET ?? '';
    const accessKeyId = process.env.IMPORT_S3_ACCESS_KEY_ID;
    const secretAccessKey = process.env.IMPORT_S3_SECRET_ACCESS_KEY;
    if (!this.bucket || !accessKeyId || !secretAccessKey) {
      throw new Error(
        'IMPORT_S3_BUCKET, IMPORT_S3_ACCESS_KEY_ID, and IMPORT_S3_SECRET_ACCESS_KEY are required for S3 storage',
      );
    }

    this.client = new S3Client({
      region: process.env.IMPORT_S3_REGION ?? 'us-east-1',
      endpoint: process.env.IMPORT_S3_ENDPOINT || undefined,
      forcePathStyle: process.env.IMPORT_S3_FORCE_PATH_STYLE !== 'false',
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  async save(key: string, contents: Uint8Array): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: contents,
        ContentType: 'text/csv; charset=utf-8',
      }),
    );
  }

  async open(key: string): Promise<Readable> {
    const response = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    const body = response.Body;
    if (!body) throw new Error(`Stored import file "${key}" has no response body`);
    if (body instanceof Readable) return body;
    if (typeof (body as AsyncIterable<Uint8Array>)[Symbol.asyncIterator] === 'function') {
      return Readable.from(body as AsyncIterable<Uint8Array>);
    }
    throw new Error(`Stored import file "${key}" is not a readable stream`);
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

export function createImportFileStorage(): ImportFileStorage {
  const driver = process.env.IMPORT_STORAGE_DRIVER ?? 'local';
  if (driver === 's3') return new S3ImportFileStorage();
  if (driver !== 'local') {
    throw new Error(`Unsupported IMPORT_STORAGE_DRIVER "${driver}"`);
  }

  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  const defaultDirectory = resolve(moduleDirectory, '../../../.data/inventory-imports');
  const root = resolve(process.env.IMPORT_LOCAL_STORAGE_DIR || defaultDirectory);
  return new LocalImportFileStorage(root);
}
