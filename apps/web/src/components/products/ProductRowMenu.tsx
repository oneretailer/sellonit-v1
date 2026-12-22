'use client';

/**
 * The "···" row menu: Publish/Unpublish + Delete. Keyboard: Enter/Space opens
 * (native button), arrows cycle items, Escape closes and refocuses the
 * trigger, outside click closes. Hides unsupported actions cleanly when
 * backend endpoints (`unpublish`, `DELETE`) are not mounted, and disables
 * "Publish" with an explicit pre-flight reason when backend publish guards
 * (`APPROVED` supplier profile, active default warehouse, variant SKU + price > 0)
 * are known to be unmet.
 */
import { useEffect, useRef, useState } from 'react';
import { DashboardIcon } from '@/components/dashboard/icons';
import type { Product } from '@/lib/products/types';
import type { SupplierProfileStatus } from '@/lib/supplier/supplierProfileApi';

export type ProductPublishPreflight = {
  supplierStatus?: SupplierProfileStatus;
  hasActiveDefaultWarehouse?: boolean;
};

export function getProductPublishDisabledReason(
  product: Pick<Product, 'sku' | 'wholesalePrice'>,
  preflight?: ProductPublishPreflight,
): string | null {
  if (preflight?.supplierStatus !== undefined && preflight.supplierStatus !== 'APPROVED') {
    return 'Supplier profile must be approved before publishing.';
  }
  if (preflight?.hasActiveDefaultWarehouse === false) {
    return 'An active default MAIN warehouse is required before publishing.';
  }
  if (!product.sku.trim() || product.wholesalePrice <= 0) {
    return 'Add a variant SKU and price above ₦0 before publishing.';
  }
  return null;
}

export function ProductRowMenu({
  product,
  onTogglePublish,
  onDelete,
  canUnpublish = true,
  canDelete = true,
  publishDisabledReason = null,
  disabled = false,
}: {
  product: Product;
  onTogglePublish: (product: Product) => void;
  onDelete: (product: Product) => void;
  canUnpublish?: boolean;
  canDelete?: boolean;
  publishDisabledReason?: string | null;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const canPublish = product.status === 'draft';
  const showTogglePublish = canPublish || (product.status === 'published' && canUnpublish);
  const showDelete = canDelete;
  const publishBlockedReason = canPublish
    ? (publishDisabledReason ?? getProductPublishDisabledReason(product))
    : null;

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  if (!showTogglePublish && !showDelete) return null;

  function close(refocus = true) {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (!open || !menuRef.current) return;
    const items = Array.from(menuRef.current.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[(index + 1) % items.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(index - 1 + items.length) % items.length]?.focus();
    }
  }

  return (
    <div className="relative" ref={containerRef} onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More actions for ${product.name}`}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        className="flex size-8 items-center justify-center rounded-ws-control text-subtle transition-colors hover:bg-canvas hover:text-ink disabled:opacity-50"
      >
        <DashboardIcon name="dots" className="size-4" />
      </button>
      {open ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Actions for ${product.name}`}
          className="absolute right-0 top-full z-20 mt-1 w-56 rounded-ws-card border border-line bg-surface p-1 shadow-ws-toast"
        >
          {showTogglePublish ? (
            <div className="flex flex-col">
              <button
                type="button"
                role="menuitem"
                disabled={Boolean(publishBlockedReason)}
                title={publishBlockedReason ?? undefined}
                onClick={() => {
                  if (publishBlockedReason) return;
                  close();
                  onTogglePublish(product);
                }}
                className="flex min-h-9 w-full items-center gap-2 rounded-ws-control px-3 text-left text-[length:var(--text-ws-body)] text-ink transition-colors hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50"
              >
                <DashboardIcon
                  name={product.status === 'published' ? 'box' : 'check-circle'}
                  className="size-4 text-subtle"
                />
                {product.status === 'published' ? 'Unpublish' : 'Publish'}
              </button>
              {publishBlockedReason ? (
                <p className="px-3 pb-2 pt-0.5 text-[11px] leading-4 text-subtle">
                  {publishBlockedReason}
                </p>
              ) : null}
            </div>
          ) : null}
          {showDelete ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                close(false);
                onDelete(product);
              }}
              className="flex min-h-9 w-full items-center gap-2 rounded-ws-control px-3 text-left text-[length:var(--text-ws-body)] text-danger transition-colors hover:bg-danger-tint"
            >
              <DashboardIcon name="trash" className="size-4" />
              Delete
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
