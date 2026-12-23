import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../infrastructure/db.js';
import { requireOwnedBusiness } from '../tenancy/tenant.repository.js';
import {
  archiveProductHandler,
  createProductHandler,
  restoreProductHandler,
  updatePricingRuleHandler,
} from './product.handlers.js';
import { productResponse } from './product.response.js';

vi.mock('../../infrastructure/db.js', () => ({
  prisma: (() => {
    const transaction = {
      product: {
        create: vi.fn(),
        updateMany: vi.fn(),
        findFirst: vi.fn(),
        findUniqueOrThrow: vi.fn(),
      },
      productImage: {
        findMany: vi.fn(),
        updateMany: vi.fn(),
      },
      auditLog: { create: vi.fn() },
    };
    return {
      ...transaction,
      $transaction: vi.fn((callback: (tx: unknown) => unknown) => callback(transaction)),
    };
  })(),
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
const updateProduct = vi.spyOn(prisma.product, 'updateMany');
const findProduct = vi.spyOn(prisma.product, 'findFirst');
const createAuditLog = vi.spyOn(prisma.auditLog, 'create');
const findProductImages = vi.spyOn(prisma.productImage, 'findMany');
const updateProductImages = vi.spyOn(prisma.productImage, 'updateMany');
const findCreatedProduct = vi.spyOn(prisma.product, 'findUniqueOrThrow');

function request(body: Record<string, unknown>): Request {
  return {
    userId: 'user-id',
    params: { id: 'product-id' },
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

describe('supplier product handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireOwnedBusiness).mockResolvedValue({
      business: { type: 'SUPPLIER' },
    } as never);
    createProduct.mockResolvedValue(createdProduct as never);
    updateProduct.mockResolvedValue({ count: 1 });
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

  it('associates only this business’s uploaded images when creating a product', async () => {
    findProductImages.mockResolvedValue([{ id: 'image-id' }] as never);
    updateProductImages.mockResolvedValue({ count: 1 });
    findCreatedProduct.mockResolvedValue({
      ...createdProduct,
      images: [{ id: 'image-id', url: 'https://images.example.test/photo.png' }],
    } as never);
    const { res, result } = response();
    await createProductHandler(
      request({
        businessId: 'business-id',
        name: 'Coffee',
        defaultVariant: { basePriceKobo: 250000 },
        imageIds: ['image-id'],
      }),
      res,
    );

    expect(result.statusCode).toBe(201);
    expect(result.body).toMatchObject({
      data: {
        images: [{ id: 'image-id', url: 'https://images.example.test/photo.png' }],
      },
    });
    expect(findProductImages).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: ['image-id'] },
          businessId: 'business-id',
          deletedAt: null,
        }),
      }),
    );
    expect(updateProductImages).toHaveBeenCalledTimes(2);
  });

  it('rejects duplicate image IDs before creating a product', async () => {
    const { res, result } = response();
    await createProductHandler(
      request({
        businessId: 'business-id',
        name: 'Coffee',
        defaultVariant: { basePriceKobo: 250000 },
        imageIds: ['image-id', 'image-id'],
      }),
      res,
    );

    expect(result.statusCode).toBe(422);
    expect(createProduct).not.toHaveBeenCalled();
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

  it('archives a product and writes an audit event without deleting its record', async () => {
    findProduct.mockResolvedValueOnce({ status: 'PUBLISHED' } as never).mockResolvedValueOnce({
      ...createdProduct,
      status: 'ARCHIVED',
      archivedFromStatus: 'PUBLISHED',
    } as never);
    const { res, result } = response();
    await archiveProductHandler(request({ businessId: 'business-id' }), res);

    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({ data: { id: 'product-id', status: 'ARCHIVED' } });
    expect(updateProduct).toHaveBeenCalledWith({
      where: { id: 'product-id', businessId: 'business-id', status: 'PUBLISHED' },
      data: { status: 'ARCHIVED', archivedFromStatus: 'PUBLISHED' },
    });
    expect(createAuditLog).toHaveBeenCalledWith({
      data: {
        businessId: 'business-id',
        actorUserId: 'user-id',
        entityType: 'PRODUCT',
        entityId: 'product-id',
        action: 'ARCHIVED',
      },
    });
  });

  it('keeps archive requests idempotent and does not duplicate audit events', async () => {
    findProduct
      .mockResolvedValueOnce({ status: 'ARCHIVED' } as never)
      .mockResolvedValueOnce({ ...createdProduct, status: 'ARCHIVED' } as never);
    const { res, result } = response();
    await archiveProductHandler(request({ businessId: 'business-id' }), res);

    expect(result.statusCode).toBe(200);
    expect(createAuditLog).not.toHaveBeenCalled();
  });

  it('rejects attempts to archive a product outside the supplier business', async () => {
    findProduct.mockResolvedValue(null);
    const { res, result } = response();
    await archiveProductHandler(request({ businessId: 'business-id' }), res);

    expect(result.statusCode).toBe(404);
    expect(createAuditLog).not.toHaveBeenCalled();
  });

  it('keeps archived products immutable through the pricing endpoint', async () => {
    findProduct.mockResolvedValue({
      ...createdProduct,
      status: 'ARCHIVED',
    } as never);
    const { res, result } = response();
    await updatePricingRuleHandler(request({ businessId: 'business-id', maxMarkupKobo: 100 }), res);

    expect(result.statusCode).toBe(409);
  });

  it('restores a product to its previous status and records an audit event', async () => {
    findProduct
      .mockResolvedValueOnce({
        status: 'ARCHIVED',
        archivedFromStatus: 'PUBLISHED',
      } as never)
      .mockResolvedValueOnce({
        ...createdProduct,
        status: 'PUBLISHED',
        archivedFromStatus: null,
      } as never);
    const { res, result } = response();
    await restoreProductHandler(request({ businessId: 'business-id' }), res);

    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({ data: { id: 'product-id', status: 'PUBLISHED' } });
    expect(updateProduct).toHaveBeenCalledWith({
      where: {
        id: 'product-id',
        businessId: 'business-id',
        status: 'ARCHIVED',
        archivedFromStatus: 'PUBLISHED',
      },
      data: { status: 'PUBLISHED', archivedFromStatus: null },
    });
    expect(createAuditLog).toHaveBeenCalledWith({
      data: {
        businessId: 'business-id',
        actorUserId: 'user-id',
        entityType: 'PRODUCT',
        entityId: 'product-id',
        action: 'RESTORED',
      },
    });
  });

  it('keeps restore requests idempotent without adding another audit event', async () => {
    findProduct
      .mockResolvedValueOnce({ status: 'PUBLISHED', archivedFromStatus: null } as never)
      .mockResolvedValueOnce({
        ...createdProduct,
        status: 'PUBLISHED',
        archivedFromStatus: null,
      } as never);
    const { res, result } = response();
    await restoreProductHandler(request({ businessId: 'business-id' }), res);

    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({ data: { id: 'product-id', status: 'PUBLISHED' } });
    expect(createAuditLog).not.toHaveBeenCalled();
  });
});
