import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../infrastructure/db.js';
import { enforceWarehouseLimit, lockWarehouseBusiness } from './warehouse-policy.js';
import {
  activateWarehouseHandler,
  createWarehouseHandler,
  suspendWarehouseHandler,
} from './warehouses.handlers.js';
import { adjustInventoryHandler, listInventoryHandler } from '../inventory/inventory.handlers.js';
import { supplierApprovalService } from '../suppliers/supplier-approval.service.js';

type HandlerResult = { statusCode?: number; body?: { data?: unknown } };

function request(
  userId: string,
  businessId: string,
  body: Record<string, unknown> = {},
  warehouseId?: string,
): Request {
  return {
    userId,
    params: warehouseId ? { warehouseId } : {},
    query: {},
    body,
    header: (name: string) => (name.toLowerCase() === 'x-business-id' ? businessId : undefined),
  } as unknown as Request;
}

function response() {
  const result: HandlerResult = {};
  const res = {
    status(statusCode: number) {
      result.statusCode = statusCode;
      return this;
    },
    json(body: HandlerResult['body']) {
      result.body = body;
      return this;
    },
  } as unknown as Response;
  return { res, result };
}

describe('warehouse and inventory lifecycle', () => {
  const suffix = randomUUID();
  let userId: string;
  let businessId: string;
  let planId: string;
  let defaultWarehouseId: string;
  let warehouseId: string;
  let variantId: string;

  beforeAll(async () => {
    const user = await prisma.user.create({
      data: {
        email: `warehouse-lifecycle-${suffix}@example.test`,
        firstName: 'Warehouse',
        lastName: 'Test',
        passwordHash: 'not-used-by-this-test',
      },
    });
    userId = user.id;
    const plan = await prisma.plan.create({
      data: { key: `WAREHOUSE_TEST_${suffix}`, name: 'Warehouse lifecycle test', maxWarehouses: 2 },
    });
    planId = plan.id;
    const business = await prisma.business.create({
      data: {
        name: `Warehouse lifecycle ${suffix}`,
        slug: `warehouse-lifecycle-${suffix}`,
        ownerId: user.id,
        type: 'SUPPLIER',
        memberships: { create: { userId: user.id, role: 'OWNER' } },
        supplierProfile: { create: { status: 'APPROVED' } },
        activeSubscription: { create: { planId: plan.id } },
        warehouses: { create: { name: 'MAIN', code: 'MAIN', isDefault: true } },
      },
      include: { warehouses: true },
    });
    businessId = business.id;
    defaultWarehouseId = business.warehouses[0]!.id;

    await prisma.supplierStatusTransition.createMany({
      data: [
        { fromStatus: 'APPROVED', toStatus: 'SUSPENDED' },
        { fromStatus: 'SUSPENDED', toStatus: 'APPROVED' },
      ],
      skipDuplicates: true,
    });
    const product = await prisma.product.create({
      data: {
        businessId,
        name: 'Lifecycle test product',
        variants: {
          create: {
            businessId,
            sku: `TEST-${suffix}`,
            basePriceKobo: 100n,
          },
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
    if (planId) await prisma.plan.delete({ where: { id: planId } });
  });

  it('enforces plan limits and suspends inventory with warehouse or supplier status', async () => {
    const { res: createRes, result: created } = response();
    await createWarehouseHandler(
      request(userId, businessId, {
        name: 'Overflow',
        code: 'overflow-1',
        address: '12 Test Road',
        state: 'Lagos',
      }),
      createRes,
    );
    expect(created.statusCode).toBe(201);
    const createdWarehouse = created.body?.data as { id: string; code: string; isDefault: boolean };
    warehouseId = createdWarehouse.id;
    expect(createdWarehouse).toMatchObject({ code: 'OVERFLOW-1', isDefault: false });

    await prisma.plan.update({ where: { id: planId }, data: { maxWarehouses: 1 } });
    await prisma.$transaction(async (transaction) => {
      await lockWarehouseBusiness(transaction, businessId);
      await enforceWarehouseLimit(transaction, businessId, 1);
    });
    const limitedWarehouse = await prisma.warehouse.findUniqueOrThrow({
      where: { id: warehouseId },
    });
    expect(limitedWarehouse).toMatchObject({ status: 'SUSPENDED', statusReason: 'PLAN_LIMIT' });

    const { res: activateLimitedRes, result: activateLimited } = response();
    await activateWarehouseHandler(
      request(userId, businessId, {}, warehouseId),
      activateLimitedRes,
    );
    expect(activateLimited.statusCode).toBe(409);

    await prisma.plan.update({ where: { id: planId }, data: { maxWarehouses: 2 } });
    await prisma.$transaction(async (transaction) => {
      await lockWarehouseBusiness(transaction, businessId);
      await enforceWarehouseLimit(transaction, businessId, 2);
    });
    expect(await prisma.warehouse.findUniqueOrThrow({ where: { id: warehouseId } })).toMatchObject({
      status: 'ACTIVE',
      statusReason: null,
    });

    const { res: defaultSuspendRes, result: defaultSuspend } = response();
    await suspendWarehouseHandler(
      request(userId, businessId, {}, defaultWarehouseId),
      defaultSuspendRes,
    );
    expect(defaultSuspend.statusCode).toBe(409);

    const { res: adjustRes, result: adjusted } = response();
    await adjustInventoryHandler(
      request(userId, businessId, {
        warehouseId,
        variantId,
        delta: 5,
        reason: 'WAREHOUSE_LIFECYCLE_TEST',
      }),
      adjustRes,
    );
    expect(adjusted.statusCode).toBe(200);

    const { res: suspendRes, result: suspended } = response();
    await suspendWarehouseHandler(request(userId, businessId, {}, warehouseId), suspendRes);
    expect(suspended.statusCode).toBe(200);

    const { res: listRes, result: listed } = response();
    await listInventoryHandler(request(userId, businessId), listRes);
    expect(listed.statusCode).toBe(200);
    const rows = listed.body?.data as Array<{
      status: string;
      availableQuantity: number;
      warehouse: { id: string; status: string };
    }>;
    expect(rows.find((row) => row.warehouse.id === warehouseId)).toMatchObject({
      status: 'ACTIVE',
      availableQuantity: 0,
      warehouse: { status: 'SUSPENDED' },
    });

    await supplierApprovalService.suspend(businessId, userId, 'Lifecycle test');
    expect(
      await prisma.inventoryStock.findUniqueOrThrow({
        where: { warehouseId_variantId: { warehouseId, variantId } },
      }),
    ).toMatchObject({ status: 'SUSPENDED' });

    await supplierApprovalService.reinstate(businessId, userId);
    expect(
      await prisma.inventoryStock.findUniqueOrThrow({
        where: { warehouseId_variantId: { warehouseId, variantId } },
      }),
    ).toMatchObject({ status: 'ACTIVE' });
    const { res: finalListRes, result: finalList } = response();
    await listInventoryHandler(request(userId, businessId), finalListRes);
    const finalRows = finalList.body?.data as Array<{
      availableQuantity: number;
      warehouse: { id: string; status: string };
    }>;
    expect(finalRows.find((row) => row.warehouse.id === warehouseId)?.availableQuantity).toBe(0);

    const { res: activateRes, result: activated } = response();
    await activateWarehouseHandler(request(userId, businessId, {}, warehouseId), activateRes);
    expect(activated.statusCode).toBe(200);
    const { res: availableRes, result: available } = response();
    await listInventoryHandler(request(userId, businessId), availableRes);
    const availableRows = available.body?.data as Array<{
      availableQuantity: number;
      warehouse: { id: string };
    }>;
    expect(availableRows.find((row) => row.warehouse.id === warehouseId)?.availableQuantity).toBe(
      5,
    );
  });
});
