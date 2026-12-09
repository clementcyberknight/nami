import { Chip, type ChipColor } from '@/components/base/badges/chip';
import type { ExpiringProduct } from '../types';
import { SurfaceCard } from '@/ui/SurfaceCard';

interface ExpiryChipDisplay {
  readonly label: string;
  readonly color: ChipColor;
}

function expiryChip(daysLeft: number): ExpiryChipDisplay {
  if (daysLeft <= 0) return { label: 'Today', color: 'rose' };

  if (daysLeft === 1) return { label: 'Tomorrow', color: 'orange' };

  return { label: `${String(daysLeft)} days`, color: daysLeft <= 3 ? 'yellow' : 'neutral' };
}

export function ExpiringProductsCard({ products }: { readonly products: readonly ExpiringProduct[] }) {
  return (
    <SurfaceCard title="Expiring soon">
      {products.length === 0 ? (
        <p className="py-6 text-center text-body-regular text-text-tertiary">Nothing expires in the next week</p>
      ) : (
        <ul className="flex flex-col divide-y divide-separator-border">
          {products.map((product) => {
            const chip = expiryChip(product.daysLeft);

            return (
              <li
                key={product.id}
                className="flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1"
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
    </SurfaceCard>
  );
}
