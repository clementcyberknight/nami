import { useMemo, useState } from 'react';
import { StatCards, type Stat } from '@/components/application/dashboard/stat-cards';
import { Chip, type ChipColor } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Select, SelectItem } from '@/components/base/select/select';
import {
  Table,
  TableBody,
  TableCell,
  TableColumn,
  TableHeader,
  TableRow,
} from '@/components/base/table/table';
import { usePosCart } from '@/features/pos/PosCartContext';
import { useNavigation } from '@/features/shell/NavigationContext';
import { formatCount, formatMoney } from '@/lib/format';
import {
  AlertIcon,
  CalendarIcon,
  EmptyBoxIcon,
  HistoryIcon,
  InventoryIcon,
  PlusIcon,
  TrashIcon,
} from '@/ui/icons';
import { ProductThumb } from '@/ui/ProductThumb';
import { SearchInput } from '@/ui/SearchInput';
import { SurfaceCard } from '@/ui/SurfaceCard';
import { useInventory } from '../InventoryContext';
import { stockStatus, type InventoryItem, type StockStatus } from '../types';
import { AddItemModal } from './AddItemModal';
import { DeleteProductModal } from './DeleteProductModal';
import { ProductHistoryModal } from './ProductHistoryModal';
import { RestockItemModal } from './RestockItemModal';

const ALL = 'all';

const STATUS_META: Readonly<Record<StockStatus, { label: string; color: ChipColor }>> = {
  in_stock: { label: 'In stock', color: 'lime' },
  low: { label: 'Low stock', color: 'orange' },
  out: { label: 'Out of stock', color: 'rose' },
};

const DAY_MS = 86_400_000;
const EXPIRY_WARNING_DAYS = 7;
const MONTH_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

function daysUntil(isoDate: string, today: Date): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();

  return Math.round((new Date(year ?? 0, (month ?? 1) - 1, day ?? 1).getTime() - start) / DAY_MS);
}

function ExpiryCell({
  expiresOn,
  today,
}: {
  readonly expiresOn: string | null;
  readonly today: Date;
}) {
  if (expiresOn === null) return <span className="text-text-tertiary">—</span>;
  const days = daysUntil(expiresOn, today);
  const [year, month, day] = expiresOn.split('-').map(Number);
  const label = MONTH_DAY.format(new Date(year ?? 0, (month ?? 1) - 1, day ?? 1));

  if (days > EXPIRY_WARNING_DAYS) return <span className="tabular-nums">{label}</span>;

  return (
    <Chip
      variant="caption"
      color={days <= 0 ? 'rose' : days <= 2 ? 'orange' : 'yellow'}
      className="tabular-nums"
    >
      {days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : label}
    </Chip>
  );
}

function buildStats(items: readonly InventoryItem[], today: Date): Stat[] {
  const low = items.filter((item) => stockStatus(item) === 'low').length;
  const out = items.filter((item) => stockStatus(item) === 'out').length;

  const expiring = items.filter(
    (item) => item.expiresOn !== null && daysUntil(item.expiresOn, today) <= EXPIRY_WARNING_DAYS,
  ).length;

  const stat = (icon: Stat['icon'], label: string, value: number, attention: boolean): Stat => ({
    icon,
    label,
    value: formatCount(value),
    delta: attention && value > 0 ? 'Needs attention' : 'OK',
    deltaColor: attention && value > 0 ? 'rose' : 'neutral',
  });

  return [
    stat(InventoryIcon, 'Products tracked', items.length, false),
    stat(AlertIcon, 'Low stock', low, true),
    stat(EmptyBoxIcon, 'Out of stock', out, true),
    stat(CalendarIcon, 'Expiring this week', expiring, true),
  ];
}

