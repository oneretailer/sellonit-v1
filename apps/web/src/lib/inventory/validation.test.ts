import { describe, expect, it } from 'vitest';
import { MAX_ADJUSTMENT_QUANTITY } from './constants';
import {
  MAX_CSV_QUANTITY,
  QUANTITY_MAX_ERROR,
  QUANTITY_NUMERIC_ERROR,
  buildInventoryCsvTemplate,
  formatProposedChange,
  parseInventoryCsv,
  validateStockAdjustment,
  validateWarehouseForm,
} from './validation';

describe('validateStockAdjustment', () => {
  it('rejects empty, zero, negative, decimal, and non-numeric inputs', () => {
    for (const bad of ['', '   ', '0', '-3', '2.5', '12a', 'abc']) {
      expect(validateStockAdjustment(bad, 'increase', 10)).toEqual({
        valid: false,
        quantity: null,
        error: QUANTITY_NUMERIC_ERROR,
      });
    }
  });

  it('enforces the named maximum quantity constant', () => {
    expect(validateStockAdjustment(String(MAX_ADJUSTMENT_QUANTITY), 'increase', 0)).toEqual({
      valid: true,
      quantity: MAX_ADJUSTMENT_QUANTITY,
      error: null,
    });
    expect(validateStockAdjustment(String(MAX_ADJUSTMENT_QUANTITY + 1), 'increase', 0)).toEqual({
      valid: false,
      quantity: null,
      error: QUANTITY_MAX_ERROR,
    });
  });

  it('caps decreases at current available stock while allowing increases of any valid size', () => {
    expect(validateStockAdjustment('12', 'increase', 3)).toEqual({
      valid: true,
      quantity: 12,
      error: null,
    });
    expect(validateStockAdjustment('3', 'decrease', 3)).toEqual({
      valid: true,
      quantity: 3,
      error: null,
    });
    expect(validateStockAdjustment('4', 'decrease', 3)).toEqual({
      valid: false,
      quantity: null,
      error: "You can't remove more than the available stock (3).",
    });
    expect(validateStockAdjustment('1', 'decrease', 0)).toEqual({
      valid: false,
      quantity: null,
      error: "You can't remove more than the available stock (0).",
    });
  });
});

describe('formatProposedChange', () => {
  it('formats plural and singular increases', () => {
    expect(
      formatProposedChange({
        direction: 'increase',
        quantityText: '12',
        productName: 'Linen shirt',
        availableQuantity: 3,
      }),
    ).toEqual({
      valid: true,
      headline: 'Proposed change: +12 units',
      detail:
        'Increase stock for Linen shirt by 12 units. Availability refreshes after the update.',
    });

    expect(
      formatProposedChange({
        direction: 'increase',
        quantityText: '1',
        productName: 'Linen shirt',
        availableQuantity: 3,
      }),
    ).toEqual({
      valid: true,
      headline: 'Proposed change: +1 unit',
      detail: 'Increase stock for Linen shirt by 1 unit. Availability refreshes after the update.',
    });
  });

  it('formats plural and singular decreases', () => {
    expect(
      formatProposedChange({
        direction: 'decrease',
        quantityText: '2',
        productName: 'Linen shirt',
        availableQuantity: 3,
      }),
    ).toEqual({
      valid: true,
      headline: 'Proposed change: -2 units',
      detail: 'Decrease stock for Linen shirt by 2 units. Availability refreshes after the update.',
    });

    expect(
      formatProposedChange({
        direction: 'decrease',
        quantityText: '1',
        productName: 'Linen shirt',
        availableQuantity: 3,
      }),
    ).toEqual({
      valid: true,
      headline: 'Proposed change: -1 unit',
      detail: 'Decrease stock for Linen shirt by 1 unit. Availability refreshes after the update.',
    });
  });

  it('distinguishes empty quantity from invalid quantity in the proposed change box', () => {
    expect(
      formatProposedChange({
        direction: 'increase',
        quantityText: '',
        productName: 'Linen shirt',
        availableQuantity: 3,
      }),
    ).toEqual({
      valid: false,
      headline: 'Proposed change: —',
      detail: 'A quantity is required to continue.',
    });

    expect(
      formatProposedChange({
        direction: 'decrease',
        quantityText: '5',
        productName: 'Linen shirt',
        availableQuantity: 3,
      }),
    ).toEqual({
      valid: false,
      headline: 'Proposed change: —',
      detail: 'Enter a quantity to review your change.',
    });
  });
});

