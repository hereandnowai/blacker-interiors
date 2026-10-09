import clsx from "clsx";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

/**
 * Primitives follow the shadcn/ui pattern (owned source, Tailwind classes) without the CLI. Rules for every component:
 * logical CSS properties only (ms/me/ps/pe/text-start), so layouts work in RTL; visible focus rings; no colour-only meaning;
 * design tokens only (ground, surface, tint, line, ink, muted, accent, good/warn/bad), never raw palette colours;
 * interactive targets are at least 44px tall.
 */

export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

type ButtonProps = ComponentPropsWithoutRef<"button"> & { variant?: "primary" | "secondary" | "ghost" };

const buttonBase = clsx(
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors",
  "disabled:cursor-not-allowed disabled:opacity-50",
  focusRing,
);
const buttonVariants = {
  // The accent may be a workspace's own colour, so hover darkens it instead of switching to a second fixed colour.
  primary: "bg-accent text-on-accent hover:brightness-90",
  secondary: "border border-line-strong bg-surface text-ink hover:bg-tint",
  ghost: "text-ink-soft hover:bg-tint",
} as const;

export const buttonClass = (variant: keyof typeof buttonVariants = "primary", extra?: string): string =>
  clsx(buttonBase, buttonVariants[variant], extra);

export function Button({ variant = "primary", className, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={clsx(buttonBase, buttonVariants[variant], className)} {...props} />;
}

export function Card({ className, ...props }: ComponentPropsWithoutRef<"section">) {
  return <section className={clsx("rounded-xl border border-line bg-surface p-5", className)} {...props} />;
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-[1.75rem] leading-tight font-bold tracking-tight text-ink">{title}</h1>
        {description ? <p className="mt-1 max-w-prose text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "good" | "warn" | "bad";
  children: ReactNode;
}) {
  const tones = {
    neutral: "bg-tint text-ink-soft",
    good: "bg-good-tint text-good",
    warn: "bg-warn-tint text-warn",
    bad: "bg-bad-tint text-bad",
  } as const;
  return (
    <span className={clsx("inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold", tones[tone])}>
      {children}
    </span>
  );
}

export function Table({
  caption,
  className,
  children,
}: {
  caption: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface">
      <table className={clsx("w-full border-collapse text-sm", className)}>
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  );
}

export const Th = (props: ComponentPropsWithoutRef<"th">) => (
  <th
    scope="col"
    className="border-b border-line bg-ground px-4 py-3 text-start font-semibold text-ink-soft"
    {...props}
  />
);
export const Td = (props: ComponentPropsWithoutRef<"td">) => (
  <td className="border-b border-line px-4 py-3 text-start align-top text-ink" {...props} />
);

/** Definition list for read-only fields; renders as stacked label/value pairs. */
export function DescriptionList({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
      {items.map((i) => (
        <div key={i.label}>
          <dt className="text-sm text-muted">{i.label}</dt>
          <dd className="mt-0.5 font-semibold text-ink">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-line-strong bg-surface p-8 text-center text-muted">
      {children}
    </p>
  );
}

export function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-sm font-semibold text-ink">
        {label}
      </label>
      {children}
    </div>
  );
}

export const inputClass = clsx(
  "min-h-11 rounded-lg border border-field bg-surface px-3 text-ink",
  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent",
);
