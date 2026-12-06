/** @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIVE_BUSINESS_HEADER, setActiveBusinessId } from '@/lib/business/activeBusiness';
import { warehousesApi } from './warehousesApi';

beforeEach(() => {
  localStorage.clear();
  setActiveBusinessId('biz-supplier-1');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('warehousesApi contract (PR #20 /supplier/warehouses*)', () => {
  it('calls list, create, update, suspend, and activate with X-Business-Id and normalized codes', async () => {
    const calls: Array<{ url: string; method: string; headers: Headers; body: unknown }> = [];
    const sampleWarehouse = {
      id: 'wh-2',
      businessId: 'biz-supplier-1',
      name: 'Abuja Hub',
      code: 'ABJ-01',
      address: '22 Ademola Adetokunbo Crescent',
      state: 'FCT',
      isDefault: false,
      status: 'ACTIVE' as const,
      statusReason: null,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    };

    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({
        url: String(url),
        method,
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      if (method === 'GET') {
        return Promise.resolve(
          new Response(JSON.stringify({ data: [sampleWarehouse] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ data: sampleWarehouse }), {
          status: method === 'POST' && String(url).endsWith('/warehouses') ? 201 : 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    });

    const list = await warehousesApi.list();
    expect(calls[0]?.url).toBe('/api/v1/supplier/warehouses');
    expect(calls[0]?.headers.get(ACTIVE_BUSINESS_HEADER)).toBe('biz-supplier-1');
    expect(list).toHaveLength(1);

    await warehousesApi.create({
      name: ' Abuja Hub ',
      code: 'abj-01',
      address: '22 Ademola Adetokunbo Crescent',
      state: 'FCT',
    });
    expect(calls[1]).toMatchObject({
      url: '/api/v1/supplier/warehouses',
      method: 'POST',
      body: {
        businessId: 'biz-supplier-1',
        name: 'Abuja Hub',
        code: 'ABJ-01',
        address: '22 Ademola Adetokunbo Crescent',
        state: 'FCT',
      },
    });

    await warehousesApi.update('wh-2', { name: 'Abuja North', code: 'abj-02' });
    expect(calls[2]).toMatchObject({
      url: '/api/v1/supplier/warehouses/wh-2',
      method: 'PATCH',
      body: {
        businessId: 'biz-supplier-1',
        name: 'Abuja North',
        code: 'ABJ-02',
      },
    });

    await warehousesApi.suspend('wh-2');
    expect(calls[3]).toMatchObject({
      url: '/api/v1/supplier/warehouses/wh-2/suspend',
      method: 'POST',
      body: null,
    });
    expect(calls[3]?.headers.get(ACTIVE_BUSINESS_HEADER)).toBe('biz-supplier-1');

    await warehousesApi.activate('wh-2');
    expect(calls[4]).toMatchObject({
      url: '/api/v1/supplier/warehouses/wh-2/activate',
      method: 'POST',
      body: null,
    });
    expect(calls[4]?.headers.get(ACTIVE_BUSINESS_HEADER)).toBe('biz-supplier-1');
  });
});
