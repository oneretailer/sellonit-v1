/** @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  businessMocks,
  navMocks,
  polyfillProductsEnv,
  renderProducts,
  resetProductsMocks,
} from '@/components/products/testSupport';
import { ApiError, ENDPOINT_NOT_IMPLEMENTED_CODE, NetworkError } from '@/lib/api-client';
import { SAMPLE_INVENTORY_ITEMS, SAMPLE_WAREHOUSES } from '@/lib/inventory/devMockInventory';
import {
  CSV_IMPORT_TIMEOUT_CODE,
  LIVE_INVENTORY_CAPABILITIES,
  MOCK_INVENTORY_CAPABILITIES,
  inventoryApi,
} from '@/lib/inventory/inventoryApi';
import type {
  CsvImportValidationResult,
  InventoryImportJobStatus,
  InventoryItem,
  InventorySummary,
  Paginated,
  PollCsvImportOptions,
  UploadCsvImportOptions,
  ValidateCsvOptions,
} from '@/lib/inventory/types';
import { warehousesApi } from '@/lib/inventory/warehousesApi';
import { InventoryPage } from './InventoryPage';

vi.mock('next/navigation', async () =>
  (await import('@/components/products/testState')).navigationMockFactory(),
);
vi.mock('@/lib/business/BusinessProvider', async () =>
  (await import('@/components/products/testState')).businessMockFactory(),
);
vi.mock('next/link', async () => {
  const React = await import('react');
  return {
    default: ({
      href,
      children,
      ...props
    }: { href: unknown; children?: React.ReactNode } & Record<string, unknown>) =>
      React.createElement('a', { href: String(href), ...props }, children),
  };
});

function page(rows: readonly InventoryItem[], total = rows.length): Paginated<InventoryItem> {
  return {
    data: [...rows],
    meta: { page: 1, pageSize: 10, total, totalPages: Math.max(1, Math.ceil(total / 10)) },
  };
}

const sampleSummary: InventorySummary = {
  total: 124,
  low: 3,
  out: 1,
  inStock: 120,
};

beforeEach(() => {
  resetProductsMocks();
  navMocks.pathname = '/dashboard/inventory';
  polyfillProductsEnv();
  vi.spyOn(inventoryApi, 'getCapabilities').mockReturnValue(MOCK_INVENTORY_CAPABILITIES);
  vi.spyOn(inventoryApi, 'summary').mockResolvedValue(sampleSummary);
  vi.spyOn(warehousesApi, 'list').mockResolvedValue([...SAMPLE_WAREHOUSES]);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('InventoryPage, AdjustStockDialog & ImportCsvDialog', () => {
  it('renders Total stock rows stat card, tab counts, sample rows, unavailable "—" reserved cells, footnote, and enabled Import CSV', async () => {
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page(SAMPLE_INVENTORY_ITEMS, 124));
    renderProducts(<InventoryPage />);

    await waitFor(() => expect(screen.getAllByText('Linen shirt').length).toBeGreaterThan(0));
    expect(screen.getByText('Total stock rows')).toBeTruthy();
    expect(screen.getAllByText('Classic cotton tee').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Wide-brim hat').length).toBeGreaterThan(0);

    const tabNav = screen.getByRole('navigation', { name: 'Inventory stock status' });
    expect(
      within(tabNav).getByRole('button', { name: 'All stock · 124' }).getAttribute('aria-current'),
    ).toBe('true');
    expect(within(tabNav).getByRole('button', { name: 'Low stock · 3' })).toBeTruthy();
    expect(within(tabNav).getByRole('button', { name: 'Out of stock · 1' })).toBeTruthy();
    expect(within(tabNav).getByRole('button', { name: 'In stock · 120' })).toBeTruthy();

    expect(screen.queryByRole('link', { name: /Review in inventory/i })).toBeNull();

    const importBtn = screen.getByRole('button', { name: /Import CSV/i });
    expect(importBtn.hasAttribute('disabled')).toBe(false);

    expect(screen.getAllByLabelText('Unavailable').length).toBe(SAMPLE_INVENTORY_ITEMS.length);
    expect(
      screen.getByText(
        /Reserved quantity is unavailable here, not zero\. Reserved stock is system-managed and cannot be edited\./,
      ),
    ).toBeTruthy();
    expect(screen.getByText('Showing 1–6 of 124 stock rows')).toBeTruthy();
  });

  it('displays numeric reserved stock only when the backend returns a real number', async () => {
    const withReserved: InventoryItem = {
      ...SAMPLE_INVENTORY_ITEMS[1]!,
      reservedQuantity: 4,
    };
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page([withReserved], 1));
    renderProducts(<InventoryPage />);

    await waitFor(() => expect(screen.getAllByText('Linen shirt').length).toBeGreaterThan(0));
    expect(screen.queryByLabelText('Unavailable')).toBeNull();
    expect(screen.getAllByText('4').length).toBeGreaterThan(0);
  });

  it('syncs tab, debounced search, and pagination into URL query params and resets page on filter change', async () => {
    navMocks.search = 'page=2';
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page(SAMPLE_INVENTORY_ITEMS, 124));
    renderProducts(<InventoryPage />);

    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Low stock · 3' }));
    expect(navMocks.replace).toHaveBeenCalledWith('/dashboard/inventory?tab=low-stock', {
      scroll: false,
    });

    navMocks.replace.mockClear();
    const search = screen.getByRole('searchbox', { name: 'Search by product name or SKU' });
    await user.type(search, 'SF-LS');
    expect(navMocks.replace).not.toHaveBeenCalled();
    await waitFor(
      () =>
        expect(navMocks.replace).toHaveBeenCalledWith('/dashboard/inventory?q=SF-LS', {
          scroll: false,
        }),
      { timeout: 2000 },
    );
  });

  it('renders true-empty, search-empty, 403 permission-denied, network-error retry, and ENDPOINT_NOT_IMPLEMENTED states', async () => {
    const user = userEvent.setup();

    // 1. True empty
    vi.spyOn(inventoryApi, 'list').mockResolvedValueOnce(page([], 0));
    vi.spyOn(inventoryApi, 'summary').mockResolvedValueOnce({
      total: 0,
      low: 0,
      out: 0,
      inStock: 0,
    });
    const first = renderProducts(<InventoryPage />);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'No products to track yet' })).toBeTruthy(),
    );
    expect(screen.getByRole('link', { name: 'Add product' }).getAttribute('href')).toBe(
      '/dashboard/products/new',
    );
    first.unmount();

    // 2. Search/tab empty
    navMocks.search = 'q=unknown';
    vi.spyOn(inventoryApi, 'list').mockResolvedValueOnce(page([], 0));
    const second = renderProducts(<InventoryPage />);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'No products match your search' })).toBeTruthy(),
    );
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(navMocks.replace).toHaveBeenCalledWith('/dashboard/inventory', { scroll: false });
    second.unmount();

    // 3. 403 FORBIDDEN -> clear permission message without retry button
    navMocks.search = '';
    const forbiddenList = vi.spyOn(inventoryApi, 'list');
    forbiddenList.mockReset();
    forbiddenList.mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'Permission denied'));
    const forbiddenView = renderProducts(<InventoryPage />);
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: "You don't have permission to view inventory" }),
      ).toBeTruthy(),
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    forbiddenView.unmount();

    // 4. Network error + Try again
    const retryList = vi.spyOn(inventoryApi, 'list');
    retryList.mockReset();
    retryList
      .mockRejectedValueOnce(new NetworkError())
      .mockResolvedValueOnce(page(SAMPLE_INVENTORY_ITEMS, 6));
    const third = renderProducts(<InventoryPage />);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: "We couldn't load your inventory" })).toBeTruthy(),
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getAllByText('Linen shirt').length).toBeGreaterThan(0));
    expect(retryList).toHaveBeenCalledTimes(2);
    third.unmount();

    // 5. Unimplemented endpoint -> honest coming soon without fake retry
    vi.spyOn(inventoryApi, 'list').mockRejectedValueOnce(
      new ApiError(404, ENDPOINT_NOT_IMPLEMENTED_CODE, 'Not implemented'),
    );
    renderProducts(<InventoryPage />);
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'Inventory management is coming soon' }),
      ).toBeTruthy(),
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('hides Adjust stock and Import CSV when can("product:write") is false, and disables Adjust stock when variantId is missing', async () => {
    businessMocks.can.mockImplementation((permission: string) => permission === 'product:read');
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page(SAMPLE_INVENTORY_ITEMS, 6));
    const readOnlyView = renderProducts(<InventoryPage />);

    await waitFor(() => expect(screen.getAllByText('Linen shirt').length).toBeGreaterThan(0));
    expect(screen.queryByRole('button', { name: /Adjust stock/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Import CSV/i })).toBeNull();
    readOnlyView.unmount();

    // Writable user, but row lacks a variantId -> Adjust stock is disabled.
    businessMocks.can.mockReturnValue(true);
    const { variantId: _omitVariant, ...withoutVariant } = SAMPLE_INVENTORY_ITEMS[1]!;
    void _omitVariant;
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page([withoutVariant], 1));
    renderProducts(<InventoryPage />);
    const disabledBtns = await screen.findAllByRole('button', {
      name: 'Adjust stock for Linen shirt',
    });
    expect(disabledBtns[0]?.hasAttribute('disabled')).toBe(true);
  });

  it('validates on blur, submits variantId without overwriting row metadata, and refetches list after adjustment', async () => {
    const user = userEvent.setup();
    const listSpy = vi
      .spyOn(inventoryApi, 'list')
      .mockResolvedValueOnce(page(SAMPLE_INVENTORY_ITEMS, 6))
      .mockResolvedValueOnce(
        page(
          SAMPLE_INVENTORY_ITEMS.map((row) =>
            row.variantId === 'var-ls-014'
              ? { ...row, quantityOnHand: 15, availableQuantity: 15, stockStatus: 'in-stock' }
              : row,
          ),
          6,
        ),
      );
    const adjustSpy = vi.spyOn(inventoryApi, 'adjustStock').mockResolvedValue({
      id: 'stock-ls-014',
      status: 'ACTIVE',
      quantityOnHand: 15,
      quantityReserved: 0,
      availableQuantity: 15,
    });

    renderProducts(<InventoryPage />);
    const triggers = await screen.findAllByRole('button', {
      name: 'Adjust stock for Linen shirt',
    });
    const trigger = triggers[0]!;
    await user.click(trigger);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Adjust stock' })).toBeTruthy();
    expect(within(dialog).getByText('— Unavailable')).toBeTruthy();
    expect(within(dialog).getByText('Proposed change: —')).toBeTruthy();
    expect(within(dialog).getByText('A quantity is required to continue.')).toBeTruthy();

    const submitBtn = within(dialog).getByRole('button', { name: 'Increase stock' });
    expect(submitBtn.hasAttribute('disabled')).toBe(true);

    // Blur empty quantity -> shows numeric error.
    const qtyInput = within(dialog).getByLabelText(/Quantity/);
    await user.click(qtyInput);
    await user.tab();
    expect(within(dialog).getByText('Enter a numeric quantity.')).toBeTruthy();

    // Switch to Decrease via arrow key and test decrease cap against current stock (3).
    const increaseRadio = within(dialog).getByRole('radio', { name: 'Increase' });
    increaseRadio.focus();
    await user.keyboard('{ArrowRight}');
    const decreaseRadio = within(dialog).getByRole('radio', { name: 'Decrease' });
    expect((decreaseRadio as HTMLInputElement).checked).toBe(true);
    expect(within(dialog).getByRole('button', { name: 'Decrease stock' })).toBeTruthy();

    await user.type(qtyInput, '4');
    expect(
      within(dialog).getByText("You can't remove more than the available stock (3)."),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole('button', { name: 'Decrease stock' }).hasAttribute('disabled'),
    ).toBe(true);

    await user.clear(qtyInput);
    await user.type(qtyInput, '2');
    expect(within(dialog).getByText('Proposed change: -2 units')).toBeTruthy();

    // Switch back to Increase and enter 12 -> live preview updates and submit succeeds.
    await user.click(increaseRadio);
    await user.clear(qtyInput);
    await user.type(qtyInput, '12');
    expect(within(dialog).getByText('Proposed change: +12 units')).toBeTruthy();
    expect(
      within(dialog).getByText(
        'Increase stock for Linen shirt by 12 units. Availability refreshes after the update.',
      ),
    ).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Increase stock' }));
    await waitFor(() => expect(adjustSpy).toHaveBeenCalledTimes(1));
    expect(adjustSpy.mock.calls[0]?.[0]).toEqual({
      direction: 'increase',
      quantity: 12,
      variantId: 'var-ls-014',
    });
    expect(adjustSpy.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    await waitFor(() => expect(screen.getByText('Stock updated')).toBeTruthy());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Refetched row still retains its product name, SKU, and warehouse badge!
    await waitFor(() => expect(listSpy.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(screen.getAllByText('Linen shirt').length).toBeGreaterThan(0);
    expect(screen.getAllByText('SF-LS-014').length).toBeGreaterThan(0);
  });

  it('maps 409 INVENTORY_UNAVAILABLE to below-reserved/suspended stock messaging (with reserved count) and refreshes stock', async () => {
    const user = userEvent.setup();
    const rowWithReserved: InventoryItem = {
      ...SAMPLE_INVENTORY_ITEMS[1]!,
      availableQuantity: 5,
      reservedQuantity: 4,
    };
    const listSpy = vi
      .spyOn(inventoryApi, 'list')
      .mockResolvedValueOnce(page([rowWithReserved], 1))
      .mockResolvedValueOnce(page([{ ...rowWithReserved, availableQuantity: 2 }], 1));
    vi.spyOn(inventoryApi, 'adjustStock').mockRejectedValueOnce(
      new ApiError(409, 'INVENTORY_UNAVAILABLE', 'Insufficient unreserved stock'),
    );

    renderProducts(<InventoryPage />);
    const triggers = await screen.findAllByRole('button', {
      name: 'Adjust stock for Linen shirt',
    });
    await user.click(triggers[0]!);

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Decrease' }));
    await user.type(within(dialog).getByLabelText(/Quantity/), '3');
    await user.click(within(dialog).getByRole('button', { name: 'Decrease stock' }));

    await waitFor(() =>
      expect(
        within(dialog).getByText(
          'This decrease would take stock below the reserved quantity (4 reserved), or this stock row is suspended.',
        ),
      ).toBeTruthy(),
    );
    expect(within(dialog).queryByText(/while you were editing/i)).toBeNull();
    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('drives the dev-mock Import stock from CSV preview state machine through idle, selected, uploading, validating, errors, ready, complete, and failed', async () => {
    const user = userEvent.setup();
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page(SAMPLE_INVENTORY_ITEMS, 6));

    // Controlled promise to observe `uploading` -> `validating` -> `errors` -> `ready` -> `complete`.
    let finishUpload!: () => void;
    let finishValidation!: (res: CsvImportValidationResult) => void;
    vi.spyOn(inventoryApi, 'validateCsvImport').mockImplementation(
      (_file: File, opts?: ValidateCsvOptions) =>
        new Promise((resolve) => {
          opts?.onProgress?.(40);
          finishUpload = () => {
            opts?.onProgress?.(100);
            opts?.onValidating?.();
          };
          finishValidation = resolve;
        }),
    );
    const confirmSpy = vi
      .spyOn(inventoryApi, 'confirmCsvImport')
      .mockRejectedValueOnce(new NetworkError())
      .mockResolvedValueOnce({ updatedCount: 2 });

    renderProducts(<InventoryPage />);
    const importTrigger = await screen.findByRole('button', { name: /Import CSV/i });
    await user.click(importTrigger);

    // 1. idle state
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Import stock from CSV' })).toBeTruthy();
    expect(within(dialog).getByText(/Dev preview only — live rules differ\./)).toBeTruthy();
    expect(within(dialog).getByText('Drag and drop your CSV file')).toBeTruthy();
    expect(within(dialog).getByText('.csv files only')).toBeTruthy();
    expect(
      within(dialog).getByRole('button', { name: 'Upload file' }).hasAttribute('disabled'),
    ).toBe(true);

    // Non-CSV rejected inline (use applyAccept: false so userEvent keeps a valid FileList)
    const rawUser = userEvent.setup({ applyAccept: false });
    const fileInput = within(dialog).getByLabelText('Choose CSV file');
    await rawUser.upload(fileInput, new File(['bad'], 'notes.txt', { type: 'text/plain' }));
    expect(within(dialog).getByText(/Choose a \.csv file/)).toBeTruthy();

    // 2. selected state
    const badCsv = new File(
      ['sku,warehouse_code,quantity\nSF-BAD,MAIN,abc'],
      'supplier-stock.csv',
      { type: 'text/csv' },
    );
    await user.upload(fileInput, badCsv);
    expect(within(dialog).getByText('supplier-stock.csv')).toBeTruthy();
    expect(within(dialog).getByText('File selected · Ready to upload')).toBeTruthy();

    // 3. uploading state
    await user.click(within(dialog).getByRole('button', { name: 'Upload file' }));
    expect(within(dialog).getByText('Uploading… 40%')).toBeTruthy();
    expect(
      within(dialog).getByRole('button', { name: 'Uploading…' }).hasAttribute('disabled'),
    ).toBe(true);

    // 4. validating state
    finishUpload();
    await waitFor(() =>
      expect(within(dialog).getByText('Validating rows before import…')).toBeTruthy(),
    );
    expect(
      within(dialog).getByRole('button', { name: 'Validating…' }).hasAttribute('disabled'),
    ).toBe(true);

    // 5. errors state
    finishValidation({
      validRows: [],
      errors: [{ rowNumber: 2, sku: 'SF-BAD', message: 'No product variant matches this SKU.' }],
    });
    await waitFor(() => expect(within(dialog).getByText('1 row has an error')).toBeTruthy());
    expect(within(dialog).getByText(/No product variant matches this SKU\./)).toBeTruthy();

    // Reset and upload valid CSV -> ready state
    await user.click(within(dialog).getByRole('button', { name: 'Choose another file' }));
    const goodCsv = new File(
      ['sku,warehouse_code,quantity\nSF-LS-014,MAIN,25\nSF-CT-001,MAIN,10'],
      'supplier-stock.csv',
      { type: 'text/csv' },
    );
    await user.upload(within(dialog).getByLabelText('Choose CSV file'), goodCsv);
    await user.click(within(dialog).getByRole('button', { name: 'Upload file' }));
    finishUpload();
    finishValidation({
      importId: 'imp-1',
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
          sku: 'SF-CT-001',
          warehouseCode: 'MAIN',
          productName: 'Classic cotton tee',
          availableQuantity: 10,
        },
      ],
      errors: [],
    });

    // 6. ready state
    await waitFor(() =>
      expect(within(dialog).getByText('Ready to update 2 products')).toBeTruthy(),
    );
    expect(within(dialog).getByText('SF-LS-014')).toBeTruthy();

    // 8. failed state (first confirm rejects with NetworkError) -> Try again -> ready -> complete
    await user.click(within(dialog).getByRole('button', { name: 'Confirm import' }));
    await waitFor(() => expect(within(dialog).getByText('Import failed')).toBeTruthy());

    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
    finishUpload();
    finishValidation({
      importId: 'imp-2',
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
          sku: 'SF-CT-001',
          warehouseCode: 'MAIN',
          productName: 'Classic cotton tee',
          availableQuantity: 10,
        },
      ],
      errors: [],
    });
    await waitFor(() =>
      expect(within(dialog).getByText('Ready to update 2 products')).toBeTruthy(),
    );

    // 7. complete state
    await user.click(within(dialog).getByRole('button', { name: 'Confirm import' }));
    await waitFor(() => expect(within(dialog).getByText('Stock import complete')).toBeTruthy());
    expect(within(dialog).getByText('Processed 2 rows from your CSV file.')).toBeTruthy();
    expect(within(dialog).queryByText(/Updated available stock/i)).toBeNull();
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Stock imported')).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(importTrigger);
  });
});

describe('InventoryPage (live PR #20 & PR #21 contracts)', () => {
  const liveRow: InventoryItem = {
    productId: 'prod-1',
    stockId: 'stock-1',
    variantId: 'var-1',
    warehouseId: 'wh-abj-2',
    warehouseCode: 'ABJ-01',
    warehouseName: 'Abuja Hub',
    warehouseStatus: 'ACTIVE',
    inventoryStatus: 'ACTIVE',
    name: 'Linen shirt',
    sku: 'SLN-8801',
    supplierSku: 'SF-LS-014',
    imageUrl: null,
    quantityOnHand: 8,
    availableQuantity: 6,
    reservedQuantity: 2,
    stockStatus: 'low-stock',
  };

  beforeEach(() => {
    vi.spyOn(inventoryApi, 'getCapabilities').mockReturnValue(LIVE_INVENTORY_CAPABILITIES);
  });

  it('filters by warehouseId in the URL, passes warehouseId to Stock ledger, and submits variantId + warehouseId + reason on AdjustStockDialog', async () => {
    const user = userEvent.setup();
    const listSpy = vi.spyOn(inventoryApi, 'list').mockResolvedValue(page([liveRow], 1));
    vi.spyOn(warehousesApi, 'list').mockResolvedValue([
      ...SAMPLE_WAREHOUSES,
      {
        id: 'wh-abj-2',
        businessId: 'biz-1',
        name: 'Abuja Hub',
        code: 'ABJ-01',
        address: null,
        state: 'FCT',
        isDefault: false,
        status: 'ACTIVE',
        statusReason: null,
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
      },
    ]);
    const ledgerSpy = vi.spyOn(inventoryApi, 'getLedger').mockResolvedValue({
      id: 'stock-1',
      status: 'ACTIVE',
      quantityOnHand: 8,
      quantityReserved: 2,
      availableQuantity: 6,
      variant: {
        id: 'var-1',
        sku: 'SLN-8801',
        supplierSku: 'SF-LS-014',
        product: { id: 'prod-1', name: 'Linen shirt' },
      },
      warehouse: {
        id: 'wh-abj-2',
        name: 'Abuja Hub',
        code: 'ABJ-01',
        isDefault: false,
        status: 'ACTIVE',
      },
      entries: [
        {
          id: 'led-1',
          stockId: 'stock-1',
          actorUserId: 'user-1',
          delta: 8,
          reason: 'Initial count',
          createdAt: '2026-11-16T09:00:00.000Z',
        },
      ],
    });
    const adjustSpy = vi.spyOn(inventoryApi, 'adjustStock').mockResolvedValue({
      id: 'stock-1',
      status: 'ACTIVE',
      quantityOnHand: 16,
      quantityReserved: 2,
      availableQuantity: 14,
    });

    const view = renderProducts(<InventoryPage />);
    await waitFor(() => expect(screen.getAllByText('SLN-8801').length).toBeGreaterThan(0));

    const warehouseSelect = await screen.findByLabelText('Filter by warehouse');
    await user.selectOptions(warehouseSelect, 'wh-abj-2');
    await waitFor(() =>
      expect(navMocks.replace).toHaveBeenCalledWith('/dashboard/inventory?warehouseId=wh-abj-2', {
        scroll: false,
      }),
    );
    navMocks.search = 'warehouseId=wh-abj-2';
    view.unmount();
    renderProducts(<InventoryPage />);
    await waitFor(() =>
      expect(listSpy).toHaveBeenCalledWith(
        expect.objectContaining({ warehouseId: 'wh-abj-2' }),
        expect.any(AbortSignal),
      ),
    );

    const ledgerBtns = await screen.findAllByRole('button', {
      name: 'View ledger for Linen shirt',
    });
    await user.click(ledgerBtns[0]!);
    const ledgerDialog = await screen.findByRole('dialog');
    await waitFor(() =>
      expect(ledgerSpy).toHaveBeenCalledWith('var-1', 'wh-abj-2', expect.any(AbortSignal)),
    );
    expect(within(ledgerDialog).getByText('Initial count')).toBeTruthy();
    expect(within(ledgerDialog).getByText('+8')).toBeTruthy();
    await user.click(within(ledgerDialog).getByRole('button', { name: 'Close' }));

    const adjustBtns = screen.getAllByRole('button', { name: 'Adjust stock for Linen shirt' });
    await user.click(adjustBtns[0]!);
    const adjustDialog = screen.getByRole('dialog');
    await user.type(within(adjustDialog).getByLabelText(/Quantity/), '8');
    await user.type(within(adjustDialog).getByLabelText(/Reason/), 'Restocked from factory');
    await user.click(within(adjustDialog).getByRole('button', { name: 'Increase stock' }));

    await waitFor(() => expect(adjustSpy).toHaveBeenCalledTimes(1));
    expect(adjustSpy.mock.calls[0]?.[0]).toEqual({
      direction: 'increase',
      quantity: 8,
      variantId: 'var-1',
      warehouseId: 'wh-abj-2',
      reason: 'Restocked from factory',
    });
  });

  it('disables Add warehouse and Activate at the plan limit while MAIN is active, locks MAIN code on edit, and enables Activate when below cap', async () => {
    const user = userEvent.setup();
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page([liveRow], 1));
    const listWarehousesSpy = vi.spyOn(warehousesApi, 'list').mockResolvedValue([
      ...SAMPLE_WAREHOUSES,
      {
        id: 'wh-abj-2',
        businessId: 'biz-1',
        name: 'Abuja Hub',
        code: 'ABJ-01',
        address: 'Wuse 2',
        state: 'FCT',
        isDefault: false,
        status: 'SUSPENDED',
        statusReason: 'PLAN_LIMIT',
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
      },
    ]);
    const activateSpy = vi.spyOn(warehousesApi, 'activate').mockResolvedValueOnce({
      id: 'wh-abj-2',
      businessId: 'biz-1',
      name: 'Abuja Hub',
      code: 'ABJ-01',
      address: 'Wuse 2',
      state: 'FCT',
      isDefault: false,
      status: 'ACTIVE',
      statusReason: null,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
    });

    const cappedView = renderProducts(<InventoryPage />);
    const openBtn = await screen.findByRole('button', { name: /^Warehouses$/i });
    await user.click(openBtn);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Suspended · Plan limit')).toBeTruthy();

    // Both Add warehouse and Activate on suspended warehouses are disabled at the plan limit.
    const addBtn = within(dialog).getByRole('button', { name: /Add warehouse/i });
    expect(addBtn.hasAttribute('disabled')).toBe(true);
    expect(
      within(dialog).getByText('Your plan allows 1 active warehouse — MAIN already exists.'),
    ).toBeTruthy();

    const activateAbjBtn = within(dialog).getByRole('button', {
      name: 'Activate warehouse Abuja Hub',
    });
    expect(activateAbjBtn.hasAttribute('disabled')).toBe(true);
    expect(activateAbjBtn.getAttribute('title')).toBe(
      'Your plan allows 1 active warehouse — MAIN already exists.',
    );
    expect(activateSpy).not.toHaveBeenCalled();

    // Default warehouse cannot be suspended and keeps MAIN code disabled on edit.
    expect(within(dialog).queryByRole('button', { name: 'Suspend warehouse MAIN' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Edit warehouse MAIN' }));
    expect(
      within(dialog)
        .getByLabelText(/Warehouse code/)
        .hasAttribute('disabled'),
    ).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    cappedView.unmount();

    // When active count is below cap (0 active warehouses), Activate is enabled and invokes activate().
    listWarehousesSpy.mockResolvedValue([
      {
        id: 'wh-abj-2',
        businessId: 'biz-1',
        name: 'Abuja Hub',
        code: 'ABJ-01',
        address: 'Wuse 2',
        state: 'FCT',
        isDefault: false,
        status: 'SUSPENDED',
        statusReason: 'MANUAL',
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
      },
    ]);
    renderProducts(<InventoryPage />);
    await user.click(await screen.findByRole('button', { name: /^Warehouses$/i }));
    const uncappedDialog = await screen.findByRole('dialog');
    const enabledActivateBtn = within(uncappedDialog).getByRole('button', {
      name: 'Activate warehouse Abuja Hub',
    });
    expect(enabledActivateBtn.hasAttribute('disabled')).toBe(false);
    await user.click(enabledActivateBtn);
    await waitFor(() => expect(activateSpy).toHaveBeenCalledWith('wh-abj-2', undefined));
  });

  it('shows set-quantity CSV copy, recovers from poll timeout via Check status, and reports Processed rows on completion', async () => {
    const user = userEvent.setup();
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page([liveRow], 1));

    const uploadSpy = vi
      .spyOn(inventoryApi, 'uploadCsvImport')
      .mockImplementation((_file: File, opts?: UploadCsvImportOptions) => {
        opts?.onProgress?.(60);
        return Promise.resolve({
          jobId: 'job-live-1',
          status: 'QUEUED',
          totalRows: 2,
          processedRows: 0,
          successfulRows: 0,
          errorRows: 0,
        });
      });

    let resolveSecondPoll!: (status: InventoryImportJobStatus) => void;
    const pollSpy = vi
      .spyOn(inventoryApi, 'pollCsvImportJob')
      .mockRejectedValueOnce(
        new ApiError(
          408,
          CSV_IMPORT_TIMEOUT_CODE,
          'Import timed out — check the job status and try again.',
        ),
      )
      .mockImplementationOnce(
        (_jobId: string, opts?: PollCsvImportOptions) =>
          new Promise((resolve) => {
            opts?.onUpdate?.({
              jobId: 'job-live-1',
              status: 'PROCESSING',
              fileName: 'stock.csv',
              totalRows: 2,
              processedRows: 1,
              successfulRows: 1,
              errorRows: 0,
              failureMessage: null,
              errors: [],
            });
            resolveSecondPoll = resolve;
          }),
      );

    renderProducts(<InventoryPage />);
    await user.click(await screen.findByRole('button', { name: /Import CSV/i }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('sku,warehouse_code,quantity')).toBeTruthy();
    expect(
      within(dialog).getByText(
        /Each valid row sets quantity on hand to the number in the file, for that product variant SKU and warehouse code\./,
      ),
    ).toBeTruthy();
    expect(within(dialog).queryByText(/adds/i)).toBeNull();
    expect(within(dialog).queryByText(/platform SKU/i)).toBeNull();
    expect(within(dialog).getByRole('button', { name: /Download CSV template/i })).toBeTruthy();

    const csvFile = new File(
      ['sku,warehouse_code,quantity\nSLN-8801,MAIN,10\nSLN-BAD,MAIN,5\n'],
      'stock.csv',
      { type: 'text/csv' },
    );
    await user.upload(within(dialog).getByLabelText('Choose CSV file'), csvFile);
    await user.click(within(dialog).getByRole('button', { name: 'Start import' }));

    expect(uploadSpy).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(
        within(dialog).getByText('Import timed out — check the job status and try again.'),
      ).toBeTruthy(),
    );
    expect(within(dialog).getByText('Job ID: job-live-1')).toBeTruthy();

    // Clicking "Check status" resumes polling the existing jobId without re-uploading.
    await user.click(within(dialog).getByRole('button', { name: 'Check status' }));
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(pollSpy).toHaveBeenCalledTimes(2);
    expect(pollSpy.mock.calls[1]?.[0]).toBe('job-live-1');
    await waitFor(() => expect(within(dialog).getByText('Processing rows… 1 of 2')).toBeTruthy());

    resolveSecondPoll({
      jobId: 'job-live-1',
      status: 'COMPLETED_WITH_ERRORS',
      fileName: 'stock.csv',
      totalRows: 2,
      processedRows: 2,
      successfulRows: 1,
      errorRows: 1,
      failureMessage: null,
      errors: [{ rowNumber: 3, sku: 'SLN-BAD', message: 'SKU was not found in this business.' }],
    });

    await waitFor(() =>
      expect(within(dialog).getByText(/Processed 1 row · 1 skipped/)).toBeTruthy(),
    );
    expect(within(dialog).getByText(/SKU was not found in this business\./)).toBeTruthy();
  });
});
