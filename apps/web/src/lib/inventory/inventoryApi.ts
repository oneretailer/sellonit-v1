/**
 * Inventory module data layer — the ONLY file that knows the inventory endpoints.
 *
 * Synced with PR #20 & PR #21 (`apps/api/src/http/routes/supplier.routes.ts` &
 * `docs/openapi.yaml`, relative to `/api/v1`, scoped via `X-Business-Id`):
 *   GET  /supplier/inventory                   ?warehouseId
 *   POST /supplier/inventory/adjustments       { businessId?, warehouseId?, variantId, delta, reason }
 *   GET  /supplier/inventory/:variantId/ledger
 *   POST /supplier/inventory/import            (multipart `file`, header `sku,warehouse_code,quantity` -> 202 job)
 *   GET  /supplier/inventory/imports/:jobId    (job polling -> QUEUED | PROCESSING | COMPLETED | COMPLETED_WITH_ERRORS | FAILED)
 */
import { newIdempotencyKey } from '@/lib/api';
import { API_BASE_PATH, ApiError, ENDPOINT_NOT_IMPLEMENTED_CODE, apiFetch } from '@/lib/api-client';
import { ACTIVE_BUSINESS_HEADER, getActiveBusinessId } from '@/lib/business/activeBusiness';
import { devMockInventory, isDevInventoryMockEnabled } from './devMockInventory';
import { resolveInventoryStockStatus } from './stock';
import type {
  CsvImportConfirmInput,
  CsvImportResult,
  CsvImportValidationResult,
  InventoryCapabilities,
  InventoryImportAccepted,
  InventoryImportJobStatus,
  InventoryItem,
  InventoryListParams,
  InventoryStatus,
  InventorySummary,
  Paginated,
  PollCsvImportOptions,
  StockAdjustmentInput,
  UploadCsvImportOptions,
  ValidateCsvOptions,
  WarehouseStatus,
  WorkspaceInventoryLedger,
  WorkspaceInventoryStock,
} from './types';

export const LIVE_INVENTORY_CAPABILITIES: InventoryCapabilities = {
  twoStepCsvPreview: false,
};

export const MOCK_INVENTORY_CAPABILITIES: InventoryCapabilities = {
  twoStepCsvPreview: true,
};

type RawInventoryItem = Partial<WorkspaceInventoryStock> & {
  productId?: string;
  stockId?: string;
  variantId?: string;
  supplierProductId?: string;
  name?: string;
  sku?: string;
  supplierSku?: string | null;
  imageUrl?: string | null;
  availableCount?: number;
  reservedQuantity?: number | null;
  reservedCount?: number | null;
  stockStatus?: string | null;
  lowStock?: boolean;
};

type RawInventorySummary = {
  total?: number;
  totalProducts?: number;
  low?: number;
  lowStock?: number;
  out?: number;
  outOfStock?: number;
  inStock?: number;
};

const TERMINAL_IMPORT_STATUSES = new Set(['COMPLETED', 'COMPLETED_WITH_ERRORS', 'FAILED']);

function listQueryString(warehouseId?: string): string {
  const search = new URLSearchParams();
  if (warehouseId?.trim()) {
    search.set('warehouseId', warehouseId.trim());
  }
  const serialized = search.toString();
  return serialized ? `?${serialized}` : '';
}

function normalizeWarehouseStatus(value: unknown): WarehouseStatus | undefined {
  return value === 'ACTIVE' || value === 'SUSPENDED' ? value : undefined;
}

function normalizeInventoryRowStatus(value: unknown): InventoryStatus | undefined {
  return value === 'ACTIVE' || value === 'SUSPENDED' ? value : undefined;
}

/**
 * Normalizes a backend `WorkspaceInventoryStock` (or flat dev/test row) without
 * inventing reserved quantities: `reservedQuantity` stays `null` unless the
 * backend explicitly returned a finite number (`quantityReserved` / `reservedQuantity`).
 */
