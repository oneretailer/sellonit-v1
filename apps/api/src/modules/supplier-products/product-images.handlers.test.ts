import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../infrastructure/db.js';
import { requireOwnedBusiness } from '../tenancy/tenant.repository.js';
import { productImageStorage } from './product-image-storage.js';
import { deleteProductImageHandler, uploadProductImageHandler } from './product-images.handlers.js';

vi.mock('../../infrastructure/db.js', () => ({
  prisma: {
    productImage: {
      create: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}));

vi.mock('../tenancy/tenant.repository.js', () => ({
  requireOwnedBusiness: vi.fn(),
}));

vi.mock('./product-image-storage.js', () => ({
  productImageStorage: {
    publicUrl: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

function request({
  file,
  imageId,
}: {
  file?: Express.Multer.File;
  imageId?: string;
} = {}): Request {
  return {
    userId: 'user-id',
    params: imageId ? { imageId } : {},
    body: { businessId: 'business-id' },
    file,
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

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const putImage = vi.spyOn(productImageStorage, 'put');
const publicUrl = vi.spyOn(productImageStorage, 'publicUrl');
const deleteObject = vi.spyOn(productImageStorage, 'delete');
const createImage = vi.spyOn(prisma.productImage, 'create');
const findImage = vi.spyOn(prisma.productImage, 'findFirst');
const updateImage = vi.spyOn(prisma.productImage, 'updateMany');

describe('supplier product image handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireOwnedBusiness).mockResolvedValue({
      business: { type: 'SUPPLIER', status: 'ACTIVE' },
    } as never);
    publicUrl.mockReturnValue('https://images.example.test/product-images/photo.png');
    createImage.mockResolvedValue({
      id: 'image-id',
      url: 'https://images.example.test/product-images/photo.png',
    } as never);
    findImage.mockResolvedValue({
      id: 'image-id',
      productId: null,
      objectKey: 'product-images/business-id/image-id.png',
      deletedAt: null,
    } as never);
    updateImage.mockResolvedValue({ count: 1 });
  });

  it('validates, stores, and records an uploaded PNG', async () => {
    const file = {
      buffer: png,
      mimetype: 'image/png',
      size: png.length,
    } as Express.Multer.File;
    const { res, result } = response();
    await uploadProductImageHandler(request({ file }), res);

    expect(result.statusCode).toBe(201);
    expect(result.body).toEqual({
      data: {
        id: 'image-id',
        url: 'https://images.example.test/product-images/photo.png',
      },
    });
    expect(putImage).toHaveBeenCalledWith(
      expect.stringMatching(/^product-images\/business-id\/[0-9a-f-]+\.png$/),
      png,
      'image/png',
    );
    expect(createImage).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          businessId: 'business-id',
          contentType: 'image/png',
          sizeBytes: png.length,
        }),
        select: { id: true, url: true },
      }),
    );
  });

  it('rejects a spoofed image MIME type before storing', async () => {
    const file = {
      buffer: Buffer.from('not an image'),
      mimetype: 'image/png',
      size: 12,
    } as Express.Multer.File;
    const { res, result } = response();
    await uploadProductImageHandler(request({ file }), res);

    expect(result.statusCode).toBe(422);
    expect(putImage).not.toHaveBeenCalled();
    expect(createImage).not.toHaveBeenCalled();
  });

  it('soft-deletes and removes an unassigned image object', async () => {
    const { res, result } = response();
    await deleteProductImageHandler(request({ imageId: 'image-id' }), res);

    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual({ data: null });
    expect(updateImage).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'image-id', businessId: 'business-id', productId: null, deletedAt: null },
        data: { deletedAt: expect.any(Date) },
      }),
    );
    expect(deleteObject).toHaveBeenCalledWith('product-images/business-id/image-id.png');
  });

  it('refuses to delete an image still attached to a product', async () => {
    findImage.mockResolvedValue({
      id: 'image-id',
      productId: 'product-id',
      objectKey: 'product-images/business-id/image-id.png',
      deletedAt: null,
    } as never);
    const { res, result } = response();
    await deleteProductImageHandler(request({ imageId: 'image-id' }), res);

    expect(result.statusCode).toBe(409);
    expect(updateImage).not.toHaveBeenCalled();
    expect(deleteObject).not.toHaveBeenCalled();
  });
});
