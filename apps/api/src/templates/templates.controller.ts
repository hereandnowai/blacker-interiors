import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import {
  BUILTIN_TEMPLATE_KEYS,
  TEMPLATE_CHANNELS,
  templateBodiesSchema,
  templateNameSchema,
} from "@designos/config";
import {
  createMessageTemplate,
  deleteMessageTemplate,
  getMessageTemplates,
  updateMessageTemplate,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions, TenantMember } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const idParam = new ZodValidationPipe(z.uuid());

const text = z.string().optional();
const templateResponse = z.object({
  id: z.uuid(),
  channel: z.enum(TEMPLATE_CHANNELS),
  /** Set for a built-in template: its name and wording come from the translations unless given here. */
  key: z.enum(BUILTIN_TEMPLATE_KEYS).nullable(),
  name: z.string().nullable(),
  /** The workspace's own text per language. */
  bodies: z.object({ en: text, ta: text, ar: text, hi: text }),
  active: z.boolean(),
  position: z.number().int(),
});
const templateList = z.object({ items: z.array(templateResponse) });

const createBody = z.object({ name: templateNameSchema, bodies: templateBodiesSchema }).strict();
const updateBody = z
  .object({
    /** `null` puts a built-in template back to its translated name. */
    name: templateNameSchema.nullable().optional(),
    /** A language set to `null` loses its own text; one left out keeps it. */
    bodies: templateBodiesSchema.optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((b) => b.name !== undefined || b.bodies !== undefined || b.active !== undefined, {
    message: "Nothing to change",
  });

type TemplateResponse = z.infer<typeof templateResponse>;

const refuse = (code: "name_required" | "text_required"): BadRequestException =>
  new BadRequestException({
    code,
    message:
      code === "name_required"
        ? "A template of your own needs a name"
        : "A template of your own needs a text in at least one language",
  });

/**
 * Message templates (PRD M15): the short texts staff send on WhatsApp from their own phone. Every member reads them,
 * since anyone who writes to a client may use one; changing them needs `templates.manage`. Every mutation is
 * audited by the interceptor in the same transaction.
 */
@ApiTags("message-templates")
@Controller("message-templates")
export class TemplatesController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  @TenantMember()
  @Get()
  @ApiZodResponse(200, templateList)
  async list(): Promise<z.infer<typeof templateList>> {
    const tenantId = requestContext.requireTenant().id;
    return { items: await this.tdb.run((tx) => getMessageTemplates(tx, tenantId)) };
  }

  @RequirePermissions("templates.manage")
  @AuditEntity({ type: "message_template", captureResult: true })
  @Post()
  @ApiZodBody(createBody)
  @ApiZodResponse(201, templateResponse, "Created")
  async create(@ZodBody(createBody) body: z.infer<typeof createBody>): Promise<TemplateResponse> {
    const tenantId = requestContext.requireTenant().id;
    const userId = requestContext.require().principal?.userId ?? null;
    const row = await this.tdb.run((tx) =>
      createMessageTemplate(tx, { tenantId, name: body.name, bodies: body.bodies, userId }),
    );
    if (row === "text_required") throw refuse(row);
    return row;
  }

  @RequirePermissions("templates.manage")
  @AuditEntity({ type: "message_template", captureResult: true })
  @Patch(":id")
  @ApiZodBody(updateBody)
  @ApiZodResponse(200, templateResponse)
  async update(
    @Param("id", idParam) id: string,
    @ZodBody(updateBody) body: z.infer<typeof updateBody>,
  ): Promise<TemplateResponse> {
    const row = await this.tdb.run((tx) =>
      updateMessageTemplate(tx, {
        id,
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.bodies !== undefined ? { bodies: body.bodies } : {}),
        ...(body.active !== undefined ? { active: body.active } : {}),
      }),
    );
    if (row === "not_found")
      throw new NotFoundException({ code: "not_found", message: "Template not found" });
    if (row === "name_required" || row === "text_required") throw refuse(row);
    return row;
  }

  @RequirePermissions("templates.manage")
  @AuditEntity({ type: "message_template" })
  @Delete(":id")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ id: z.uuid() }))
  async remove(@Param("id", idParam) id: string): Promise<{ id: string }> {
    const result = await this.tdb.run((tx) => deleteMessageTemplate(tx, id));
    if (result === "not_found")
      throw new NotFoundException({ code: "not_found", message: "Template not found" });
    if (result === "builtin") {
      throw new ConflictException({
        code: "builtin_template",
        message: "A built-in template cannot be deleted; switch it off instead",
      });
    }
    return { id };
  }
}
