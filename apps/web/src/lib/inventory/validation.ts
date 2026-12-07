import { MAX_ADJUSTMENT_QUANTITY } from './constants';
import type {
  AdjustmentDirection,
  CsvImportRowError,
  CsvImportRowPreview,
  CsvImportValidationResult,
  InventoryItem,
} from './types';

export type StockAdjustmentValidation =
  { valid: true; quantity: number; error: null } | { valid: false; quantity: null; error: string };

export const QUANTITY_NUMERIC_ERROR = 'Enter a numeric quantity.';
export const QUANTITY_MAX_ERROR = `Enter a quantity of ${MAX_ADJUSTMENT_QUANTITY.toLocaleString('en-US')} or less.`;
/** Matches PR #21 worker 32-bit signed integer upper bound (`2_147_483_647`). */
export const MAX_CSV_QUANTITY = 2_147_483_647;

export function decreaseCapError(availableQuantity: number): string {
  return `You can't remove more than the available stock (${availableQuantity}).`;
}

/**
 * Validates the manual stock adjustment quantity.
 * - Required positive whole number (`1..MAX_ADJUSTMENT_QUANTITY`).
 * - For `decrease`, quantity cannot exceed `availableQuantity` (blocks taking stock below zero).
 */
export function validateStockAdjustment(
  quantityText: string,
  direction: AdjustmentDirection,
  availableQuantity: number,
): StockAdjustmentValidation {
  const trimmed = quantityText.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return { valid: false, quantity: null, error: QUANTITY_NUMERIC_ERROR };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return { valid: false, quantity: null, error: QUANTITY_NUMERIC_ERROR };
  }
  if (parsed > MAX_ADJUSTMENT_QUANTITY) {
    return { valid: false, quantity: null, error: QUANTITY_MAX_ERROR };
  }
  if (direction === 'decrease' && parsed > availableQuantity) {
    return { valid: false, quantity: null, error: decreaseCapError(availableQuantity) };
  }
  return { valid: true, quantity: parsed, error: null };
}

export type ProposedChangeCopy = {
  valid: boolean;
  headline: string;
  detail: string;
};

/**
 * Live preview copy for the Adjust Stock dialog's Proposed Change box.
 */
export function formatProposedChange({
  direction,
  quantityText,
  productName,
  availableQuantity,
}: {
  direction: AdjustmentDirection;
  quantityText: string;
  productName: string;
  availableQuantity: number;
}): ProposedChangeCopy {
  if (!quantityText.trim()) {
    return {
      valid: false,
      headline: 'Proposed change: —',
      detail: 'A quantity is required to continue.',
    };
  }
  const validation = validateStockAdjustment(quantityText, direction, availableQuantity);
  if (!validation.valid) {
    return {
      valid: false,
      headline: 'Proposed change: —',
      detail: 'Enter a quantity to review your change.',
    };
  }
  const { quantity } = validation;
  const unitWord = quantity === 1 ? 'unit' : 'units';
  if (direction === 'increase') {
    return {
      valid: true,
      headline: `Proposed change: +${quantity} ${unitWord}`,
      detail: `Increase stock for ${productName} by ${quantity} ${unitWord}. Availability refreshes after the update.`,
    };
  }
  return {
    valid: true,
    headline: `Proposed change: -${quantity} ${unitWord}`,
    detail: `Decrease stock for ${productName} by ${quantity} ${unitWord}. Availability refreshes after the update.`,
  };
}

export type WarehouseFormValues = {
  name: string;
  code: string;
  address: string;
  state: string;
};

export type WarehouseFieldErrors = Partial<Record<keyof WarehouseFormValues, string>>;

const WAREHOUSE_CODE_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/;

export function validateWarehouseForm(
  values: WarehouseFormValues,
  options: { isDefault?: boolean } = {},
): WarehouseFieldErrors {
  const errors: WarehouseFieldErrors = {};
  const name = values.name.trim();
  const code = values.code.trim().toUpperCase();
  const address = values.address.trim();
  const state = values.state.trim();

  if (!name) {
    errors.name = 'Enter a warehouse name.';
  } else if (name.length > 100) {
    errors.name = 'Use at most 100 characters.';
  }

  if (!code) {
    errors.code = 'Enter a warehouse code.';
  } else if (!WAREHOUSE_CODE_PATTERN.test(code)) {
    errors.code = 'Use 1–32 letters, numbers, underscores, or hyphens.';
  } else if (options.isDefault && code !== 'MAIN') {
    errors.code = 'The default warehouse code must remain MAIN.';
  }

  if (address.length > 500) {
    errors.address = 'Use at most 500 characters.';
  }
  if (state.length > 100) {
    errors.state = 'Use at most 100 characters.';
  }
  return errors;
}

