import { Pool } from 'pg';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required to start the worker');

const connectionUrl = new URL(databaseUrl);
connectionUrl.searchParams.delete('schema');

export const workerDatabase = new Pool({
  connectionString: connectionUrl.toString(),
  max: 10,
});
