import { Chip, type ChipColor } from '@/components/base/badges/chip';
import type { ExpiringProduct } from '../types';
import { DashboardCard } from './DashboardCard';

function expiryChip(daysLeft: number): { label: string; color: ChipColor } {
  if (daysLeft <= 0) return { label: 'Today', color: 'rose' };
  if (daysLeft === 1) return { label: 'Tomorrow', color: 'orange' };
  return { label: `${String(daysLeft)} days`, color: daysLeft <= 3 ? 'yellow' : 'neutral' };
}

export function ExpiringProductsCard({ products }: { readonly products: readonly ExpiringProduct[] }) {
  return (
    <DashboardCard title="Expiring soon">
      {products.length === 0 ? (
        <p className="py-6 text-center text-body-regular text-text-tertiary">Nothing expires in the next week</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {products.map((product) => {
            const chip = expiryChip(product.daysLeft);
            return (
              <li
                key={product.id}
                className="flex items-center justify-between gap-3 rounded-xl bg-background-primary-default px-3 py-2.5"
              >
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-body-medium text-text-primary">{product.name}</span>
                  <span className="text-body-2-regular text-text-tertiary tabular-nums">{product.quantity}</span>
                </div>
                <Chip variant="caption" color={chip.color}>
                  {chip.label}
                </Chip>
              </li>
            );
          })}
        </ul>
      )}
    </DashboardCard>
  );
}
