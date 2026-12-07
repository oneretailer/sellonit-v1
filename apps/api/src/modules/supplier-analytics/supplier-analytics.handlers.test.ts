import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../infrastructure/db.js';
import { requireOwnedBusiness } from '../tenancy/tenant.repository.js';
import { getSupplierAnalyticsHandler } from './supplier-analytics.handlers.js';

vi.mock('../../infrastructure/db.js', () => ({
  prisma: {
    business: { findUnique: vi.fn() },
    supplierSalesOrder: {
      aggregate: vi.fn(),
      findMany: vi.fn(),
      groupBy: vi.fn(),
    },
    $queryRaw: vi.fn(),
  },
}));

vi.mock('../tenancy/tenant.repository.js', () => ({
  requireOwnedBusiness: vi.fn(),
}));

const findBusiness = vi.spyOn(prisma.business, 'findUnique');
const groupOrdersByStatus = vi.spyOn(prisma.supplierSalesOrder, 'groupBy');
const aggregateSales = vi.spyOn(prisma.supplierSalesOrder, 'aggregate');
const queryRaw = vi.spyOn(prisma, '$queryRaw');
const findRecentOrders = vi.spyOn(prisma.supplierSalesOrder, 'findMany');

function request(from = '2026-12-01', to = '2026-12-07'): Request {
  return {
    userId: 'owner-id',
    params: {},
    query: { from, to },
    header: (name: string) => (name.toLowerCase() === 'x-business-id' ? 'supplier-id' : undefined),
  } as unknown as Request;
}

function response() {
  const result: { statusCode?: number; body?: unknown } = {};
  const res = {
    status(statusCode: number) {
      result.statusCode = statusCode;
      return this;
    },
    json(body: unknown) {
      result.body = body;
      return this;
    },
  } as unknown as Response;
  return { res, result };
}

describe('getSupplierAnalyticsHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireOwnedBusiness).mockResolvedValue({
      business: { type: 'SUPPLIER', status: 'ACTIVE' },
    } as never);
    findBusiness.mockResolvedValue({
      activeSubscription: {
        status: 'ACTIVE',
        startsAt: new Date('2020-01-01T00:00:00.000Z'),
        endsAt: null,
        plan: { key: 'ENTERPRISE' },
      },
    } as never);
    groupOrdersByStatus.mockResolvedValue([
      { status: 'PAID', _count: { _all: 1 } },
      { status: 'CANCELLED', _count: { _all: 1 } },
    ] as never);
    aggregateSales.mockResolvedValue({
      _sum: { totalKobo: 250000n },
      _count: { _all: 1 },
    } as never);
    queryRaw
      .mockResolvedValueOnce([{ day: '2026-12-03', orderCount: 1n, salesKobo: 250000n }] as never)
      .mockResolvedValueOnce([
        {
          productId: 'product-id',
          productName: 'Coffee',
          sku: 'COFFEE-01',
          unitsSold: 2n,
          salesKobo: 250000n,
        },
      ] as never);
    findRecentOrders.mockResolvedValue([
      {
        id: 'order-id',
        orderNumber: 'ORD-1',
        retailerName: 'Retailer Ltd',
        retailerLocation: 'Lagos',
        status: 'PAID',
        orderedAt: new Date('2026-12-03T00:00:00.000Z'),
        totalKobo: 250000n,
        _count: { items: 1 },
      },
    ] as never);
  });

  it.each(['ENTERPRISE', 'ENTERPRISE_PLUS'])('serves analytics on the %s plan', async (plan) => {
    findBusiness.mockResolvedValue({
      activeSubscription: {
        status: 'ACTIVE',
        startsAt: new Date('2020-01-01T00:00:00.000Z'),
        endsAt: null,
        plan: { key: plan },
      },
    } as never);
    const { res, result } = response();

    await getSupplierAnalyticsHandler(request(), res);

    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({
      data: {
        period: { from: '2026-12-01', to: '2026-12-07' },
        summary: {
          totalSalesKobo: 250000,
          orderCount: 2,
          retailerOrderCount: 2,
          paidOrderCount: 1,
          awaitingFulfilment: 1,
        },
        orderStatus: { paid: 1, cancelled: 1 },
        salesTrend: [{ date: '2026-12-03', orderCount: 1, salesKobo: 250000 }],
        topProducts: [{ productId: 'product-id', unitsSold: 2, salesKobo: 250000 }],
        recentOrders: [{ id: 'order-id', totalKobo: 250000 }],
      },
    });
  });

  it('rejects subscriptions outside the two eligible plans', async () => {
    findBusiness.mockResolvedValue({
      activeSubscription: {
        status: 'ACTIVE',
        startsAt: new Date('2020-01-01T00:00:00.000Z'),
        endsAt: null,
        plan: { key: 'BASIC' },
      },
    } as never);
    const { res, result } = response();

    await getSupplierAnalyticsHandler(request(), res);

    expect(result.statusCode).toBe(403);
    expect(result.body).toMatchObject({
      error: { code: 'PLAN_REQUIRED' },
    });
    expect(aggregateSales).not.toHaveBeenCalled();
  });

  it('rejects an expired Enterprise subscription', async () => {
    findBusiness.mockResolvedValue({
      activeSubscription: {
        status: 'ACTIVE',
        startsAt: new Date('2020-01-01T00:00:00.000Z'),
        endsAt: new Date('2000-01-01T00:00:00.000Z'),
        plan: { key: 'ENTERPRISE' },
      },
    } as never);
    const { res, result } = response();

    await getSupplierAnalyticsHandler(request(), res);

    expect(result.statusCode).toBe(403);
    expect(result.body).toMatchObject({ error: { code: 'PLAN_REQUIRED' } });
    expect(aggregateSales).not.toHaveBeenCalled();
  });

  it('rejects invalid or reversed date ranges before querying analytics', async () => {
    const invalid = response();
    await getSupplierAnalyticsHandler(request('2026-02-30', '2026-03-01'), invalid.res);
    expect(invalid.result.statusCode).toBe(400);

    const reversed = response();
    await getSupplierAnalyticsHandler(request('2026-12-08', '2026-12-07'), reversed.res);
    expect(reversed.result.statusCode).toBe(400);

    const tooWide = response();
    await getSupplierAnalyticsHandler(request('2025-01-01', '2026-12-31'), tooWide.res);
    expect(tooWide.result.statusCode).toBe(400);
    expect(aggregateSales).not.toHaveBeenCalled();
  });
});
