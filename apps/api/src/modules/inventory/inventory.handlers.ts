import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { prisma } from '../../infrastructure/db.js';
import { AuthError } from '../auth/auth.js';
import { requireBusinessMembership, requireOwnedBusiness } from '../tenancy/tenant.repository.js';

type StockCounts = {
  id: string;
  quantityOnHand: number;
  quantityReserved: number;
};

function bodyOf(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
}

function businessIdFromRequest(req: Request): string {
  const value = bodyOf(req).businessId ?? req.query.businessId ?? req.header('x-business-id');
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
  console.error('[supplier-inventory]', error);
  res
    .status(500)
    .json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' } });
}

function stockResponse(stock: StockCounts) {
  return {
    id: stock.id,
    quantityOnHand: stock.quantityOnHand,
    quantityReserved: stock.quantityReserved,
    availableQuantity: stock.quantityOnHand - stock.quantityReserved,
  };
}

export async function adjustInventory(input: {
  businessId: string;
  warehouseId: string;
  variantId: string;
  actorUserId: string;
  delta: number;
  reason: string;
}): Promise<StockCounts> {
  return prisma.$transaction(async (transaction) => {
    const [warehouse, variant] = await Promise.all([
      transaction.warehouse.findFirst({
        where: { id: input.warehouseId, businessId: input.businessId },
        select: { id: true },
      }),
      transaction.productVariant.findFirst({
        where: { id: input.variantId, businessId: input.businessId },
        select: { id: true },
      }),
    ]);
    if (!warehouse || !variant) {
      throw new AuthError('NOT_FOUND', 'Warehouse or product variant was not found', 404);
    }

    const rows = await transaction.$queryRaw<StockCounts[]>`
      INSERT INTO "InventoryStock"
        ("id", "warehouseId", "variantId", "quantityOnHand", "quantityReserved", "createdAt", "updatedAt")
      SELECT ${randomUUID()}, ${warehouse.id}, ${variant.id}, ${input.delta}, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      WHERE ${input.delta} >= 0
      ON CONFLICT ("warehouseId", "variantId") DO UPDATE
      SET "quantityOnHand" = "InventoryStock"."quantityOnHand" + EXCLUDED."quantityOnHand",
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "InventoryStock"."quantityOnHand" + EXCLUDED."quantityOnHand" >= "InventoryStock"."quantityReserved"
      RETURNING "id", "quantityOnHand", "quantityReserved"
    `;
    const stock = rows[0];
    if (!stock) {
      throw new AuthError(
        'INSUFFICIENT_INVENTORY',
        'Adjustment would reduce stock below the reserved quantity',
        409,
      );
    }

    await transaction.inventoryLedger.create({
      data: {
        stockId: stock.id,
        actorUserId: input.actorUserId,
        delta: input.delta,
        reason: input.reason,
      },
    });
    return stock;
  });
}

export async function listInventoryHandler(req: Request, res: Response): Promise<void> {
  try {
    const businessId = await assertSupplierAccess(req, false);
    const warehouseId =
      typeof req.query.warehouseId === 'string' ? req.query.warehouseId : undefined;
    const rows = await prisma.inventoryStock.findMany({
      where: {
        warehouse: {
          businessId,
          ...(warehouseId ? { id: warehouseId } : {}),
        },
      },
      include: {
        warehouse: { select: { id: true, name: true, isDefault: true } },
        variant: {
          select: {
            id: true,
            sku: true,
            supplierSku: true,
            product: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
    res.status(200).json({
      data: rows.map((row) => ({
        ...stockResponse(row),
        warehouse: row.warehouse,
        variant: row.variant,
      })),
    });
  } catch (error) {
    sendError(res, error);
  }
}

export async function adjustInventoryHandler(req: Request, res: Response): Promise<void> {
  try {
    const businessId = await assertSupplierAccess(req, true);
    const body = bodyOf(req);
    const variantId = body.variantId;
    const warehouseId = body.warehouseId;
    const delta = body.delta;
    const reason = body.reason;
    if (typeof variantId !== 'string' || variantId.length === 0) {
      throw new AuthError('VALIDATION_ERROR', 'variantId is required', 422);
    }
    if (
      delta === undefined ||
      typeof delta !== 'number' ||
      !Number.isSafeInteger(delta) ||
      delta === 0
    ) {
      throw new AuthError('VALIDATION_ERROR', 'delta must be a non-zero safe integer', 422);
    }
    if (typeof reason !== 'string' || reason.trim().length === 0 || reason.trim().length > 500) {
      throw new AuthError(
        'VALIDATION_ERROR',
        'reason must be a non-empty string up to 500 characters',
        422,
      );
    }
    let resolvedWarehouseId: string;
    if (typeof warehouseId === 'string' && warehouseId.length > 0) {
      resolvedWarehouseId = warehouseId;
    } else {
      const warehouse = await prisma.warehouse.findFirst({
        where: { businessId, isDefault: true },
        select: { id: true },
      });
      if (!warehouse)
        throw new AuthError('WAREHOUSE_REQUIRED', 'A default warehouse is required', 422);
      resolvedWarehouseId = warehouse.id;
    }
    const stock = await adjustInventory({
      businessId,
      warehouseId: resolvedWarehouseId,
      variantId,
      actorUserId: req.userId!,
      delta,
      reason: reason.trim(),
    });
    res.status(200).json({ data: stockResponse(stock) });
  } catch (error) {
    sendError(res, error);
  }
}

export async function getInventoryLedgerHandler(req: Request, res: Response): Promise<void> {
  try {
    const businessId = await assertSupplierAccess(req, false);
    const variantId = req.params.variantId;
    if (typeof variantId !== 'string' || variantId.length === 0) {
      throw new AuthError('NOT_FOUND', 'Product variant was not found', 404);
    }
    const variant = await prisma.productVariant.findFirst({
      where: { id: variantId, businessId },
      select: {
        id: true,
        sku: true,
        supplierSku: true,
        product: { select: { id: true, name: true } },
      },
    });
    if (!variant) throw new AuthError('NOT_FOUND', 'Product variant was not found', 404);
    const warehouse = await prisma.warehouse.findFirst({
      where: { businessId },
      select: { id: true, name: true, isDefault: true },
    });
    if (!warehouse)
      throw new AuthError('WAREHOUSE_REQUIRED', 'A default warehouse is required', 422);
    const stock = await prisma.inventoryStock.findUnique({
      where: { warehouseId_variantId: { warehouseId: warehouse.id, variantId } },
      include: { ledger: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
    });
    const quantities = stock
      ? stockResponse(stock)
      : { id: null, quantityOnHand: 0, quantityReserved: 0, availableQuantity: 0 };
    res.status(200).json({
      data: {
        variant,
        warehouse,
        ...quantities,
        entries: stock?.ledger ?? [],
      },
    });
  } catch (error) {
    sendError(res, error);
  }
}
