'use client';

/**
 * Inventory list filter state synced to the URL (`tab`, `q`, `warehouseId`, `page`).
 * Changing `tab`, `q`, or `warehouseId` resets `page` to 1. Search text is debounced ~300ms
 * before pushing to the URL so typing stays snappy.
 */
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PRODUCTS_PAGE_SIZE, SEARCH_DEBOUNCE_MS } from '@/lib/inventory/constants';
import type {
  InventoryListParams,
  InventoryStatusParam,
  InventoryTab,
} from '@/lib/inventory/types';

export type InventoryFilters = {
  tab: InventoryTab;
  q: string;
  warehouseId: string;
  page: number;
};

function parseTab(search: Pick<URLSearchParams, 'get'>): InventoryTab {
  const raw = search.get('tab') ?? search.get('status');
  if (raw === 'low-stock' || raw === 'low') return 'low-stock';
  if (raw === 'out-of-stock' || raw === 'out') return 'out-of-stock';
  if (raw === 'in-stock' || raw === 'in') return 'in-stock';
  return 'all';
}

export function tabToStatusParam(tab: InventoryTab): InventoryStatusParam {
  switch (tab) {
    case 'low-stock':
      return 'low';
    case 'out-of-stock':
      return 'out';
    case 'in-stock':
      return 'in';
    case 'all':
      return 'all';
  }
}

function parsePage(raw: string | null): number {
  const n = raw ? Number.parseInt(raw, 10) : 1;
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

export function useInventoryFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const urlTab = parseTab(searchParams);
  const urlQ = searchParams.get('q') ?? '';
  const urlWarehouseId = searchParams.get('warehouseId') ?? '';
  const urlPage = parsePage(searchParams.get('page'));

  const filters = useMemo<InventoryFilters>(
    () => ({ tab: urlTab, q: urlQ, warehouseId: urlWarehouseId, page: urlPage }),
    [urlTab, urlQ, urlWarehouseId, urlPage],
  );

  const [searchText, setSearchText] = useState(filters.q);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPushedQ = useRef<string | null>(null);

  useEffect(() => {
    if (lastPushedQ.current !== null && lastPushedQ.current === filters.q) {
      return;
    }
    setSearchText(filters.q);
  }, [filters.q]);

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );

  const push = useCallback(
    (next: InventoryFilters) => {
      const params = new URLSearchParams();
      if (next.tab !== 'all') params.set('tab', next.tab);
      if (next.q.trim()) params.set('q', next.q.trim());
      if (next.warehouseId.trim()) params.set('warehouseId', next.warehouseId.trim());
      if (next.page > 1) params.set('page', String(next.page));
      const serialized = params.toString();
      router.replace(serialized ? `${pathname}?${serialized}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  const setFilters = useCallback(
    (changes: Partial<InventoryFilters>) => {
      const resetPage =
        (changes.tab !== undefined && changes.tab !== filters.tab) ||
        (changes.q !== undefined && changes.q !== filters.q) ||
        (changes.warehouseId !== undefined && changes.warehouseId !== filters.warehouseId);
      const next: InventoryFilters = {
        ...filters,
        ...changes,
        page: changes.page ?? (resetPage ? 1 : filters.page),
      };
      if (changes.q !== undefined) {
        lastPushedQ.current = changes.q.trim();
        setSearchText(changes.q);
      }
      push(next);
    },
    [filters, push],
  );

  const setSearch = useCallback(
    (text: string) => {
      setSearchText(text);
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        lastPushedQ.current = text.trim();
        push({ ...filters, q: text, page: 1 });
      }, SEARCH_DEBOUNCE_MS);
    },
    [filters, push],
  );

  const clearSearch = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    lastPushedQ.current = '';
    setSearchText('');
    push({ tab: 'all', q: '', warehouseId: '', page: 1 });
  }, [push]);

  const statusParam = tabToStatusParam(filters.tab);
  const params = useMemo<InventoryListParams>(
    () => ({
      page: filters.page,
      pageSize: PRODUCTS_PAGE_SIZE,
      ...(filters.q.trim() ? { q: filters.q.trim() } : {}),
      ...(filters.warehouseId.trim() ? { warehouseId: filters.warehouseId.trim() } : {}),
      ...(statusParam !== 'all' ? { status: statusParam } : {}),
    }),
    [filters.page, filters.q, filters.warehouseId, statusParam],
  );

  const hasActiveFilters =
    filters.tab !== 'all' || filters.q.trim() !== '' || filters.warehouseId.trim() !== '';

  return {
    filters,
    params,
    searchText,
    setSearch,
    setFilters,
    clearSearch,
    hasActiveFilters,
  };
}
