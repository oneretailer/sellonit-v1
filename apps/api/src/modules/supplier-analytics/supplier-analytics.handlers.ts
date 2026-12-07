import type { Request, Response } from 'express';
import { prisma } from '../../infrastructure/db.js';
import { AuthError } from '../auth/auth.js';
import { requireOwnedBusiness } from '../tenancy/tenant.repository.js';

const ANALYTICS_PLANS = new Set(['ENTERPRISE', 'ENTERPRISE_PLUS']);
const MAX_RANGE_DAYS = 366;
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const SALES_STATUSES = ['PAID', 'COMPLETED'] as const;

function businessIdFromRequest(req: Request): string {
  const value = req.params.businessId ?? req.query.businessId ?? req.header('x-business-id');
  if (typeof value !== 'string' || value.length === 0) {
    throw new AuthError('BUSINESS_REQUIRED', 'A supplier business is required', 400);
  }
  return value;
}

function parseDate(value: unknown, field: string): Date {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AuthError('VALIDATION_ERROR', `${field} must use YYYY-MM-DD`, 400);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new AuthError('VALIDATION_ERROR', `${field} must be a valid calendar date`, 400);
  }
  return date;
}

function safeNumber(value: bigint | number): number {
  const number = typeof value === 'bigint' ? value : BigInt(value);
  if (number > MAX_SAFE_INTEGER_BIGINT || number < -MAX_SAFE_INTEGER_BIGINT) {
    throw new Error('Supplier analytics aggregate exceeds the supported integer range');
  }
  return Number(number);
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof AuthError) {
    res.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
    return;
  }
  console.error('[supplier-analytics]', error);
  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'Supplier analytics could not be loaded' },
  });
}

