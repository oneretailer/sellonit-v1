/** @vitest-environment jsdom */

import type { AnchorHTMLAttributes, ImgHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DashboardShell, getSetupProgress } from './DashboardShell';
import { DASHBOARD_NAV_GROUPS, dashboardNavItemForPath } from './navigation';
import { EMPTY_SUPPLIER_DASHBOARD } from '@/lib/dashboard/supplierDashboard';
import { polyfillDialog } from '@/components/workspace/testUtils';
import type { AuthUser } from '@/lib/auth/types';

const mocks = vi.hoisted(() => ({
  pathname: '/dashboard/overview',
  signOut: vi.fn(() => Promise.resolve()),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock('@/lib/auth/AuthSessionProvider', () => ({
  useSession: () => ({
    user: { id: 'user-1', email: 'ada@example.com', firstName: 'Ada', lastName: 'Lovelace' },
    signOut: mocks.signOut,
  }),
}));
vi.mock('@/lib/business/BusinessProvider', () => ({
  useBusiness: () => ({
    businesses: [{ id: 'biz-1', name: 'Okechukwu Fashion', type: 'ENTERPRISE', role: 'OWNER' }],
    activeBusiness: { id: 'biz-1', name: 'Okechukwu Fashion', type: 'ENTERPRISE', role: 'OWNER' },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    switchBusiness: vi.fn(),
    switcherOpen: false,
    setSwitcherOpen: vi.fn(),
    can: () => true,
  }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('next/image', () => ({
  default: ({
    priority: _priority,
    ...props
  }: ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => (
    // eslint-disable-next-line @next/next/no-img-element -- Next Image is mocked for DOM tests.
    <img {...props} />
  ),
}));

afterEach(() => cleanup());
beforeEach(() => {
  polyfillDialog();
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  mocks.pathname = '/dashboard/overview';
  document.body.style.overflow = '';
});

const user: AuthUser = {
  id: 'user-1',
  email: 'ada@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
  phone: null,
  status: 'ACTIVE',
  onboardingIntent: null,
  emailVerifiedAt: null,
  phoneVerifiedAt: null,
  createdAt: '2026-10-26T00:00:00.000Z',
  updatedAt: '2026-10-26T00:00:00.000Z',
};

function renderShell() {
  return render(
    <DashboardShell user={user} data={EMPTY_SUPPLIER_DASHBOARD} activePath="/dashboard/overview">
      <h1>Dashboard content</h1>
    </DashboardShell>,
  );
}

describe('supplier workspace shell', () => {
  it('renders Overview as the active page and uses the typed placeholder destinations', () => {
    renderShell();
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(dashboardNavItemForPath('/dashboard/inventory')?.label).toBe('Inventory');
    expect(DASHBOARD_NAV_GROUPS.map((group) => group.label)).toEqual([
      'Catalogue and inventory',
      'Orders and fulfilments',
      'Business management',
    ]);
    expect(screen.getAllByText('Ada Lovelace').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
  });

  it('collapses and expands navigation groups with real expanded state', async () => {
    const userEventSession = userEvent.setup();
    renderShell();
    const group = screen.getByRole('button', { name: 'Catalogue and inventory' });
    expect(group.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('link', { name: 'Products' })).toBeTruthy();
    await userEventSession.click(group);
    expect(group.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('link', { name: 'Products' })).toBeNull();
    await userEventSession.click(group);
    expect(screen.getByRole('link', { name: 'Products' })).toBeTruthy();
  });

  it('opens an accessible mobile drawer, traps focus, locks scrolling and restores focus on Escape', async () => {
    const userEventSession = userEvent.setup();
    renderShell();
    const openButton = screen.getByRole('button', { name: 'Open navigation' });
    await userEventSession.click(openButton);
    const dialog = screen.getByRole('dialog', { name: 'Supplier workspace navigation' });
    expect(openButton.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.style.overflow).toBe('hidden');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    const focusable = dialog.querySelectorAll<HTMLElement>('a[href], button:not([disabled])');
    const first = focusable.item(0);
    const last = focusable.item(focusable.length - 1);
    if (!first || !last) throw new Error('Expected focusable drawer navigation');
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.style.overflow).toBe('');
    await waitFor(() => expect(document.activeElement).toBe(openButton));
    expect(openButton.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes the mobile drawer when the backdrop is clicked', async () => {
    const userEventSession = userEvent.setup();
    renderShell();
    await userEventSession.click(screen.getByRole('button', { name: 'Open navigation' }));
    const dialog = screen.getByRole('dialog');
    // jsdom has no layout: every rect is 0, so a click at (500, 500) on the
    // dialog element itself is outside its box → treated as a backdrop click.
    fireEvent.click(dialog, { clientX: 500, clientY: 500 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('derives setup progress from the six-step checklist and the business draft', () => {
    // No backend steps and no business draft yet → 0 of 6.
    expect(getSetupProgress(EMPTY_SUPPLIER_DASHBOARD, null)).toEqual({
      completed: 0,
      total: 6,
      percent: 0,
    });
    // A completed Create Business draft marks "Business information" done → 1 of 6.
    const draft = {
      name: 'Okechukwu Fashion',
      phone: '08031234567',
      email: 'hello@example.com',
      description: 'Fashion retailer',
      completedAt: '2026-10-26T00:00:00.000Z',
    };
    expect(getSetupProgress(EMPTY_SUPPLIER_DASHBOARD, draft)).toEqual({
      completed: 1,
      total: 6,
      percent: 17,
    });
    // Backend ids are de-duplicated, unknown ids ignored, and merged with the draft.
    const progress = getSetupProgress(
      {
        ...EMPTY_SUPPLIER_DASHBOARD,
        setup: { completedStepIds: ['supplier-profile', 'supplier-profile', 'not-a-step'] },
      },
      draft,
    );
    expect(progress).toEqual({ completed: 2, total: 6, percent: 33 });
  });

  it('shows the setup card with percent, step count and a Continue setup link', () => {
    renderShell();
    expect(screen.getAllByText('Complete your business setup').length).toBeGreaterThan(0);
    expect(screen.getAllByText('0 of 6 steps completed').length).toBeGreaterThan(0);
    const links = screen.getAllByRole('link', { name: 'Continue setup' });
    expect(links.length).toBeGreaterThan(0);
    links.forEach((link) => expect(link.getAttribute('href')).toBe('/dashboard/supplier-setup'));
  });

  it('renders the business switcher pill and profile menu with logout', async () => {
    const userEventSession = userEvent.setup();
    renderShell();
    expect(
      screen.getByRole('button', { name: 'Switch business, current: Okechukwu Fashion' }),
    ).toBeTruthy();
    await userEventSession.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(screen.getByRole('menuitem', { name: 'Log out' })).toBeTruthy();
  });

  it('keeps mobile drawer navigation sized to content, avoids h-dvh clipping in in-app browsers, and syncs visualViewport height', async () => {
    const originalVisualViewport = window.visualViewport;
    const listeners = new Map<string, Set<EventListener>>();
    const mockVisualViewport = {
      height: 612,
      addEventListener: (type: string, cb: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)?.add(cb);
      },
      removeEventListener: (type: string, cb: EventListener) => {
        listeners.get(type)?.delete(cb);
      },
    } as unknown as VisualViewport;
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: mockVisualViewport,
    });

    try {
      const userEventSession = userEvent.setup();
      renderShell();
      await userEventSession.click(screen.getByRole('button', { name: 'Open navigation' }));

      const dialog = screen.getByRole<HTMLDialogElement>('dialog', {
        name: 'Supplier workspace navigation',
      });
      const nav = within(dialog).getByRole('navigation', { name: 'Supplier workspace navigation' });

      // Drawer must override UA dialog max-height, avoid unreliable h-dvh, and sync visualViewport height.
      expect(dialog.className).not.toContain('h-dvh');
      expect(dialog.className).toContain('h-full');
      expect(dialog.className).toContain('max-h-none');
      expect(dialog.className).toContain('overflow-y-auto');
      expect(dialog.style.height).toBe('612px');

      // Navigation must not carry min-h-0 / flex-1 so it never shrinks below its content height.
      expect(nav.className).not.toContain('min-h-0');
      expect(nav.className).not.toContain('flex-1');

      // All three groups start expanded so Orders, Fulfilment, Analytics, and Business profile are present.
      expect(within(dialog).getByRole('link', { name: 'Orders' })).toBeTruthy();
      expect(within(dialog).getByRole('link', { name: 'Fulfilment' })).toBeTruthy();
      expect(within(dialog).getByRole('link', { name: 'Analytics' })).toBeTruthy();
      const businessProfileLink = within(dialog).getByRole('link', { name: 'Business profile' });
      expect(businessProfileLink).toBeTruthy();

      // Footer sits after Business profile in flow with mt-5 instead of mt-auto.
      const footerName = within(dialog).getByText('Ada Lovelace');
      const footerEmail = within(dialog).getByText('ada@example.com');
      const footer = footerName.parentElement;
      expect(footer).not.toBeNull();
      expect(footer?.className).toContain('mt-5');
      expect(footer?.className).not.toContain('mt-auto');
      expect(
        Boolean(
          businessProfileLink.compareDocumentPosition(footerName) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      ).toBe(true);
      expect(footerEmail).toBeTruthy();

      // Closing clears inline height override.
      await userEventSession.click(
        within(dialog).getByRole('button', { name: 'Close navigation' }),
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(dialog.style.height).toBe('');
    } finally {
      Object.defineProperty(window, 'visualViewport', {
        configurable: true,
        value: originalVisualViewport,
      });
    }
  });
});
