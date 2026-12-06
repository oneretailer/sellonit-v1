/**
 * Dev-only in-memory review adapter for `/dashboard/inventory`.
 *
 * STRICTLY OFF BY DEFAULT: only active when `NODE_ENV !== 'production'` AND
 * `NEXT_PUBLIC_DEV_MOCK_INVENTORY === '1'`. Never runs in production builds or
 * standard local/CI runs without that explicit opt-in flag.
 */
import { ApiError } from '@/lib/api-client';
import { resolveInventoryStockStatus } from './stock';
import { parseInventoryCsv } from './validation';
import type {
  CsvImportConfirmInput,
  CsvImportResult,
  CsvImportValidationResult,
  InventoryItem,
  InventoryListParams,
  InventorySummary,
  Paginated,
  StockAdjustmentInput,
  ValidateCsvOptions,
  WarehouseStatus,
  WorkspaceInventoryLedger,
  WorkspaceInventoryLedgerEntry,
  WorkspaceInventoryStockCounts,
  WorkspaceWarehouse,
} from './types';

export const SAMPLE_WAREHOUSES: readonly WorkspaceWarehouse[] = [
  {
    id: 'wh-main-1',
    businessId: 'biz-1',
    name: 'MAIN',
    code: 'MAIN',
    address: '14 Marina Road, Lagos Island',
    state: 'Lagos',
    isDefault: true,
    status: 'ACTIVE',
    statusReason: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
  },
] as const;

export const SAMPLE_INVENTORY_ITEMS: readonly InventoryItem[] = [
  {
    productId: 'inv-ct-001',
    variantId: 'var-ct-001',
    name: 'Classic cotton tee',
    sku: 'SF-CT-001',
    imageUrl: null,
    availableQuantity: 0,
    reservedQuantity: null,
    stockStatus: 'out-of-stock',
  },
  {
    productId: 'inv-ls-014',
    variantId: 'var-ls-014',
    name: 'Linen shirt',
    sku: 'SF-LS-014',
    imageUrl: null,
    availableQuantity: 3,
    reservedQuantity: null,
    stockStatus: 'low-stock',
  },
  {
    productId: 'inv-sj-008',
    variantId: 'var-sj-008',
    name: 'Straight-leg jeans',
    sku: 'SF-SJ-008',
    imageUrl: null,
    availableQuantity: 5,
    reservedQuantity: null,
    stockStatus: 'low-stock',
  },
  {
    productId: 'inv-rt-021',
    variantId: 'var-rt-021',
    name: 'Ribbed tank top',
    sku: 'SF-RT-021',
    imageUrl: null,
    availableQuantity: 8,
    reservedQuantity: null,
    stockStatus: 'low-stock',
  },
  {
    productId: 'inv-tb-032',
    variantId: 'var-tb-032',
    name: 'Canvas tote bag',
    sku: 'SF-TB-032',
    imageUrl: null,
    availableQuantity: 64,
    reservedQuantity: null,
    stockStatus: 'in-stock',
  },
  {
    productId: 'inv-ht-004',
    variantId: 'var-ht-004',
    name: 'Wide-brim hat',
    sku: 'SF-HT-004',
    imageUrl: null,
    availableQuantity: 120,
    reservedQuantity: null,
    stockStatus: 'in-stock',
  },
] as const;

export function isDevInventoryMockEnabled(): boolean {
  if (process.env.NODE_ENV === 'production') return false;
  return process.env.NEXT_PUBLIC_DEV_MOCK_INVENTORY === '1';
}

const storeByBusiness = new Map<string, InventoryItem[]>();
const warehousesByBusiness = new Map<string, WorkspaceWarehouse[]>();
const ledgerByStockKey = new Map<string, WorkspaceInventoryLedgerEntry[]>();
let csvImportSeq = 0;
let warehouseSeq = 1;
let ledgerSeq = 0;

function rowsForBusiness(businessId: string | null): InventoryItem[] {
  const key = businessId ?? '__default__';
  let rows = storeByBusiness.get(key);
  if (!rows) {
    rows = SAMPLE_INVENTORY_ITEMS.map((item) => ({ ...item }));
    storeByBusiness.set(key, rows);
  }
  return rows;
}

