import { describe, expect, it } from 'vitest';
import { AuthError } from '../auth/auth.js';
import {
  MAX_INVENTORY_IMPORT_BYTES,
  MAX_INVENTORY_IMPORT_ROWS,
  validateInventoryImportFile,
} from './csv-import.validation.js';

function csvFile(contents: Buffer | string, options: { name?: string; type?: string } = {}) {
  const buffer = Buffer.isBuffer(contents) ? contents : Buffer.from(contents, 'utf8');
  return {
    originalname: options.name ?? 'inventory.csv',
    mimetype: options.type ?? 'text/csv',
    size: buffer.byteLength,
    buffer,
  };
}

describe('validateInventoryImportFile', () => {
  it('accepts UTF-8 CSVs with the required header and counts non-empty data rows', () => {
    const file = csvFile(
      '\uFEFFsku,warehouse_code,quantity\r\nRICE-50,MAIN,120\r\n\r\nRICE-50,IKEJA,40',
    );
    expect(validateInventoryImportFile(file)).toBe(2);
  });

  it('rejects the wrong header, invalid UTF-8, and files over the size limit', () => {
    expect(() => validateInventoryImportFile(csvFile('sku,quantity\nRICE-50,4'))).toThrow(
      expect.objectContaining({ code: 'CSV_INVALID_HEADER' }),
    );
    expect(() => validateInventoryImportFile(csvFile(Buffer.from([0xc3, 0x28])))).toThrow(
      expect.objectContaining({ code: 'CSV_INVALID_ENCODING' }),
    );
    expect(() =>
      validateInventoryImportFile(csvFile(Buffer.alloc(MAX_INVENTORY_IMPORT_BYTES + 1, 0x20))),
    ).toThrow(expect.objectContaining({ code: 'CSV_FILE_TOO_LARGE' }));
  });

  it('enforces the row cap and validates the file MIME type and extension', () => {
    const overLimit = `sku,warehouse_code,quantity\n${'RICE-50,MAIN,1\n'.repeat(MAX_INVENTORY_IMPORT_ROWS + 1)}`;
    expect(() => validateInventoryImportFile(csvFile(overLimit))).toThrow(
      expect.objectContaining({ code: 'CSV_TOO_MANY_ROWS' }),
    );
    expect(() =>
      validateInventoryImportFile(
        csvFile('sku,warehouse_code,quantity\nRICE-50,MAIN,1', {
          type: 'text/plain',
        }),
      ),
    ).toThrow(expect.objectContaining({ code: 'CSV_INVALID_TYPE' }));
    expect(() =>
      validateInventoryImportFile(
        csvFile('sku,warehouse_code,quantity\nRICE-50,MAIN,1', {
          name: 'inventory.txt',
        }),
      ),
    ).toThrow(expect.objectContaining({ code: 'CSV_INVALID_TYPE' }));
  });

  it('uses the standard API error type for request validation failures', () => {
    try {
      validateInventoryImportFile(csvFile('sku,warehouse_code,quantity'));
      expect.fail('Expected a validation error');
    } catch (error) {
      expect(error).toBeInstanceOf(AuthError);
      expect((error as AuthError).code).toBe('CSV_NO_DATA');
    }
  });
});
