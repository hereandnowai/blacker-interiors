import type { INestApplication } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";

export function buildOpenApi(app: INestApplication): Record<string, unknown> {
  const config = new DocumentBuilder()
    .setTitle("DesignOS API")
    .setDescription(
      "Tenant resolution: custom hostname first, then /t/{slug} on the platform domain (the prefix is stripped before routing). Errors: { error: { code, message, details?, requestId } }.",
    )
    .setVersion("0.1.0")
    .setOpenAPIVersion("3.1.0")
    .addBearerAuth()
    .build();
  return SwaggerModule.createDocument(app, config) as unknown as Record<string, unknown>;
}
