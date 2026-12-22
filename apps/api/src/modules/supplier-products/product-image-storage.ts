import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

type R2Configuration = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
};

function configuration(): R2Configuration {
  const { R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PUBLIC_BASE_URL } =
    process.env;
  if (
    !R2_ACCOUNT_ID ||
    !R2_BUCKET ||
    !R2_ACCESS_KEY_ID ||
    !R2_SECRET_ACCESS_KEY ||
    !R2_PUBLIC_BASE_URL
  ) {
    throw new Error(
      'R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_PUBLIC_BASE_URL are required',
    );
  }
  return {
    accountId: R2_ACCOUNT_ID,
    bucket: R2_BUCKET,
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
    publicBaseUrl: R2_PUBLIC_BASE_URL,
  };
}

let client: S3Client | undefined;
let clientConfiguration: R2Configuration | undefined;

function getClient(config: R2Configuration): S3Client {
  if (
    !client ||
    !clientConfiguration ||
    clientConfiguration.accountId !== config.accountId ||
    clientConfiguration.accessKeyId !== config.accessKeyId ||
    clientConfiguration.secretAccessKey !== config.secretAccessKey
  ) {
    client?.destroy();
    client = new S3Client({
      region: 'auto',
      endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
    });
    clientConfiguration = config;
  }
  return client;
}

function publicUrl(baseUrl: string, key: string): string {
  const url = new URL(baseUrl);
  if (url.search || url.hash) {
    throw new Error('R2_PUBLIC_BASE_URL must not contain a query string or fragment');
  }
  if (url.protocol !== 'https:' && process.env.NODE_ENV === 'production') {
    throw new Error('R2_PUBLIC_BASE_URL must use HTTPS in production');
  }
  const path = key
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `${url.toString().replace(/\/+$/, '')}/${path}`;
}

export const productImageStorage = {
  publicUrl(key: string): string {
    const config = configuration();
    return publicUrl(config.publicBaseUrl, key);
  },

  async put(key: string, contents: Buffer, contentType: string): Promise<void> {
    const config = configuration();
    await getClient(config).send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: key,
        Body: contents,
        ContentType: contentType,
        CacheControl: 'public, max-age=31536000, immutable',
      }),
    );
  },

  async delete(key: string): Promise<void> {
    const config = configuration();
    await getClient(config).send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));
  },
};
