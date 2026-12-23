import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../infrastructure/db.js';
import { adjustInventoryHandler } from './inventory.handlers.js';

function request(userId: string, body: Record<string, unknown>): Request {
  return {
    userId,
    params: {},
    query: {},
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

describe('inventory adjustment concurrency', () => {
  const suffix = randomUUID();
  let userId: string;
  let businessId: string;
  let warehouseId: string;
  let variantId: string;

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        email: `inventory-concurrency-${suffix}@example.test`,
        firstName: 'Inventory',
        lastName: 'Test',
        passwordHash: 'not-used-by-this-test',
      },
    });
    userId = user.id;
    const business = await prisma.business.create({
      data: {
        name: `Inventory concurrency ${suffix}`,
        slug: `inventory-concurrency-${suffix}`,
        ownerId: user.id,
        type: 'SUPPLIER',
        memberships: { create: { userId: user.id, role: 'OWNER' } },
        warehouses: { create: { name: 'MAIN', code: 'MAIN', isDefault: true } },
      },
      include: { warehouses: true },
    });
    businessId = business.id;
    warehouseId = business.warehouses[0]!.id;
    const product = await prisma.product.create({
      data: {
        businessId,
        name: 'Concurrency test product',
        variants: {
          create: { businessId, sku: `TEST-${suffix}`, basePriceKobo: 100n },
        },
      },
      include: { variants: true },
    });
    variantId = product.variants[0]!.id;
  });

  afterAll(async () => {
    if (businessId) {
      await prisma.inventoryLedger.deleteMany({
        where: { stock: { warehouse: { businessId } } },
      });
      await prisma.inventoryStock.deleteMany({ where: { warehouse: { businessId } } });
      await prisma.productVariant.deleteMany({ where: { businessId } });
      await prisma.pricingRule.deleteMany({ where: { product: { businessId } } });
      await prisma.product.deleteMany({ where: { businessId } });
      await prisma.warehouse.deleteMany({ where: { businessId } });
      await prisma.auditLog.deleteMany({ where: { businessId } });
      await prisma.business.delete({ where: { id: businessId } });
    }
    if (userId) await prisma.user.delete({ where: { id: userId } });
  });

  it('applies 20 parallel +1 adjustments and records 20 ledger rows', async () => {
    const requestResults = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const { res, result } = response();
        await adjustInventoryHandler(
          request(userId, {
            businessId,
            warehouseId,
            variantId,
            delta: 1,
            reason: 'CONCURRENCY_TEST',
          }),
          res,
        );
        return result;
      }),
    );
    expect(requestResults.map((item) => item.statusCode)).toEqual(Array(20).fill(200));

    const stock = await prisma.inventoryStock.findUniqueOrThrow({
      where: { warehouseId_variantId: { warehouseId, variantId } },
    });
    const ledgerRows = await prisma.inventoryLedger.count({ where: { stockId: stock.id } });
    expect(stock.quantityOnHand).toBe(20);
    expect(ledgerRows).toBe(20);
  });

  it('applies a negative adjustment to existing stock and records its ledger row', async () => {
    const { res, result } = response();
    await adjustInventoryHandler(
      request(userId, {
        businessId,
        warehouseId,
        variantId,
        delta: -2,
        reason: 'NEGATIVE_ADJUSTMENT_TEST',
      }),
      res,
    );

    expect(result.statusCode).toBe(200);
    const stock = await prisma.inventoryStock.findUniqueOrThrow({
      where: { warehouseId_variantId: { warehouseId, variantId } },
    });
    const ledgerRows = await prisma.inventoryLedger.count({ where: { stockId: stock.id } });
    expect(stock.quantityOnHand).toBe(18);
    expect(ledgerRows).toBe(21);
  });
});
