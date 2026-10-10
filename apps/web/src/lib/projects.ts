import "server-only";
import { formatMoney, type Locale } from "@designos/i18n";

export interface Project {
  id: string;
  name: string;
  status: "planning" | "design" | "execution" | "on_hold" | "completed" | "cancelled";
  client: {
    id: string;
    name: string;
    kind: "individual" | "company";
    phone: string | null;
    email: string | null;
  };
  property: {
    id: string;
    label: string | null;
    propertyType: string | null;
    configuration: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    locality: string | null;
    city: string | null;
    region: string | null;
    postalCode: string | null;
    latitude: number | null;
    longitude: number | null;
  } | null;
  /** Decimal text in `areaUnit` (sqft or sqm). */
  carpetArea: string | null;
  builtUpArea: string | null;
  areaUnit: string;
  budgetMinMinor: number | null;
  budgetMaxMinor: number | null;
  budgetCurrency: string | null;
  stylePreferences: string[];
  scope: string | null;
  sourceLeadId: string | null;
  members: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetail extends Project {
  team: { userId: string; name: string | null; email: string; role: "lead" | "member" }[];
}

export interface ProjectPage {
  items: Project[];
  nextCursor: string | null;
}

export const PROJECT_STATUS_TONE = {
  planning: "neutral",
  design: "neutral",
  execution: "warn",
  on_hold: "warn",
  completed: "good",
  cancelled: "bad",
} as const;

/** "12 Lake View Road, Anna Nagar, Chennai" from whichever parts of the property's address exist. */
export function propertyAddress(p: NonNullable<Project["property"]>): string | null {
  const tail = [p.region, p.postalCode].filter((x): x is string => Boolean(x)).join(" ");
  const parts = [p.addressLine1, p.addressLine2, p.locality, p.city, tail].filter(
    (x): x is string => typeof x === "string" && x !== "",
  );
  return parts.length > 0 ? parts.join(", ") : null;
}

/** "₹15,00,000 – ₹25,00,000", "From …", "Up to …", or null when the project has no budget. */
export function projectBudget(
  project: Pick<Project, "budgetMinMinor" | "budgetMaxMinor" | "budgetCurrency">,
  locale: Locale,
  t: (key: "budgetFrom" | "budgetUpTo", values: { amount: string }) => string,
): string | null {
  const currency = project.budgetCurrency;
  if (!currency) return null;
  const min = project.budgetMinMinor === null ? null : formatMoney(project.budgetMinMinor, currency, locale);
  const max = project.budgetMaxMinor === null ? null : formatMoney(project.budgetMaxMinor, currency, locale);
  if (min && max) return min === max ? min : `${min} – ${max}`;
  if (min) return t("budgetFrom", { amount: min });
  if (max) return t("budgetUpTo", { amount: max });
  return null;
}
