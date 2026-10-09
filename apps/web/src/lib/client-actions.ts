"use server";

import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi, type WriteMethod } from "@/lib/api";
import type { ClientErrorKey, ClientField, ClientFormState, InlineFormState } from "@/lib/client-form-state";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const API_FIELD: Record<string, ClientField> = {
  name: "name",
  phone: "phone",
  email: "email",
  notes: "notes",
  ownerUserId: "ownerUserId",
};

interface ApiError {
  error?: { code?: string; details?: unknown };
}

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/** Creates or updates a client. The form comes back with what was typed and a message per field when it is refused. */
export async function saveClient(_previous: ClientFormState, formData: FormData): Promise<ClientFormState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || (id !== "" && !UUID.test(id))) notFound();
  const base = `/t/${slug}/clients`;
  const returnTo = id ? `${base}/${id}/edit` : `${base}/new`;
  const values: Record<string, string> = {};
  for (const key of ["kind", "name", "phone", "email", "notes", "ownerUserId"])
    values[key] = read(formData, key);
  if (values.name === "") return { errors: { name: "nameRequired", form: "summary" }, values };

  // On create, empty fields are left out; on update they are sent as null so that clearing a field clears it.
  const body: Record<string, unknown> = {
    name: values.name,
    kind: values.kind === "company" ? "company" : "individual",
  };
  for (const key of ["phone", "email", "notes"]) {
    if (values[key]) body[key] = values[key];
    else if (id) body[key] = null;
  }
  if (formData.has("ownerUserId")) {
    if (values.ownerUserId) body.ownerUserId = values.ownerUserId;
    else if (id) body.ownerUserId = null;
  }
  const result = await rawApi<{ id: string }>(id ? `/clients/${id}` : "/clients", slug, {
    method: id ? "PATCH" : "POST",
    body,
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  if (result.status === 200 || result.status === 201) {
    revalidatePath(base, "layout");
    redirect(`${base}/${(result.body as { id: string }).id}`);
  }
  if (result.status === 404) notFound();
  const error = (result.body as ApiError).error;
  if (result.status === 403) {
    const missing = (error?.details as { missing?: string[] } | undefined)?.missing ?? [];
    if (missing.includes("clients.read_all"))
      return { errors: { ownerUserId: "assignForbidden", form: "summary" }, values };
    forbidden();
  }
  if (result.status === 400) {
    const fieldErrors: ClientFormState["errors"] = {};
    if (error?.code === "invalid_phone") fieldErrors.phone = "phoneInvalid";
    else if (error?.code === "invalid_owner") fieldErrors.ownerUserId = "ownerInvalid";
    else if (Array.isArray(error?.details)) {
      for (const issue of error.details as { path?: string }[]) {
        const field = API_FIELD[(issue.path ?? "").split(".")[0] ?? ""];
        if (field) fieldErrors[field] = byField(field);
      }
    }
    if (Object.keys(fieldErrors).length > 0) return { errors: { ...fieldErrors, form: "summary" }, values };
  }
  return { errors: { form: "generic" }, values };
}

function byField(field: ClientField): ClientErrorKey {
  switch (field) {
    case "name":
      return "nameRequired";
    case "phone":
      return "phoneInvalid";
    case "email":
      return "emailInvalid";
    case "ownerUserId":
      return "ownerInvalid";
    default:
      return "tooLong";
  }
}

/** Sends one change and returns to the client's page; a refusal the API can explain comes back as an error key. */
async function change(
  slug: string,
  clientId: string,
  method: WriteMethod,
  path: string,
  body?: Record<string, unknown>,
): Promise<InlineFormState> {
  const page = `/t/${slug}/clients/${clientId}`;
  const result = await rawApi<{ id: string }>(path, slug, { method, ...(body ? { body } : {}) });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status >= 200 && result.status < 300) {
    revalidatePath(`/t/${slug}/clients`, "layout");
    redirect(page);
  }
  // Removed by someone else in the meantime: the page will show that.
  if (result.status === 404 && method === "DELETE") redirect(page);
  if (result.status === 404) notFound();
  const error = (result.body as ApiError).error;
  if (error?.code === "invalid_phone") return { error: "phoneInvalid" };
  const paths = Array.isArray(error?.details)
    ? (error.details as { path?: string }[]).map((d) => d.path ?? "")
    : [];
  if (paths.includes("email")) return { error: "emailInvalid" };
  if (paths.includes("name")) return { error: "nameRequired" };
  if (paths.includes("label") || (error?.details as { field?: string } | undefined)?.field === "label")
    return { error: "propertyEmpty" };
  if (paths.length > 0) return { error: "tooLong" };
  return { error: "generic" };
}

