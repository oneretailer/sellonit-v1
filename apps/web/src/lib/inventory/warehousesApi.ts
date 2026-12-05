/**
 * Supplier Warehouses data layer (`PR #20` `/api/v1/supplier/warehouses*`).
 *
 * Endpoints (relative to `/api/v1`, scoped via `X-Business-Id`):
 *   GET    /supplier/warehouses
 *   POST   /supplier/warehouses                       CreateWorkspaceWarehouseRequest
 *   PATCH  /supplier/warehouses/:warehouseId          UpdateWorkspaceWarehouseRequest
 *   POST   /supplier/warehouses/:warehouseId/suspend
 *   POST   /supplier/warehouses/:warehouseId/activate
 */
import { apiFetch } from '@/lib/api-client';
import { getActiveBusinessId } from '@/lib/business/activeBusiness';
import { devMockInventory, isDevInventoryMockEnabled } from './devMockInventory';
import type {
  CreateWorkspaceWarehouseRequest,
  UpdateWorkspaceWarehouseRequest,
  WorkspaceWarehouse,
} from './types';

export type CreateWarehouseInput = {
  name: string;
  code?: string;
  address?: string | null;
  state?: string | null;
};

export type UpdateWarehouseInput = {
  name?: string;
  code?: string;
  address?: string | null;
  state?: string | null;
};

export const warehousesApi = {
  async list(signal?: AbortSignal): Promise<WorkspaceWarehouse[]> {
    const businessId = getActiveBusinessId();
    if (isDevInventoryMockEnabled()) {
      return devMockInventory.listWarehouses(businessId);
    }
    const response = await apiFetch<{ data: WorkspaceWarehouse[] }>('/supplier/warehouses', {
      method: 'GET',
      signal,
    });
    return Array.isArray(response.data) ? response.data : [];
  },

  async create(input: CreateWarehouseInput, signal?: AbortSignal): Promise<WorkspaceWarehouse> {
    const businessId = getActiveBusinessId();
    if (isDevInventoryMockEnabled()) {
      return devMockInventory.createWarehouse(businessId, input);
    }
    const payload: CreateWorkspaceWarehouseRequest = {
      ...(businessId ? { businessId } : {}),
      name: input.name.trim(),
      ...(input.code?.trim() ? { code: input.code.trim().toUpperCase() } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.state !== undefined ? { state: input.state } : {}),
    };
    const response = await apiFetch<{ data: WorkspaceWarehouse }>('/supplier/warehouses', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    });
    return response.data;
  },

  async update(
    warehouseId: string,
    input: UpdateWarehouseInput,
    signal?: AbortSignal,
  ): Promise<WorkspaceWarehouse> {
    const businessId = getActiveBusinessId();
    if (isDevInventoryMockEnabled()) {
      return devMockInventory.updateWarehouse(businessId, warehouseId, input);
    }
    const payload: UpdateWorkspaceWarehouseRequest = {
      ...(businessId ? { businessId } : {}),
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.code !== undefined ? { code: input.code.trim().toUpperCase() } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.state !== undefined ? { state: input.state } : {}),
    };
    const response = await apiFetch<{ data: WorkspaceWarehouse }>(
      `/supplier/warehouses/${encodeURIComponent(warehouseId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
        signal,
      },
    );
    return response.data;
  },

  async suspend(warehouseId: string, signal?: AbortSignal): Promise<WorkspaceWarehouse> {
    const businessId = getActiveBusinessId();
    if (isDevInventoryMockEnabled()) {
      return devMockInventory.setWarehouseStatus(businessId, warehouseId, 'SUSPENDED');
    }
    const response = await apiFetch<{ data: WorkspaceWarehouse }>(
      `/supplier/warehouses/${encodeURIComponent(warehouseId)}/suspend`,
      {
        method: 'POST',
        body: JSON.stringify(businessId ? { businessId } : {}),
        signal,
      },
    );
    return response.data;
  },

  async activate(warehouseId: string, signal?: AbortSignal): Promise<WorkspaceWarehouse> {
    const businessId = getActiveBusinessId();
    if (isDevInventoryMockEnabled()) {
      return devMockInventory.setWarehouseStatus(businessId, warehouseId, 'ACTIVE');
    }
    const response = await apiFetch<{ data: WorkspaceWarehouse }>(
      `/supplier/warehouses/${encodeURIComponent(warehouseId)}/activate`,
      {
        method: 'POST',
        body: JSON.stringify(businessId ? { businessId } : {}),
        signal,
      },
    );
    return response.data;
  },
};

export type WarehousesApi = typeof warehousesApi;
