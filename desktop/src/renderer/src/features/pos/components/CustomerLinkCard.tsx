import { useState, type SubmitEvent } from 'react';
import type { MemoryGuest } from '@pos/shared/memory';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { Select, SelectItem } from '@/components/base/select/select';
import { PlusIcon, UsersIcon } from '@/ui/icons';
import type { LinkedSaleCustomer } from '../types';

const WALK_IN_ID = '__walk_in__';

interface CustomerLinkCardProps {
  readonly expanded: boolean;
  readonly customers: readonly MemoryGuest[];
  readonly selectedCustomer: LinkedSaleCustomer | null;
  readonly isSavingCustomer: boolean;
  readonly onSelectCustomer: (customer: LinkedSaleCustomer | null) => void;
  readonly onCreateCustomer: (name: string, preferences: string) => Promise<void>;
}

function toLinkedCustomer(guest: MemoryGuest): LinkedSaleCustomer {
  return {
    key: guest.key,
    name: guest.name,
    vipTier: guest.vipTier,
    allergies: guest.allergies,
    preferences: guest.preferences,
    recoveryContext: guest.recoveryContext,
  };
}

export function CustomerLinkCard({
  expanded,
  customers,
  selectedCustomer,
  isSavingCustomer,
  onSelectCustomer,
  onCreateCustomer,
}: CustomerLinkCardProps) {
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPrefs, setNewPrefs] = useState('');

  const handleCreateSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = newName.trim();

    if (trimmed === '') return;

    void onCreateCustomer(trimmed, newPrefs.trim()).then(() => {
      setNewName('');
      setNewPrefs('');
      setAdding(false);
    });
  };

  const hasAllergyNote =
    selectedCustomer?.allergies !== undefined &&
    selectedCustomer.allergies !== '' &&
    selectedCustomer.allergies.toLowerCase() !== 'none noted';

  const hasRecoveryNote =
    selectedCustomer?.recoveryContext !== undefined && selectedCustomer.recoveryContext !== '';

  const hasPrefsNote =
    selectedCustomer?.preferences !== undefined && selectedCustomer.preferences !== '';

  return (
    <div className="border-b border-separator-border px-4 py-2.5">
      {expanded && (
        <>
          <div className="flex items-center gap-2">
            <UsersIcon className="size-4 shrink-0 text-text-tertiary" />
            <div className="min-w-0 flex-1">
              <Select
                aria-label="Link sale to customer"
                value={selectedCustomer?.key ?? WALK_IN_ID}
                onChange={(key) => {
                  if (key === null || String(key) === WALK_IN_ID) {
                    onSelectCustomer(null);

                    return;
                  }

                  const found = customers.find((guest) => guest.key === String(key));

                  if (found !== undefined) {
                    onSelectCustomer(toLinkedCustomer(found));
                  }
                }}
                triggerClassName="w-full"
              >
                <SelectItem id={WALK_IN_ID} textValue="Walk-in customer">
                  Walk-in customer
                </SelectItem>
                {customers.map((guest) => (
                  <SelectItem key={guest.key} id={guest.key} textValue={guest.name}>
                    {guest.name}
                    {guest.vipTier === 'vip' ? ' (VIP)' : guest.vipTier === 'owner_circle' ? ' (Regular)' : ''}
                  </SelectItem>
                ))}
              </Select>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              leadingIcon={PlusIcon}
              onClick={() => {
                setAdding((current) => !current);
              }}
            >
              {adding ? 'Close' : 'New'}
            </Button>
          </div>

          {adding && (
            <form onSubmit={handleCreateSubmit} className="mt-2.5 flex flex-col gap-2 rounded-xl border border-separator-border bg-background-secondary-default p-2.5">
              <Input
                aria-label="New customer name"
                placeholder="Customer name"
                value={newName}
                onChange={setNewName}
                autoFocus
              />
              <Input
                aria-label="Customer note or preference"
                placeholder="Note / preference (optional)"
                value={newPrefs}
                onChange={setNewPrefs}
              />
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setAdding(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="xs"
                  disabled={isSavingCustomer || newName.trim() === ''}
                >
                  {isSavingCustomer ? 'Saving…' : 'Save & Link'}
                </Button>
              </div>
            </form>
          )}
        </>
      )}

      {selectedCustomer !== null && (
        <div
          className={
            expanded
              ? 'mt-2 flex flex-col gap-1 rounded-xl border border-separator-border bg-background-secondary-default px-2.5 py-2 text-caption-2-regular'
              : 'flex flex-col gap-1 rounded-xl border border-separator-border bg-background-secondary-default px-2.5 py-2 text-caption-2-regular'
          }
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-caption-1-semibold text-text-primary">
                {selectedCustomer.name}
              </span>
              {selectedCustomer.vipTier === 'vip' && (
                <Chip variant="caption" color="orange">
                  VIP
                </Chip>
              )}
              {selectedCustomer.vipTier === 'owner_circle' && (
                <Chip variant="caption" color="lime">
                  Regular
                </Chip>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                onSelectCustomer(null);
              }}
              className="shrink-0 text-caption-2-medium text-text-tertiary hover:text-text-primary"
            >
              Unlink
            </button>
          </div>
          {hasRecoveryNote && (
            <p className="text-text-primary">
              <span className="font-medium">Credit / note:</span> {selectedCustomer.recoveryContext}
            </p>
          )}
          {hasAllergyNote && (
            <p className="text-text-secondary">
              <span className="font-medium">Alert:</span> {selectedCustomer.allergies}
            </p>
          )}
          {hasPrefsNote && (
            <p className="text-text-secondary">
              <span className="font-medium">Prefs:</span> {selectedCustomer.preferences}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
