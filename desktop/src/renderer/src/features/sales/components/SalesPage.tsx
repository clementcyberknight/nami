import { useMemo, useState } from 'react';
import { StatCards, type Stat } from '@/components/application/dashboard/stat-cards';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Select, SelectItem } from '@/components/base/select/select';
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from '@/components/base/table/table';
import { useStoreOperations } from '@/features/operations';
import { formatCount, formatMoney, formatMoneyWhole } from '@/lib/format';
import type { Timeframe } from '@/lib/timeframe';
import { CardIcon, CashIcon, ReceiptIcon, RefundIcon, RevenueIcon } from '@/ui/icons';
import { SearchInput } from '@/ui/SearchInput';
import { SurfaceCard } from '@/ui/SurfaceCard';
import { TimeframeSelect } from '@/ui/TimeframeSelect';
import { getSampleSales } from '../sampleData';
import type { PaymentMethod, Sale } from '../types';
import { RefundSaleModal } from './RefundSaleModal';

const PAYMENT_FILTERS = ['all', 'card', 'cash', 'transfer', 'store_credit', 'split'] as const;
type PaymentFilter = (typeof PAYMENT_FILTERS)[number];

const PAYMENT_FILTER_LABELS: Readonly<Record<PaymentFilter, string>> = {
  all: 'All payments',
  card: 'Card',
  cash: 'Cash',
  transfer: 'Transfer',
  store_credit: 'Store Credit',
  split: 'Split',
};

const PAYMENT_LABELS: Readonly<Record<PaymentMethod, string>> = {
  card: 'Card',
  cash: 'Cash',
  transfer: 'Transfer',
  store_credit: 'Store Credit',
  split: 'Split',
};

const DATE_TIME = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function isPaymentFilter(value: unknown): value is PaymentFilter {
  return PAYMENT_FILTERS.some((filter) => filter === value);
}

function buildStats(sales: readonly Sale[]): Stat[] {
  const paid = sales.filter((sale) => sale.status === 'paid');
  const total = (list: readonly Sale[]) => list.reduce((sum, sale) => sum + sale.totalCents, 0);
  const revenue = total(paid);
  const cash = total(paid.filter((sale) => sale.payment === 'cash'));
  const nonCash = revenue - cash;
  const share = (part: number) => (revenue === 0 ? '0%' : `${String(Math.round((part / revenue) * 100))}%`);
  const refunds = sales.length - paid.length;
  return [
    { icon: RevenueIcon, label: 'Revenue', value: formatMoneyWhole(revenue), delta: `${formatCount(paid.length)} paid`, deltaColor: 'neutral' },
    {
      icon: ReceiptIcon,
      label: 'Orders',
      value: formatCount(sales.length),
      delta: `${formatCount(refunds)} refunded`,
      deltaColor: refunds > 0 ? 'rose' : 'neutral',
    },
    { icon: CardIcon, label: 'Card & Transfer', value: formatMoneyWhole(nonCash), delta: share(nonCash), deltaColor: 'neutral' },
    { icon: CashIcon, label: 'Cash', value: formatMoneyWhole(cash), delta: share(cash), deltaColor: 'neutral' },
  ];
}

export function SalesPage() {
  const { recordedSales, refundedSaleIds, refundSale } = useStoreOperations();
  const [timeframe, setTimeframe] = useState<Timeframe>('today');
  const [payment, setPayment] = useState<PaymentFilter>('all');
  const [query, setQuery] = useState('');
  const [refundTarget, setRefundTarget] = useState<Sale | null>(null);

  const sampleSales = useMemo(() => getSampleSales(timeframe, new Date()), [timeframe]);

  const sales = useMemo<readonly Sale[]>(() => {
    const merged = [...recordedSales, ...sampleSales];
    return merged.map((sale) =>
      refundedSaleIds.has(sale.id) ? { ...sale, status: 'refunded' } : sale,
    );
  }, [recordedSales, sampleSales, refundedSaleIds]);

  const stats = useMemo(() => buildStats(sales), [sales]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase().replace('#', '');
    return sales.filter(
      (sale) =>
        (payment === 'all' || sale.payment === payment) &&
        (needle === '' || sale.orderNumber.toLowerCase().includes(needle)),
    );
  }, [sales, payment, query]);

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-end">
        <TimeframeSelect value={timeframe} onChange={setTimeframe} />
      </div>

      <StatCards stats={stats} />

      <SurfaceCard
        title="Transactions"
        action={
          <div className="flex items-center gap-2">
            <SearchInput label="Search orders" placeholder="Search order #" value={query} onChange={setQuery} />
            <Select
              aria-label="Payment method"
              value={payment}
              onChange={(key) => {
                if (isPaymentFilter(key)) setPayment(key);
              }}
              triggerClassName="min-w-36"
            >
              {PAYMENT_FILTERS.map((filter) => (
                <SelectItem key={filter} id={filter} textValue={PAYMENT_FILTER_LABELS[filter]}>
                  {PAYMENT_FILTER_LABELS[filter]}
                </SelectItem>
              ))}
            </Select>
          </div>
        }
      >
        <div className="overflow-hidden rounded-xl border border-separator-border">
          <Table aria-label="Transactions" size="sm">
            <TableHeader>
              <TableColumn id="order" isRowHeader>
                Order
              </TableColumn>
              <TableColumn id="date">Date</TableColumn>
              <TableColumn id="items">Items</TableColumn>
              <TableColumn id="payment">Payment</TableColumn>
              <TableColumn id="status">Status</TableColumn>
              <TableColumn id="total">Total</TableColumn>
              <TableColumn id="actions">Action</TableColumn>
            </TableHeader>
            <TableBody items={visible} renderEmptyState={() => 'No transactions match your filters'}>
              {(sale) => (
                <TableRow id={sale.id}>
                  <TableCell>
                    <span className="tabular-nums">{sale.orderNumber}</span>
                  </TableCell>
                  <TableCell>
                    <span className="text-text-secondary tabular-nums">{DATE_TIME.format(new Date(sale.soldAt))}</span>
                  </TableCell>
                  <TableCell>
                    <span className="tabular-nums">{sale.itemCount}</span>
                  </TableCell>
                  <TableCell>
                    <Chip variant="caption" color="neutral">
                      {PAYMENT_LABELS[sale.payment]}
                    </Chip>
                  </TableCell>
                  <TableCell>
                    <Chip variant="caption" color={sale.status === 'paid' ? 'lime' : 'rose'}>
                      {sale.status === 'paid' ? 'Paid' : 'Refunded'}
                    </Chip>
                  </TableCell>
                  <TableCell>
                    <span className={sale.status === 'refunded' ? 'text-text-tertiary line-through tabular-nums' : 'tabular-nums'}>
                      {formatMoney(sale.totalCents)}
                    </span>
                  </TableCell>
                  <TableCell>
                    {sale.status === 'paid' ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        leadingIcon={RefundIcon}
                        onClick={() => {
                          setRefundTarget(sale);
                        }}
                      >
                        Refund
                      </Button>
                    ) : (
                      <span className="text-caption-1-regular text-text-tertiary">—</span>
                    )}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </SurfaceCard>

      <RefundSaleModal
        sale={refundTarget}
        onClose={() => {
          setRefundTarget(null);
        }}
        onConfirm={refundSale}
      />
    </div>
  );
}
