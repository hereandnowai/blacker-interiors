"use server";

import { parseMoneyToMinor } from "@designos/i18n";
import { revalidatePath } from "next/cache";
import { forbidden, notFound, redirect } from "next/navigation";
import { rawApi } from "@/lib/api";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const AREA = /^\d{1,9}(\.\d{1,3})?$/;
const STATUSES = ["planning", "design", "execution", "on_hold", "completed", "cancelled"];

/** What a project form gets back when it could not be saved: a key under `projects.errors` or `leads.convert.errors`. */
export interface ProjectFormState {
  error?: string;
}

interface ApiError {
  error?: { code?: string; details?: unknown };
}

const read = (formData: FormData, key: string): string => {
  const v = formData.get(key);
  return typeof v === "string" ? v.trim() : "";
};

/**
 * Creates a project for a client, or updates the one named by `id`. Areas are typed in the workspace's unit and sent
 * as text; amounts are typed in its currency and sent in minor units. On success the project's page opens.
 */
export async function saveProject(
  _previous: ProjectFormState,
  formData: FormData,
): Promise<ProjectFormState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const clientId = read(formData, "clientId");
  if (!SLUG.test(slug) || (id !== "" && !UUID.test(id)) || (id === "" && !UUID.test(clientId))) notFound();
  const base = `/t/${slug}/projects`;
  const returnTo = id ? `${base}/${id}/edit` : `${base}/new?client=${clientId}`;
  const name = read(formData, "name");
  if (name === "") return { error: "nameRequired" };

  // On create, empty fields are left out; on update they are sent as null so that clearing a field clears it.
  const body: Record<string, unknown> = { name };
  if (!id) body.clientId = clientId;
  const put = (key: string, value: string | number | null): void => {
    if (value !== null && value !== "") body[key] = value;
    else if (id) body[key] = null;
  };
  const propertyId = read(formData, "propertyId");
  if (propertyId !== "" && !UUID.test(propertyId)) return { error: "propertyInvalid" };
  put("propertyId", propertyId);
  const status = read(formData, "status");
  if (STATUSES.includes(status)) body.status = status;
  for (const key of ["carpetArea", "builtUpArea"] as const) {
    const value = read(formData, key);
    if (value !== "" && !AREA.test(value)) return { error: "areaInvalid" };
    put(key, value);
  }
  const tenant = await rawApi<{ baseCurrency: string }>("/tenant", slug);
  if (!tenant || tenant.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  if (tenant.status !== 200) forbidden();
  const currency = (tenant.body as { baseCurrency: string }).baseCurrency;
  const amounts: (number | null)[] = [];
  for (const key of ["budgetMin", "budgetMax"] as const) {
    const value = read(formData, key);
    const minor = value === "" ? null : parseMoneyToMinor(value, currency);
    if (value !== "" && minor === null) return { error: "budgetInvalid" };
    amounts.push(minor);
    put(`${key}Minor`, minor);
  }
  const [min, max] = amounts;
  if (min != null && max != null && min > max) return { error: "budgetOrder" };
  body.stylePreferences = formData.getAll("styles").filter((v): v is string => typeof v === "string");
  put("scope", read(formData, "scope"));

  const result = await rawApi<{ id: string }>(id ? `/projects/${id}` : "/projects", slug, {
    method: id ? "PATCH" : "POST",
    body,
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  if (result.status === 200 || result.status === 201) {
    revalidatePath(`/t/${slug}`, "layout");
    redirect(`${base}/${(result.body as { id: string }).id}`);
  }
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  const code = (result.body as ApiError).error?.code;
  if (code === "invalid_property") return { error: "propertyInvalid" };
  if (code === "invalid_client") return { error: "clientInvalid" };
  return { error: code === "validation_failed" ? "tooLong" : "generic" };
}

/** Deletes a project (the API checks who may, and audits it) and returns to the list. */
export async function deleteProject(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const base = `/t/${slug}/projects`;
  const result = await rawApi<{ id: string }>(`/projects/${id}`, slug, { method: "DELETE" });
  if (!result || result.status === 401)
    redirect(`/auth/login?returnTo=${encodeURIComponent(`${base}/${id}`)}`);
  if (result.status === 403) forbidden();
  if (result.status !== 200 && result.status !== 404) throw new Error("The project could not be deleted");
  revalidatePath(`/t/${slug}`, "layout");
  redirect(base);
}

/** Puts someone on the project's team, or makes someone already on it the project lead. */
export async function setProjectMember(
  _previous: ProjectFormState,
  formData: FormData,
): Promise<ProjectFormState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const userId = read(formData, "userId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(userId)) notFound();
  const page = `/t/${slug}/projects/${id}`;
  const role = formData.get("asLead") === "on" || read(formData, "role") === "lead" ? "lead" : "member";
  const result = await rawApi<{ id: string }>(`/projects/${id}/members`, slug, {
    method: "POST",
    body: { userId, role },
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  if (result.status === 200) {
    revalidatePath(`/t/${slug}`, "layout");
    redirect(page);
  }
  return { error: (result.body as ApiError).error?.code === "invalid_member" ? "memberInvalid" : "generic" };
}

/** The same, from a plain button on the team list. */
export async function makeProjectLead(formData: FormData): Promise<void> {
  await setProjectMember({}, formData);
  redirect(`/t/${read(formData, "slug")}/projects/${read(formData, "id")}`);
}

export async function removeProjectMember(formData: FormData): Promise<void> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  const userId = read(formData, "userId");
  if (!SLUG.test(slug) || !UUID.test(id) || !UUID.test(userId)) notFound();
  const page = `/t/${slug}/projects/${id}`;
  const result = await rawApi<{ id: string }>(`/projects/${id}/members/${userId}`, slug, {
    method: "DELETE",
  });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 403) forbidden();
  revalidatePath(`/t/${slug}`, "layout");
  // Whoever takes themselves off a project they could only see as a member no longer has a page to return to.
  const still = await rawApi<{ id: string }>(`/projects/${id}`, slug);
  redirect(still?.status === 200 ? page : `/t/${slug}/projects`);
}

/**
 * Turns a won lead into a client, a property and a project, and opens the project. `client` is either
 * "new:individual", "new:company" or the id of an existing client.
 */
export async function convertLead(
  _previous: ProjectFormState,
  formData: FormData,
): Promise<ProjectFormState> {
  const slug = read(formData, "slug");
  const id = read(formData, "id");
  if (!SLUG.test(slug) || !UUID.test(id)) notFound();
  const page = `/t/${slug}/leads/${id}`;
  const projectName = read(formData, "projectName");
  if (projectName === "") return { error: "nameRequired" };
  const client = read(formData, "client");
  const body: Record<string, unknown> = { projectName };
  if (UUID.test(client)) body.clientId = client;
  else body.clientKind = client === "new:company" ? "company" : "individual";
  const result = await rawApi<{ projectId: string }>(`/leads/${id}/convert`, slug, { method: "POST", body });
  if (!result || result.status === 401) redirect(`/auth/login?returnTo=${encodeURIComponent(page)}`);
  if (result.status === 200) {
    revalidatePath(`/t/${slug}`, "layout");
    redirect(`/t/${slug}/projects/${(result.body as { projectId: string }).projectId}`);
  }
  if (result.status === 403) forbidden();
  if (result.status === 404) notFound();
  const code = (result.body as ApiError).error?.code;
  if (code === "lead_not_won") return { error: "notWon" };
  if (code === "already_converted") return { error: "already" };
  if (code === "invalid_client") return { error: "clientInvalid" };
  return { error: "generic" };
}
