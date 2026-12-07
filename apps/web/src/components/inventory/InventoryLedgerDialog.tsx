'use client';

import { useQuery } from '@tanstack/react-query';
import { Spinner } from '@/components/reuseable/Spinner';
import { Dialog, dialogPrimaryClass } from '@/components/workspace/Dialog';
import { useBusiness } from '@/lib/business/BusinessProvider';
import { cn } from '@/lib/cn';
import { inventoryApi } from '@/lib/inventory/inventoryApi';
import { inventoryKeys } from '@/lib/inventory/queries';
import type { InventoryItem } from '@/lib/inventory/types';
import { presentError } from '@/lib/workspace/errors';

const countFormat = new Intl.NumberFormat('en-NG', { maximumFractionDigits: 0 });
const dateFormat = new Intl.DateTimeFormat('en-NG', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function InventoryLedgerDialog({
  open,
  item,
  returnFocusTo,
  onClose,
}: {
  open: boolean;
  item: InventoryItem;
  returnFocusTo?: HTMLElement | null;
  onClose: () => void;
}) {
  const { activeBusiness } = useBusiness();
  const businessId = activeBusiness?.id ?? null;
  const variantId = item.variantId ?? '';
  const warehouseId = item.warehouseId;

  const ledgerQuery = useQuery({
    queryKey: inventoryKeys.ledger(businessId, variantId, warehouseId),
    queryFn: ({ signal }) => inventoryApi.getLedger(variantId, warehouseId, signal),
    enabled: open && businessId !== null && Boolean(variantId),
  });

  const ledger = ledgerQuery.data;

  return (
    <Dialog
      open={open}
      title="Stock ledger"
      description={`${item.name} · ${item.sku}`}
      size="xl"
      sheetOnMobile
      hideIcon
      showCloseButton
      closeLabel="Close stock ledger dialog"
      returnFocusTo={returnFocusTo}
      onClose={onClose}
      actions={
        <button type="button" data-dialog-safe onClick={onClose} className={dialogPrimaryClass}>
          Close
        </button>
      }
    >
      {ledgerQuery.isPending ? (
        <div className="flex items-center gap-2.5 py-6 text-[length:var(--text-ws-body)] text-subtle">
          <Spinner />
          Loading stock history…
        </div>
      ) : ledgerQuery.isError ? (
        <p
          role="alert"
          className="rounded-ws-card border border-danger/30 bg-danger-tint px-4 py-3 text-[length:var(--text-ws-body)] text-danger"
        >
          {presentError(ledgerQuery.error).message}
        </p>
      ) : ledger ? (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-3 rounded-ws-card bg-canvas p-4">
            <div>
              <p className="text-[length:var(--text-ws-caption)] text-subtle">On hand</p>
              <p className="mt-1 font-heading text-xl font-semibold text-ink">
                {countFormat.format(ledger.quantityOnHand)}
              </p>
            </div>
            <div>
              <p className="text-[length:var(--text-ws-caption)] text-subtle">Reserved</p>
              <p className="mt-1 font-heading text-xl font-semibold text-ink">
                {countFormat.format(ledger.quantityReserved)}
              </p>
            </div>
            <div>
              <p className="text-[length:var(--text-ws-caption)] text-subtle">Available</p>
              <p className="mt-1 font-heading text-xl font-semibold text-ink">
                {countFormat.format(ledger.availableQuantity)}
              </p>
            </div>
          </div>

          <p className="text-[length:var(--text-ws-caption)] text-subtle">
            Warehouse: <span className="font-medium text-ink">{ledger.warehouse.name}</span> (
            <span className="font-mono">{ledger.warehouse.code}</span>)
          </p>

          {ledger.entries.length === 0 ? (
            <p className="rounded-ws-card border border-line bg-canvas p-4 text-[length:var(--text-ws-body)] text-subtle">
              No stock movements recorded yet.
            </p>
          ) : (
            <div className="max-h-72 overflow-y-auto rounded-ws-card border border-line bg-surface">
              <table className="w-full text-left text-[length:var(--text-ws-caption)]">
                <thead>
                  <tr className="border-b border-line bg-canvas text-subtle">
                    <th scope="col" className="px-3.5 py-2.5 font-medium">
                      Date
                    </th>
                    <th scope="col" className="px-3.5 py-2.5 text-right font-medium">
                      Change
                    </th>
                    <th scope="col" className="px-3.5 py-2.5 font-medium">
                      Reason
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.entries.map((entry) => (
                    <tr key={entry.id} className="border-b border-line last:border-b-0">
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-subtle">
                        {dateFormat.format(new Date(entry.createdAt))}
                      </td>
                      <td
                        className={cn(
                          'whitespace-nowrap px-3.5 py-2.5 text-right font-semibold',
                          entry.delta > 0 ? 'text-success' : 'text-danger',
                        )}
                      >
                        {entry.delta > 0
                          ? `+${countFormat.format(entry.delta)}`
                          : countFormat.format(entry.delta)}
                      </td>
                      <td className="px-3.5 py-2.5 text-ink">{entry.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </Dialog>
  );
}
