import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from '@/components/base/table/table';
import { formatCount, formatMoney } from '../format';
import type { TopProduct } from '../types';
import { DashboardCard } from './DashboardCard';

export function TopProductsCard({ products }: { readonly products: readonly TopProduct[] }) {
  return (
    <DashboardCard title="Top selling products">
      <div className="overflow-hidden rounded-xl bg-background-primary-default">
        <Table aria-label="Top selling products" size="sm">
          <TableHeader>
            <TableColumn id="name" isRowHeader>
              Product
            </TableColumn>
            <TableColumn id="units">Sold</TableColumn>
            <TableColumn id="revenue">Revenue</TableColumn>
          </TableHeader>
          <TableBody items={products} renderEmptyState={() => 'No sales yet'}>
            {(product) => (
              <TableRow id={product.id}>
                <TableCell>
                  <div className="flex flex-col">
                    <span className="text-body-medium text-text-primary">{product.name}</span>
                    <span className="text-body-2-regular text-text-tertiary">{product.category}</span>
                  </div>
                </TableCell>
                <TableCell>
                  <span className="tabular-nums">{formatCount(product.unitsSold)}</span>
                </TableCell>
                <TableCell>
                  <span className="tabular-nums">{formatMoney(product.revenueCents)}</span>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </DashboardCard>
  );
}
