import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../infrastructure/db.js';
import { requireOwnedBusiness } from '../tenancy/tenant.repository.js';
import { publishProductHandler } from './publish.handlers.js';

vi.mock('../../infrastructure/db.js', () => {
  const transaction = {
    product: { findFirst: vi.fn(), update: vi.fn() },
    warehouse: { findFirst: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  return {
    prisma: {
      ...transaction,
      $transaction: vi.fn((callback: (tx: unknown) => unknown) => callback(transaction)),
    },
  };
});

vi.mock('../tenancy/tenant.repository.js', () => ({
  requireOwnedBusiness: vi.fn(),
}));

const findProduct = vi.spyOn(prisma.product, 'findFirst');
const updateProduct = vi.spyOn(prisma.product, 'update');
const findWarehouse = vi.spyOn(prisma.warehouse, 'findFirst');
const createAuditLog = vi.spyOn(prisma.auditLog, 'create');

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

describe('publish product handler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireOwnedBusiness).mockResolvedValue({
      business: { type: 'SUPPLIER' },
    } as never);
  });

  it('rejects publishing a product without an image', async () => {
    findProduct.mockResolvedValue({
      id: 'product-id',
      status: 'DRAFT',
      variants: [{ sku: 'SKU-1', basePriceKobo: 250000n }],
      pricingRule: null,
      images: [],
      business: { supplierProfile: { status: 'APPROVED' } },
    } as never);

    const { res, result } = response();
    await publishProductHandler(
      {
        userId: 'user-id',
        params: { productId: 'product-id' },
        body: { businessId: 'business-id' },
      } as unknown as Request,
      res,
    );

    expect(result.statusCode).toBe(422);
    expect(result.body).toMatchObject({
      error: {
        code: 'PRODUCT_IMAGE_REQUIRED',
        message: 'Add at least one product image before publishing',
      },
    });
    expect(findWarehouse).not.toHaveBeenCalled();
    expect(updateProduct).not.toHaveBeenCalled();
    expect(createAuditLog).not.toHaveBeenCalled();
  });
});
