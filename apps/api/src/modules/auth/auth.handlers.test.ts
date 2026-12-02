import type { Request, Response } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const serviceMocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  updatePhone: vi.fn(),
  sendPhoneVerification: vi.fn(),
  verifyEmailAndCreateSession: vi.fn(),
  verifyToken: vi.fn(),
  setBusinessIntent: vi.fn(),
  requestPasswordReset: vi.fn(),
  verifyPasswordResetCode: vi.fn(),
  resetPassword: vi.fn(),
  revokeSession: vi.fn(),
}));

vi.mock('./auth.service.js', () => ({
  accessTokenCookieName: 'sellonit_access_token',
  ...serviceMocks,
}));

import { logoutHandler } from './auth.handlers.js';

function request(sessionToken?: string): Request {
  return {
    sessionToken,
    header: () => undefined,
  } as unknown as Request;
}

function response() {
  const result: { statusCode?: number; body?: unknown; clearedCookie?: unknown[] } = {};
  const res = {
    clearCookie(...args: unknown[]) {
      result.clearedCookie = args;
      return this;
    },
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

describe('logoutHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serviceMocks.revokeSession.mockResolvedValue(undefined);
  });

  it('revokes the authenticated session and clears its cookie', async () => {
    const { res, result } = response();
    await logoutHandler(request('current-session-token'), res);

    expect(serviceMocks.revokeSession).toHaveBeenCalledWith('current-session-token');
    expect(result.clearedCookie).toEqual([
      'sellonit_access_token',
      {
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        path: '/',
      },
    ]);
    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual({ data: { loggedOut: true } });
  });
});
