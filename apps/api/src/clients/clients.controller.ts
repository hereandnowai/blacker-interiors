import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import {
  clientContacts,
  clientProperties,
  findClients,
  setPrimaryContact,
  type ClientRow,
  type ContactRow,
  type PropertyRow,
  type TenantTx,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { toE164 } from "../common/phone.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import {
  clientDetail,
  clientListQuery,
  clientPage,
  contactResponse,
  createClientBody,
  createContactBody,
  createPropertyBody,
  propertyResponse,
  updateClientBody,
  updateContactBody,
  updatePropertyBody,
  type ClientDetail,
  type ClientListQuery,
  type ClientResponse,
  type CreateClientBody,
  type CreateContactBody,
  type CreatePropertyBody,
  type UpdateClientBody,
  type UpdateContactBody,
  type UpdatePropertyBody,
} from "./clients.dto.js";

const idParam = new ZodValidationPipe(z.uuid());

const toResponse = (c: ClientRow): ClientResponse => ({
  ...c,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

/**
 * Clients, their contacts and their properties (PRD M2, Phase 1 S7). The access rule mirrors leads: `clients.read`
 * shows a user the clients they look after, `clients.read_all` every client; a client the caller may not see is
 * reported as not found. Handing a client to someone else needs `clients.read_all` (a manager). Contacts and
 * properties follow their client. Every mutation is audited by the interceptor in the same transaction.
 */
@ApiTags("clients")
@Controller()
export class ClientsController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private viewer(): { userId: string; seesAll: boolean } {
    const ctx = requestContext.require();
    return {
      userId: ctx.principal?.userId ?? "",
      seesAll: ctx.permissions?.has("clients.read_all") ?? false,
    };
  }

  private async visible(tx: TenantTx, id: string): Promise<ClientRow> {
    const v = this.viewer();
    const [client] = await findClients(tx, { id, ...(v.seesAll ? {} : { visibleToOwner: v.userId }) });
    if (!client) throw new NotFoundException({ code: "not_found", message: "Client not found" });
    return client;
  }

  private async region(tx: TenantTx): Promise<string> {
    const id = requestContext.requireTenant().id;
    const t = await tx.tenants.findUnique({ where: { id }, select: { region: true } });
    return t?.region.trim() ?? "";
  }

  private phone(raw: string | null | undefined, region: string): string | null | undefined {
    if (raw === undefined || raw === null) return raw;
    const e164 = toE164(raw, region);
    if (!e164) {
      throw new BadRequestException({
        code: "invalid_phone",
        message: "Enter a valid phone number, with the country code if it is outside your country",
        details: { field: "phone" },
      });
    }
    return e164;
  }

  private async assertMember(tx: TenantTx, userId: string): Promise<void> {
    const member = await tx.memberships.findFirst({
      where: { user_id: userId, status: "active" },
      select: { id: true },
    });
    if (!member) {
      throw new BadRequestException({
        code: "invalid_owner",
        message: "The owner must be an active member of this workspace",
        details: { field: "ownerUserId" },
      });
    }
  }

  private forbidOwnerChange(): never {
    throw new ForbiddenException({
      code: "missing_permission",
      message: "Missing permission",
      details: { missing: ["clients.read_all"] },
    });
  }

  private async detail(tx: TenantTx, id: string): Promise<ClientDetail> {
    const [client] = await findClients(tx, { id });
    if (!client) throw new Error("Saved client is not readable");
    return {
      ...toResponse(client),
      contactList: await clientContacts(tx, id),
      propertyList: await clientProperties(tx, { clientId: id }),
    };
  }

  /** A contact or property is returned on its own, so that the audit trail names it and not its client. */
  private async readContact(tx: TenantTx, clientId: string, id: string): Promise<ContactRow> {
    const found = (await clientContacts(tx, clientId)).find((c) => c.id === id);
    if (!found) throw new Error("Saved contact is not readable");
    return found;
  }

  private async readProperty(tx: TenantTx, id: string): Promise<PropertyRow> {
    const [found] = await clientProperties(tx, { id });
    if (!found) throw new Error("Saved property is not readable");
    return found;
  }

  @RequirePermissions("clients.read")
  @Get("clients")
  @ApiZodResponse(200, clientPage)
  async list(
    @Query(new ZodValidationPipe(clientListQuery)) q: ClientListQuery,
  ): Promise<z.infer<typeof clientPage>> {
    const v = this.viewer();
    let cursor: { at: Date; id: string } | undefined;
    if (q.cursor) {
      const [at, id] = Buffer.from(q.cursor, "base64url").toString("utf8").split("|");
      cursor = { at: new Date(at ?? ""), id: id ?? "" };
      if (Number.isNaN(cursor.at.getTime()) || !z.uuid().safeParse(cursor.id).success) {
        throw new BadRequestException({ code: "invalid_cursor", message: "Invalid cursor" });
      }
    }
    const rows = await this.tdb.run((tx) =>
      findClients(tx, {
        ...(v.seesAll ? {} : { visibleToOwner: v.userId }),
        ...(q.q ? { q: q.q } : {}),
        ...(q.kind ? { kind: q.kind } : {}),
        ...(cursor ? { cursor } : {}),
        limit: q.limit + 1,
      }),
    );
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      items: page.map(toResponse),
      nextCursor:
        rows.length > q.limit && last
          ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`).toString("base64url")
          : null,
    };
  }

  @RequirePermissions("clients.read")
  @Get("clients/:id")
  @ApiZodResponse(200, clientDetail)
  get(@Param("id", idParam) id: string): Promise<ClientDetail> {
    return this.tdb.run(async (tx) => {
      await this.visible(tx, id);
      return this.detail(tx, id);
    });
  }

  @RequirePermissions("clients.read", "clients.write")
  @AuditEntity({ type: "client" })
  @Post("clients")
  @ApiZodBody(createClientBody)
  @ApiZodResponse(201, clientDetail, "Created")
  async create(@ZodBody(createClientBody) body: CreateClientBody): Promise<ClientDetail> {
    const v = this.viewer();
    const tenantId = requestContext.requireTenant().id;
    // Someone who sees only their own clients creates clients for themselves.
    const owner = body.ownerUserId ?? (v.seesAll ? null : v.userId);
    if (owner !== null && owner !== v.userId && !v.seesAll) this.forbidOwnerChange();
    return this.tdb.run(async (tx) => {
      if (owner) await this.assertMember(tx, owner);
      const row = await tx.clients.create({
        data: {
          tenant_id: tenantId,
          kind: body.kind,
          name: body.name,
          phone: this.phone(body.phone, await this.region(tx)) ?? null,
          email: body.email?.toLowerCase() ?? null,
          notes: body.notes ?? null,
          owner_user_id: owner,
          created_by: v.userId,
        },
        select: { id: true },
      });
      return this.detail(tx, row.id);
    });
  }

  @RequirePermissions("clients.read", "clients.write")
  @AuditEntity({ type: "client" })
  @Patch("clients/:id")
  @ApiZodBody(updateClientBody)
  @ApiZodResponse(200, clientDetail)
  async update(
    @Param("id", idParam) id: string,
    @ZodBody(updateClientBody) body: UpdateClientBody,
  ): Promise<ClientDetail> {
    const v = this.viewer();
    return this.tdb.run(async (tx) => {
      const current = await this.visible(tx, id);
      if (body.ownerUserId !== undefined && body.ownerUserId !== (current.owner?.userId ?? null)) {
        if (!v.seesAll) this.forbidOwnerChange();
        if (body.ownerUserId) await this.assertMember(tx, body.ownerUserId);
      }
      const phone = this.phone(body.phone, await this.region(tx));
      await tx.clients.update({
        where: { id },
        data: {
          ...(body.kind !== undefined ? { kind: body.kind } : {}),
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(phone !== undefined ? { phone } : {}),
          ...(body.email !== undefined ? { email: body.email?.toLowerCase() ?? null } : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
          ...(body.ownerUserId !== undefined ? { owner_user_id: body.ownerUserId } : {}),
        },
        select: { id: true },
      });
      return this.detail(tx, id);
    });
  }

  /** Removes a client with its contacts and properties. */
  @RequirePermissions("clients.read", "clients.delete")
  @AuditEntity({ type: "client" })
  @Delete("clients/:id")
  @HttpCode(200)
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      await this.visible(tx, id);
      if ((await tx.projects.count({ where: { client_id: id } })) > 0) {
        throw new ConflictException({
          code: "client_has_projects",
          message: "This client has projects, so the client is kept",
        });
      }
      await tx.clients.delete({ where: { id }, select: { id: true } });
      return { id };
    });
  }

  @RequirePermissions("clients.read", "clients.write")
  @AuditEntity({ type: "contact" })
  @Post("clients/:id/contacts")
  @ApiZodBody(createContactBody)
  @ApiZodResponse(201, contactResponse, "Created")
  async addContact(
    @Param("id", idParam) clientId: string,
    @ZodBody(createContactBody) body: CreateContactBody,
  ): Promise<ContactRow> {
    const tenantId = requestContext.requireTenant().id;
    const userId = this.viewer().userId;
    return this.tdb.run(async (tx) => {
      await this.visible(tx, clientId);
      const row = await tx.contacts.create({
        data: {
          tenant_id: tenantId,
          client_id: clientId,
          name: body.name,
          role: body.role ?? null,
          phone: this.phone(body.phone, await this.region(tx)) ?? null,
          email: body.email?.toLowerCase() ?? null,
          created_by: userId,
        },
        select: { id: true },
      });
      if (body.isPrimary) await setPrimaryContact(tx, clientId, row.id);
      return this.readContact(tx, clientId, row.id);
    });
  }

  private async contact(tx: TenantTx, id: string): Promise<{ id: string; clientId: string }> {
    const row = await tx.contacts.findUnique({ where: { id }, select: { id: true, client_id: true } });
    if (!row) throw new NotFoundException({ code: "not_found", message: "Contact not found" });
    await this.visible(tx, row.client_id).catch(() => {
      throw new NotFoundException({ code: "not_found", message: "Contact not found" });
    });
    return { id: row.id, clientId: row.client_id };
  }

  @RequirePermissions("clients.read", "clients.write")
  @AuditEntity({ type: "contact" })
  @Patch("contacts/:id")
  @ApiZodBody(updateContactBody)
  @ApiZodResponse(200, contactResponse)
  async updateContact(
    @Param("id", idParam) id: string,
    @ZodBody(updateContactBody) body: UpdateContactBody,
  ): Promise<ContactRow> {
    return this.tdb.run(async (tx) => {
      const current = await this.contact(tx, id);
      const phone = this.phone(body.phone, await this.region(tx));
      await tx.contacts.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.role !== undefined ? { role: body.role } : {}),
          ...(phone !== undefined ? { phone } : {}),
          ...(body.email !== undefined ? { email: body.email?.toLowerCase() ?? null } : {}),
          ...(body.isPrimary === false ? { is_primary: false } : {}),
        },
        select: { id: true },
      });
      if (body.isPrimary) await setPrimaryContact(tx, current.clientId, id);
      return this.readContact(tx, current.clientId, id);
    });
  }

  @RequirePermissions("clients.read", "clients.write")
  @AuditEntity({ type: "contact" })
  @Delete("contacts/:id")
  @HttpCode(200)
  async removeContact(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      await this.contact(tx, id);
      await tx.contacts.delete({ where: { id }, select: { id: true } });
      return { id };
    });
  }

  @RequirePermissions("clients.read", "clients.write")
  @AuditEntity({ type: "property" })
  @Post("clients/:id/properties")
  @ApiZodBody(createPropertyBody)
  @ApiZodResponse(201, propertyResponse, "Created")
  async addProperty(
    @Param("id", idParam) clientId: string,
    @ZodBody(createPropertyBody) body: CreatePropertyBody,
  ): Promise<PropertyRow> {
    const tenantId = requestContext.requireTenant().id;
    const userId = this.viewer().userId;
    return this.tdb.run(async (tx) => {
      await this.visible(tx, clientId);
      const hasAddress = Boolean(body.addressLine1 ?? body.locality ?? body.city ?? body.postalCode);
      const row = await tx.properties.create({
        data: {
          tenant_id: tenantId,
          client_id: clientId,
          label: body.label ?? null,
          property_type: body.propertyType ?? null,
          configuration: body.configuration ?? null,
          address_line1: body.addressLine1 ?? null,
          address_line2: body.addressLine2 ?? null,
          locality: body.locality ?? null,
          city: body.city ?? null,
          region: body.region ?? null,
          postal_code: body.postalCode ?? null,
          // An address without a country is in the workspace's own country.
          country: body.country?.toUpperCase() ?? (hasAddress ? await this.region(tx) : null),
          latitude: body.latitude ?? null,
          longitude: body.longitude ?? null,
          notes: body.notes ?? null,
          created_by: userId,
        },
        select: { id: true },
      });
      return this.readProperty(tx, row.id);
    });
  }

  private async property(tx: TenantTx, id: string): Promise<{ id: string; clientId: string }> {
    const [row] = await clientProperties(tx, { id });
    if (!row) throw new NotFoundException({ code: "not_found", message: "Property not found" });
    await this.visible(tx, row.clientId).catch(() => {
      throw new NotFoundException({ code: "not_found", message: "Property not found" });
    });
    return { id: row.id, clientId: row.clientId };
  }

  @RequirePermissions("clients.read", "clients.write")
  @AuditEntity({ type: "property" })
  @Patch("properties/:id")
  @ApiZodBody(updatePropertyBody)
  @ApiZodResponse(200, propertyResponse)
  async updateProperty(
    @Param("id", idParam) id: string,
    @ZodBody(updatePropertyBody) body: UpdatePropertyBody,
  ): Promise<PropertyRow> {
    return this.tdb.run(async (tx) => {
      await this.property(tx, id);
      const set = <K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> =>
        value === undefined ? {} : ({ [key]: value } as Record<K, V>);
      const data = {
        ...set("label", body.label),
        ...set("property_type", body.propertyType),
        ...set("configuration", body.configuration),
        ...set("address_line1", body.addressLine1),
        ...set("address_line2", body.addressLine2),
        ...set("locality", body.locality),
        ...set("city", body.city),
        ...set("region", body.region),
        ...set("postal_code", body.postalCode),
        ...set("country", body.country === undefined ? undefined : (body.country?.toUpperCase() ?? null)),
        ...(body.latitude !== undefined
          ? { latitude: body.latitude, longitude: body.longitude ?? null }
          : {}),
        ...set("notes", body.notes),
      };
      try {
        await tx.properties.update({ where: { id }, data, select: { id: true } });
      } catch (err) {
        // The table refuses a property that no longer says where or what it is.
        if ((err as Error).message.includes("properties_not_empty")) {
          throw new BadRequestException({
            code: "validation_failed",
            message: "Keep a name, an address, a locality or a city on the property",
            details: { field: "label" },
          });
        }
        throw err;
      }
      return this.readProperty(tx, id);
    });
  }

  @RequirePermissions("clients.read", "clients.write")
  @AuditEntity({ type: "property" })
  @Delete("properties/:id")
  @HttpCode(200)
  async removeProperty(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      await this.property(tx, id);
      if ((await tx.projects.count({ where: { property_id: id } })) > 0) {
        throw new ConflictException({
          code: "property_has_projects",
          message: "A project is at this property, so the property is kept",
        });
      }
      await tx.properties.delete({ where: { id }, select: { id: true } });
      return { id };
    });
  }
}
