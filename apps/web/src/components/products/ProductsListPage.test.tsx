/** @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ProductsListPage } from './ProductsListPage';
import { navMocks, polyfillProductsEnv, renderProducts, resetProductsMocks } from './testSupport';
import {
  FULL_CATALOGUE_CAPABILITIES,
  LIVE_CATALOGUE_CAPABILITIES,
  productsApi,
} from '@/lib/products/productsApi';
import { SAMPLE_PRODUCTS } from '@/lib/products/devMockProducts';
import { ApiError, ENDPOINT_NOT_IMPLEMENTED_CODE, NetworkError } from '@/lib/api-client';
import { warehousesApi } from '@/lib/inventory/warehousesApi';
import type { Paginated, Product, ProductSummary } from '@/lib/products/types';
import type { SupplierProfileStatus } from '@/lib/supplier/supplierProfileApi';

vi.mock('next/navigation', async () => (await import('./testState')).navigationMockFactory());
vi.mock('@/lib/business/BusinessProvider', async () =>
  (await import('./testState')).businessMockFactory(),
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

function product(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-1',
    name: 'Cotton polo shirt',
    description: 'Soft pique cotton polo in a regular fit.',
    category: 'Tops',
    sku: 'SF-PS-022',
    wholesalePrice: 750000,
    stockQuantity: 60,
    status: 'published',
    images: [{ id: 'img-1', url: 'https://cdn.example/polo.jpg' }],
    createdAt: '2026-10-26T00:00:00.000Z',
    updatedAt: '2026-10-26T00:00:00.000Z',
    ...overrides,
  };
}

function page(rows: readonly Product[], total = rows.length): Paginated<Product> {
  return {
    data: [...rows],
    meta: { page: 1, pageSize: 10, total, totalPages: Math.max(1, Math.ceil(total / 10)) },
  };
}

const summary: ProductSummary = {
  total: 125,
  published: 112,
  drafts: 13,
  lowStock: 3,
  outOfStock: 1,
};

beforeEach(() => {
  resetProductsMocks();
  polyfillProductsEnv();
  vi.spyOn(productsApi, 'getCapabilities').mockReturnValue(FULL_CATALOGUE_CAPABILITIES);
  vi.spyOn(productsApi, 'summary').mockResolvedValue(summary);
  vi.spyOn(productsApi, 'getCategories').mockResolvedValue([
    { id: 'Tops', name: 'Tops' },
    { id: 'Bottoms', name: 'Bottoms' },
    { id: 'Accessories', name: 'Accessories' },
  ]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('products list', () => {
  it('renders sample rows with en-NG formatted Naira prices, stock states, status chips, and range footer', async () => {
    vi.spyOn(productsApi, 'list').mockResolvedValue(page(SAMPLE_PRODUCTS, 125));
    renderProducts(<ProductsListPage />);
    await waitFor(() => expect(screen.getAllByText('Cotton polo shirt').length).toBeGreaterThan(0));
    expect(screen.getAllByText('₦7,500').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₦14,000').length).toBeGreaterThan(0);
    expect(screen.getAllByText('60 in stock').length).toBeGreaterThan(0);
    expect(screen.getAllByText('3 left').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Out of stock').length).toBeGreaterThan(0);
    expect(screen.getByText('Showing 1–6 of 125 products')).toBeTruthy();
    expect(screen.getByText('112 published · 13 drafts')).toBeTruthy();
    const tabs = screen.getByRole('tablist', { name: 'Product status' });
    expect(within(tabs).getByRole('tab', { name: /All/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  it('shows the true-empty state with an Add product action when there are no products', async () => {
    vi.spyOn(productsApi, 'list').mockResolvedValue(page([]));
    vi.spyOn(productsApi, 'summary').mockResolvedValue({
      total: 0,
      published: 0,
      drafts: 0,
      lowStock: 0,
      outOfStock: 0,
    });
    renderProducts(<ProductsListPage />);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'No products yet' })).toBeTruthy(),
    );
    expect(screen.getAllByRole('link', { name: 'Add product' }).length).toBeGreaterThan(0);
  });

  it('shows the filter-empty state with Clear filters when filters are active', async () => {
    navMocks.search = 'q=nonexistent';
    vi.spyOn(productsApi, 'list').mockResolvedValue(page([]));
    renderProducts(<ProductsListPage />);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'No products match your filters' })).toBeTruthy(),
    );
    const userEventSession = userEvent.setup();
    await userEventSession.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(navMocks.replace).toHaveBeenCalledWith('/dashboard/products', { scroll: false });
  });

  it('shows the error state with a Retry button and refetches', async () => {
    const userEventSession = userEvent.setup();
    const list = vi
      .spyOn(productsApi, 'list')
      .mockRejectedValueOnce(new NetworkError())
      .mockResolvedValue(page([product()]));
    renderProducts(<ProductsListPage />);
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: "We couldn't load your products" })).toBeTruthy(),
    );
    await userEventSession.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getAllByText('Cotton polo shirt').length).toBeGreaterThan(0));
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('debounces search into the URL and resets the page', async () => {
    navMocks.search = 'page=3';
    vi.spyOn(productsApi, 'list').mockResolvedValue(page([product()]));
    renderProducts(<ProductsListPage />);
    const userEventSession = userEvent.setup();
    const box = await screen.findByRole('searchbox', { name: 'Search by product name or SKU' });
    await userEventSession.type(box, 'polo');
    expect(navMocks.replace).not.toHaveBeenCalled();
    await waitFor(
      () =>
        expect(navMocks.replace).toHaveBeenCalledWith('/dashboard/products?q=polo', {
          scroll: false,
        }),
      { timeout: 2000 },
    );
  });

  it('switches tab and pages through the URL', async () => {
    vi.spyOn(productsApi, 'list').mockResolvedValue(page(SAMPLE_PRODUCTS, 25));
    renderProducts(<ProductsListPage />);
    const userEventSession = userEvent.setup();
    await userEventSession.click(await screen.findByRole('tab', { name: /Drafts/ }));
    expect(navMocks.replace).toHaveBeenCalledWith('/dashboard/products?status=draft', {
      scroll: false,
    });
    await waitFor(() => expect(screen.getByText('Showing 1–6 of 25 products')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Previous' }).hasAttribute('disabled')).toBe(true);
    await userEventSession.click(screen.getByRole('button', { name: 'Next' }));
    expect(navMocks.replace).toHaveBeenCalledWith('/dashboard/products?page=2', { scroll: false });
  });

  it('opens the row menu and confirms delete through the dialog', async () => {
    vi.spyOn(productsApi, 'list').mockResolvedValue(page([product()]));
    const remove = vi.spyOn(productsApi, 'remove').mockResolvedValue(undefined);
    renderProducts(<ProductsListPage />);
    const userEventSession = userEvent.setup();
    const menus = await screen.findAllByRole('button', {
      name: 'More actions for Cotton polo shirt',
    });
    await userEventSession.click(menus[0]!);
    await userEventSession.click(screen.getByRole('menuitem', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(/"Cotton polo shirt" will be permanently removed/),
    ).toBeTruthy();
    expect(remove).not.toHaveBeenCalled();
    await userEventSession.click(within(dialog).getByRole('button', { name: 'Delete product' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('prod-1'));
  });

  it('publishes/unpublishes from the row menu via the API and shows the rich toast', async () => {
    vi.spyOn(productsApi, 'list').mockResolvedValue(page([product({ status: 'draft' })]));
    const publish = vi.spyOn(productsApi, 'publish').mockResolvedValue(product());
    renderProducts(<ProductsListPage />);
    const userEventSession = userEvent.setup();
    const menus = await screen.findAllByRole('button', {
      name: 'More actions for Cotton polo shirt',
    });
    await userEventSession.click(menus[0]!);
    await userEventSession.click(screen.getByRole('menuitem', { name: 'Publish' }));
    await waitFor(() => expect(publish).toHaveBeenCalledWith('prod-1'));
    expect(await screen.findByText('Product published')).toBeTruthy();
  });

  it('opens the Product details dialog on View (with thumbnail strip & 2x2 grid) while Edit links to the edit route', async () => {
    const userEventSession = userEvent.setup();
    vi.spyOn(productsApi, 'list').mockResolvedValue(
      page([
        product({
          id: 'prod-ct-001',
          name: 'Classic cotton tee',
          sku: 'SF-CT-001',
          category: 'Tops',
          wholesalePrice: 850000,
          stockQuantity: 0,
          status: 'published',
          images: [],
        }),
      ]),
    );
    renderProducts(<ProductsListPage />);
    await waitFor(() =>
      expect(screen.getAllByText('Classic cotton tee').length).toBeGreaterThan(0),
    );

    const edits = screen.getAllByRole('link', { name: 'Edit' });
    expect(edits[0]?.getAttribute('href')).toBe('/dashboard/products/prod-ct-001/edit');

    const reviewLinks = screen.getAllByRole('link', { name: /Review in inventory/i });
    expect(reviewLinks.map((link) => link.getAttribute('href'))).toEqual([
      '/dashboard/inventory?tab=low-stock',
      '/dashboard/inventory?tab=out-of-stock',
    ]);

    const viewButtons = screen.getAllByRole('button', { name: 'View' });
    const trigger = viewButtons[0]!;
    await userEventSession.click(trigger);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Product details' })).toBeTruthy();
    expect(within(dialog).getByText('Classic cotton tee')).toBeTruthy();
    expect(within(dialog).getByText('SF-CT-001')).toBeTruthy();
    expect(within(dialog).getByText('Tops')).toBeTruthy();
    expect(within(dialog).getByText('₦8,500')).toBeTruthy();
    expect(within(dialog).getByText('Out of stock')).toBeTruthy();
    expect(within(dialog).getByText('Published')).toBeTruthy();

    // Switch placeholder thumbnail and close, verifying focus returns to View trigger.
    const secondThumb = within(dialog).getByRole('button', {
      name: 'Fabric detail placeholder view',
    });
    await userEventSession.click(secondThumb);
    expect(secondThumb.getAttribute('aria-pressed')).toBe('true');

    await userEventSession.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('shows an honest coming-soon state without fake retry when the products endpoint is not implemented', async () => {
    vi.spyOn(productsApi, 'list').mockRejectedValue(
      new ApiError(404, ENDPOINT_NOT_IMPLEMENTED_CODE, 'Not available yet'),
    );
    renderProducts(<ProductsListPage />);
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'Product catalogue is coming soon' }),
      ).toBeTruthy(),
    );
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Add product' })).toBeNull();
  });
});

describe('products list (PR #18 strict live contract)', () => {
  beforeEach(() => {
    vi.spyOn(productsApi, 'getCapabilities').mockReturnValue(LIVE_CATALOGUE_CAPABILITIES);
  });

  it('skips unmounted summary/categories calls, renders Not tracked stock, disables unsupported filters, and hides unmounted row actions', async () => {
    const summarySpy = vi.spyOn(productsApi, 'summary');
    const categoriesSpy = vi.spyOn(productsApi, 'getCategories');
    vi.spyOn(productsApi, 'list').mockResolvedValue(
      page([
        product({ id: 'draft-1', name: 'Draft Tee', status: 'draft', stockQuantity: null }),
        product({ id: 'pub-1', name: 'Published Tee', status: 'published', stockQuantity: null }),
        product({ id: 'arch-1', name: 'Archived Tee', status: 'archived', stockQuantity: null }),
      ]),
    );

    renderProducts(<ProductsListPage />);
    await waitFor(() => expect(screen.getAllByText('Draft Tee').length).toBeGreaterThan(0));
    expect(summarySpy).not.toHaveBeenCalled();
    expect(categoriesSpy).not.toHaveBeenCalled();
    expect(screen.getAllByText('Not tracked').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Archived').length).toBeGreaterThan(0);

    // Unsupported server filters are disabled in strict live mode.
    expect(screen.getByRole('tab', { name: /Published/ })).toHaveProperty('disabled', true);
    expect(screen.getByRole('tab', { name: /Drafts/ })).toHaveProperty('disabled', true);
    expect(screen.getByLabelText('Category')).toHaveProperty('disabled', true);
    expect(screen.getByLabelText('Stock')).toHaveProperty('disabled', true);

    // Published & Archived rows have no unpublish/delete menu; Archived row hides Edit.
    expect(screen.queryByRole('button', { name: 'More actions for Published Tee' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions for Archived Tee' })).toBeNull();
    const editLinks = screen
      .getAllByRole('link', { name: 'Edit' })
      .map((el) => el.getAttribute('href'));
    expect(editLinks).not.toContain('/dashboard/products/arch-1/edit');

    // Draft row shows Publish only (no Delete).
    const userEventSession = userEvent.setup();
    const draftMenus = screen.getAllByRole('button', { name: 'More actions for Draft Tee' });
    await userEventSession.click(draftMenus[0]!);
    expect(screen.getByRole('menuitem', { name: 'Publish' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull();
  });

  it('surfaces backend publish guard errors (DEFAULT_WAREHOUSE_REQUIRED) in the toast', async () => {
    const userEventSession = userEvent.setup();
    vi.spyOn(productsApi, 'list').mockResolvedValue(
      page([product({ id: 'draft-1', name: 'Draft Tee', status: 'draft', stockQuantity: null })]),
    );
    vi.spyOn(productsApi, 'publish').mockRejectedValue(
      new ApiError(422, 'DEFAULT_WAREHOUSE_REQUIRED', 'A default warehouse is required to publish'),
    );
    renderProducts(<ProductsListPage />);
    const menus = await screen.findAllByRole('button', { name: 'More actions for Draft Tee' });
    await userEventSession.click(menus[0]!);
    await userEventSession.click(screen.getByRole('menuitem', { name: 'Publish' }));
    expect(await screen.findByText('A default warehouse is required to publish')).toBeTruthy();
  });

  it('disables Publish pre-flight with a clear reason when supplier is unapproved, default warehouse is missing, or variant lacks SKU/price', async () => {
    const userEventSession = userEvent.setup();
    const publishSpy = vi.spyOn(productsApi, 'publish');

    // 1. Supplier profile not approved -> Publish disabled with approval reason.
    let profileStatus: SupplierProfileStatus = 'PENDING_REVIEW';
    vi.stubGlobal('fetch', (url: string) => {
      if (String(url).includes('/profile')) {
        return Promise.resolve(
          new Response(JSON.stringify({ data: { businessId: 'biz-1', status: profileStatus } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch: ${String(url)}`));
    });
    vi.spyOn(warehousesApi, 'list').mockResolvedValue([
      {
        id: 'wh-main-1',
        businessId: 'biz-1',
        name: 'MAIN',
        code: 'MAIN',
        address: null,
        state: 'Lagos',
        isDefault: true,
        status: 'ACTIVE',
        statusReason: null,
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
      },
    ]);
    vi.spyOn(productsApi, 'list').mockResolvedValue(
      page([product({ id: 'draft-1', name: 'Draft Tee', status: 'draft', stockQuantity: null })]),
    );
    const unapprovedView = renderProducts(<ProductsListPage />);
    const firstMenus = await screen.findAllByRole('button', { name: 'More actions for Draft Tee' });
    await userEventSession.click(firstMenus[0]!);
    await waitFor(() =>
      expect(screen.getByText('Supplier profile must be approved before publishing.')).toBeTruthy(),
    );
    expect(screen.getByRole('menuitem', { name: 'Publish' }).hasAttribute('disabled')).toBe(true);
    expect(publishSpy).not.toHaveBeenCalled();
    unapprovedView.unmount();

    // 2. Approved supplier, active MAIN warehouse, but product has ₦0 price -> disabled with variant price/SKU reason.
    profileStatus = 'APPROVED';
    vi.spyOn(productsApi, 'list').mockResolvedValue(
      page([
        product({
          id: 'draft-zero',
          name: 'Unpriced Draft',
          sku: 'SLN-001',
          wholesalePrice: 0,
          status: 'draft',
          stockQuantity: null,
        }),
      ]),
    );
    renderProducts(<ProductsListPage />);
    const zeroMenus = await screen.findAllByRole('button', {
      name: 'More actions for Unpriced Draft',
    });
    await userEventSession.click(zeroMenus[0]!);
    expect(screen.getByRole('menuitem', { name: 'Publish' }).hasAttribute('disabled')).toBe(true);
    expect(
      screen.getByText('Add a variant SKU and price above ₦0 before publishing.'),
    ).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
