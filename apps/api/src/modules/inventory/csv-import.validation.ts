import { parse } from 'csv-parse/sync';
import { AuthError } from '../auth/auth.js';

export const MAX_INVENTORY_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_INVENTORY_IMPORT_ROWS = 5_000;

const expectedHeader = ['sku', 'warehouse_code', 'quantity'];

export function validateInventoryImportFile(file: {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}): number {
  if (file.size === 0) {
    throw new AuthError('CSV_EMPTY', 'The CSV file is empty', 422);
  }
  if (file.size > MAX_INVENTORY_IMPORT_BYTES) {
    throw new AuthError('CSV_FILE_TOO_LARGE', 'CSV files must be 5 MB or smaller', 413);
  }
  if (
    !file.originalname.toLowerCase().endsWith('.csv') ||
    ![
      '',
      'application/csv',
      'application/octet-stream',
      'application/vnd.ms-excel',
      'text/csv',
    ].includes(file.mimetype)
  ) {
    throw new AuthError('CSV_INVALID_TYPE', 'Upload a UTF-8 CSV file with a .csv filename', 415);
  }

  let contents: string;
  try {
    contents = new TextDecoder('utf-8', { fatal: true }).decode(file.buffer);
  } catch {
    throw new AuthError('CSV_INVALID_ENCODING', 'CSV files must use UTF-8 encoding', 422);
  }

  let rows: string[][];
  try {
    rows = parse(contents, {
      bom: true,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: 16_384,
    });
  } catch {
    throw new AuthError('CSV_INVALID_FORMAT', 'The CSV file could not be parsed', 422);
  }

  const header = rows[0]?.map((cell) => cell.trim().toLowerCase());
  if (
    !header ||
    header.length !== expectedHeader.length ||
    !expectedHeader.every((column, index) => header[index] === column)
  ) {
    throw new AuthError(
      'CSV_INVALID_HEADER',
      'The first row must be: sku,warehouse_code,quantity',
      422,
    );
  }

  const totalRows = rows.length - 1;
  if (totalRows === 0) {
    throw new AuthError('CSV_NO_DATA', 'Add at least one stock row below the header', 422);
  }
  if (totalRows > MAX_INVENTORY_IMPORT_ROWS) {
    throw new AuthError(
      'CSV_TOO_MANY_ROWS',
      `CSV files may contain at most ${MAX_INVENTORY_IMPORT_ROWS.toLocaleString('en-US')} rows`,
      422,
    );
  }
  return totalRows;
}
