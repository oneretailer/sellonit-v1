import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { revokeSession } from './auth.service.js';

const updateSessions = vi.hoisted(() => vi.fn());

vi.mock('../../infrastructure/db.js', () => ({
  prisma: {
    session: {
      updateMany: updateSessions,
    },
  },
}));

describe('revokeSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateSessions.mockResolvedValue({ count: 1 });
  });

  it('revokes the matching session by storing only its token hash', async () => {
    await revokeSession('plain-access-token');

    expect(updateSessions).toHaveBeenCalledWith({
      where: {
        tokenHash: createHash('sha256').update('plain-access-token').digest('hex'),
        revokedAt: null,
      },
      data: { revokedAt: expect.any(Date) },
    });
  });
});
