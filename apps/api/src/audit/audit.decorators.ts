import { SetMetadata } from "@nestjs/common";

export const AUDIT_ENTITY = "designos:audit-entity";

export interface AuditEntityOptions {
  /** Entity type recorded on the audit event, e.g. "tenant_setting". */
  type: string;
  /** Store the handler result as `after` (opt in; never for responses containing secrets). */
  captureResult?: boolean;
}

export const AuditEntity = (options: AuditEntityOptions): MethodDecorator =>
  SetMetadata(AUDIT_ENTITY, options);
