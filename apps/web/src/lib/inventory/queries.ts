'use client';

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useBusiness } from '@/lib/business/BusinessProvider';
import { productKeys } from '@/lib/products/queries';
import { inventoryApi } from './inventoryApi';
import {
  warehousesApi,
  type CreateWarehouseInput,
  type UpdateWarehouseInput,
} from './warehousesApi';
import type { CsvImportConfirmInput, InventoryListParams, StockAdjustmentInput } from './types';

/** Cache keys include the active business id and filter params. */
export const inventoryKeys = {
  all: (businessId: string | null) => ['inventory', businessId] as const,
  list: (businessId: string | null, params: InventoryListParams) =>
    ['inventory', businessId, 'list', params] as const,
  summary: (businessId: string | null, warehouseId?: string) =>
    warehouseId
      ? (['inventory-summary', businessId, warehouseId] as const)
      : (['inventory-summary', businessId] as const),
  ledger: (businessId: string | null, variantId: string, warehouseId?: string) =>
    warehouseId
      ? (['inventory-ledger', businessId, variantId, warehouseId] as const)
      : (['inventory-ledger', businessId, variantId] as const),
  warehouses: (businessId: string | null) => ['supplier-warehouses', businessId] as const,
};

/**
 * Invalidates inventory list + summary, warehouses, AND products list + summary
 * because stock adjustments, CSV imports, and warehouse status changes affect
 * availability across `/dashboard/inventory` and `/dashboard/products`.
 */
export async function invalidateInventoryAndProducts(
  queryClient: QueryClient,
  businessId: string | null,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: inventoryKeys.all(businessId) }),
    queryClient.invalidateQueries({ queryKey: inventoryKeys.summary(businessId) }),
    queryClient.invalidateQueries({ queryKey: inventoryKeys.warehouses(businessId) }),
    queryClient.invalidateQueries({ queryKey: productKeys.all(businessId) }),
    queryClient.invalidateQueries({ queryKey: productKeys.summary(businessId) }),
  ]);
}

export function useInventoryList(params: InventoryListParams) {
  const { activeBusiness } = useBusiness();
  const businessId = activeBusiness?.id ?? null;
  return useQuery({
    queryKey: inventoryKeys.list(businessId, params),
    queryFn: ({ signal }) => inventoryApi.list(params, signal),
    enabled: businessId !== null,
    placeholderData: keepPreviousData,
  });
}

export function useInventorySummary(warehouseId?: string) {
  const { activeBusiness } = useBusiness();
  const businessId = activeBusiness?.id ?? null;
  return useQuery({
    queryKey: inventoryKeys.summary(businessId, warehouseId),
    queryFn: ({ signal }) => inventoryApi.summary(warehouseId, signal),
    enabled: businessId !== null,
  });
}

export function useWarehouses(options: { enabled?: boolean } = {}) {
  const { activeBusiness } = useBusiness();
  const businessId = activeBusiness?.id ?? null;
  const enabled = options.enabled ?? true;
  return useQuery({
    queryKey: inventoryKeys.warehouses(businessId),
    queryFn: ({ signal }) => warehousesApi.list(signal),
    enabled: businessId !== null && enabled,
  });
}

/**
 * Adjusts stock via `POST /supplier/inventory/adjustments` (returns counts only)
 * and invalidates/refetches inventory + products queries rather than mutating
 * cached rows with partial count payloads.
 */
export function useAdjustStock() {
  const queryClient = useQueryClient();
  const { activeBusiness } = useBusiness();
  const businessId = activeBusiness?.id ?? null;

  return useMutation({
    mutationFn: ({
      input,
      signal,
      idempotencyKey,
    }: {
      input: StockAdjustmentInput;
      signal?: AbortSignal;
      idempotencyKey?: string;
    }) => inventoryApi.adjustStock(input, { signal, idempotencyKey }),
    onSuccess: () => invalidateInventoryAndProducts(queryClient, businessId),
  });
}

export function useCreateWarehouse() {
  const queryClient = useQueryClient();
  const { activeBusiness } = useBusiness();
  const businessId = activeBusiness?.id ?? null;

  return useMutation({
    mutationFn: ({ input, signal }: { input: CreateWarehouseInput; signal?: AbortSignal }) =>
      warehousesApi.create(input, signal),
    onSuccess: () => invalidateInventoryAndProducts(queryClient, businessId),
  });
}

export function useUpdateWarehouse() {
  const queryClient = useQueryClient();
  const { activeBusiness } = useBusiness();
  const businessId = activeBusiness?.id ?? null;

  return useMutation({
    mutationFn: ({
      warehouseId,
      input,
      signal,
    }: {
      warehouseId: string;
      input: UpdateWarehouseInput;
      signal?: AbortSignal;
    }) => warehousesApi.update(warehouseId, input, signal),
    onSuccess: () => invalidateInventoryAndProducts(queryClient, businessId),
  });
}

export function useSuspendWarehouse() {
  const queryClient = useQueryClient();
  const { activeBusiness } = useBusiness();
  const businessId = activeBusiness?.id ?? null;

  return useMutation({
    mutationFn: ({ warehouseId, signal }: { warehouseId: string; signal?: AbortSignal }) =>
      warehousesApi.suspend(warehouseId, signal),
    onSuccess: () => invalidateInventoryAndProducts(queryClient, businessId),
  });
}

export function useActivateWarehouse() {
  const queryClient = useQueryClient();
  const { activeBusiness } = useBusiness();
  const businessId = activeBusiness?.id ?? null;

  return useMutation({
    mutationFn: ({ warehouseId, signal }: { warehouseId: string; signal?: AbortSignal }) =>
      warehousesApi.activate(warehouseId, signal),
    onSuccess: () => invalidateInventoryAndProducts(queryClient, businessId),
  });
}

export function useConfirmCsvImport() {
  const queryClient = useQueryClient();
  const { activeBusiness } = useBusiness();
  const businessId = activeBusiness?.id ?? null;

  return useMutation({
    mutationFn: ({
      input,
      signal,
      idempotencyKey,
    }: {
      input: CsvImportConfirmInput;
      signal?: AbortSignal;
      idempotencyKey?: string;
    }) => inventoryApi.confirmCsvImport(input, { signal, idempotencyKey }),
    onSuccess: () => invalidateInventoryAndProducts(queryClient, businessId),
  });
}
