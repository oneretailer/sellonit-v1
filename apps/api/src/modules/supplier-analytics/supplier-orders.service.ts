import { prisma } from '../../infrastructure/db.js';
import { AuthError } from '../auth/auth.js';

const MAX_SAFE_KOBO = BigInt(Number.MAX_SAFE_INTEGER);

export type SupplierSalesOrderInput = {
  businessId: string;
  sourceOrderId: string;
  orderNumber: string;
  retailerBusinessId?: string | null;
  retailerName: string;
  retailerLocation?: string | null;
  orderedAt?: Date;
  items: {
    productId?: string | null;
    variantId?: string | null;
    productName: string;
    sku: string;
    quantity: number;
    unitPriceKobo: number;
  }[];
};

function requiredText(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) throw new AuthError('VALIDATION_ERROR', `${field} is required`, 422);
  return normalized;
}

function checkedKobo(value: number, field: string): bigint {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AuthError('VALIDATION_ERROR', `${field} must be a non-negative safe integer`, 422);
  }
  return BigInt(value);
}

/** Trusted checkout/settlement code only; sales are never client-submitted. */
export async function recordSupplierSalesOrder(input: SupplierSalesOrderInput) {
  if (input.items.length === 0) {
    throw new AuthError('VALIDATION_ERROR', 'At least one order item is required', 422);
  }

  const items = input.items.map((item) => {
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw new AuthError('VALIDATION_ERROR', 'Item quantity must be a positive safe integer', 422);
    }
    const unitPriceKobo = checkedKobo(item.unitPriceKobo, 'unitPriceKobo');
    const totalKobo = unitPriceKobo * BigInt(item.quantity);
    if (totalKobo > MAX_SAFE_KOBO) {
      throw new AuthError('VALIDATION_ERROR', 'Order item total exceeds the supported range', 422);
    }
    return {
      productId: item.productId ?? null,
      variantId: item.variantId ?? null,
      productName: requiredText(item.productName, 'productName'),
      sku: requiredText(item.sku, 'sku'),
      quantity: item.quantity,
      unitPriceKobo,
      totalKobo,
    };
  });
  const totalKobo = items.reduce((total, item) => total + item.totalKobo, 0n);
  if (totalKobo > MAX_SAFE_KOBO) {
    throw new AuthError('VALIDATION_ERROR', 'Order total exceeds the supported range', 422);
  }
  if (input.orderedAt && Number.isNaN(input.orderedAt.getTime())) {
    throw new AuthError('VALIDATION_ERROR', 'orderedAt must be a valid date', 422);
  }
  const sourceOrderId = requiredText(input.sourceOrderId, 'sourceOrderId');

  return prisma.$transaction(async (transaction) => {
    const supplier = await transaction.business.findFirst({
      where: { id: input.businessId, type: 'SUPPLIER' },
      select: { id: true },
    });
    if (!supplier) throw new AuthError('NOT_A_SUPPLIER', 'This business is not a supplier', 404);

    if (input.retailerBusinessId) {
      const retailer = await transaction.business.findFirst({
        where: { id: input.retailerBusinessId, type: 'RETAILER' },
        select: { id: true },
      });
      if (!retailer) throw new AuthError('NOT_FOUND', 'Retailer business was not found', 404);
    }

    return transaction.supplierSalesOrder.upsert({
      where: { businessId_sourceOrderId: { businessId: supplier.id, sourceOrderId } },
      create: {
        businessId: supplier.id,
        sourceOrderId,
        orderNumber: requiredText(input.orderNumber, 'orderNumber'),
        retailerBusinessId: input.retailerBusinessId ?? null,
        retailerName: requiredText(input.retailerName, 'retailerName'),
        retailerLocation: input.retailerLocation?.trim() || null,
        orderedAt: input.orderedAt,
        totalKobo,
        items: { create: items },
      },
      update: {},
    });
  });
}

export async function transitionSupplierSalesOrder(
  businessId: string,
  orderId: string,
  next: 'PAID' | 'COMPLETED' | 'CANCELLED',
): Promise<void> {
  // Call only after payment, settlement, or cancellation eligibility has passed upstream checks.
  const current = await prisma.supplierSalesOrder.findFirst({
    where: { id: orderId, businessId },
    select: { id: true, status: true },
  });
  if (!current) throw new AuthError('NOT_FOUND', 'Order was not found', 404);

  const allowed =
    (current.status === 'NEW' && (next === 'PAID' || next === 'CANCELLED')) ||
    (current.status === 'PAID' && (next === 'COMPLETED' || next === 'CANCELLED'));
  if (!allowed) {
    throw new AuthError('INVALID_STATE_TRANSITION', 'Order status transition is not allowed', 409);
  }

  const result = await prisma.supplierSalesOrder.updateMany({
    where: { id: current.id, businessId, status: current.status },
    data: { status: next, ...(next === 'PAID' ? { paidAt: new Date() } : {}) },
  });
  if (result.count !== 1) {
    throw new AuthError('INVALID_STATE_TRANSITION', 'Order status changed concurrently', 409);
  }
}
