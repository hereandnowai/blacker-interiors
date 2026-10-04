import { applyDecorators, Body } from "@nestjs/common";
import { ApiBody, ApiResponse } from "@nestjs/swagger";
import { z } from "zod";
import { ZodValidationPipe } from "./zod.js";

/** JSON Schema (draft 2020-12, valid inside OpenAPI 3.1) generated from the same Zod schema that validates requests. */
export const toSchema = (schema: z.ZodType): Record<string, unknown> =>
  z.toJSONSchema(schema, { target: "draft-2020-12", io: "output", unrepresentable: "any" });

export const ZodBody = (schema: z.ZodType): ParameterDecorator => Body(new ZodValidationPipe(schema));
export const ApiZodBody = (schema: z.ZodType): MethodDecorator =>
  ApiBody({ schema: toSchema(schema) as never });
export const ApiZodResponse = (status: number, schema: z.ZodType, description = "OK"): MethodDecorator =>
  applyDecorators(ApiResponse({ status, description, schema: toSchema(schema) }));
