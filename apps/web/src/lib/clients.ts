import "server-only";

export interface Client {
  id: string;
  kind: "individual" | "company";
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  owner: { userId: string; name: string | null; email: string } | null;
  sourceLeadId: string | null;
  contacts: number;
  properties: number;
  createdAt: string;
  updatedAt: string;
}

export interface Contact {
  id: string;
  clientId: string;
  name: string;
  role: string | null;
  phone: string | null;
  email: string | null;
  isPrimary: boolean;
}

export interface Property {
  id: string;
  clientId: string;
  label: string | null;
  propertyType: string | null;
  configuration: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  locality: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  notes: string | null;
}

export interface ClientDetail extends Client {
  contactList: Contact[];
  propertyList: Property[];
}

export interface ClientPage {
  items: Client[];
  nextCursor: string | null;
}

/** "12 Lake View Road, Anna Nagar, Chennai, Tamil Nadu 600040" from whichever parts exist. */
export function addressText(p: Property): string | null {
  const tail = [p.region, p.postalCode].filter((x): x is string => Boolean(x)).join(" ");
  const parts = [p.addressLine1, p.addressLine2, p.locality, p.city, tail].filter(
    (x): x is string => typeof x === "string" && x !== "",
  );
  return parts.length > 0 ? parts.join(", ") : null;
}
