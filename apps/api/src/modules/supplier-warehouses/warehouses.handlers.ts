import type { Request, Response } from 'express';
import { prisma } from '../../infrastructure/db.js';
import { AuthError } from '../auth/auth.js';
import { requireBusinessMembership, requireOwnedBusiness } from '../tenancy/tenant.repository.js';
import { assertWarehouseCapacity, lockWarehouseBusiness } from './warehouse-policy.js';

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
  if (write && membership.business.status !== 'ACTIVE') {
    throw new AuthError('BUSINESS_SUSPENDED', 'A suspended supplier cannot modify warehouses', 409);
  }
  return businessId;
}

function warehouseIdFromRequest(req: Request): string {
  const warehouseId = req.params.warehouseId;
  if (typeof warehouseId !== 'string' || warehouseId.length === 0) {
    throw new AuthError('NOT_FOUND', 'Warehouse was not found', 404);
  }
  return warehouseId;
}

function optionalText(value: unknown, field: string, maxLength: number): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > maxLength) {
    throw new AuthError(
      'VALIDATION_ERROR',
      `${field} must be a non-empty string up to ${maxLength} characters or null`,
      422,
    );
  }
  return value.trim();
}

function warehouseCode(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/.test(value.trim())) {
    throw new AuthError(
      'VALIDATION_ERROR',
      'code must be 1-32 letters, numbers, underscores, or hyphens',
      422,
    );
  }
  return value.trim().toUpperCase();
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof AuthError) {
    res.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
    return;
  }
  if ((error as { code?: unknown })?.code === 'P2002') {
    res.status(409).json({
      error: { code: 'DUPLICATE_WAREHOUSE_CODE', message: 'Warehouse code already exists' },
    });
    return;
  }
  console.error('[supplier-warehouses]', error);
  res
    .status(500)
    .json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' } });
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
    const body = bodyOf(req);
    const name = body.name;
    if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 100) {
      throw new AuthError(
        'VALIDATION_ERROR',
        'name must be a non-empty string up to 100 characters',
        422,
      );
    }
    const address = optionalText(body.address, 'address', 500);
    const state = optionalText(body.state, 'state', 100);
    const warehouse = await prisma.$transaction(async (transaction) => {
      await lockWarehouseBusiness(transaction, businessId);
      await assertWarehouseCapacity(transaction, businessId);
      const existingCount = await transaction.warehouse.count({ where: { businessId } });
      const isDefault = existingCount === 0;
      const code = body.code === undefined && isDefault ? 'MAIN' : warehouseCode(body.code);
      if (isDefault && code !== 'MAIN') {
        throw new AuthError('VALIDATION_ERROR', 'The default warehouse code must be MAIN', 422);
      }
      return transaction.warehouse.create({
        data: {
          businessId,
          name: name.trim(),
          code,
          ...(address !== undefined ? { address } : {}),
          ...(state !== undefined ? { state } : {}),
          isDefault,
        },
      });
    });
    res.status(201).json({ data: warehouse });
  } catch (error) {
    sendError(res, error);
  }
}

export async function updateWarehouseHandler(req: Request, res: Response): Promise<void> {
  try {
    const businessId = await assertSupplierAccess(req, true);
    const warehouseId = warehouseIdFromRequest(req);
    const body = bodyOf(req);
    const data: { name?: string; code?: string; address?: string | null; state?: string | null } =
      {};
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
    if (body.code !== undefined) data.code = warehouseCode(body.code);
    const address = optionalText(body.address, 'address', 500);
    const state = optionalText(body.state, 'state', 100);
    if (address !== undefined) data.address = address;
    if (state !== undefined) data.state = state;
    if (Object.keys(data).length === 0) {
      throw new AuthError('VALIDATION_ERROR', 'At least one warehouse field must be updated', 422);
    }
    const warehouse = await prisma.$transaction(async (transaction) => {
      await lockWarehouseBusiness(transaction, businessId);
      if (data.code !== undefined) {
        const current = await transaction.warehouse.findFirst({
          where: { id: warehouseId, businessId },
          select: { isDefault: true },
        });
        if (!current) throw new AuthError('NOT_FOUND', 'Warehouse was not found', 404);
        if (current.isDefault && data.code !== 'MAIN') {
          throw new AuthError(
            'VALIDATION_ERROR',
            'The default warehouse code must remain MAIN',
            422,
          );
        }
      }
      const result = await transaction.warehouse.updateMany({
        where: { id: warehouseId, businessId },
        data,
      });
      if (result.count === 0) throw new AuthError('NOT_FOUND', 'Warehouse was not found', 404);
      return transaction.warehouse.findFirst({ where: { id: warehouseId, businessId } });
    });
    res.status(200).json({ data: warehouse });
  } catch (error) {
    sendError(res, error);
  }
}

export async function suspendWarehouseHandler(req: Request, res: Response): Promise<void> {
  try {
    const businessId = await assertSupplierAccess(req, true);
    const warehouseId = warehouseIdFromRequest(req);
    const warehouse = await prisma.$transaction(async (transaction) => {
      await lockWarehouseBusiness(transaction, businessId);
      const current = await transaction.warehouse.findFirst({
        where: { id: warehouseId, businessId },
      });
      if (!current) throw new AuthError('NOT_FOUND', 'Warehouse was not found', 404);
      if (current.isDefault) {
        throw new AuthError(
          'DEFAULT_WAREHOUSE_REQUIRED',
          'The MAIN warehouse cannot be suspended',
          409,
        );
      }
      return transaction.warehouse.update({
        where: { id: warehouseId },
        data: { status: 'SUSPENDED', statusReason: 'MANUAL' },
      });
    });
    res.status(200).json({ data: warehouse });
  } catch (error) {
    sendError(res, error);
  }
}

export async function activateWarehouseHandler(req: Request, res: Response): Promise<void> {
  try {
    const businessId = await assertSupplierAccess(req, true);
    const warehouseId = warehouseIdFromRequest(req);
    const warehouse = await prisma.$transaction(async (transaction) => {
      await lockWarehouseBusiness(transaction, businessId);
      const current = await transaction.warehouse.findFirst({
        where: { id: warehouseId, businessId },
      });
      if (!current) throw new AuthError('NOT_FOUND', 'Warehouse was not found', 404);
      if (current.status === 'ACTIVE') return current;
      await assertWarehouseCapacity(transaction, businessId);
      return transaction.warehouse.update({
        where: { id: warehouseId },
        data: { status: 'ACTIVE', statusReason: null },
      });
    });
    res.status(200).json({ data: warehouse });
  } catch (error) {
    sendError(res, error);
  }
}