export async function getSupplierAnalyticsHandler(req: Request, res: Response): Promise<void> {
  try {
    if (!req.userId) throw new AuthError('UNAUTHORIZED', 'Authentication required', 401);
    const businessId = businessIdFromRequest(req);
    const membership = await requireOwnedBusiness(req.userId, businessId);
    if (membership.business.type !== 'SUPPLIER') {
      throw new AuthError('NOT_A_SUPPLIER', 'This business is not a supplier business', 403);
    }
    if (membership.business.status !== 'ACTIVE') {
      throw new AuthError('BUSINESS_SUSPENDED', 'This supplier business is suspended', 403);
    }

    const business = await prisma.business.findUnique({
      where: { id: businessId },
      select: {
        activeSubscription: {
          select: {
            status: true,
            startsAt: true,
            endsAt: true,
            plan: { select: { key: true } },
          },
        },
      },
    });
    const now = new Date();
    const subscription = business?.activeSubscription;
    if (
      !subscription ||
      subscription.status !== 'ACTIVE' ||
      subscription.startsAt > now ||
      (subscription.endsAt !== null && subscription.endsAt <= now) ||
      !ANALYTICS_PLANS.has(subscription.plan.key)
    ) {
      throw new AuthError(
        'PLAN_REQUIRED',
        'Sales analytics requires an active Enterprise or Enterprise Plus subscription',
        403,
      );
    }

    const from = parseDate(req.query.from, 'from');
    const to = parseDate(req.query.to, 'to');
    if (from > to) {
      throw new AuthError('VALIDATION_ERROR', 'from must be on or before to', 400);
    }
    const days = Math.floor((to.getTime() - from.getTime()) / 86_400_000) + 1;
    if (days > MAX_RANGE_DAYS) {
      throw new AuthError(
        'VALIDATION_ERROR',
        `Date range cannot exceed ${MAX_RANGE_DAYS} days`,
        400,
      );
    }
    const toExclusive = new Date(to.getTime() + 86_400_000);
    const orderWhere = { businessId, orderedAt: { gte: from, lt: toExclusive } };
    const paidWhere = {
      businessId,
      status: { in: [...SALES_STATUSES] },
      paidAt: { gte: from, lt: toExclusive },
    };
    const [ordersByStatus, sales, trend, topProducts, recentOrders] = await Promise.all([
      prisma.supplierSalesOrder.groupBy({
        by: ['status'],
        where: orderWhere,
        _count: { _all: true },
      }),
      prisma.supplierSalesOrder.aggregate({
        where: paidWhere,
        _sum: { totalKobo: true },
        _count: { _all: true },
      }),
      prisma.$queryRaw<{ day: string; orderCount: bigint; salesKobo: bigint }[]>`
        SELECT TO_CHAR(DATE_TRUNC('day', "paidAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
               COUNT(*)::bigint AS "orderCount",
               COALESCE(SUM("totalKobo"), 0)::bigint AS "salesKobo"
        FROM "SupplierSalesOrder"
        WHERE "businessId" = ${businessId}
          AND "status" IN ('PAID', 'COMPLETED')
          AND "paidAt" >= ${from}
          AND "paidAt" < ${toExclusive}
        GROUP BY 1
        ORDER BY 1
      `,
      prisma.$queryRaw<
        {
          productId: string | null;
          productName: string;
          sku: string;
          unitsSold: bigint;
          salesKobo: bigint;
        }[]
      >`
        SELECT item."productId", item."productName", item."sku",
               SUM(item."quantity")::bigint AS "unitsSold",
               COALESCE(SUM(item."totalKobo"), 0)::bigint AS "salesKobo"
        FROM "SupplierSalesOrderItem" AS item
        INNER JOIN "SupplierSalesOrder" AS salesOrder ON salesOrder."id" = item."orderId"
        WHERE salesOrder."businessId" = ${businessId}
          AND salesOrder."status" IN ('PAID', 'COMPLETED')
          AND salesOrder."paidAt" >= ${from}
          AND salesOrder."paidAt" < ${toExclusive}
        GROUP BY item."productId", item."productName", item."sku"
        ORDER BY SUM(item."totalKobo") DESC, SUM(item."quantity") DESC
        LIMIT 10
      `,
      prisma.supplierSalesOrder.findMany({
        where: orderWhere,
        orderBy: { orderedAt: 'desc' },
        take: 10,
        select: {
          id: true,
          orderNumber: true,
          retailerName: true,
          retailerLocation: true,
          status: true,
          orderedAt: true,
          totalKobo: true,
          _count: { select: { items: true } },
        },
      }),
    ]);

    const statusCounts = Object.fromEntries(
      ordersByStatus.map((row) => [row.status.toLowerCase(), row._count._all]),
    );
    const paidOrderCount = sales._count._all;
    const totalSales = safeNumber(sales._sum.totalKobo ?? 0n);
    res.status(200).json({
      data: {
        period: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) },
        summary: {
          totalSalesKobo: totalSales,
          orderCount: ordersByStatus.reduce((total, row) => total + row._count._all, 0),
          retailerOrderCount: ordersByStatus.reduce((total, row) => total + row._count._all, 0),
          paidOrderCount,
          awaitingFulfilment: statusCounts.paid ?? 0,
          averageOrderValueKobo: paidOrderCount === 0 ? 0 : Math.round(totalSales / paidOrderCount),
        },
        salesTrend: trend.map((row) => ({
          date: row.day,
          orderCount: safeNumber(row.orderCount),
          salesKobo: safeNumber(row.salesKobo),
        })),
        orderStatus: {
          new: statusCounts.new ?? 0,
          paid: statusCounts.paid ?? 0,
          completed: statusCounts.completed ?? 0,
          cancelled: statusCounts.cancelled ?? 0,
        },
        topProducts: topProducts.map((row) => ({
          productId: row.productId,
          productName: row.productName,
          sku: row.sku,
          unitsSold: safeNumber(row.unitsSold),
          salesKobo: safeNumber(row.salesKobo),
        })),
        recentOrders: recentOrders.map((order) => ({
          id: order.id,
          orderNumber: order.orderNumber,
          retailerName: order.retailerName,
          retailerLocation: order.retailerLocation,
          status: order.status,
          orderedAt: order.orderedAt.toISOString(),
          itemCount: order._count.items,
          totalKobo: safeNumber(order.totalKobo),
        })),
      },
    });
  } catch (error) {
    sendError(res, error);
  }
}
