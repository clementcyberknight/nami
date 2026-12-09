import type { ComponentType } from "react";
import { Chip } from "@/components/base/badges/chip";
import { cx } from "@/utils/cx";

/**
 * BoardUI stat cards, trimmed to the plain variant (icon tile, label, value,
 * delta chip). The footer and sparkline variants and their demo data are
 * removed; callers always pass their own `stats`.
 */

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export interface Stat {
  icon: IconComponent;
  label: string;
  value: string;
  delta: string;
  deltaColor: "lime" | "rose" | "neutral";
}

function PlainStatCard({ stat }: { stat: Stat }) {
  return (
    <section className="flex h-[132px] min-w-0 flex-col items-start justify-between rounded-2xl border border-border-button-default bg-background-primary-default p-4">
      <span className="flex items-center rounded-md bg-background-secondary-default p-1.5">
        <stat.icon className="size-5 shrink-0 text-foreground-icon-primary" aria-hidden />
      </span>
      <div className="flex w-full flex-col gap-0.5">
        <p className="w-full text-body-medium text-text-secondary">{stat.label}</p>
        <div className="flex w-full flex-wrap items-center gap-2">
          <p className="text-title-1-medium whitespace-nowrap text-text-primary tabular-nums">{stat.value}</p>
          <Chip variant="bold" color={stat.deltaColor}>
            {stat.delta}
          </Chip>
        </div>
      </div>
    </section>
  );
}

export function StatCards({ stats, className }: { stats: readonly Stat[]; className?: string }) {
  return (
    <div className={cx("grid w-full grid-cols-2 gap-4 lg:grid-cols-4", className)}>
      {stats.map((stat) => (
        <PlainStatCard key={stat.label} stat={stat} />
      ))}
    </div>
  );
}