export function normalizeInventoryItem(raw: RawInventoryItem): InventoryItem {
  const variant = raw.variant;
  const warehouse = raw.warehouse;

  const availableQuantity =
    typeof raw.availableQuantity === 'number' && Number.isFinite(raw.availableQuantity)
      ? raw.availableQuantity
      : typeof raw.availableCount === 'number' && Number.isFinite(raw.availableCount)
        ? raw.availableCount
        : 0;

  const reservedCandidate =
    raw.quantityReserved !== undefined
      ? raw.quantityReserved
      : raw.reservedQuantity !== undefined
        ? raw.reservedQuantity
        : raw.reservedCount;
  const reservedQuantity =
    typeof reservedCandidate === 'number' && Number.isFinite(reservedCandidate)
      ? reservedCandidate
      : null;

  const productId = variant?.product?.id ?? raw.productId ?? raw.supplierProductId ?? raw.id ?? '';
  const variantId = variant?.id ?? raw.variantId;
  const stockId = variant ? raw.id : raw.stockId;
  const name = variant?.product?.name ?? raw.name ?? '';
  const sku = variant?.sku ?? raw.sku ?? '';
  const supplierSku = variant !== undefined ? (variant.supplierSku ?? null) : raw.supplierSku;
  const warehouseStatus = normalizeWarehouseStatus(warehouse?.status);
  const inventoryStatus = normalizeInventoryRowStatus(raw.status);

  return {
    productId,
    ...(stockId ? { stockId } : {}),
    ...(variantId ? { variantId } : {}),
    ...(warehouse?.id ? { warehouseId: warehouse.id } : {}),
    ...(warehouse?.code ? { warehouseCode: warehouse.code } : {}),
    ...(warehouse?.name ? { warehouseName: warehouse.name } : {}),
    ...(warehouseStatus ? { warehouseStatus } : {}),
    ...(inventoryStatus ? { inventoryStatus } : {}),
    name,
    sku,
    ...(supplierSku !== undefined ? { supplierSku } : {}),
    imageUrl: typeof raw.imageUrl === 'string' && raw.imageUrl.length > 0 ? raw.imageUrl : null,
    ...(typeof raw.quantityOnHand === 'number' ? { quantityOnHand: raw.quantityOnHand } : {}),
    availableQuantity,
    reservedQuantity,
    stockStatus: resolveInventoryStockStatus(availableQuantity, raw.stockStatus, raw.lowStock),
    ...(typeof raw.lowStock === 'boolean' ? { lowStock: raw.lowStock } : {}),
  };
}

export function normalizeInventorySummary(raw: RawInventorySummary): InventorySummary {
  const total = raw.total ?? raw.totalProducts ?? 0;
  const low = raw.low ?? raw.lowStock ?? 0;
  const out = raw.out ?? raw.outOfStock ?? 0;
  const inStock = typeof raw.inStock === 'number' ? raw.inStock : Math.max(0, total - low - out);
  return { total, low, out, inStock };
}

export function computeSummaryFromItems(items: readonly InventoryItem[]): InventorySummary {
  let low = 0;
  let out = 0;
  let inStock = 0;
  for (const item of items) {
    if (item.stockStatus === 'low-stock') low += 1;
    else if (item.stockStatus === 'out-of-stock') out += 1;
    else inStock += 1;
  }
  return {
    total: items.length,
    low,
    out,
    inStock,
  };
}

