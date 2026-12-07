'use client';

import { useState } from 'react';
import { DashboardIcon } from '@/components/dashboard/icons';
import { Spinner } from '@/components/reuseable/Spinner';
import { Dialog, dialogPrimaryClass, dialogSecondaryClass } from '@/components/workspace/Dialog';
import { Input } from '@/components/workspace/Field';
import { useToast } from '@/components/workspace/ToastProvider';
import { useBusiness } from '@/lib/business/BusinessProvider';
import { cn } from '@/lib/cn';
import {
  useActivateWarehouse,
  useCreateWarehouse,
  useSuspendWarehouse,
  useUpdateWarehouse,
  useWarehouses,
} from '@/lib/inventory/queries';
import type { WorkspaceWarehouse } from '@/lib/inventory/types';
import {
  validateWarehouseForm,
  type WarehouseFieldErrors,
  type WarehouseFormValues,
} from '@/lib/inventory/validation';
import { presentError } from '@/lib/workspace/errors';

/**
 * Every seeded supplier plan (`ENTERPRISE`, `ENTERPRISE_PLUS`) currently caps
 * `Plan.maxWarehouses` at `1`, and every business already has an active `MAIN`
 * default warehouse. Disable creating a second active warehouse upfront with a
 * clear plan-limit explanation until multi-warehouse plans are exposed.
 */
const MAX_ACTIVE_WAREHOUSES_PER_PLAN = 1;

const EMPTY_FORM: WarehouseFormValues = {
  name: '',
  code: '',
  address: '',
  state: '',
};

function statusLabel(warehouse: WorkspaceWarehouse): string {
  if (warehouse.status === 'ACTIVE') return 'Active';
  if (warehouse.statusReason === 'PLAN_LIMIT') return 'Suspended · Plan limit';
  return 'Suspended';
}

