/** @vitest-environment jsdom */

import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENDPOINT_NOT_IMPLEMENTED_CODE } from '@/lib/api-client';
import { ACTIVE_BUSINESS_HEADER, setActiveBusinessId } from '@/lib/business/activeBusiness';
import { productKeys } from '@/lib/products/queries';
import {
  CSV_IMPORT_TIMEOUT_CODE,
  computeSummaryFromItems,
  inventoryApi,
  normalizeInventoryItem,
  normalizeInventorySummary,
} from './inventoryApi';
import { invalidateInventoryAndProducts, inventoryKeys } from './queries';

beforeEach(() => {
  localStorage.clear();
  setActiveBusinessId('biz-supplier-1');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('inventoryApi contract & cache invalidation (PR #20 & PR #21)', () => {
  it('normalizes WorkspaceInventoryStock and preserves null vs numeric reserved quantities', () => {
    const missingReserved = normalizeInventoryItem({
      productId: 'p-1',
      name: 'Linen shirt',
      sku: 'SF-LS-014',
      availableQuantity: 3,
    });
    expect(missingReserved.reservedQuantity).toBeNull();
    expect(missingReserved.stockStatus).toBe('low-stock');

    const nullReserved = normalizeInventoryItem({
      productId: 'p-2',
      name: 'Classic cotton tee',
      sku: 'SF-CT-001',
      availableQuantity: 0,
      reservedQuantity: null,
    });
    expect(nullReserved.reservedQuantity).toBeNull();
    expect(nullReserved.stockStatus).toBe('out-of-stock');

    const workspaceStock = normalizeInventoryItem({
      id: 'stock-1',
      status: 'ACTIVE',
      quantityOnHand: 25,
      quantityReserved: 4,
      availableQuantity: 21,
      warehouse: {
        id: 'wh-main-1',
        name: 'MAIN',
        code: 'MAIN',
        isDefault: true,
        status: 'ACTIVE',
      },
      variant: {
        id: 'var-1',
        sku: 'SLN-8801',
        supplierSku: 'SF-LS-014',
        product: {
          id: 'prod-1',
          name: 'Linen shirt',
        },
      },
    });
    expect(workspaceStock).toMatchObject({
      productId: 'prod-1',
      stockId: 'stock-1',
      variantId: 'var-1',
      warehouseId: 'wh-main-1',
      warehouseCode: 'MAIN',
      warehouseName: 'MAIN',
      warehouseStatus: 'ACTIVE',
      inventoryStatus: 'ACTIVE',
      name: 'Linen shirt',
      sku: 'SLN-8801',
      supplierSku: 'SF-LS-014',
      quantityOnHand: 25,
      availableQuantity: 21,
      reservedQuantity: 4,
      stockStatus: 'in-stock',
    });
  });

  it('normalizes summary payloads and derives summary counts from live stock rows', () => {
    expect(normalizeInventorySummary({ total: 124, low: 3, out: 1 })).toEqual({
      total: 124,
      low: 3,
      out: 1,
      inStock: 120,
    });

    const items = [
      normalizeInventoryItem({ productId: '1', name: 'A', sku: 'S1', availableQuantity: 0 }),
      normalizeInventoryItem({ productId: '2', name: 'B', sku: 'S2', availableQuantity: 3 }),
      normalizeInventoryItem({ productId: '3', name: 'C', sku: 'S3', availableQuantity: 40 }),
    ];
    expect(computeSummaryFromItems(items)).toEqual({
      total: 3,
      low: 1,
      out: 1,
      inStock: 1,
    });
  });

  it('lists and filters live WorkspaceInventoryStock rows, returns WorkspaceInventoryStockCounts from adjustStock, and forwards warehouseId to getLedger', async () => {
    const calls: { url: string; method: string; headers: Headers; body: unknown }[] = [];
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      const method = init?.method ?? 'GET';
      calls.push({ url: String(url), method, headers, body });

      if (method === 'POST' && String(url) === '/api/v1/supplier/inventory/adjustments') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                id: 'stock-1',
                status: 'ACTIVE',
                quantityOnHand: 15,
                quantityReserved: 0,
                availableQuantity: 15,
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }

      if (String(url).includes('/ledger')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                id: 'stock-1',
                status: 'ACTIVE',
                quantityOnHand: 15,
                quantityReserved: 0,
                availableQuantity: 15,
                variant: {
                  id: 'var-1',
                  sku: 'SLN-8801',
                  supplierSku: 'SF-LS-014',
                  product: { id: 'prod-1', name: 'Linen shirt' },
                },
                warehouse: {
                  id: 'wh-main-1',
                  name: 'MAIN',
                  code: 'MAIN',
                  isDefault: true,
                  status: 'ACTIVE',
                },
                entries: [],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        );
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: [
              {
                id: 'stock-1',
                status: 'ACTIVE',
                quantityOnHand: 3,
                quantityReserved: 0,
                availableQuantity: 3,
                warehouse: {
                  id: 'wh-main-1',
                  name: 'MAIN',
                  code: 'MAIN',
                  isDefault: true,
                  status: 'ACTIVE',
                },
                variant: {
                  id: 'var-1',
                  sku: 'SLN-8801',
                  supplierSku: 'SF-LS-014',
                  product: { id: 'prod-1', name: 'Linen shirt' },
                },
              },
              {
                id: 'stock-2',
                status: 'ACTIVE',
                quantityOnHand: 40,
                quantityReserved: 2,
                availableQuantity: 38,
                warehouse: {
                  id: 'wh-main-1',
                  name: 'MAIN',
                  code: 'MAIN',
                  isDefault: true,
                  status: 'ACTIVE',
                },
                variant: {
                  id: 'var-2',
                  sku: 'SLN-8802',
                  supplierSku: 'SF-TB-032',
                  product: { id: 'prod-2', name: 'Canvas tote bag' },
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    });

    const listed = await inventoryApi.list({
      page: 1,
      pageSize: 10,
      q: 'SF-LS',
      status: 'low',
      warehouseId: 'wh-main-1',
    });
    expect(calls[0]?.url).toBe('/api/v1/supplier/inventory?warehouseId=wh-main-1');
    expect(calls[0]?.headers.get(ACTIVE_BUSINESS_HEADER)).toBe('biz-supplier-1');
    expect(listed.meta.total).toBe(1);
    expect(listed.data[0]).toMatchObject({
      productId: 'prod-1',
      variantId: 'var-1',
      sku: 'SLN-8801',
      supplierSku: 'SF-LS-014',
      availableQuantity: 3,
      reservedQuantity: 0,
    });

    const summary = await inventoryApi.summary('wh-main-1');
    expect(summary).toEqual({ total: 2, low: 1, out: 0, inStock: 1 });

    // Missing variantId rejects locally without hitting the network.
    await expect(
      inventoryApi.adjustStock({
        direction: 'increase',
        quantity: 5,
        variantId: '   ',
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: 'VALIDATION_ERROR',
    });

    const counts = await inventoryApi.adjustStock(
      {
        direction: 'increase',
        quantity: 12,
        variantId: 'var-1',
        warehouseId: 'wh-main-1',
        reason: 'Factory restock',
      },
      { idempotencyKey: 'idem-123' },
    );
    expect(calls[2]?.url).toBe('/api/v1/supplier/inventory/adjustments');
    expect(calls[2]?.method).toBe('POST');
    expect(calls[2]?.headers.get('Idempotency-Key')).toBe('idem-123');
    expect(calls[2]?.body).toEqual({
      businessId: 'biz-supplier-1',
      warehouseId: 'wh-main-1',
      variantId: 'var-1',
      delta: 12,
      reason: 'Factory restock',
    });
    expect(counts).toEqual({
      id: 'stock-1',
      status: 'ACTIVE',
      quantityOnHand: 15,
      quantityReserved: 0,
      availableQuantity: 15,
    });

    const ledger = await inventoryApi.getLedger('var-1', 'wh-main-1');
    expect(calls[3]?.url).toBe('/api/v1/supplier/inventory/var-1/ledger?warehouseId=wh-main-1');
    expect(ledger.variant.id).toBe('var-1');
  });

  it('polls GET /supplier/inventory/imports/:jobId until terminal status and enforces timeoutMs + AbortSignal', async () => {
    const statuses = [
      {
        jobId: 'job-1',
        status: 'PROCESSING',
        fileName: 'stock.csv',
        totalRows: 2,
        processedRows: 1,
        successfulRows: 1,
        errorRows: 0,
        failureMessage: null,
        errors: [],
      },
      {
        jobId: 'job-1',
        status: 'COMPLETED_WITH_ERRORS',
        fileName: 'stock.csv',
        totalRows: 2,
        processedRows: 2,
        successfulRows: 1,
        errorRows: 1,
        failureMessage: null,
        errors: [{ rowNumber: 3, sku: 'SLN-BAD', message: 'SKU was not found in this business.' }],
      },
    ];
    let index = 0;
    vi.stubGlobal('fetch', () => {
      const payload = statuses[Math.min(index, statuses.length - 1)]!;
      index += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ data: payload }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });

    const seen: string[] = [];
    const finalStatus = await inventoryApi.pollCsvImportJob('job-1', {
      intervalMs: 5,
      onUpdate: (update) => seen.push(update.status),
    });
    expect(seen).toEqual(['PROCESSING', 'COMPLETED_WITH_ERRORS']);
    expect(finalStatus.successfulRows).toBe(1);
    expect(finalStatus.errors).toHaveLength(1);

    // Stuck QUEUED/PROCESSING job times out cleanly with IMPORT_POLL_TIMEOUT.
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            data: {
              jobId: 'job-stuck',
              status: 'QUEUED',
              fileName: 'stuck.csv',
              totalRows: 10,
              processedRows: 0,
              successfulRows: 0,
              errorRows: 0,
              failureMessage: null,
              errors: [],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    await expect(
      inventoryApi.pollCsvImportJob('job-stuck', { intervalMs: 5, timeoutMs: 15 }),
    ).rejects.toMatchObject({
      status: 408,
      code: CSV_IMPORT_TIMEOUT_CODE,
    });

    // Aborted signal stops polling immediately.
    const controller = new AbortController();
    controller.abort();
    await expect(
      inventoryApi.pollCsvImportJob('job-stuck', { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rejects validateCsvImport and confirmCsvImport in live mode without calling /import/validate or JSON POST /import', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const csvFile = new File(['sku,warehouse_code,quantity\nSLN-1,MAIN,5\n'], 'stock.csv', {
      type: 'text/csv',
    });
    await expect(inventoryApi.validateCsvImport(csvFile)).rejects.toThrow(
      /not supported in live mode — use uploadCsvImport/i,
    );
    await expect(
      inventoryApi.confirmCsvImport({
        rows: [{ rowNumber: 2, sku: 'SLN-1', warehouseCode: 'MAIN', availableQuantity: 5 }],
      }),
    ).rejects.toThrow(/not supported in live mode — use uploadCsvImport/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('surfaces ENDPOINT_NOT_IMPLEMENTED when /supplier/inventory is unmounted on Express', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        new Response('<!DOCTYPE html><pre>Cannot GET /api/v1/supplier/inventory</pre>', {
          status: 404,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      ),
    );
    await expect(inventoryApi.list({ page: 1, pageSize: 10 })).rejects.toMatchObject({
      status: 404,
      code: ENDPOINT_NOT_IMPLEMENTED_CODE,
    });
  });

  it('invalidates inventory, warehouses, AND products caches after mutations', async () => {
    const queryClient = new QueryClient();
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    await invalidateInventoryAndProducts(queryClient, 'biz-supplier-1');

    expect(spy).toHaveBeenCalledWith({ queryKey: inventoryKeys.all('biz-supplier-1') });
    expect(spy).toHaveBeenCalledWith({ queryKey: inventoryKeys.summary('biz-supplier-1') });
    expect(spy).toHaveBeenCalledWith({ queryKey: inventoryKeys.warehouses('biz-supplier-1') });
    expect(spy).toHaveBeenCalledWith({ queryKey: productKeys.all('biz-supplier-1') });
    expect(spy).toHaveBeenCalledWith({ queryKey: productKeys.summary('biz-supplier-1') });
  });
});
