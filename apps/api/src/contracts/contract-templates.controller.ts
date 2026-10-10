import {
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { contractClauseSchema, contractDocumentSchema, contractTemplateSchema } from "@designos/config";
import {
  createContractClause,
  createContractTemplate,
  deleteContractClause,
  deleteContractTemplate,
  findContractClauses,
  findContractTemplates,
  updateContractClause,
  updateContractTemplate,
  type ContractClauseRow,
  type ContractTemplateRow,
} from "@designos/db";
import { z } from "zod";
import { RequirePermissions } from "../auth/access.js";
import { AuditEntity } from "../audit/audit.decorators.js";
import { ApiZodBody, ApiZodResponse, ZodBody } from "../common/api-zod.js";
import { ZodValidationPipe } from "../common/zod.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";

const idParam = new ZodValidationPipe(z.uuid());

const templateView = z.object({
  id: z.uuid(),
  name: z.string(),
  /** The wording new contracts start with when no other is chosen. */
  isDefault: z.boolean(),
  content: contractDocumentSchema,
  updatedAt: z.iso.datetime(),
});
const templateList = z.object({ items: z.array(templateView) });
const clauseView = z.object({
  id: z.uuid(),
  title: z.string(),
  body: z.string(),
  updatedAt: z.iso.datetime(),
});
const clauseList = z.object({ items: z.array(clauseView) });

const toTemplate = (t: ContractTemplateRow): z.infer<typeof templateView> => ({
  ...t,
  updatedAt: t.updatedAt.toISOString(),
});
const toClause = (c: ContractClauseRow): z.infer<typeof clauseView> => ({
  ...c,
  updatedAt: c.updatedAt.toISOString(),
});

const nameTaken = (): ConflictException =>
  new ConflictException({ code: "name_taken", message: "Another template already has this name" });
const titleTaken = (): ConflictException =>
  new ConflictException({ code: "title_taken", message: "Another clause already has this title" });
const noTemplate = (): NotFoundException =>
  new NotFoundException({ code: "not_found", message: "Template not found" });
const noClause = (): NotFoundException =>
  new NotFoundException({ code: "not_found", message: "Clause not found" });

/**
 * Contract wording (PRD M9, Phase 4 S3): the templates new contracts start from and the library of clauses.
 * Whoever reads contracts reads these, to choose from; `contracts.templates.manage` keeps them. A template or a
 * clause is copied when it is used, so changing one never changes a contract. Every mutation is audited by the
 * interceptor.
 */
@ApiTags("contracts")
@Controller()
export class ContractTemplatesController {
  constructor(@Inject(TenantDb) private readonly tdb: TenantDb) {}

  private who() {
    return {
      tenantId: requestContext.requireTenant().id,
      userId: requestContext.require().principal?.userId ?? null,
    };
  }

  @RequirePermissions("contracts.read")
  @Get("contract-templates")
  @ApiZodResponse(200, templateList)
  async templates(): Promise<z.infer<typeof templateList>> {
    return this.tdb.run(async (tx) => ({ items: (await findContractTemplates(tx)).map(toTemplate) }));
  }

  @RequirePermissions("contracts.templates.manage")
  @AuditEntity({ type: "contract_template" })
  @Post("contract-templates")
  @ApiZodBody(contractTemplateSchema)
  @ApiZodResponse(201, templateView, "Created")
  async addTemplate(
    @ZodBody(contractTemplateSchema) body: z.infer<typeof contractTemplateSchema>,
  ): Promise<z.infer<typeof templateView>> {
    return this.tdb.run(async (tx) => {
      const made = await createContractTemplate(tx, {
        ...this.who(),
        name: body.name,
        content: body.content,
        ...(body.isDefault === undefined ? {} : { isDefault: body.isDefault }),
      });
      if (!made) throw nameTaken();
      const [template] = await findContractTemplates(tx, { id: made.id });
      if (!template) throw new Error("Created template is not readable");
      return toTemplate(template);
    });
  }

  /** Saves a template as a whole. Marking it as the default takes the mark from the one that had it. */
  @RequirePermissions("contracts.templates.manage")
  @AuditEntity({ type: "contract_template" })
  @Put("contract-templates/:id")
  @ApiZodBody(contractTemplateSchema)
  @ApiZodResponse(200, templateView)
  async saveTemplate(
    @Param("id", idParam) id: string,
    @ZodBody(contractTemplateSchema) body: z.infer<typeof contractTemplateSchema>,
  ): Promise<z.infer<typeof templateView>> {
    return this.tdb.run(async (tx) => {
      const result = await updateContractTemplate(tx, {
        id,
        name: body.name,
        content: body.content,
        ...(body.isDefault === undefined ? {} : { isDefault: body.isDefault }),
      });
      if (result === "taken") throw nameTaken();
      const [template] = await findContractTemplates(tx, { id });
      if (result === "missing" || !template) throw noTemplate();
      return toTemplate(template);
    });
  }

  @RequirePermissions("contracts.templates.manage")
  @AuditEntity({ type: "contract_template" })
  @Delete("contract-templates/:id")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ id: z.uuid() }))
  async removeTemplate(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      if (!(await deleteContractTemplate(tx, id))) throw noTemplate();
      return { id };
    });
  }

  @RequirePermissions("contracts.read")
  @Get("contract-clauses")
  @ApiZodResponse(200, clauseList)
  async clauses(): Promise<z.infer<typeof clauseList>> {
    return this.tdb.run(async (tx) => ({ items: (await findContractClauses(tx)).map(toClause) }));
  }

  @RequirePermissions("contracts.templates.manage")
  @AuditEntity({ type: "contract_clause" })
  @Post("contract-clauses")
  @ApiZodBody(contractClauseSchema)
  @ApiZodResponse(201, clauseView, "Created")
  async addClause(
    @ZodBody(contractClauseSchema) body: z.infer<typeof contractClauseSchema>,
  ): Promise<z.infer<typeof clauseView>> {
    return this.tdb.run(async (tx) => {
      const made = await createContractClause(tx, { ...this.who(), ...body });
      if (!made) throw titleTaken();
      const [clause] = await findContractClauses(tx, { id: made.id });
      if (!clause) throw new Error("Created clause is not readable");
      return toClause(clause);
    });
  }

  @RequirePermissions("contracts.templates.manage")
  @AuditEntity({ type: "contract_clause" })
  @Put("contract-clauses/:id")
  @ApiZodBody(contractClauseSchema)
  @ApiZodResponse(200, clauseView)
  async saveClause(
    @Param("id", idParam) id: string,
    @ZodBody(contractClauseSchema) body: z.infer<typeof contractClauseSchema>,
  ): Promise<z.infer<typeof clauseView>> {
    return this.tdb.run(async (tx) => {
      const result = await updateContractClause(tx, { id, ...body });
      if (result === "taken") throw titleTaken();
      const [clause] = await findContractClauses(tx, { id });
      if (result === "missing" || !clause) throw noClause();
      return toClause(clause);
    });
  }

  @RequirePermissions("contracts.templates.manage")
  @AuditEntity({ type: "contract_clause" })
  @Delete("contract-clauses/:id")
  @HttpCode(200)
  @ApiZodResponse(200, z.object({ id: z.uuid() }))
  async removeClause(@Param("id", idParam) id: string): Promise<{ id: string }> {
    return this.tdb.run(async (tx) => {
      if (!(await deleteContractClause(tx, id))) throw noClause();
      return { id };
    });
  }
}
