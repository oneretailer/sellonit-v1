/**
 * Business list adapter for the header switcher and active-business context.
 *
 * Uses `GET /api/v1/businesses` (`apps/api/src/modules/businesses/businesses.handlers.ts`),
 * which returns membership-scoped businesses with `memberships[]` included.
 * Backend enum values are preserved verbatim rather than collapsed in the
 * normaliser so non-supplier (`RETAILER`, `ENTREPRENEUR`, etc.) or non-active
 * (`SUSPENDED`, `PENDING`, `DRAFT`, etc.) businesses never slip through
 * active-supplier-only workspace gates.
 *
 * TODO(BE-004): once `GET /businesses` includes `activeSubscription.plan`, the
 * `plan` field below populates automatically without client changes.
 */
import type { components } from '@sellonit/shared';
import { apiFetch } from '@/lib/api-client';

type Schemas = components['schemas'];

export type BusinessMembershipRole = Schemas['UserRole'] | (string & {});
export type BusinessType = Schemas['BusinessType'] | (string & {});
export type BusinessPlanKey = Schemas['PlanKey'] | (string & {});
export type BusinessStatus = Schemas['Business']['status'] | (string & {});

export type SwitcherBusiness = {
  id: string;
  name: string;
  slug?: string;
  email?: string | null;
  phone?: string | null;
  type: BusinessType;
  status: BusinessStatus;
  role: BusinessMembershipRole;
  plan: BusinessPlanKey | null;
};

type ApiMembership = Pick<Schemas['BusinessMembership'], 'userId'> & { role: string };
type ApiActiveSubscription = {
  status?: string;
  plan?: { key?: string; name?: string } | null;
} | null;
type ApiBusiness = Partial<Omit<Schemas['Business'], 'type' | 'status' | 'memberships'>> & {
  id: string;
  name: string;
  type: string;
  status?: string;
  role?: string;
  plan?: string | { key?: string } | null;
  activeSubscription?: ApiActiveSubscription;
  memberships?: ApiMembership[];
};

function preserveEnumValue(value: string | undefined): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed.toUpperCase() : 'UNKNOWN';
}

function normalizePlan(business: ApiBusiness): BusinessPlanKey | null {
  const candidate =
    business.activeSubscription?.plan?.key ??
    (typeof business.plan === 'string' ? business.plan : business.plan?.key);
  const trimmed = candidate?.trim();
  return trimmed ? trimmed.toUpperCase() : null;
}

function humanizeCode(code: string): string {
  const normalized = code.trim();
  if (!normalized || normalized === 'UNKNOWN') return 'Unknown';
  return normalized
    .toLowerCase()
    .split(/[_-\s]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(' ');
}

export async function listBusinesses(
  userId: string | null,
  signal?: AbortSignal,
): Promise<SwitcherBusiness[]> {
  const response = await apiFetch<{ data: ApiBusiness[] }>('/businesses', {
    method: 'GET',
    signal,
  });
  const rows = Array.isArray(response.data) ? response.data : [];
  return rows.map((business) => {
    const membership = userId
      ? business.memberships?.find((member) => member.userId === userId)
      : business.memberships?.[0];
    return {
      id: business.id,
      name: business.name,
      ...(business.slug ? { slug: business.slug } : {}),
      ...(business.email !== undefined ? { email: business.email } : {}),
      ...(business.phone !== undefined ? { phone: business.phone } : {}),
      type: preserveEnumValue(business.type),
      status: preserveEnumValue(business.status),
      role: preserveEnumValue(membership?.role ?? business.role),
      plan: normalizePlan(business),
    };
  });
}

/** Display labels for raw backend enum values in the business switcher UI. */
export function businessTypeLabel(type: string): string {
  switch (type.toUpperCase()) {
    case 'SUPPLIER':
      return 'Supplier';
    case 'RETAILER':
      return 'Retailer';
    case 'ENTERPRISE':
      return 'Enterprise';
    case 'ENTREPRENEUR':
      return 'Entrepreneur';
    default:
      return humanizeCode(type);
  }
}

export function businessRoleLabel(role: string): string {
  switch (role.toUpperCase()) {
    case 'OWNER':
      return 'Owner';
    case 'MANAGER':
      return 'Manager';
    case 'ADMIN':
      return 'Admin';
    case 'STAFF':
    case 'MEMBER':
      return 'Staff';
    default:
      return humanizeCode(role);
  }
}

export function businessStatusLabel(status: string): string {
  switch (status.toUpperCase()) {
    case 'ACTIVE':
      return 'Active';
    case 'SUSPENDED':
      return 'Suspended';
    case 'PENDING':
    case 'PENDING_REVIEW':
      return 'Pending';
    case 'DRAFT':
      return 'Draft';
    default:
      return humanizeCode(status);
  }
}

export function businessPlanLabel(plan: BusinessPlanKey | null | undefined): string | null {
  if (!plan) return null;
  switch (plan.toUpperCase()) {
    case 'ENTERPRISE':
      return 'Enterprise';
    case 'ENTERPRISE_PLUS':
      return 'Enterprise Plus';
    default:
      return humanizeCode(plan);
  }
}
