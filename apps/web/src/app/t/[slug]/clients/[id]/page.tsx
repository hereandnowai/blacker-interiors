import { LEAD_PROPERTY_TYPES } from "@designos/config";
import { INTL_TAG, type Locale } from "@designos/i18n";
import {
  Badge,
  buttonClass,
  Card,
  DescriptionList,
  Field,
  focusRing,
  inputClass,
  PageHeader,
} from "@designos/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { PortalAccess, type PortalAccessView } from "@/components/portal-access";
import { apiFetch, getMe, rawApi } from "@/lib/api";
import {
  deleteClient,
  deleteContact,
  deleteProperty,
  makePrimaryContact,
  saveContact,
  saveProperty,
} from "@/lib/client-actions";
import { addressText, type ClientDetail, type Contact, type Property } from "@/lib/clients";
import { memberLabel } from "@/lib/leads";
import { PROJECT_STATUS_TONE, type ProjectPage } from "@/lib/projects";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("clients"))("title") };
}

/** One client: how to reach them, who looks after them, the people to talk to and the properties the work is for. */
export default async function ClientPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const base = `/t/${slug}/clients`;
  const returnTo = `${base}/${id}`;
  const t = await getTranslations("clients");
  const tl = await getTranslations("leads");
  const locale = (await getLocale()) as Locale;
  const me = await getMe(slug, returnTo);
  const client = await apiFetch<ClientDetail>(`/clients/${encodeURIComponent(id)}`, {
    tenant: slug,
    returnTo,
  });
  const canWrite = me.permissions.includes("clients.write");
  const tp = await getTranslations("projects");
  const projects = me.permissions.includes("projects.read")
    ? await apiFetch<ProjectPage>(`/projects?clientId=${client.id}&limit=50`, { tenant: slug, returnTo })
    : null;
  const when = new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "medium", timeStyle: "short" });
  // The client's own page (the portal): how they stand with it. If the answer does not come, the card is left out.
  const tpa = await getTranslations("portalAccess");
  const portalAnswer = await rawApi<PortalAccessView>(`/clients/${client.id}/portal`, slug);
  const portal = portalAnswer?.status === 200 ? (portalAnswer.body as PortalAccessView) : null;
  const notSet = <span className="font-normal text-muted">{t("notSet")}</span>;
  const ltr = (value: string | null) => (value ? <span dir="ltr">{value}</span> : notSet);
  const messages = {
    nameRequired: t("errors.nameRequired"),
    phoneInvalid: t("errors.phoneInvalid"),
    emailInvalid: t("errors.emailInvalid"),
    tooLong: t("errors.tooLong"),
    propertyEmpty: t("errors.propertyEmpty"),
    generic: t("errors.generic"),
  };
  const hidden = (itemId?: string) => (
    <>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="clientId" value={client.id} />
      {itemId ? <input type="hidden" name="id" value={itemId} /> : null}
    </>
  );
  const summary = `inline-flex min-h-11 cursor-pointer items-center rounded font-semibold text-ink-soft ${focusRing}`;
  const text = (
    name: string,
    label: string,
    key: string,
    value: string | null,
    maxLength: number,
    hint?: string,
  ) => (
    <Field label={label} htmlFor={`${key}-${name}`}>
      <input
        id={`${key}-${name}`}
        name={name}
        defaultValue={value ?? ""}
        maxLength={maxLength}
        autoComplete="off"
        aria-describedby={hint ? `${key}-${name}-hint` : undefined}
        className={inputClass}
      />
      {hint ? (
        <p id={`${key}-${name}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      ) : null}
    </Field>
  );

  const contactFields = (key: string, contact?: Contact) => (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        {text("name", t("contactName"), key, contact?.name ?? null, 200)}
        {text("role", t("contactRole"), key, contact?.role ?? null, 80, t("contactRoleHint"))}
        {text("phone", t("contactPhone"), key, contact?.phone ?? null, 32)}
        {text("email", t("contactEmail"), key, contact?.email ?? null, 254)}
      </div>
      {contact ? null : (
        <label className="flex min-h-11 items-center gap-2 text-ink">
          <input type="checkbox" name="isPrimary" className={`size-4 accent-accent ${focusRing}`} />
          {t("main")}
        </label>
      )}
      <button type="submit" className={`${buttonClass("secondary")} self-start`}>
        {t("saveContact")}
      </button>
    </>
  );
  const propertyFields = (key: string, property?: Property) => (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        {text("label", t("propertyLabel"), key, property?.label ?? null, 120, t("propertyLabelHint"))}
        <Field label={t("propertyType")} htmlFor={`${key}-propertyType`}>
          <select
            id={`${key}-propertyType`}
            name="propertyType"
            defaultValue={property?.propertyType ?? ""}
            className={inputClass}
          >
            <option value="">{t("notSet")}</option>
            {LEAD_PROPERTY_TYPES.map((p) => (
              <option key={p} value={p}>
                {tl(`propertyTypes.${p}`)}
              </option>
            ))}
          </select>
        </Field>
        {text("configuration", t("configuration"), key, property?.configuration ?? null, 60)}
        {text("addressLine1", t("addressLine1"), key, property?.addressLine1 ?? null, 200)}
        {text("addressLine2", t("addressLine2"), key, property?.addressLine2 ?? null, 200)}
        {text("locality", t("locality"), key, property?.locality ?? null, 120)}
        {text("city", t("city"), key, property?.city ?? null, 120)}
        {text("region", t("region"), key, property?.region ?? null, 120)}
        {text("postalCode", t("postalCode"), key, property?.postalCode ?? null, 20)}
      </div>
      {text("notes", t("propertyNotes"), key, property?.notes ?? null, 2000)}
      <button type="submit" className={`${buttonClass("secondary")} self-start`}>
        {t("saveProperty")}
      </button>
    </>
  );
  const removal = (action: (formData: FormData) => Promise<void>, itemId: string, name: string) => (
    <details className="text-sm">
      <summary aria-label={t("removeLabel", { name })} className={summary}>
        {t("removeItem")}
      </summary>
      <form action={action} className="mt-1">
        {hidden(itemId)}
        <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
          {t("removeYes")}
        </button>
      </form>
    </details>
  );

  return (
    <>
      <Link
        href={base}
        className={`mb-3 inline-flex min-h-11 items-center rounded text-sm font-semibold text-ink-soft underline-offset-4 hover:underline ${focusRing}`}
      >
        {t("back")}
      </Link>
      <PageHeader
        title={client.name}
        actions={
          <>
            <Badge>{t(`kinds.${client.kind}`)}</Badge>
            {canWrite ? (
              <Link href={`${base}/${client.id}/edit`} className={buttonClass("primary")}>
                {t("edit")}
              </Link>
            ) : null}
          </>
        }
      />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-5">
          <Card>
            <h2 className="mb-4 text-lg font-bold text-ink">{t("details")}</h2>
            <DescriptionList
              items={[
                { label: t("phone"), value: ltr(client.phone) },
                { label: t("email"), value: ltr(client.email) },
                { label: t("owner"), value: client.owner ? memberLabel(client.owner) : t("unassigned") },
                {
                  label: t("added"),
                  value: <time dateTime={client.createdAt}>{when.format(new Date(client.createdAt))}</time>,
                },
              ]}
            />
            {client.sourceLeadId && me.permissions.includes("leads.read") ? (
              <p className="mt-4 text-sm text-ink-soft">
                {t("fromLead")}{" "}
                <Link
                  href={`/t/${slug}/leads/${client.sourceLeadId}`}
                  className={`rounded font-semibold underline underline-offset-4 ${focusRing}`}
                >
                  {t("openLead")}
                </Link>
              </p>
            ) : null}
          </Card>
          <Card>
            <h2 className="mb-2 text-lg font-bold text-ink">{t("notes")}</h2>
            {client.notes ? <p className="whitespace-pre-line text-ink">{client.notes}</p> : <p>{notSet}</p>}
          </Card>
          {me.permissions.includes("clients.delete") ? (
            <details className="rounded-xl border border-line bg-surface p-5">
              <summary className={`cursor-pointer rounded font-semibold text-bad ${focusRing}`}>
                {t("delete")}
              </summary>
              <p className="mt-3 text-ink-soft">{t("deleteConfirm")}</p>
              <form action={deleteClient} className="mt-4">
                <input type="hidden" name="slug" value={slug} />
                <input type="hidden" name="id" value={client.id} />
                <button type="submit" className={buttonClass("secondary", "border-bad text-bad")}>
                  {t("deleteYes")}
                </button>
              </form>
            </details>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          {projects ? (
            <Card aria-labelledby="client-projects">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
                <h2 id="client-projects" className="text-lg font-bold text-ink">
                  {tp("forClient")}
                </h2>
                {me.permissions.includes("projects.write") ? (
                  <Link
                    href={`/t/${slug}/projects/new?client=${client.id}`}
                    className={buttonClass("secondary")}
                  >
                    {tp("addForClient")}
                  </Link>
                ) : null}
              </div>
              {projects.items.length === 0 ? (
                <p className="text-muted">{tp("forClientEmpty")}</p>
              ) : (
                <ul className="flex flex-col">
                  {projects.items.map((project) => (
                    <li
                      key={project.id}
                      className="flex flex-wrap items-center gap-2 border-t border-line py-3 first:border-t-0"
                    >
                      <Link
                        href={`/t/${slug}/projects/${project.id}`}
                        className={`rounded font-semibold text-ink underline underline-offset-4 ${focusRing}`}
                      >
                        {project.name}
                      </Link>
                      <Badge tone={PROJECT_STATUS_TONE[project.status]}>
                        {tp(`statuses.${project.status}`)}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ) : null}
          {portal ? (
            <Card aria-labelledby="client-portal">
              <h2 id="client-portal" className="mb-2 text-lg font-bold text-ink">
                {tpa("title")}
              </h2>
              <PortalAccess
                key={`${String(portal.sessions)}:${String(portal.openLinks)}`}
                slug={slug}
                clientId={client.id}
                access={portal}
                canWrite={canWrite}
                lastSeen={portal.lastSeenAt ? when.format(new Date(portal.lastSeenAt)) : null}
              />
            </Card>
          ) : null}
          <Card aria-labelledby="client-contacts">
            <h2 id="client-contacts" className="mb-2 text-lg font-bold text-ink">
              {t("contactsTitle")}
            </h2>
            {client.contactList.length === 0 ? (
              <p className="text-muted">{t("contactsEmpty")}</p>
            ) : (
              <ul className="flex flex-col">
                {client.contactList.map((contact) => (
                  <li
                    key={contact.id}
                    className="flex flex-col gap-1 border-t border-line py-3 first:border-t-0"
                  >
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">
                      {contact.name}
                      {contact.isPrimary ? <Badge tone="good">{t("main")}</Badge> : null}
                    </p>
                    {contact.role ? <p className="text-sm text-ink-soft">{contact.role}</p> : null}
                    <p className="text-sm text-ink-soft">
                      {[contact.phone, contact.email].filter(Boolean).map((value, index) => (
                        <span key={value} dir="ltr">
                          {index > 0 ? " · " : ""}
                          {value}
                        </span>
                      ))}
                    </p>
                    {canWrite ? (
                      <div className="flex flex-wrap items-start gap-x-4">
                        {contact.isPrimary ? null : (
                          <form action={makePrimaryContact}>
                            {hidden(contact.id)}
                            <button
                              type="submit"
                              aria-label={t("makeMainLabel", { name: contact.name })}
                              className={buttonClass("ghost")}
                            >
                              {t("makeMain")}
                            </button>
                          </form>
                        )}
                        <details className="text-sm">
                          <summary aria-label={t("editLabel", { name: contact.name })} className={summary}>
                            {t("editItem")}
                          </summary>
                          <ActionForm
                            action={saveContact}
                            messages={messages}
                            className="mt-2 flex flex-col gap-4"
                          >
                            {hidden(contact.id)}
                            {contactFields(`contact-${contact.id}`, contact)}
                          </ActionForm>
                        </details>
                        {removal(deleteContact, contact.id, contact.name)}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {canWrite ? (
              <details className="mt-4 rounded-lg border border-line p-4">
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("addContact")}
                </summary>
                <ActionForm action={saveContact} messages={messages} className="mt-4 flex flex-col gap-4">
                  {hidden()}
                  {contactFields("contact-new")}
                </ActionForm>
              </details>
            ) : null}
          </Card>

          <Card aria-labelledby="client-properties">
            <h2 id="client-properties" className="mb-2 text-lg font-bold text-ink">
              {t("propertiesTitle")}
            </h2>
            {client.propertyList.length === 0 ? (
              <p className="text-muted">{t("propertiesEmpty")}</p>
            ) : (
              <ul className="flex flex-col">
                {client.propertyList.map((property) => {
                  const name = property.label ?? addressText(property) ?? t("unnamedProperty");
                  const kind = [
                    property.propertyType ? tl(`propertyTypes.${property.propertyType}`) : null,
                    property.configuration,
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <li
                      key={property.id}
                      className="flex flex-col gap-1 border-t border-line py-3 first:border-t-0"
                    >
                      <p className="font-semibold text-ink">{name}</p>
                      {kind ? <p className="text-sm text-ink-soft">{kind}</p> : null}
                      {property.label && addressText(property) ? (
                        <p className="text-sm text-ink-soft">{addressText(property)}</p>
                      ) : null}
                      {property.notes ? <p className="text-sm text-ink-soft">{property.notes}</p> : null}
                      {canWrite ? (
                        <div className="flex flex-wrap items-start gap-x-4">
                          <details className="text-sm">
                            <summary aria-label={t("editLabel", { name })} className={summary}>
                              {t("editItem")}
                            </summary>
                            <ActionForm
                              action={saveProperty}
                              messages={messages}
                              className="mt-2 flex flex-col gap-4"
                            >
                              {hidden(property.id)}
                              {propertyFields(`property-${property.id}`, property)}
                            </ActionForm>
                          </details>
                          {removal(deleteProperty, property.id, name)}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            {canWrite ? (
              <details className="mt-4 rounded-lg border border-line p-4">
                <summary className={`cursor-pointer rounded font-semibold text-ink ${focusRing}`}>
                  {t("addProperty")}
                </summary>
                <ActionForm action={saveProperty} messages={messages} className="mt-4 flex flex-col gap-4">
                  {hidden()}
                  {propertyFields("property-new")}
                </ActionForm>
              </details>
            ) : null}
          </Card>
        </div>
      </div>
    </>
  );
}
