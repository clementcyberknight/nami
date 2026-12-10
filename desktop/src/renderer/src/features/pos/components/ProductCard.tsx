import { memo } from 'react';
import { Chip } from '@/components/base/badges/chip';
import { stockStatus, type InventoryItem } from '@/features/inventory/types';
import { formatCount, formatMoney } from '@/lib/format';
import { ProductThumb } from '@/ui/ProductThumb';
import { cx } from '@/utils/cx';

interface ProductCardProps {
  readonly item: InventoryItem;
  readonly quantityInOrder: number;
  readonly onSelect: (item: InventoryItem) => void;
}

export const ProductCard = memo(function ProductCard({
  item,
  quantityInOrder,
  onSelect,
}: ProductCardProps) {
  const status = stockStatus(item);
  const remaining = item.quantity - quantityInOrder;
  const disabled = item.quantity <= 0 || remaining <= 0;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        onSelect(item);
      }}
      className={cx(
        'group relative flex flex-col gap-2.5 rounded-2xl border bg-background-primary-default p-2.5 text-start outline-none',
        'transition-[border-color,background-color] duration-150 ease-out',
        'focus-visible:ring-2 focus-visible:ring-border-focus-ring',
        quantityInOrder > 0
          ? 'border-accent-500'
          : 'border-border-button-default hover:border-border-button-hover active:bg-background-primary-active',
        disabled ? 'cursor-not-allowed opacity-55' : 'cursor-pointer',
      )}
    >
      {/* Concentric inner image frame: outer 16px - 8px inset = 8px (rounded-lg) */}
      <div className="relative aspect-square w-full overflow-hidden rounded-lg bg-background-secondary-default">
        <ProductThumb
          src={item.imageUrl}
          alt={item.name}
          className="size-full transition-transform duration-200 ease-out group-hover:scale-[1.02] motion-reduce:transition-none"
        />

        {status === 'out' && (
          <span className="absolute top-1.5 start-1.5">
            <Chip variant="caption" color="rose">
              Out of stock
            </Chip>
          </span>
        )}
        {status === 'low' && (
          <span className="absolute top-1.5 start-1.5">
            <Chip variant="caption" color="orange">
              Low
            </Chip>
          </span>
        )}

        {quantityInOrder > 0 && (
          <span
            aria-label={`${String(quantityInOrder)} in order`}
            className="absolute top-1.5 end-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-500 px-1.5 text-caption-2-semibold text-text-white tabular-nums"
          >
            {quantityInOrder}
          </span>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-between gap-1 px-0.5">
        <div className="min-w-0">
          <span className="line-clamp-2 text-body-2-medium text-text-primary">{item.name}</span>
          <span className="block truncate font-mono text-[11px] text-text-tertiary">{item.sku}</span>
        </div>
        <div className="flex items-baseline justify-between gap-1.5 pt-0.5">
          <span className="text-body-semibold text-text-primary tabular-nums">
            {formatMoney(item.priceCents)}
          </span>
          <span className="truncate text-caption-2-regular text-text-tertiary tabular-nums">
            {formatCount(item.quantity)} in stock
          </span>
        </div>
      </div>
    </button>
  );
});
