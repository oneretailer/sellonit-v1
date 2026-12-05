import type { Prisma } from '../../generated/prisma/client.js';
import { AuthError } from '../auth/auth.js';

export async function lockWarehouseBusiness(
  transaction: Prisma.TransactionClient,
  businessId: string,
): Promise<void> {
  const rows = await transaction.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Business" WHERE "id" = ${businessId} FOR UPDATE
  `;
  if (rows.length === 0) throw new AuthError('NOT_FOUND', 'Supplier business was not found', 404);
}

export async function getWarehouseLimit(
  transaction: Prisma.TransactionClient,
  businessId: string,
): Promise<number> {
  const subscription = await transaction.businessSubscription.findUnique({
    where: { businessId },
    include: { plan: { select: { maxWarehouses: true } } },
  });
  return subscription?.plan.maxWarehouses ?? 1;
}

export async function assertWarehouseCapacity(
  transaction: Prisma.TransactionClient,
  businessId: string,
): Promise<void> {
  const [activeCount, limit] = await Promise.all([
    transaction.warehouse.count({ where: { businessId, status: 'ACTIVE' } }),
    getWarehouseLimit(transaction, businessId),
  ]);
  if (activeCount >= limit) {
    throw new AuthError(
      'LIMIT_REACHED',
      `The current plan allows ${limit} active warehouse(s)`,
      409,
    );
  }
}

export async function enforceWarehouseLimit(
  transaction: Prisma.TransactionClient,
  businessId: string,
  limit: number,
): Promise<void> {
  const active = await transaction.warehouse.findMany({
    where: { businessId, status: 'ACTIVE' },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  const excess = active.slice(limit).map((warehouse) => warehouse.id);
  if (excess.length > 0) {
    await transaction.warehouse.updateMany({
      where: { id: { in: excess }, businessId, status: 'ACTIVE', isDefault: false },
      data: { status: 'SUSPENDED', statusReason: 'PLAN_LIMIT' },
    });
  }

  const slots = limit - Math.min(active.length, limit);
  if (slots <= 0) return;
  const eligible = await transaction.warehouse.findMany({
    where: { businessId, status: 'SUSPENDED', statusReason: 'PLAN_LIMIT' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: slots,
    select: { id: true },
  });
  if (eligible.length > 0) {
    await transaction.warehouse.updateMany({
      where: { id: { in: eligible.map((warehouse) => warehouse.id) }, statusReason: 'PLAN_LIMIT' },
      data: { status: 'ACTIVE', statusReason: null },
    });
  }
}