describe('parseInventoryCsv', () => {
  const known = new Map([
    ['SF-LS-014', 'Linen shirt'],
    ['SF-CT-001', 'Classic cotton tee'],
  ]);

  it('requires the PR #21 3-column header sku,warehouse_code,quantity', () => {
    expect(parseInventoryCsv('sku,quantity\nSF-LS-014,25\n', known)).toEqual({
      validRows: [],
      errors: [
        {
          rowNumber: 1,
          sku: '—',
          message: 'The first row must be: sku,warehouse_code,quantity.',
        },
      ],
    });
  });

  it('matches SKUs case-sensitively, allows up to 2,147,483,647, and lets later duplicate rows overwrite earlier ones', () => {
    const csv = [
      'sku,warehouse_code,quantity',
      'SF-LS-014,MAIN,10',
      'SF-LS-014,MAIN,20',
      'sf-ls-014,MAIN,5',
      `SF-CT-001,MAIN,${MAX_CSV_QUANTITY}`,
      `SF-CT-001,ABJ,${MAX_CSV_QUANTITY + 1}`,
      'SF-CT-001,LAG,abc',
    ].join('\n');
    const result = parseInventoryCsv(csv, known);
    expect(result.validRows).toEqual([
      {
        rowNumber: 3,
        sku: 'SF-LS-014',
        warehouseCode: 'MAIN',
        productName: 'Linen shirt',
        availableQuantity: 20,
      },
      {
        rowNumber: 5,
        sku: 'SF-CT-001',
        warehouseCode: 'MAIN',
        productName: 'Classic cotton tee',
        availableQuantity: MAX_CSV_QUANTITY,
      },
    ]);
    expect(result.errors).toEqual([
      { rowNumber: 4, sku: 'sf-ls-014', message: 'No product variant matches this SKU.' },
      {
        rowNumber: 6,
        sku: 'SF-CT-001',
        message: 'Quantity must be between 0 and 2,147,483,647.',
      },
      {
        rowNumber: 7,
        sku: 'SF-CT-001',
        message: 'Quantity must be a whole number (0 or greater).',
      },
    ]);
  });

  it('parses PR #21 three-column sku,warehouse_code,quantity CSV and builds matching templates', () => {
    const csv = 'sku,warehouse_code,quantity\nSF-LS-014,MAIN,25\nSF-LS-014,ABJ-01,10\n';
    expect(parseInventoryCsv(csv, known)).toEqual({
      validRows: [
        {
          rowNumber: 2,
          sku: 'SF-LS-014',
          warehouseCode: 'MAIN',
          productName: 'Linen shirt',
          availableQuantity: 25,
        },
        {
          rowNumber: 3,
          sku: 'SF-LS-014',
          warehouseCode: 'ABJ-01',
          productName: 'Linen shirt',
          availableQuantity: 10,
        },
      ],
      errors: [],
    });

    expect(
      buildInventoryCsvTemplate([
        { sku: 'SLN-8801', warehouseCode: 'MAIN', availableQuantity: 21, quantityOnHand: 25 },
      ]),
    ).toBe('sku,warehouse_code,quantity\nSLN-8801,MAIN,25\n');
  });
});

describe('validateWarehouseForm', () => {
  it('validates warehouse name, code format, and MAIN code protection on default warehouse', () => {
    expect(validateWarehouseForm({ name: '', code: 'bad code!', address: '', state: '' })).toEqual({
      name: 'Enter a warehouse name.',
      code: 'Use 1–32 letters, numbers, underscores, or hyphens.',
    });

    expect(
      validateWarehouseForm(
        { name: 'Primary', code: 'LAGOS-1', address: '', state: '' },
        { isDefault: true },
      ),
    ).toEqual({
      code: 'The default warehouse code must remain MAIN.',
    });

    expect(
      validateWarehouseForm(
        { name: 'Lagos Mainland', code: 'MAIN', address: 'Marina', state: 'Lagos' },
        { isDefault: true },
      ),
    ).toEqual({});
  });
});