function warehousesFor(businessId: string | null): WorkspaceWarehouse[] {
  const key = businessId ?? '__default__';
  let list = warehousesByBusiness.get(key);
  if (!list) {
    list = SAMPLE_WAREHOUSES.map((item) => ({
      ...item,
      businessId: businessId ?? item.businessId,
    }));
    warehousesByBusiness.set(key, list);
  }
  return list;
}

function resolveWarehouseFor(
  businessId: string | null,
  warehouseId?: string,
): WorkspaceWarehouse | undefined {
  const list = warehousesFor(businessId);
  if (warehouseId) {
    return list.find((item) => item.id === warehouseId);
  }
  return list.find((item) => item.isDefault) ?? list[0];
}

function stockLedgerKey(businessId: string | null, warehouseId: string, variantId: string): string {
  return `${businessId ?? '__default__'}::${warehouseId}::${variantId}`;
}

export const devMockInventory = {
  list(businessId: string | null, params: InventoryListParams): Promise<Paginated<InventoryItem>> {
    const allRows = rowsForBusiness(businessId);
    const query = params.q?.trim().toLowerCase() ?? '';
    const status = params.status ?? 'all';
    const filtered = allRows.filter((row) => {
      if (params.warehouseId && row.warehouseId && row.warehouseId !== params.warehouseId) {
        return false;
      }
      if (status === 'low' && row.stockStatus !== 'low-stock') return false;
      if (status === 'out' && row.stockStatus !== 'out-of-stock') return false;
      if (status === 'in' && row.stockStatus !== 'in-stock') return false;
      if (query) {
        const matchesName = row.name.toLowerCase().includes(query);
        const matchesSku = row.sku.toLowerCase().includes(query);
        const matchesSupplierSku = (row.supplierSku ?? '').toLowerCase().includes(query);
        if (!matchesName && !matchesSku && !matchesSupplierSku) return false;
      }
      return true;
    });
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / params.pageSize));
    const start = (params.page - 1) * params.pageSize;
    const data = filtered.slice(start, start + params.pageSize).map((item) => ({ ...item }));
    return Promise.resolve({
      data,
      meta: {
        page: params.page,
        pageSize: params.pageSize,
        total,
        totalPages,
      },
    });
  },

  summary(businessId: string | null, warehouseId?: string): Promise<InventorySummary> {
    const allRows = rowsForBusiness(businessId).filter(
      (row) => !warehouseId || !row.warehouseId || row.warehouseId === warehouseId,
    );
    return Promise.resolve({
      total: allRows.length,
      low: allRows.filter((row) => row.stockStatus === 'low-stock').length,
      out: allRows.filter((row) => row.stockStatus === 'out-of-stock').length,
      inStock: allRows.filter((row) => row.stockStatus === 'in-stock').length,
    });
  },

  adjustStock(
    businessId: string | null,
    input: StockAdjustmentInput,
  ): Promise<WorkspaceInventoryStockCounts> {
    if (!input.variantId.trim()) {
      return Promise.reject(
        new ApiError(422, 'VALIDATION_ERROR', 'A product variant is required to adjust stock.'),
      );
    }
    const warehouse = resolveWarehouseFor(businessId, input.warehouseId);
    if (!warehouse) {
      return Promise.reject(new ApiError(404, 'NOT_FOUND', 'Warehouse not found.'));
    }
    if (warehouse.status !== 'ACTIVE') {
      return Promise.reject(
        new ApiError(
          409,
          'WAREHOUSE_SUSPENDED',
          'Stock cannot be adjusted in a suspended warehouse',
        ),
      );
    }
    const allRows = rowsForBusiness(businessId);
    const target = allRows.find(
      (row) =>
        row.variantId === input.variantId &&
        (!input.warehouseId || !row.warehouseId || row.warehouseId === input.warehouseId),
    );
    if (!target) {
      return Promise.reject(new ApiError(404, 'NOT_FOUND', 'Product variant not found.'));
    }
    const delta = input.direction === 'increase' ? input.quantity : -input.quantity;
    const reserved = typeof target.reservedQuantity === 'number' ? target.reservedQuantity : 0;
    const currentOnHand = target.quantityOnHand ?? target.availableQuantity + reserved;
    const nextOnHand = currentOnHand + delta;
    if (nextOnHand < reserved) {
      return Promise.reject(
        new ApiError(
          409,
          'INVENTORY_UNAVAILABLE',
          'Inventory is suspended or the adjustment would reduce stock below reserved quantity',
        ),
      );
    }
    const nextAvailable = nextOnHand - reserved;
    target.quantityOnHand = nextOnHand;
    target.availableQuantity = nextAvailable;
    target.stockStatus = resolveInventoryStockStatus(nextAvailable);

    const stockId = target.stockId ?? `stock-dev-${target.variantId}`;
    const ledgerKey = stockLedgerKey(businessId, warehouse.id, input.variantId);
    const entries = ledgerByStockKey.get(ledgerKey) ?? [];
    ledgerSeq += 1;
    entries.push({
      id: `led-dev-${ledgerSeq}`,
      stockId,
      actorUserId: 'dev-user',
      delta,
      reason:
        input.reason?.trim() ||
        (input.direction === 'increase' ? 'Manual stock increase' : 'Manual stock decrease'),
      createdAt: new Date().toISOString(),
    });
    ledgerByStockKey.set(ledgerKey, entries);

    return Promise.resolve({
      id: stockId,
      status: target.inventoryStatus ?? 'ACTIVE',
      quantityOnHand: nextOnHand,
      quantityReserved: reserved,
      availableQuantity: nextAvailable,
    });
  },

  getLedger(
    businessId: string | null,
    variantId: string,
    warehouseId?: string,
  ): Promise<WorkspaceInventoryLedger> {
    const warehouse = resolveWarehouseFor(businessId, warehouseId);
    if (!warehouse) {
      return Promise.reject(
        new ApiError(422, 'WAREHOUSE_REQUIRED', 'A default warehouse is required'),
      );
    }
    const allRows = rowsForBusiness(businessId);
    const target = allRows.find(
      (row) =>
        row.variantId === variantId &&
        (!warehouseId || !row.warehouseId || row.warehouseId === warehouseId),
    );
    if (!target) {
      return Promise.reject(new ApiError(404, 'NOT_FOUND', 'Product variant was not found'));
    }
    const reserved = typeof target.reservedQuantity === 'number' ? target.reservedQuantity : 0;
    const onHand = target.quantityOnHand ?? target.availableQuantity + reserved;
    const stockId = target.stockId ?? `stock-dev-${variantId}`;
    const entries = ledgerByStockKey.get(stockLedgerKey(businessId, warehouse.id, variantId)) ?? [];
    return Promise.resolve({
      id: stockId,
      status: target.inventoryStatus ?? 'ACTIVE',
      quantityOnHand: onHand,
      quantityReserved: reserved,
      availableQuantity: warehouse.status === 'ACTIVE' ? target.availableQuantity : 0,
      variant: {
        id: variantId,
        sku: target.sku,
        supplierSku: target.supplierSku ?? null,
        product: {
          id: target.productId,
          name: target.name,
        },
      },
      warehouse: {
        id: warehouse.id,
        name: warehouse.name,
        code: warehouse.code,
        isDefault: warehouse.isDefault,
        status: warehouse.status,
      },
      entries: entries.map((entry) => ({ ...entry })),
    });
  },

  listWarehouses(businessId: string | null): Promise<WorkspaceWarehouse[]> {
    return Promise.resolve(warehousesFor(businessId).map((item) => ({ ...item })));
  },

  createWarehouse(
    businessId: string | null,
    input: { name: string; code?: string; address?: string | null; state?: string | null },
  ): Promise<WorkspaceWarehouse> {
    const list = warehousesFor(businessId);
    const code = (input.code?.trim() || 'WH-NEW').toUpperCase();
    if (list.some((item) => item.code.toUpperCase() === code)) {
      return Promise.reject(
        new ApiError(409, 'DUPLICATE_WAREHOUSE_CODE', 'Warehouse code already exists'),
      );
    }
    warehouseSeq += 1;
    const now = new Date().toISOString();
    const created: WorkspaceWarehouse = {
      id: `wh-dev-${warehouseSeq}`,
      businessId: businessId ?? 'biz-1',
      name: input.name.trim(),
      code,
      address: input.address ?? null,
      state: input.state ?? null,
      isDefault: list.length === 0,
      status: 'ACTIVE',
      statusReason: null,
      createdAt: now,
      updatedAt: now,
    };
    list.push(created);
    return Promise.resolve({ ...created });
  },

  updateWarehouse(
    businessId: string | null,
    warehouseId: string,
    input: { name?: string; code?: string; address?: string | null; state?: string | null },
  ): Promise<WorkspaceWarehouse> {
    const list = warehousesFor(businessId);
    const target = list.find((item) => item.id === warehouseId);
    if (!target) {
      return Promise.reject(new ApiError(404, 'NOT_FOUND', 'Warehouse was not found'));
    }
    if (input.code !== undefined) {
      const nextCode = input.code.trim().toUpperCase();
      if (target.isDefault && nextCode !== 'MAIN') {
        return Promise.reject(
          new ApiError(422, 'VALIDATION_ERROR', 'The default warehouse code must remain MAIN'),
        );
      }
      target.code = nextCode;
    }
    if (input.name !== undefined) target.name = input.name.trim();
    if (input.address !== undefined) target.address = input.address;
    if (input.state !== undefined) target.state = input.state;
    target.updatedAt = new Date().toISOString();
    return Promise.resolve({ ...target });
  },

  setWarehouseStatus(
    businessId: string | null,
    warehouseId: string,
    status: WarehouseStatus,
  ): Promise<WorkspaceWarehouse> {
    const list = warehousesFor(businessId);
    const target = list.find((item) => item.id === warehouseId);
    if (!target) {
      return Promise.reject(new ApiError(404, 'NOT_FOUND', 'Warehouse was not found'));
    }
    if (status === 'SUSPENDED' && target.isDefault) {
      return Promise.reject(
        new ApiError(409, 'DEFAULT_WAREHOUSE_REQUIRED', 'The MAIN warehouse cannot be suspended'),
      );
    }
    target.status = status;
    target.statusReason = status === 'SUSPENDED' ? 'MANUAL' : null;
    target.updatedAt = new Date().toISOString();
    return Promise.resolve({ ...target });
  },

  validateCsvImport(
    businessId: string | null,
    file: File,
    options: ValidateCsvOptions = {},
  ): Promise<CsvImportValidationResult> {
    return new Promise((resolve, reject) => {
      if (options.signal?.aborted) {
        reject(new DOMException('Upload cancelled', 'AbortError'));
        return;
      }
      options.onProgress?.(45);
      const uploadTimer = setTimeout(() => {
        options.onProgress?.(100);
        options.onValidating?.();
        void file
          .text()
          .then((text) => {
            if (options.signal?.aborted) {
              reject(new DOMException('Upload cancelled', 'AbortError'));
              return;
            }
            const knownBySku = new Map(
              rowsForBusiness(businessId).map((row) => [row.sku, row.name]),
            );
            const parsed = parseInventoryCsv(text, knownBySku);
            csvImportSeq += 1;
            resolve({
              importId: `dev-csv-${csvImportSeq}`,
              validRows: parsed.validRows,
              errors: parsed.errors,
            });
          })
          .catch(reject);
      }, 120);

      options.signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(uploadTimer);
          reject(new DOMException('Upload cancelled', 'AbortError'));
        },
        { once: true },
      );
    });
  },

  confirmCsvImport(
    businessId: string | null,
    input: CsvImportConfirmInput,
  ): Promise<CsvImportResult> {
    const allRows = rowsForBusiness(businessId);
    let updatedCount = 0;
    for (const row of input.rows) {
      const targetWarehouse = (row.warehouseCode ?? 'MAIN').toUpperCase();
      const target = allRows.find(
        (item) =>
          item.sku === row.sku && (item.warehouseCode ?? 'MAIN').toUpperCase() === targetWarehouse,
      );
      if (target) {
        const reserved = target.reservedQuantity ?? 0;
        target.quantityOnHand = row.availableQuantity;
        target.availableQuantity = Math.max(0, row.availableQuantity - reserved);
        target.stockStatus = resolveInventoryStockStatus(target.availableQuantity);
        updatedCount += 1;
      }
    }
    return Promise.resolve({ updatedCount });
  },
};
