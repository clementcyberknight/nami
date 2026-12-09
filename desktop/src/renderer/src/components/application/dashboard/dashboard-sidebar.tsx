"use client";

import { useId, useState, type ComponentType, type ReactNode } from "react";
import { cx } from "@/utils/cx";

/**
 * BoardUI sidebar, trimmed to what Maya needs: a title row with the collapse
 * control and one flat list of primary rows. The shipped component's user
 * menu, quick search, team card, Support/Settings rows and tabs are removed.
 *
 * Collapsing morphs like the original: the panel width animates while labels
 * blur, fade and shrink away; the icons stay pinned in place.
 */

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export interface DashboardNavItem {
  key: string;
  label: string;
  icon: IconComponent;
}

/** Collapsible text slot: blurs + fades + shrinks away when the rail closes. */
function Collapsible({ collapsed, children, className }: { collapsed: boolean; children: ReactNode; className?: string }) {
  return (
    <span
      className={cx(
        "flex min-w-0 items-center overflow-hidden transition-[max-width,opacity,filter] duration-300 ease-in-out",
        collapsed ? "max-w-0 opacity-0 blur-[3px]" : "max-w-full opacity-100 blur-0",
        className,
      )}
    >
      {children}
    </span>
  );
}

function NavItem({
  icon: Icon,
  label,
  isSelected,
  collapsed,
  onSelect,
}: {
  icon: IconComponent;
  label: string;
  isSelected: boolean;
  collapsed: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={isSelected ? "page" : undefined}
      aria-label={label}
      title={collapsed ? label : undefined}
      className={cx(
        "flex cursor-pointer items-center overflow-hidden rounded-2lg p-2 text-start outline-none",
        "transition-[width,background-color] duration-300 ease-in-out",
        "focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-inset",
        collapsed ? "w-9" : "w-full",
        isSelected ? "bg-background-secondary-default" : "hover:bg-background-primary-hover",
      )}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <Icon
          className={cx("size-5 shrink-0", isSelected ? "text-foreground-icon-primary" : "text-foreground-icon-secondary")}
          aria-hidden
        />
        <Collapsible collapsed={collapsed} className="min-w-0 flex-1">
          <span className={cx("truncate text-body-medium", isSelected ? "text-text-primary" : "text-text-secondary")}>
            {label}
          </span>
        </Collapsible>
      </span>
    </button>
  );
}

/** A titled group under the primary rows, folded away in the collapsed rail. */
export interface DashboardNavSection {
  title: string;
  items: readonly DashboardNavItem[];
  /** Shown under the title while there are no rows. */
  emptyLabel: string;
}

function NavSection({
  section,
  selected,
  onSelect,
  collapsed,
}: {
  section: DashboardNavSection;
  selected: string;
  onSelect: (key: string) => void;
  collapsed: boolean;
}) {
  const titleId = useId();
  return (
    <div
      inert={collapsed || undefined}
      className={cx(
        "grid w-full transition-[grid-template-rows,opacity] duration-300 ease-in-out motion-reduce:transition-none",
        collapsed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div role="group" aria-labelledby={titleId} className="flex w-full flex-col gap-1">
          <p id={titleId} className="ps-2 pb-1 text-body-medium whitespace-nowrap text-text-tertiary">
            {section.title}
          </p>
          {section.items.length === 0 ? (
            <p className="ps-2 text-body-regular whitespace-nowrap text-text-tertiary">{section.emptyLabel}</p>
          ) : (
            section.items.map((item) => (
              <NavItem
                key={item.key}
                icon={item.icon}
                label={item.label}
                isSelected={selected === item.key}
                collapsed={false}
                onSelect={() => onSelect(item.key)}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export interface DashboardSidebarProps {
  /** Text at the top of the panel. */
  title: string;
  items: readonly DashboardNavItem[];
  /** A titled group a little below the rows. */
  section?: DashboardNavSection;
  /** Optional footer action pinned to the bottom (e.g. Settings). */
  footerAction?: { readonly label: string; readonly icon: IconComponent; readonly onClick: () => void };
  /** Key of the current row. */
  selected: string;
  onSelect: (key: string) => void;
  /** Icon for the collapse control. */
  toggleIcon: IconComponent;
  className?: string;
}

export function DashboardSidebar({
  title,
  items,
  section,
  footerAction,
  selected,
  onSelect,
  toggleIcon: ToggleIcon,
  className,
}: DashboardSidebarProps) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside
      className={cx(
        "flex h-full shrink-0 flex-col gap-3 overflow-hidden border-e border-separator-border bg-background-primary-default p-3",
        "transition-[width] duration-300 ease-in-out",
        collapsed ? "w-[60px]" : "w-[260px]",
        className,
      )}
    >
      <div className={cx("flex h-9 items-center", collapsed ? "justify-center" : "justify-between ps-2")}>
        <Collapsible collapsed={collapsed} className={cx(collapsed && "hidden")}>
          <span className="font-display text-title-3-semibold whitespace-nowrap text-text-primary">{title}</span>
        </Collapsible>
        <button
          type="button"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((current) => !current)}
          className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-foreground-icon-tertiary outline-none transition-colors duration-150 hover:bg-background-primary-hover hover:text-foreground-icon-secondary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <ToggleIcon className="size-5" aria-hidden />
        </button>
      </div>

      <nav aria-label="Primary" className="flex w-full flex-col gap-1">
        {items.map((item) => (
          <NavItem
            key={item.key}
            icon={item.icon}
            label={item.label}
            isSelected={selected === item.key}
            collapsed={collapsed}
            onSelect={() => onSelect(item.key)}
          />
        ))}
      </nav>

      {section !== undefined && (
        <div className="pt-3">
          <NavSection section={section} selected={selected} onSelect={onSelect} collapsed={collapsed} />
        </div>
      )}

      {footerAction !== undefined && (
        <div className="mt-auto border-t border-separator-border pt-2">
          <NavItem
            icon={footerAction.icon}
            label={footerAction.label}
            isSelected={false}
            collapsed={collapsed}
            onSelect={footerAction.onClick}
          />
        </div>
      )}
    </aside>
  );
}
