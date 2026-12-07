import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../infrastructure/db.js';
import {
  recordSupplierSalesOrder,
  transitionSupplierSalesOrder,
} from './supplier-orders.service.js';

vi.mock('../../infrastructure/db.js', () => ({
  prisma: {
    $transaction: vi.fn(),
    supplierSalesOrder: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}));

describe('supplier sales order domain service', () => {
  const transaction = {
    business: { findFirst: vi.fn() },
    supplierSalesOrder: { upsert: vi.fn() },
  };
  const findSupplier = vi.spyOn(transaction.business, 'findFirst');
  const upsertOrder = vi.spyOn(transaction.supplierSalesOrder, 'upsert');
  const transactionRunner = vi.spyOn(prisma, '$transaction');
  const findOrder = vi.spyOn(prisma.supplierSalesOrder, 'findFirst');
  const updateOrder = vi.spyOn(prisma.supplierSalesOrder, 'updateMany');

  beforeEach(() => {
    vi.clearAllMocks();
    findSupplier.mockResolvedValue({ id: 'supplier-id' });
    upsertOrder.mockResolvedValue({ id: 'order-id' });
    transactionRunner.mockImplementation((callback) => {
      if (typeof callback !== 'function')
        return Promise.reject(new Error('Expected transaction callback'));
      return callback(transaction as never);
    });
  });

  it('stores immutable item snapshots and derives the order total from line values', async () => {
    const order = await recordSupplierSalesOrder({
      businessId: 'supplier-id',
      sourceOrderId: 'checkout-order-id',
      orderNumber: 'ORD-001',
      retailerName: 'Retailer Ltd',
      items: [
        {
          productId: 'product-id',
          variantId: 'variant-id',
          productName: 'Coffee',
          sku: 'COFFEE-01',
          quantity: 3,
          unitPriceKobo: 12500,
        },
      ],
    });

    expect(order).toMatchObject({ id: 'order-id' });
    expect(upsertOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          businessId_sourceOrderId: {
            businessId: 'supplier-id',
            sourceOrderId: 'checkout-order-id',
          },
        },
        create: expect.objectContaining({
          businessId: 'supplier-id',
          totalKobo: 37500n,
          items: {
            create: [
              expect.objectContaining({
                productName: 'Coffee',
                quantity: 3,
                unitPriceKobo: 12500n,
                totalKobo: 37500n,
              }),
            ],
          },
        }),
      }),
    );
  });

  it('rejects invalid items before opening a database transaction', async () => {
    await expect(
      recordSupplierSalesOrder({
        businessId: 'supplier-id',
        sourceOrderId: 'checkout-order-id',
        orderNumber: 'ORD-001',
        retailerName: 'Retailer Ltd',
        items: [
          {
            productName: 'Coffee',
            sku: 'COFFEE-01',
            quantity: 0,
            unitPriceKobo: 12500,
          },
        ],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(transactionRunner).not.toHaveBeenCalled();
  });

  it('allows only guarded, sequential state transitions', async () => {
    findOrder.mockResolvedValue({
      id: 'order-id',
      businessId: 'supplier-id',
      sourceOrderId: 'source-order-id',
      orderNumber: 'ORD-1',
      retailerBusinessId: null,
      retailerName: 'Retailer Ltd',
      retailerLocation: null,
      status: 'NEW',
      totalKobo: 0n,
      orderedAt: new Date('2026-01-01T00:00:00.000Z'),
      paidAt: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    updateOrder.mockResolvedValue({ count: 1 });

    await transitionSupplierSalesOrder('supplier-id', 'order-id', 'PAID');

    expect(updateOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-id', businessId: 'supplier-id', status: 'NEW' },
        data: expect.objectContaining({ status: 'PAID', paidAt: expect.any(Date) }),
      }),
    );
    await expect(
      transitionSupplierSalesOrder('supplier-id', 'order-id', 'COMPLETED'),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });
});
