import { randomUUID } from 'node:crypto';
import multer from 'multer';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../../infrastructure/db.js';
import { AuthError } from '../auth/auth.js';
import { requireOwnedBusiness } from '../tenancy/tenant.repository.js';
import { productImageStorage } from './product-image-storage.js';

const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_SIZE_BYTES, files: 1, fields: 1, parts: 2 },
});

type ProductImageContentType = 'image/jpeg' | 'image/png';

function bodyOf(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
}

async function supplierBusinessId(req: Request): Promise<string> {
  if (!req.userId) throw new AuthError('UNAUTHORIZED', 'Authentication required', 401);
  const candidate = req.header('x-business-id') ?? bodyOf(req).businessId;
  if (typeof candidate !== 'string' || candidate.trim().length === 0) {
    throw new AuthError('BUSINESS_REQUIRED', 'A supplier business is required', 400);
  }
  const businessId = candidate.trim();
  const membership = await requireOwnedBusiness(req.userId, businessId);
  if (membership.business.type !== 'SUPPLIER') {
    throw new AuthError('NOT_A_SUPPLIER', 'This business is not a supplier business', 403);
  }
  if (membership.business.status !== 'ACTIVE') {
    throw new AuthError('BUSINESS_SUSPENDED', 'A suspended supplier cannot manage images', 409);
  }
  return businessId;
}

function imageContentType(file: Express.Multer.File): ProductImageContentType {
  const bytes = file.buffer;
  if (
    file.mimetype === 'image/jpeg' &&
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    file.mimetype === 'image/png' &&
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes.subarray(1, 4).toString('ascii') === 'PNG' &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  throw new AuthError('INVALID_IMAGE_FILE', 'Upload a valid JPG or PNG image', 422);
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof AuthError) {
    res.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
    return;
  }
  console.error('[supplier-product-images]', error);
  res
    .status(500)
    .json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' } });
}

export function receiveProductImage(req: Request, res: Response, next: NextFunction): void {
  upload.single('file')(req, res, (error) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      res.status(tooLarge ? 413 : 400).json({
        error: {
          code: tooLarge ? 'IMAGE_FILE_TOO_LARGE' : 'IMAGE_MULTIPART_INVALID',
          message: tooLarge
            ? 'Product images must be 5 MB or smaller'
            : 'Upload exactly one image file',
        },
      });
      return;
    }
    next(error);
  });
}

export async function uploadProductImageHandler(req: Request, res: Response): Promise<void> {
  try {
    const businessId = await supplierBusinessId(req);
    if (!req.file) throw new AuthError('IMAGE_FILE_REQUIRED', 'Choose an image to upload', 400);
    const contentType = imageContentType(req.file);
    const id = randomUUID();
    const extension = contentType === 'image/jpeg' ? 'jpg' : 'png';
    const objectKey = `product-images/${businessId}/${id}.${extension}`;
    const url = productImageStorage.publicUrl(objectKey);

    await productImageStorage.put(objectKey, req.file.buffer, contentType);
    let image;
    try {
      image = await prisma.productImage.create({
        data: {
          id,
          businessId,
          objectKey,
          url,
          contentType,
          sizeBytes: req.file.size,
        },
        select: { id: true, url: true },
      });
    } catch (error) {
      try {
        await productImageStorage.delete(objectKey);
      } catch (cleanupError) {
        console.error(
          '[supplier-product-images] Could not clean up an unrecorded upload',
          cleanupError,
        );
      }
      throw error;
    }

    res.status(201).json({ data: image });
  } catch (error) {
    sendError(res, error);
  }
}

export async function deleteProductImageHandler(req: Request, res: Response): Promise<void> {
  try {
    const businessId = await supplierBusinessId(req);
    const imageId = req.params.imageId;
    if (typeof imageId !== 'string' || imageId.length === 0) {
      throw new AuthError('NOT_FOUND', 'Product image was not found', 404);
    }
    const image = await prisma.productImage.findFirst({
      where: { id: imageId, businessId },
      select: { id: true, productId: true, objectKey: true, deletedAt: true },
    });
    if (!image) throw new AuthError('NOT_FOUND', 'Product image was not found', 404);
    if (image.productId) {
      throw new AuthError(
        'IMAGE_ATTACHED_TO_PRODUCT',
        'Remove the image from the product before deleting it',
        409,
      );
    }
    if (!image.deletedAt) {
      const deleted = await prisma.productImage.updateMany({
        where: { id: image.id, businessId, productId: null, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (deleted.count === 0) {
        const latest = await prisma.productImage.findFirst({
          where: { id: image.id, businessId },
          select: { productId: true },
        });
        if (!latest) throw new AuthError('NOT_FOUND', 'Product image was not found', 404);
        if (latest.productId) {
          throw new AuthError(
            'IMAGE_ATTACHED_TO_PRODUCT',
            'Remove the image from the product before deleting it',
            409,
          );
        }
      }
    }
    await productImageStorage.delete(image.objectKey);
    res.status(200).json({ data: null });
  } catch (error) {
    sendError(res, error);
  }
}
