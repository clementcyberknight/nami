import { Chip } from '@/components/base/badges/chip';
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from '@/components/base/table/table';
import { formatMoney, formatTime } from '../format';
import type { RecentSale } from '../types';
import { DashboardCard } from './DashboardCard';

const PAYMENT_LABEL = { card: 'Card', cash: 'Cash' } as const;

export function RecentSalesCard({ sales }: { readonly sales: readonly RecentSale[] }) {
  return (
    <DashboardCard title="Recent sales">
      <div className="overflow-hidden rounded-xl bg-background-primary-default">
        <Table aria-label="Recent sales" size="sm">
          <TableHeader>
            <TableColumn id="order" isRowHeader>
              Order
            </TableColumn>
            <TableColumn id="time">Time</TableColumn>
            <TableColumn id="payment">Payment</TableColumn>
            <TableColumn id="total">Total</TableColumn>
          </TableHeader>
          <TableBody items={sales} renderEmptyState={() => 'No sales yet'}>
            {(sale) => (
              <TableRow id={sale.id}>
                <TableCell>
                  <div className="flex flex-col">
                    <span className="text-body-medium text-text-primary tabular-nums">{sale.orderNumber}</span>
                    <span className="text-body-2-regular text-text-tertiary">
                      {sale.itemCount} {sale.itemCount === 1 ? 'item' : 'items'}
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  <span className="tabular-nums">{formatTime(sale.soldAt)}</span>
                </TableCell>
                <TableCell>
                  <Chip variant="caption" color="neutral">
                    {PAYMENT_LABEL[sale.payment]}
                  </Chip>
                </TableCell>
                <TableCell>
                  <span className="tabular-nums">{formatMoney(sale.totalCents)}</span>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </DashboardCard>
  );
}
