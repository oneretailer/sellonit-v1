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
  it('renders stat cards, tab counts, sample rows, unavailable "—" reserved cells, footnote, and enabled Import CSV', async () => {
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page(SAMPLE_INVENTORY_ITEMS, 124));
    renderProducts(<InventoryPage />);

    await waitFor(() => expect(screen.getAllByText('Linen shirt').length).toBeGreaterThan(0));
    expect(screen.getAllByText('Classic cotton tee').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Wide-brim hat').length).toBeGreaterThan(0);

    const tabNav = screen.getByRole('navigation', { name: 'Inventory stock status' });
    expect(
      within(tabNav)
        .getByRole('button', { name: 'All products · 124' })
        .getAttribute('aria-current'),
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
    expect(screen.getByText('Showing 1–6 of 124 products')).toBeTruthy();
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

  it('renders true-empty, search-empty, network-error retry, and ENDPOINT_NOT_IMPLEMENTED states', async () => {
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

    // 3. Network error + Try again
    navMocks.search = '';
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

    // 4. Unimplemented endpoint -> honest coming soon without fake retry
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

  it('hides Adjust stock and Import CSV when can("inventory:write") is false', async () => {
    businessMocks.can.mockImplementation((permission: string) => permission === 'inventory:read');
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page(SAMPLE_INVENTORY_ITEMS, 6));
    renderProducts(<InventoryPage />);

    await waitFor(() => expect(screen.getAllByText('Linen shirt').length).toBeGreaterThan(0));
    expect(screen.queryByRole('button', { name: /Adjust stock/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Import CSV/i })).toBeNull();
  });

  it('validates on blur, supports arrow-key radio switching, submits a delta adjustment, and restores focus on close', async () => {
    const user = userEvent.setup();
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page(SAMPLE_INVENTORY_ITEMS, 6));
    const adjustSpy = vi.spyOn(inventoryApi, 'adjustStock').mockResolvedValue({
      ...SAMPLE_INVENTORY_ITEMS[1]!,
      availableQuantity: 15,
      stockStatus: 'in-stock',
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
    expect(adjustSpy.mock.calls[0]?.[0]).toBe('inv-ls-014');
    expect(adjustSpy.mock.calls[0]?.[1]).toEqual({ direction: 'increase', quantity: 12 });
    expect(adjustSpy.mock.calls[0]?.[2]?.signal).toBeInstanceOf(AbortSignal);
    await waitFor(() => expect(screen.getByText('Stock updated')).toBeTruthy());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps the dialog open on 409 conflict, refreshes current stock, and asks the user to review', async () => {
    const user = userEvent.setup();
    vi.spyOn(inventoryApi, 'list')
      .mockResolvedValueOnce(page(SAMPLE_INVENTORY_ITEMS, 6))
      .mockResolvedValueOnce(
        page(
          SAMPLE_INVENTORY_ITEMS.map((row) =>
            row.productId === 'inv-ls-014' ? { ...row, availableQuantity: 1 } : row,
          ),
          6,
        ),
      );
    vi.spyOn(inventoryApi, 'adjustStock').mockRejectedValueOnce(
      new ApiError(409, 'INVENTORY_CONFLICT', 'Stock changed concurrently'),
    );

    renderProducts(<InventoryPage />);
    const triggers = await screen.findAllByRole('button', {
      name: 'Adjust stock for Linen shirt',
    });
    await user.click(triggers[0]!);

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Decrease' }));
    await user.type(within(dialog).getByLabelText(/Quantity/), '2');
    await user.click(within(dialog).getByRole('button', { name: 'Decrease stock' }));

    await waitFor(() =>
      expect(
        within(dialog).getByText(
          'Available stock changed to 1 while you were editing. Review your adjustment and try again.',
        ),
      ).toBeTruthy(),
    );
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('drives the Import stock from CSV state machine through idle, selected, uploading, validating, errors, ready, complete, and failed', async () => {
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
    const badCsv = new File(['sku,quantity\nSF-BAD,abc'], 'supplier-stock.csv', {
      type: 'text/csv',
    });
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
      errors: [{ rowNumber: 2, sku: 'SF-BAD', message: 'No product matches this SKU.' }],
    });
    await waitFor(() => expect(within(dialog).getByText('1 row has an error')).toBeTruthy());
    expect(within(dialog).getByText(/No product matches this SKU\./)).toBeTruthy();

    // Reset and upload valid CSV -> ready state
    await user.click(within(dialog).getByRole('button', { name: 'Choose another file' }));
    const goodCsv = new File(['sku,quantity\nSF-LS-014,25\nSF-CT-001,10'], 'supplier-stock.csv', {
      type: 'text/csv',
    });
    await user.upload(within(dialog).getByLabelText('Choose CSV file'), goodCsv);
    await user.click(within(dialog).getByRole('button', { name: 'Upload file' }));
    finishUpload();
    finishValidation({
      importId: 'imp-1',
      validRows: [
        { rowNumber: 2, sku: 'SF-LS-014', productName: 'Linen shirt', availableQuantity: 25 },
        {
          rowNumber: 3,
          sku: 'SF-CT-001',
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
        { rowNumber: 2, sku: 'SF-LS-014', productName: 'Linen shirt', availableQuantity: 25 },
        {
          rowNumber: 3,
          sku: 'SF-CT-001',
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
    warehouseId: 'wh-main-1',
    warehouseCode: 'MAIN',
    warehouseName: 'MAIN',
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

  it('filters by warehouseId in the URL, opens Stock ledger, and submits variantId + warehouseId + reason on AdjustStockDialog', async () => {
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
        id: 'wh-main-1',
        name: 'MAIN',
        code: 'MAIN',
        isDefault: true,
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
      ...liveRow,
      quantityOnHand: 16,
      availableQuantity: 14,
      stockStatus: 'in-stock',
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
    await waitFor(() => expect(ledgerSpy).toHaveBeenCalledWith('var-1', expect.any(AbortSignal)));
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
    expect(adjustSpy.mock.calls[0]?.[1]).toEqual({
      direction: 'increase',
      quantity: 8,
      variantId: 'var-1',
      warehouseId: 'wh-main-1',
      reason: 'Restocked from factory',
    });
  });

  it('manages warehouses, locks MAIN code on the default warehouse, and surfaces 409 LIMIT_REACHED feedback', async () => {
    const user = userEvent.setup();
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page([liveRow], 1));
    vi.spyOn(warehousesApi, 'list').mockResolvedValue([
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
    vi.spyOn(warehousesApi, 'create').mockRejectedValueOnce(
      new ApiError(409, 'LIMIT_REACHED', 'Warehouse limit reached for plan'),
    );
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

    renderProducts(<InventoryPage />);
    const openBtn = await screen.findByRole('button', { name: /^Warehouses$/i });
    await user.click(openBtn);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Suspended · Plan limit')).toBeTruthy();

    // Default warehouse cannot be suspended and keeps MAIN code disabled on edit
    expect(within(dialog).queryByRole('button', { name: 'Suspend warehouse MAIN' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Edit warehouse MAIN' }));
    expect(
      within(dialog)
        .getByLabelText(/Warehouse code/)
        .hasAttribute('disabled'),
    ).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: 'Back' }));

    // Activating non-default warehouse works
    await user.click(within(dialog).getByRole('button', { name: 'Activate warehouse Abuja Hub' }));
    await waitFor(() => expect(activateSpy).toHaveBeenCalledWith('wh-abj-2', undefined));

    // Creating a warehouse when plan limit is reached displays friendly LIMIT_REACHED alert
    await user.click(within(dialog).getByRole('button', { name: /Add warehouse/i }));
    await user.type(within(dialog).getByLabelText(/Warehouse name/), 'Kano Hub');
    await user.type(within(dialog).getByLabelText(/Warehouse code/), 'kano-01');
    await user.click(within(dialog).getByRole('button', { name: 'Create warehouse' }));

    await waitFor(() =>
      expect(within(dialog).getByText(/Your plan limit has been reached\./i)).toBeTruthy(),
    );
  });

  it('runs the live PR #21 async CSV import job through uploading -> processing -> COMPLETED_WITH_ERRORS', async () => {
    const user = userEvent.setup();
    vi.spyOn(inventoryApi, 'list').mockResolvedValue(page([liveRow], 1));

    let resolvePoll!: (status: InventoryImportJobStatus) => void;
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
    vi.spyOn(inventoryApi, 'pollCsvImportJob').mockImplementation(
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
          resolvePoll = resolve;
        }),
    );

    renderProducts(<InventoryPage />);
    await user.click(await screen.findByRole('button', { name: /Import CSV/i }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('sku,warehouse_code,quantity')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: /Download CSV template/i })).toBeTruthy();

    const csvFile = new File(
      ['sku,warehouse_code,quantity\nSLN-8801,MAIN,10\nSLN-BAD,MAIN,5\n'],
      'stock.csv',
      { type: 'text/csv' },
    );
    await user.upload(within(dialog).getByLabelText('Choose CSV file'), csvFile);
    await user.click(within(dialog).getByRole('button', { name: 'Start import' }));

    expect(uploadSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(within(dialog).getByText('Processing rows… 1 of 2')).toBeTruthy());

    resolvePoll({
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
      expect(within(dialog).getByText(/Imported 1 row · 1 skipped/)).toBeTruthy(),
    );
    expect(within(dialog).getByText(/SKU was not found in this business\./)).toBeTruthy();
  });
});