export function InventoryPage() {
  const today = useMemo(() => new Date(), []);

  const {
    items,
    historyModalItemId,
    setHistoryModalItemId,
    getItemHistory,
    addItem,
    restockItem,
    resetRestock,
    deleteItem,
  } = useInventory();

  const { removeLine } = usePosCart();

  const [isAdding, setIsAdding] = useState(false);
  const [restockTargetId, setRestockTargetId] = useState<string | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const restockTarget = useMemo(
    () => (restockTargetId === null ? null : (items.find((i) => i.id === restockTargetId) ?? null)),
    [items, restockTargetId],
  );

  const historyTarget = useMemo(
    () =>
      historyModalItemId === null
        ? null
        : (items.find((i) => i.id === historyModalItemId) ?? null),
    [items, historyModalItemId],
  );

  const historyEntries = useMemo(
    () => (historyTarget === null ? [] : getItemHistory(historyTarget.id)),
    [historyTarget, getItemHistory],
  );

  const deleteTarget = useMemo(
    () => (deleteTargetId === null ? null : (items.find((i) => i.id === deleteTargetId) ?? null)),
    [items, deleteTargetId],
  );

  const stats = useMemo(() => buildStats(items, today), [items, today]);

  const categories = useMemo(
    () => [...new Set(items.map((item) => item.category))].sort(),
    [items],
  );

  const { inventorySearchQuery: query, setInventorySearchQuery: setQuery } = useNavigation();
  const [category, setCategory] = useState<string>(ALL);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();

    return items.filter(
      (item) =>
        (category === ALL || item.category === category) &&
        (needle === '' ||
          item.name.toLowerCase().includes(needle) ||
          item.sku.toLowerCase().includes(needle) ||
          (item.barcode?.toLowerCase().includes(needle) ?? false)),
    );
  }, [items, query, category]);

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-end">
        <Button
          size="small"
          leadingIcon={PlusIcon}
          onClick={() => {
            setIsAdding(true);
          }}
        >
          Add product
        </Button>
      </div>

      <StatCards stats={stats} />

      <SurfaceCard
        title="Products & stock"
        action={
          <div className="flex items-center gap-2">
            <SearchInput
              label="Search products"
              placeholder="Search name, SKU, or barcode"
              value={query}
              onChange={setQuery}
            />
            <Select
              aria-label="Category"
              value={category}
              onChange={(key) => {
                if (key !== null) setCategory(String(key));
              }}
              triggerClassName="min-w-40"
            >
              <SelectItem id={ALL} textValue="All categories">
                All categories
              </SelectItem>
              {categories.map((name) => (
                <SelectItem key={name} id={name} textValue={name}>
                  {name}
                </SelectItem>
              ))}
            </Select>
          </div>
        }
      >
        <div className="overflow-hidden rounded-xl border border-separator-border">
          <Table aria-label="Inventory" size="sm">
            <TableHeader>
              <TableColumn id="name" isRowHeader>
                Product
              </TableColumn>
              <TableColumn id="category">Category</TableColumn>
              <TableColumn id="price">Price</TableColumn>
              <TableColumn id="quantity">In stock</TableColumn>
              <TableColumn id="reorder">Reorder at</TableColumn>
              <TableColumn id="expires">Expires</TableColumn>
              <TableColumn id="status">Status</TableColumn>
              <TableColumn id="actions">Actions</TableColumn>
            </TableHeader>
            <TableBody items={visible} renderEmptyState={() => 'No products match your search'}>
              {(item) => {
                const status = STATUS_META[stockStatus(item)];

                return (
                  <TableRow id={item.id}>
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        <ProductThumb
                          src={item.imageUrl}
                          alt={item.name}
                          className="size-8 shrink-0 rounded-lg"
                        />
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate text-body-2-medium text-text-primary">
                            {item.name}
                          </span>
                          <span className="truncate font-mono text-caption-2-regular text-text-tertiary">
                            {item.sku}
                            {item.barcode !== null ? ` · ${item.barcode}` : ''}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="text-text-secondary">{item.category}</span>
                    </TableCell>
                    <TableCell>
                      <span className="tabular-nums">{formatMoney(item.priceCents)}</span>
                    </TableCell>
                    <TableCell>
                      <span className="tabular-nums">
                        {formatCount(item.quantity)} {item.unit}
                      </span>
                    </TableCell>
                    <TableCell>
                      <span className="text-text-secondary tabular-nums">
                        {formatCount(item.reorderLevel)} {item.unit}
                      </span>
                    </TableCell>
                    <TableCell>
                      <ExpiryCell expiresOn={item.expiresOn} today={today} />
                    </TableCell>
                    <TableCell>
                      <Chip variant="caption" color={status.color}>
                        {status.label}
                      </Chip>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="secondary"
                          size="xs"
                          leadingIcon={PlusIcon}
                          onClick={() => {
                            setRestockTargetId(item.id);
                          }}
                        >
                          Restock
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          iconOnly
                          leadingIcon={HistoryIcon}
                          aria-label={`View history for ${item.name}`}
                          onClick={() => {
                            setHistoryModalItemId(item.id);
                          }}
                        />
                        <Button
                          variant="ghost"
                          size="xs"
                          iconOnly
                          leadingIcon={TrashIcon}
                          aria-label={`Delete ${item.name}`}
                          onClick={() => {
                            setDeleteTargetId(item.id);
                          }}
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              }}
            </TableBody>
          </Table>
        </div>
      </SurfaceCard>

      <AddItemModal
        isOpen={isAdding}
        onClose={() => {
          setIsAdding(false);
        }}
        onAdd={addItem}
      />

      <RestockItemModal
        item={restockTarget}
        onClose={() => {
          setRestockTargetId(null);
        }}
        onRestock={(input) => {
          restockItem(input);
        }}
      />

      <ProductHistoryModal
        item={historyTarget}
        entries={historyEntries}
        onClose={() => {
          setHistoryModalItemId(null);
        }}
        onOpenRestock={(target) => {
          setRestockTargetId(target.id);
        }}
        onResetRestock={(itemId, entryId) => {
          resetRestock(itemId, entryId);
        }}
      />

      <DeleteProductModal
        item={deleteTarget}
        onClose={() => {
          setDeleteTargetId(null);
        }}
        onConfirmDelete={(target) => {
          removeLine(target.id);
          deleteItem(target.id);
        }}
      />
    </div>
  );
}