export function ManageWarehousesDialog({
  open,
  returnFocusTo,
  onClose,
}: {
  open: boolean;
  returnFocusTo?: HTMLElement | null;
  onClose: () => void;
}) {
  const { can } = useBusiness();
  const canWrite = can('product:write');
  const notify = useToast();

  const warehousesQuery = useWarehouses();
  const createMutation = useCreateWarehouse();
  const updateMutation = useUpdateWarehouse();
  const suspendMutation = useSuspendWarehouse();
  const activateMutation = useActivateWarehouse();

  const [mode, setMode] = useState<'list' | 'create' | 'edit'>('list');
  const [editingWarehouse, setEditingWarehouse] = useState<WorkspaceWarehouse | null>(null);
  const [values, setValues] = useState<WarehouseFormValues>(EMPTY_FORM);
  const [errors, setErrors] = useState<WarehouseFieldErrors>({});
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [pendingStatusId, setPendingStatusId] = useState<string | null>(null);

  const warehouses = warehousesQuery.data ?? [];
  const activeWarehouses = warehouses.filter((warehouse) => warehouse.status === 'ACTIVE');
  const atPlanLimit = activeWarehouses.length >= MAX_ACTIVE_WAREHOUSES_PER_PLAN;
  const activeDefaultCode =
    activeWarehouses.find((warehouse) => warehouse.isDefault)?.code ??
    activeWarehouses[0]?.code ??
    'MAIN';
  const planLimitReason = `Your plan allows ${MAX_ACTIVE_WAREHOUSES_PER_PLAN} active warehouse — ${activeDefaultCode} already exists.`;
  const saving = createMutation.isPending || updateMutation.isPending;

  function openCreate() {
    if (atPlanLimit) return;
    setEditingWarehouse(null);
    setValues(EMPTY_FORM);
    setErrors({});
    setAlertMessage(null);
    setMode('create');
  }

  function openEdit(warehouse: WorkspaceWarehouse) {
    setEditingWarehouse(warehouse);
    setValues({
      name: warehouse.name,
      code: warehouse.code,
      address: warehouse.address ?? '',
      state: warehouse.state ?? '',
    });
    setErrors({});
    setAlertMessage(null);
    setMode('edit');
  }

  function returnToList() {
    setEditingWarehouse(null);
    setErrors({});
    setAlertMessage(null);
    setMode('list');
  }

  async function handleSave() {
    const isDefault = editingWarehouse?.isDefault === true;
    const nextErrors = validateWarehouseForm(values, { isDefault });
    setErrors(nextErrors);
    setAlertMessage(null);
    if (Object.keys(nextErrors).length > 0) return;

    try {
      if (mode === 'create') {
        const created = await createMutation.mutateAsync({
          input: {
            name: values.name.trim(),
            code: values.code.trim().toUpperCase(),
            address: values.address.trim() || null,
            state: values.state.trim() || null,
          },
        });
        notify({
          title: 'Warehouse added',
          description: `${created.name} (${created.code}) is ready for stock tracking.`,
        });
      } else if (mode === 'edit' && editingWarehouse) {
        const updated = await updateMutation.mutateAsync({
          warehouseId: editingWarehouse.id,
          input: {
            name: values.name.trim(),
            ...(editingWarehouse.isDefault ? {} : { code: values.code.trim().toUpperCase() }),
            address: values.address.trim() || null,
            state: values.state.trim() || null,
          },
        });
        notify({
          title: 'Warehouse updated',
          description: `${updated.name} (${updated.code}) has been saved.`,
        });
      }
      returnToList();
    } catch (caught) {
      setAlertMessage(presentError(caught).message);
    }
  }

  async function handleStatusChange(
    warehouse: WorkspaceWarehouse,
    nextAction: 'suspend' | 'activate',
  ) {
    if (nextAction === 'activate' && atPlanLimit) return;
    setAlertMessage(null);
    setPendingStatusId(warehouse.id);
    try {
      if (nextAction === 'suspend') {
        await suspendMutation.mutateAsync({ warehouseId: warehouse.id });
        notify({
          title: 'Warehouse suspended',
          description: `${warehouse.name} (${warehouse.code}) stock is paused from active availability.`,
        });
      } else {
        await activateMutation.mutateAsync({ warehouseId: warehouse.id });
        notify({
          title: 'Warehouse activated',
          description: `${warehouse.name} (${warehouse.code}) is active again.`,
        });
      }
    } catch (caught) {
      setAlertMessage(presentError(caught).message);
    } finally {
      setPendingStatusId(null);
    }
  }

  return (
    <Dialog
      open={open}
      title={
        mode === 'create'
          ? 'Add warehouse'
          : mode === 'edit'
            ? `Edit ${editingWarehouse?.name ?? 'warehouse'}`
            : 'Manage warehouses'
      }
      description={
        mode === 'list'
          ? 'Manage storage locations for your business inventory. Every business keeps an active MAIN default warehouse.'
          : 'Warehouse codes are used in CSV stock imports (for example, MAIN).'
      }
      size="xl"
      sheetOnMobile
      hideIcon
      showCloseButton
      closeLabel="Close warehouses dialog"
      returnFocusTo={returnFocusTo}
      closeLocked={saving || pendingStatusId !== null}
      onClose={() => {
        if (!saving && pendingStatusId === null) onClose();
      }}
      actions={
        mode === 'list' ? (
          <>
            <button
              type="button"
              data-dialog-safe
              onClick={onClose}
              className={dialogSecondaryClass}
            >
              Done
            </button>
            {canWrite ? (
              <button
                type="button"
                disabled={atPlanLimit || warehousesQuery.isPending}
                title={atPlanLimit ? planLimitReason : undefined}
                onClick={openCreate}
                className={dialogPrimaryClass}
              >
                <DashboardIcon name="plus" className="size-4" />
                Add warehouse
              </button>
            ) : null}
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={saving}
              onClick={returnToList}
              className={dialogSecondaryClass}
            >
              Back
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className={dialogPrimaryClass}
            >
              {saving ? <Spinner /> : null}
              {mode === 'create' ? 'Create warehouse' : 'Save changes'}
            </button>
          </>
        )
      }
    >
      {alertMessage ? (
        <p
          role="alert"
          className="rounded-ws-card border border-danger/30 bg-danger-tint px-4 py-3 text-[length:var(--text-ws-body)] text-danger"
        >
          {alertMessage}
        </p>
      ) : null}

      {mode === 'list' && canWrite && atPlanLimit && !warehousesQuery.isPending ? (
        <p className="rounded-ws-card border border-line bg-canvas px-4 py-3 text-[length:var(--text-ws-caption)] text-subtle">
          {planLimitReason}
        </p>
      ) : null}

      {mode === 'list' ? (
        warehousesQuery.isPending ? (
          <div className="flex items-center gap-2.5 py-6 text-[length:var(--text-ws-body)] text-subtle">
            <Spinner />
            Loading warehouses…
          </div>
        ) : warehouses.length === 0 ? (
          <p className="rounded-ws-card border border-line bg-canvas p-4 text-[length:var(--text-ws-body)] text-subtle">
            No warehouses found for this business yet.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {warehouses.map((warehouse) => {
              const isBusy = pendingStatusId === warehouse.id;
              const activateBlockedByPlan = warehouse.status !== 'ACTIVE' && atPlanLimit;
              return (
                <li
                  key={warehouse.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-ws-card border border-line bg-surface p-4"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[length:var(--text-ws-body)] font-semibold text-ink">
                        {warehouse.name}
                      </p>
                      <span className="rounded-full border border-line bg-canvas px-2.5 py-0.5 font-mono text-[12px] font-medium text-ink">
                        {warehouse.code}
                      </span>
                      {warehouse.isDefault ? (
                        <span className="rounded-full bg-primary-tint px-2.5 py-0.5 text-[12px] font-medium text-primary">
                          Default
                        </span>
                      ) : null}
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-[12px] font-medium',
                          warehouse.status === 'ACTIVE'
                            ? 'bg-success-tint text-success'
                            : 'bg-warning-tint text-warning',
                        )}
                      >
                        {statusLabel(warehouse)}
                      </span>
                    </div>
                    {warehouse.address || warehouse.state ? (
                      <p className="mt-1 text-[length:var(--text-ws-caption)] text-subtle">
                        {[warehouse.address, warehouse.state].filter(Boolean).join(' · ')}
                      </p>
                    ) : null}
                    {warehouse.statusReason === 'PLAN_LIMIT' ? (
                      <p className="mt-1 text-[length:var(--text-ws-caption)] text-warning">
                        Suspended due to your current subscription warehouse limit.
                      </p>
                    ) : null}
                  </div>

                  {canWrite ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        aria-label={`Edit warehouse ${warehouse.name}`}
                        onClick={() => openEdit(warehouse)}
                        className="min-h-9 rounded-ws-control border border-line bg-surface px-3 text-[length:var(--text-ws-caption)] font-medium text-ink transition-colors hover:bg-canvas disabled:opacity-50"
                      >
                        Edit
                      </button>
                      {!warehouse.isDefault ? (
                        warehouse.status === 'ACTIVE' ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            aria-label={`Suspend warehouse ${warehouse.name}`}
                            onClick={() => void handleStatusChange(warehouse, 'suspend')}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-ws-control border border-line bg-surface px-3 text-[length:var(--text-ws-caption)] font-medium text-ink transition-colors hover:bg-canvas disabled:opacity-50"
                          >
                            {isBusy ? <Spinner /> : null}
                            Suspend
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy || activateBlockedByPlan}
                            title={activateBlockedByPlan ? planLimitReason : undefined}
                            aria-label={`Activate warehouse ${warehouse.name}`}
                            onClick={() => void handleStatusChange(warehouse, 'activate')}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-ws-control border border-primary bg-surface px-3 text-[length:var(--text-ws-caption)] font-medium text-primary transition-colors hover:bg-primary-tint disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {isBusy ? <Spinner /> : null}
                            Activate
                          </button>
                        )
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )
      ) : (
        <div className="flex flex-col gap-4">
          <Input
            id="warehouse-name"
            label="Warehouse name"
            required
            placeholder="e.g. Lagos Mainland Hub"
            value={values.name}
            disabled={saving}
            onChange={(event) => {
              setValues((prev) => ({ ...prev, name: event.target.value }));
              setErrors((prev) => ({ ...prev, name: undefined }));
              setAlertMessage(null);
            }}
            error={errors.name ?? null}
          />
          <Input
            id="warehouse-code"
            label="Warehouse code"
            required
            placeholder="e.g. LAGOS-01"
            value={values.code}
            disabled={saving || editingWarehouse?.isDefault === true}
            onChange={(event) => {
              setValues((prev) => ({ ...prev, code: event.target.value.toUpperCase() }));
              setErrors((prev) => ({ ...prev, code: undefined }));
              setAlertMessage(null);
            }}
            helper={
              editingWarehouse?.isDefault
                ? 'The default warehouse code must remain MAIN.'
                : 'Used in CSV stock imports (letters, numbers, hyphens, underscores).'
            }
            error={errors.code ?? null}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              id="warehouse-state"
              label="State"
              placeholder="e.g. Lagos"
              value={values.state}
              disabled={saving}
              onChange={(event) => {
                setValues((prev) => ({ ...prev, state: event.target.value }));
                setErrors((prev) => ({ ...prev, state: undefined }));
              }}
              error={errors.state ?? null}
            />
            <Input
              id="warehouse-address"
              label="Address"
              placeholder="Optional street address"
              value={values.address}
              disabled={saving}
              onChange={(event) => {
                setValues((prev) => ({ ...prev, address: event.target.value }));
                setErrors((prev) => ({ ...prev, address: undefined }));
              }}
              error={errors.address ?? null}
            />
          </div>
        </div>
      )}
    </Dialog>
  );
}
