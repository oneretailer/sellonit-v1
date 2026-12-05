import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../infrastructure/db.js';
import { createBusinessHandler } from './businesses.handlers.js';

vi.mock('../../infrastructure/db.js', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    business: { create: vi.fn() },
    role: { findUnique: vi.fn() },
    userRoleAssignment: { upsert: vi.fn() },
  },
}));

const userFindUnique = vi.spyOn(prisma.user, 'findUnique');
const businessCreate = vi.spyOn(prisma.business, 'create');
const roleFindUnique = vi.spyOn(prisma.role, 'findUnique');
const userRoleUpsert = vi.spyOn(prisma.userRoleAssignment, 'upsert');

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

describe('createBusinessHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    userFindUnique.mockResolvedValue({ onboardingIntent: 'SUPPLIER' } as never);
    businessCreate.mockResolvedValue({ id: 'business-id' } as never);
    roleFindUnique.mockResolvedValue({ id: 'owner-role-id' } as never);
    userRoleUpsert.mockResolvedValue({} as never);
  });

  it('creates a default MAIN warehouse with a new business', async () => {
    const request = {
      userId: 'owner-id',
      body: { name: 'Supplier Co', type: 'SUPPLIER' },
    } as unknown as Request;
    const { res, result } = response();

    await createBusinessHandler(request, res);

    expect(result.statusCode).toBe(201);
    expect(businessCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          warehouses: { create: { name: 'MAIN', code: 'MAIN', isDefault: true } },
        }),
      }),
    );
  });
});
