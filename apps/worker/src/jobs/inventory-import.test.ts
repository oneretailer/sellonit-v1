import { describe, expect, it } from 'vitest';
import { validateInventoryCsvRow } from './inventory-import.js';

describe('validateInventoryCsvRow', () => {
  it('accepts a zero quantity and normalizes warehouse codes', () => {
    expect(validateInventoryCsvRow(['AFR-RICE-50KG', ' main ', '0'])).toEqual({
      valid: true,
      sku: 'AFR-RICE-50KG',
      warehouseCode: 'MAIN',
      quantity: 0,
    });
  });

  it.each([
    [['SKU'], 'Each row must contain exactly three columns.'],
    [['', 'MAIN', '1'], 'SKU is required.'],
    [['SKU', '', '1'], 'Warehouse code is required.'],
    [['SKU', 'MAIN', '-1'], 'Quantity must be a whole number of zero or more.'],
    [['SKU', 'MAIN', '1.5'], 'Quantity must be a whole number of zero or more.'],
    [['SKU', 'MAIN', '2147483648'], 'Quantity must be between 0 and 2,147,483,647.'],
  ])('rejects invalid row %j', (fields, message) => {
    expect(validateInventoryCsvRow(fields)).toEqual({
      valid: false,
      sku: fields[0]?.trim() || null,
      message,
    });
  });
});