const target = (formData: FormData, needsItem: boolean): { slug: string; clientId: string; id: string } => {
  const slug = read(formData, "slug");
  const clientId = read(formData, "clientId");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(clientId) || (needsItem ? !UUID.test(id) : id !== "" && !UUID.test(id)))
    notFound();
  return { slug, clientId, id };
};

/** Adds a contact, or updates the one named by `id`. Empty fields clear what was there. */
export async function saveContact(_previous: InlineFormState, formData: FormData): Promise<InlineFormState> {
  const { slug, clientId, id } = target(formData, false);
  const name = read(formData, "name");
  if (name === "") return { error: "nameRequired" };
  const body: Record<string, unknown> = { name };
  for (const key of ["role", "phone", "email"]) {
    const value = read(formData, key);
    if (value) body[key] = value;
    else if (id) body[key] = null;
  }
  if (formData.get("isPrimary") === "on") body.isPrimary = true;
  return change(
    slug,
    clientId,
    id ? "PATCH" : "POST",
    id ? `/contacts/${id}` : `/clients/${clientId}/contacts`,
    body,
  );
}

export async function makePrimaryContact(formData: FormData): Promise<void> {
  const { slug, clientId, id } = target(formData, true);
  await change(slug, clientId, "PATCH", `/contacts/${id}`, { isPrimary: true });
  redirect(`/t/${slug}/clients/${clientId}`);
}

export async function deleteContact(formData: FormData): Promise<void> {
  const { slug, clientId, id } = target(formData, true);
  await change(slug, clientId, "DELETE", `/contacts/${id}`);
  redirect(`/t/${slug}/clients/${clientId}`);
}

const PROPERTY_TEXT = [
  "label",
  "propertyType",
  "configuration",
  "addressLine1",
  "addressLine2",
  "locality",
  "city",
  "region",
  "postalCode",
  "notes",
] as const;

/** Adds a property, or updates the one named by `id`. */
export async function saveProperty(_previous: InlineFormState, formData: FormData): Promise<InlineFormState> {
  const { slug, clientId, id } = target(formData, false);
  const body: Record<string, unknown> = {};
  for (const key of PROPERTY_TEXT) {
    const value = read(formData, key);
    if (value) body[key] = value;
    else if (id) body[key] = null;
  }
  if (!body.label && !body.addressLine1 && !body.locality && !body.city) return { error: "propertyEmpty" };
  return change(
    slug,
    clientId,
    id ? "PATCH" : "POST",
    id ? `/properties/${id}` : `/clients/${clientId}/properties`,
    body,
  );
}

export async function deleteProperty(formData: FormData): Promise<void> {
  const { slug, clientId, id } = target(formData, true);
  await change(slug, clientId, "DELETE", `/properties/${id}`);
  redirect(`/t/${slug}/clients/${clientId}`);
}

/** Deletes a client with its contacts and properties (the API checks who may, and audits it). */
export async function deleteClient(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const base = `/t/${slug}/clients`;
  const result = await rawApi<{ id: string }>(`/clients/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401)
    redirect(`/auth/login?returnTo=${encodeURIComponent(`${base}/${id}`)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200 && result.status !== 404) throw new Error("The client could not be deleted");
  revalidatePath(base, "layout");
  redirect(base);
}
