import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../infrastructure/db.js';
import { requireOwnedBusiness } from '../tenancy/tenant.repository.js';
import { createProductHandler } from './product.handlers.js';
import { productResponse } from './product.response.js';

vi.mock('../../infrastructure/db.js', () => ({
  prisma: {
    product: {
      create: vi.fn(),
    },
  },
}));

vi.mock('../tenancy/tenant.repository.js', () => ({
  requireBusinessMembership: vi.fn(),
  requireOwnedBusiness: vi.fn(),
}));

const createdVariant = {
  sku: 'SLN-12345678-1234-4234-8234-123456789012',
  supplierSku: 'SUP-COFFEE-01',
  basePriceKobo: 250000n,
};

const createdProduct = {
  id: 'product-id',
  businessId: 'business-id',
  name: 'Coffee',
  description: '',
  category: '',
  status: 'DRAFT',
  publishedAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  variants: [createdVariant],
  pricingRule: { maxMarkupKobo: null },
};
const createProduct = vi.spyOn(prisma.product, 'create');

function request(body: Record<string, unknown>): Request {
  return {
    userId: 'user-id',
    params: {},
    body,
    header: () => undefined,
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

describe('createProductHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireOwnedBusiness).mockResolvedValue({
      business: { type: 'SUPPLIER' },
    } as never);
    createProduct.mockResolvedValue(createdProduct as never);
  });

  it('generates the variant SKU and accepts an optional supplier code', async () => {
    const { res, result } = response();
    await createProductHandler(
      request({
        businessId: 'business-id',
        name: 'Coffee',
        defaultVariant: { supplierSku: 'SUP-COFFEE-01', basePriceKobo: 250000 },
      }),
      res,
    );

    expect(result.statusCode).toBe(201);
    expect(result.body).toMatchObject({
      data: {
        defaultVariant: {
          sku: createdVariant.sku,
          supplierSku: 'SUP-COFFEE-01',
        },
      },
    });
    const createCalls = createProduct.mock.calls;
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0]?.[0].data).toMatchObject({
      variants: {
        create: {
          sku: expect.stringMatching(
            /^SLN-[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/,
          ),
          supplierSku: 'SUP-COFFEE-01',
        },
      },
    });
  });

  describe('productResponse', () => {
    it('serializes a configured BigInt pricing rule as an integer JSON value', () => {
      const response = productResponse({
        ...createdProduct,
        pricingRule: { maxMarkupKobo: 12500n },
      });

      expect(JSON.parse(JSON.stringify(response))).toMatchObject({
        defaultVariant: { basePriceKobo: 250000 },
        pricingRule: { maxMarkupKobo: 12500 },
      });
    });
  });

  it('creates a variant when no supplier code is provided', async () => {
    createProduct.mockResolvedValue({
      ...createdProduct,
      variants: [{ ...createdVariant, supplierSku: null }],
    } as never);
    const { res, result } = response();
    await createProductHandler(
      request({
        businessId: 'business-id',
        name: 'Coffee',
        defaultVariant: { basePriceKobo: 250000 },
      }),
      res,
    );

    expect(result.statusCode).toBe(201);
    expect(createProduct.mock.calls[0]?.[0].data).toMatchObject({
      variants: { create: { supplierSku: null } },
    });
  });

  it('rejects a client-supplied system SKU', async () => {
    const { res, result } = response();
    await createProductHandler(
      request({
        businessId: 'business-id',
        name: 'Coffee',
        defaultVariant: { sku: 'CLIENT-SKU', basePriceKobo: 250000 },
      }),
      res,
    );

    expect(result.statusCode).toBe(422);
    expect(createProduct.mock.calls).toHaveLength(0);
  });
});
