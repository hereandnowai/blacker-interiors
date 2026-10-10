import "server-only";
import { INTL_TAG, type Locale } from "@designos/i18n";
import { apiFetch } from "@/lib/api";
import type { CatalogItem } from "@/lib/catalog";
import type { StockLocation } from "@/lib/stock";
import type { Vendor } from "@/lib/vendors";

/** What a firm buys rather than builds: offered first on an order. */
const BOUGHT = ["material", "finish", "hardware", "accessory", "appliance"];

/**
 * What the order form chooses from: the vendors that are switched on, the catalogue's items (what is bought
 * first), the places stock is kept, and the projects the reader can see (the newest hundred).
 */
export async function orderFormData(o: {
  slug: string;
  returnTo: string;
  locale: Locale;
  permissions: string[];
}) {
  const opts = { tenant: o.slug, returnTo: o.returnTo };
  const [workspace, vendors, items, places, projects] = await Promise.all([
    apiFetch<{ baseCurrency: string; region: string }>("/tenant", opts),
    apiFetch<{ items: Vendor[] }>("/vendors?show=active", opts),
    apiFetch<{ items: CatalogItem[] }>("/catalog/items?show=active&limit=500", opts),
    apiFetch<{ items: StockLocation[] }>("/stock/locations", opts),
    o.permissions.includes("projects.read")
      ? apiFetch<{ items: { id: string; name: string }[] }>("/projects?limit=100", opts)
      : Promise.resolve({ items: [] }),
  ]);
  return {
    currency: workspace.baseCurrency,
    region: workspace.region,
    vendors: vendors.items,
    items: items.items.sort(
      (a, b) =>
        Number(!BOUGHT.includes(a.category)) - Number(!BOUGHT.includes(b.category)) ||
        a.name.localeCompare(b.name, INTL_TAG[o.locale]),
    ),
    places: places.items,
    projects: projects.items,
  };
}