function stripCellQuotes(cell: string): string {
  const trimmed = cell.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Generates a UTF-8 CSV template matching PR #21 (`sku,warehouse_code,quantity`).
 */
export function buildInventoryCsvTemplate(
  items: readonly Pick<
    InventoryItem,
    'sku' | 'warehouseCode' | 'quantityOnHand' | 'availableQuantity'
  >[] = [],
  defaultWarehouseCode = 'MAIN',
): string {
  const lines = ['sku,warehouse_code,quantity'];
  if (items.length === 0) {
    lines.push(`SLN-EXAMPLE-0001,${escapeCsvCell(defaultWarehouseCode)},25`);
    return `${lines.join('\n')}\n`;
  }
  for (const item of items) {
    if (!item.sku) continue;
    const warehouseCode = item.warehouseCode || defaultWarehouseCode;
    const quantity = item.quantityOnHand ?? item.availableQuantity;
    lines.push(`${escapeCsvCell(item.sku)},${escapeCsvCell(warehouseCode)},${quantity}`);
  }
  return `${lines.join('\n')}\n`;
}

const EXPECTED_CSV_HEADER = ['sku', 'warehouse_code', 'quantity'] as const;

/**
 * Parses and validates a supplier stock CSV aligned with PR #21 live rules:
 * - Required 3-column header: `sku,warehouse_code,quantity`
 * - Exact 3 columns per row
 * - Case-sensitive `ProductVariant.sku` lookup when `knownProductBySku` is supplied
 * - Whole-number quantity `0..2_147_483_647`
 * - Later duplicate `(sku, warehouse_code)` rows overwrite earlier rows (last-row-wins)
 */
export function parseInventoryCsv(
  csvText: string,
  knownProductBySku?: ReadonlyMap<string, string>,
): CsvImportValidationResult {
  const rawLines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim());

  const nonEmptyLines = rawLines
    .map((line, index) => ({ line, rowNumber: index + 1 }))
    .filter((entry) => entry.line.length > 0);

  if (nonEmptyLines.length === 0) {
    return {
      validRows: [],
      errors: [{ rowNumber: 1, sku: '—', message: 'The CSV file is empty.' }],
    };
  }

  const headerCells = nonEmptyLines[0]!.line
    .split(',')
    .map((cell) => stripCellQuotes(cell).toLowerCase());
  const validHeader =
    headerCells.length === EXPECTED_CSV_HEADER.length &&
    EXPECTED_CSV_HEADER.every((column, index) => headerCells[index] === column);

  if (!validHeader) {
    return {
      validRows: [],
      errors: [
        {
          rowNumber: nonEmptyLines[0]!.rowNumber,
          sku: '—',
          message: 'The first row must be: sku,warehouse_code,quantity.',
        },
      ],
    };
  }

  const dataLines = nonEmptyLines.slice(1);
  if (dataLines.length === 0) {
    return {
      validRows: [],
      errors: [{ rowNumber: 1, sku: '—', message: 'Add at least one SKU row below the header.' }],
    };
  }

  const validByKey = new Map<string, CsvImportRowPreview>();
  const errors: CsvImportRowError[] = [];

  for (const { line, rowNumber } of dataLines) {
    const cells = line.split(',').map(stripCellQuotes);
    if (cells.length !== EXPECTED_CSV_HEADER.length) {
      errors.push({
        rowNumber,
        sku: cells[0] || '—',
        message: 'Each row must contain exactly 3 columns: sku, warehouse_code, quantity.',
      });
      continue;
    }

    const sku = cells[0] ?? '';
    const warehouseCode = (cells[1] ?? '').toUpperCase();
    const qtyText = cells[2] ?? '';

    if (!sku) {
      errors.push({ rowNumber, sku: '—', message: 'SKU is required.' });
      continue;
    }

    if (!warehouseCode) {
      errors.push({ rowNumber, sku, message: 'Warehouse code is required.' });
      continue;
    }

    if (knownProductBySku && !knownProductBySku.has(sku)) {
      errors.push({ rowNumber, sku, message: 'No product variant matches this SKU.' });
      continue;
    }

    if (!qtyText || !/^\d+$/.test(qtyText)) {
      errors.push({
        rowNumber,
        sku,
        message: 'Quantity must be a whole number (0 or greater).',
      });
      continue;
    }

    const parsedQty = Number.parseInt(qtyText, 10);
    if (!Number.isSafeInteger(parsedQty) || parsedQty < 0 || parsedQty > MAX_CSV_QUANTITY) {
      errors.push({
        rowNumber,
        sku,
        message: `Quantity must be between 0 and ${MAX_CSV_QUANTITY.toLocaleString('en-US')}.`,
      });
      continue;
    }

    const dedupeKey = `${sku}::${warehouseCode}`;
    // Preserve insertion order of latest write so later duplicate rows overwrite earlier ones.
    if (validByKey.has(dedupeKey)) {
      validByKey.delete(dedupeKey);
    }
    validByKey.set(dedupeKey, {
      rowNumber,
      sku,
      warehouseCode,
      productName: knownProductBySku?.get(sku),
      availableQuantity: parsedQty,
    });
  }

  return { validRows: Array.from(validByKey.values()), errors };
}