function filterAndPaginateItems(
  items: readonly InventoryItem[],
  params: InventoryListParams,
): Paginated<InventoryItem> {
  const query = params.q?.trim().toLowerCase() ?? '';
  const status = params.status ?? 'all';
  const filtered = items.filter((row) => {
    if (status === 'low' && row.stockStatus !== 'low-stock') return false;
    if (status === 'out' && row.stockStatus !== 'out-of-stock') return false;
    if (status === 'in' && row.stockStatus !== 'in-stock') return false;
    if (query) {
      const haystacks = [
        row.name,
        row.sku,
        row.supplierSku ?? '',
        row.warehouseCode ?? '',
        row.warehouseName ?? '',
      ];
      if (!haystacks.some((value) => value.toLowerCase().includes(query))) {
        return false;
      }
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / params.pageSize));
  const start = (params.page - 1) * params.pageSize;
  const data = filtered.slice(start, start + params.pageSize);
  return {
    data,
    meta: {
      page: params.page,
      pageSize: params.pageSize,
      total,
      totalPages,
    },
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Import polling cancelled', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new DOMException('Import polling cancelled', 'AbortError'));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseXhrError(xhr: XMLHttpRequest, fallbackMessage: string): ApiError {
  let message = fallbackMessage;
  let code: string | null = null;
  try {
    const body = JSON.parse(xhr.responseText) as {
      error?: { code?: string; message?: string };
    };
    code = body.error?.code ?? null;
    message = body.error?.message ?? message;
  } catch {
    if (xhr.status === 404 && /Cannot\s+POST\s+/i.test(xhr.responseText)) {
      code = ENDPOINT_NOT_IMPLEMENTED_CODE;
      message = 'CSV stock import is not available on the server yet.';
    }
  }
  return new ApiError(xhr.status, code, message);
}

export const inventoryApi = {
  getCapabilities(): InventoryCapabilities {
    return isDevInventoryMockEnabled() ? MOCK_INVENTORY_CAPABILITIES : LIVE_INVENTORY_CAPABILITIES;
  },

  async list(params: InventoryListParams, signal?: AbortSignal): Promise<Paginated<InventoryItem>> {
    if (isDevInventoryMockEnabled()) {
      return devMockInventory.list(getActiveBusinessId(), params);
    }
    const response = await apiFetch<{
      data: RawInventoryItem[];
      meta?: Paginated<InventoryItem>['meta'];
    }>(`/supplier/inventory${listQueryString(params.warehouseId)}`, {
      method: 'GET',
      signal,
    });
    const normalized = Array.isArray(response.data)
      ? response.data.map(normalizeInventoryItem)
      : [];
    if (response.meta) {
      return { data: normalized, meta: response.meta };
    }
    return filterAndPaginateItems(normalized, params);
  },

  async summary(warehouseId?: string, signal?: AbortSignal): Promise<InventorySummary> {
    if (isDevInventoryMockEnabled()) {
      return devMockInventory.summary(getActiveBusinessId(), warehouseId);
    }
    const response = await apiFetch<{ data: RawInventoryItem[] | RawInventorySummary }>(
      `/supplier/inventory${listQueryString(warehouseId)}`,
      {
        method: 'GET',
        signal,
      },
    );
    if (Array.isArray(response.data)) {
      return computeSummaryFromItems(response.data.map(normalizeInventoryItem));
    }
    return normalizeInventorySummary(response.data);
  },

  /**
   * Sends a signed `delta` adjustment to `POST /supplier/inventory/adjustments`
   * (`PR #20`), writing stock and its append-only `InventoryLedger` entry atomically.
   */
  async adjustStock(
    productId: string,
    input: StockAdjustmentInput,
    options: { signal?: AbortSignal; idempotencyKey?: string } = {},
  ): Promise<InventoryItem> {
    const businessId = getActiveBusinessId();
    if (isDevInventoryMockEnabled()) {
      return devMockInventory.adjustStock(businessId, productId, input);
    }
    const delta = input.direction === 'increase' ? input.quantity : -input.quantity;
    const reason =
      input.reason?.trim() ||
      (input.direction === 'increase' ? 'Manual stock increase' : 'Manual stock decrease');
    const payload = {
      ...(businessId ? { businessId } : {}),
      ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}),
      variantId: input.variantId ?? productId,
      delta,
      reason,
    };
    const response = await apiFetch<{ data: RawInventoryItem }>('/supplier/inventory/adjustments', {
      method: 'POST',
      headers: {
        'Idempotency-Key': options.idempotencyKey ?? newIdempotencyKey(),
      },
      body: JSON.stringify(payload),
      signal: options.signal,
    });
    return normalizeInventoryItem(response.data);
  },

  async getLedger(variantId: string, signal?: AbortSignal): Promise<WorkspaceInventoryLedger> {
    const response = await apiFetch<{ data: WorkspaceInventoryLedger }>(
      `/supplier/inventory/${encodeURIComponent(variantId)}/ledger`,
      {
        method: 'GET',
        signal,
      },
    );
    return response.data;
  },

  /**
   * Live PR #21 CSV import upload (`POST /supplier/inventory/import`).
   * Sends `multipart/form-data` with a single `file` part + `X-Business-Id` header
   * (matching Multer `limits: { files: 1, fields: 1, parts: 2 }`) and returns the
   * queued `InventoryImportAccepted` (`202`).
   */
  uploadCsvImport(
    file: File,
    options: UploadCsvImportOptions = {},
  ): Promise<InventoryImportAccepted> {
    const businessId = getActiveBusinessId();
    return new Promise<InventoryImportAccepted>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE_PATH}/supplier/inventory/import`);
      xhr.withCredentials = true;
      if (businessId) xhr.setRequestHeader(ACTIVE_BUSINESS_HEADER, businessId);

      const onAbort = (): void => xhr.abort();
      options.signal?.addEventListener('abort', onAbort);
      const cleanup = (): void => options.signal?.removeEventListener('abort', onAbort);

      xhr.upload.onprogress = (event): void => {
        if (event.lengthComputable) {
          options.onProgress?.(Math.round((event.loaded / event.total) * 100));
        }
      };
      xhr.upload.onload = (): void => {
        options.onProgress?.(100);
      };
      xhr.onload = (): void => {
        cleanup();
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const body = JSON.parse(xhr.responseText) as { data?: InventoryImportAccepted };
            if (!body.data?.jobId) {
              throw new Error('Missing jobId');
            }
            resolve(body.data);
          } catch {
            reject(
              new ApiError(
                xhr.status,
                null,
                'We received an unexpected CSV import response. Please try again.',
              ),
            );
          }
          return;
        }
        reject(parseXhrError(xhr, 'Could not start this CSV import. Please try again.'));
      };
      xhr.onerror = (): void => {
        cleanup();
        reject(new ApiError(0, null, 'Network request failed'));
      };
      xhr.onabort = (): void => {
        cleanup();
        reject(new DOMException('Upload cancelled', 'AbortError'));
      };

      const form = new FormData();
      form.append('file', file);
      xhr.send(form);
    });
  },

  async getCsvImportStatus(jobId: string, signal?: AbortSignal): Promise<InventoryImportJobStatus> {
    const response = await apiFetch<{ data: InventoryImportJobStatus }>(
      `/supplier/inventory/imports/${encodeURIComponent(jobId)}`,
      {
        method: 'GET',
        signal,
      },
    );
    return response.data;
  },

  async pollCsvImportJob(
    jobId: string,
    options: PollCsvImportOptions = {},
  ): Promise<InventoryImportJobStatus> {
    const intervalMs = options.intervalMs ?? 750;
    while (true) {
      const status = await inventoryApi.getCsvImportStatus(jobId, options.signal);
      options.onUpdate?.(status);
      if (TERMINAL_IMPORT_STATUSES.has(status.status)) {
        return status;
      }
      await sleep(intervalMs, options.signal);
    }
  },

  /**
   * Dev-mock two-step CSV validation (`NEXT_PUBLIC_DEV_MOCK_INVENTORY=1`).
   */
  validateCsvImport(
    file: File,
    options: ValidateCsvOptions = {},
  ): Promise<CsvImportValidationResult> {
    const businessId = getActiveBusinessId();
    if (isDevInventoryMockEnabled()) {
      return devMockInventory.validateCsvImport(businessId, file, options);
    }
    return new Promise<CsvImportValidationResult>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE_PATH}/supplier/inventory/import/validate`);
      xhr.withCredentials = true;
      if (businessId) xhr.setRequestHeader(ACTIVE_BUSINESS_HEADER, businessId);

      const onAbort = (): void => xhr.abort();
      options.signal?.addEventListener('abort', onAbort);
      const cleanup = (): void => options.signal?.removeEventListener('abort', onAbort);

      xhr.upload.onprogress = (event): void => {
        if (event.lengthComputable) {
          options.onProgress?.(Math.round((event.loaded / event.total) * 100));
        }
      };
      xhr.upload.onload = (): void => {
        options.onProgress?.(100);
        options.onValidating?.();
      };
      xhr.onload = (): void => {
        cleanup();
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const body = JSON.parse(xhr.responseText) as { data?: CsvImportValidationResult };
            resolve({
              importId: body.data?.importId,
              validRows: Array.isArray(body.data?.validRows) ? body.data.validRows : [],
              errors: Array.isArray(body.data?.errors) ? body.data.errors : [],
            });
          } catch {
            reject(
              new ApiError(
                xhr.status,
                null,
                'We received an unexpected CSV validation response. Please try again.',
              ),
            );
          }
          return;
        }
        reject(parseXhrError(xhr, 'Could not validate this CSV file. Please try again.'));
      };
      xhr.onerror = (): void => {
        cleanup();
        reject(new ApiError(0, null, 'Network request failed'));
      };
      xhr.onabort = (): void => {
        cleanup();
        reject(new DOMException('Upload cancelled', 'AbortError'));
      };

      const form = new FormData();
      form.append('file', file);
      xhr.send(form);
    });
  },

  /**
   * Dev-mock two-step CSV confirmation (`NEXT_PUBLIC_DEV_MOCK_INVENTORY=1`).
   */
  async confirmCsvImport(
    input: CsvImportConfirmInput,
    options: { signal?: AbortSignal; idempotencyKey?: string } = {},
  ): Promise<CsvImportResult> {
    const businessId = getActiveBusinessId();
    if (isDevInventoryMockEnabled()) {
      return devMockInventory.confirmCsvImport(businessId, input);
    }
    const payload = {
      ...(businessId ? { businessId } : {}),
      ...(input.importId ? { importId: input.importId } : {}),
      rows: input.rows,
    };
    const response = await apiFetch<{ data: CsvImportResult }>('/supplier/inventory/import', {
      method: 'POST',
      headers: {
        'Idempotency-Key': options.idempotencyKey ?? newIdempotencyKey(),
      },
      body: JSON.stringify(payload),
      signal: options.signal,
    });
    return response.data;
  },
};

export type InventoryApi = typeof inventoryApi;
