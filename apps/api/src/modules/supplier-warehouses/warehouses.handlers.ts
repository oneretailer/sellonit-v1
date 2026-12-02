import type { Request, Response } from 'express';
import { prisma } from '../../infrastructure/db.js';
import { AuthError } from '../auth/auth.js';
import { requireBusinessMembership, requireOwnedBusiness } from '../tenancy/tenant.repository.js';

const MAX_WAREHOUSES_PER_BUSINESS = 1;

function bodyOf(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
}

function businessIdFromRequest(req: Request): string {
  const value =
    req.params.businessId ??
    bodyOf(req).businessId ??
    req.query.businessId ??
    req.header('x-business-id');
  if (typeof value !== 'string' || value.length === 0) {
    throw new AuthError('BUSINESS_REQUIRED', 'A supplier business is required', 400);
  }
  return value;
}

async function assertSupplierAccess(req: Request, write: boolean): Promise<string> {
  if (!req.userId) throw new AuthError('UNAUTHORIZED', 'Authentication required', 401);
  const businessId = businessIdFromRequest(req);
  const membership = write
    ? await requireOwnedBusiness(req.userId, businessId)
    : await requireBusinessMembership(req.userId, businessId);
  if (membership.business.type !== 'SUPPLIER') {
    throw new AuthError('NOT_A_SUPPLIER', 'This business is not a supplier business', 403);
  }
  return businessId;
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof AuthError) {
    res.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
    return;
  }
  if ((error as { code?: unknown })?.code === 'P2002') {
    res.status(409).json({
      error: { code: 'LIMIT_REACHED', message: 'A business can have only one warehouse' },
    });
    return;
  }
  console.error('[supplier-warehouses]', error);
  res
    .status(500)
    .json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' } });
}

async function assertWithinLimit(businessId: string, adding: number): Promise<void> {
  const count = await prisma.warehouse.count({ where: { businessId } });
  if (count + adding > MAX_WAREHOUSES_PER_BUSINESS) {
    throw new AuthError('LIMIT_REACHED', 'A business can have only one warehouse', 409);
  }
}

export async function listWarehousesHandler(req: Request, res: Response): Promise<void> {
  try {
    const businessId = await assertSupplierAccess(req, false);
    const warehouses = await prisma.warehouse.findMany({
      where: { businessId },
      orderBy: { createdAt: 'asc' },
    });
    res.status(200).json({ data: warehouses });
  } catch (error) {
    sendError(res, error);
  }
}

export async function createWarehouseHandler(req: Request, res: Response): Promise<void> {
  try {
    const businessId = await assertSupplierAccess(req, true);
    const name = bodyOf(req).name;
    if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 100) {
      throw new AuthError(
        'VALIDATION_ERROR',
        'name must be a non-empty string up to 100 characters',
        422,
      );
    }
    await assertWithinLimit(businessId, 1);
    const warehouse = await prisma.warehouse.create({
      data: { businessId, name: name.trim(), isDefault: true },
    });
    res.status(201).json({ data: warehouse });
  } catch (error) {
    sendError(res, error);
  }
}

export async function updateWarehouseHandler(req: Request, res: Response): Promise<void> {
  try {
    const businessId = await assertSupplierAccess(req, true);
    const warehouseId = req.params.warehouseId;
    if (typeof warehouseId !== 'string' || warehouseId.length === 0) {
      throw new AuthError('NOT_FOUND', 'Warehouse was not found', 404);
    }
    const body = bodyOf(req);
    const data: { name?: string; isDefault?: boolean } = {};
    if (body.name !== undefined) {
      if (
        typeof body.name !== 'string' ||
        body.name.trim().length === 0 ||
        body.name.trim().length > 100
      ) {
        throw new AuthError(
          'VALIDATION_ERROR',
          'name must be a non-empty string up to 100 characters',
          422,
        );
      }
      data.name = body.name.trim();
    }
    if (body.isDefault !== undefined) {
      if (body.isDefault !== true) {
        throw new AuthError(
          'VALIDATION_ERROR',
          'The business warehouse must remain the default',
          422,
        );
      }
      data.isDefault = true;
    }
    if (Object.keys(data).length === 0) {
      throw new AuthError('VALIDATION_ERROR', 'At least one warehouse field must be updated', 422);
    }
    const result = await prisma.warehouse.updateMany({
      where: { id: warehouseId, businessId },
      data,
    });
    if (result.count === 0) throw new AuthError('NOT_FOUND', 'Warehouse was not found', 404);
    const warehouse = await prisma.warehouse.findFirst({ where: { id: warehouseId, businessId } });
    res.status(200).json({ data: warehouse });
  } catch (error) {
    sendError(res, error);
  }
}
