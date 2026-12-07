import type { components } from '@sellonit/shared';
import type { StockLevel } from '@/lib/products/stock';
import type { Paginated } from '@/lib/products/types';

export type { Paginated, StockLevel };

type Schemas = components['schemas'];

export type WarehouseStatus = Schemas['WarehouseStatus'];
export type InventoryStatus = Schemas['InventoryStatus'];
export type WorkspaceWarehouse = Schemas['WorkspaceWarehouse'];
export type CreateWorkspaceWarehouseRequest = Schemas['CreateWorkspaceWarehouseRequest'];
export type UpdateWorkspaceWarehouseRequest = Schemas['UpdateWorkspaceWarehouseRequest'];
export type WorkspaceInventoryStock = Schemas['WorkspaceInventoryStock'];
export type WorkspaceInventoryStockCounts = Schemas['WorkspaceInventoryStockCounts'];
export type WorkspaceInventoryAdjustmentRequest = Schemas['WorkspaceInventoryAdjustmentRequest'];
export type WorkspaceInventoryLedger = Schemas['WorkspaceInventoryLedger'];
export type WorkspaceInventoryLedgerEntry = Schemas['WorkspaceInventoryLedgerEntry'];
export type InventoryImportStatus = Schemas['InventoryImportStatus'];
export type InventoryImportAccepted = Schemas['InventoryImportAccepted'];
export type InventoryImportJobStatus = Schemas['InventoryImportJobStatus'];

/** API query parameter values for `GET /supplier/inventory` client/mock status filter. */
export type InventoryStatusParam = 'all' | 'low' | 'out' | 'in';

/** URL tab values for `/dashboard/inventory?tab=...`. */
export type InventoryTab = 'all' | 'low-stock' | 'out-of-stock' | 'in-stock';

export type AdjustmentDirection = 'increase' | 'decrease';

export type InventoryCapabilities = {
  /** True only in dev-mock mode; live PR #21 runs async single-step upload + job polling. */
  twoStepCsvPreview: boolean;
};

export type InventoryItem = {
  productId: string;
  /** Stock row id (`WorkspaceInventoryStock.id`) when backed by `/supplier/inventory`. */
  stockId?: string;
  /** Variant id (`WorkspaceInventoryStock.variant.id`) required by `POST /supplier/inventory/adjustments`. */
  variantId?: string;
  warehouseId?: string;
  warehouseCode?: string;
  warehouseName?: string;
  warehouseStatus?: WarehouseStatus;
  inventoryStatus?: InventoryStatus;
  name: string;
  sku: string;
  supplierSku?: string | null;
  imageUrl: string | null;
  quantityOnHand?: number;
  availableQuantity: number;
  /**
   * System-managed reserved units.
   * `null` means unavailable from the backend — NEVER coerce `null` to `0`.
   */
  reservedQuantity: number | null;
  stockStatus: StockLevel;
  lowStock?: boolean;
};

export type InventorySummary = {
  total: number;
  low: number;
  out: number;
  inStock: number;
};

export type InventoryListParams = {
  page: number;
  pageSize: number;
  q?: string;
  status?: InventoryStatusParam;
  warehouseId?: string;
};

export type StockAdjustmentInput = {
  direction: AdjustmentDirection;
  quantity: number;
  variantId: string;
  warehouseId?: string;
  reason?: string;
};

/** State machine stages for the "Import stock from CSV" modal. */
export type CsvImportStage =
  | 'idle'
  | 'selected'
  | 'uploading'
  | 'validating'
  | 'processing'
  | 'errors'
  | 'ready'
  | 'complete'
  | 'failed';

export type CsvImportRowPreview = {
  rowNumber: number;
  sku: string;
  warehouseCode?: string;
  productName?: string;
  availableQuantity: number;
};

export type CsvImportRowError = {
  rowNumber: number;
  sku: string | null;
  message: string;
};

export type CsvImportValidationResult = {
  importId?: string;
  validRows: CsvImportRowPreview[];
  errors: CsvImportRowError[];
};

export type CsvImportConfirmInput = {
  importId?: string;
  rows: CsvImportRowPreview[];
};

export type CsvImportResult = {
  updatedCount: number;
};

export type ValidateCsvOptions = {
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
  onValidating?: () => void;
};

export type UploadCsvImportOptions = {
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
};

export type PollCsvImportOptions = {
  signal?: AbortSignal;
  intervalMs?: number;
  timeoutMs?: number;
  onUpdate?: (status: InventoryImportJobStatus) => void;
};
