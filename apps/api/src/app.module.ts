import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { LoggerModule } from "nestjs-pino";
import { AiWorkerController } from "./ai/ai-worker.controller.js";
import { AiController } from "./ai/ai.controller.js";
import { ActivitiesController } from "./activities/activities.controller.js";
import { AuditInterceptor } from "./audit/audit.interceptor.js";
import { AccessGuard } from "./auth/access.guard.js";
import { AllExceptionsFilter } from "./common/http-exception.filter.js";
import { CatalogController } from "./catalog/catalog.controller.js";
import { ClientsController } from "./clients/clients.controller.js";
import { ConsentController } from "./consent/consent.controller.js";
import { CrmSettingsController } from "./crm/crm-settings.controller.js";
import { CoreModule } from "./core.module.js";
import { HealthController } from "./health/health.controller.js";
import { ImportsController } from "./imports/imports.controller.js";
import { LeadsController } from "./leads/leads.controller.js";
import { MapController } from "./map/map.controller.js";
import { MetricsController } from "./health/metrics.controller.js";
import { NotificationsController } from "./notifications/notifications.controller.js";
import { PipelineController } from "./pipeline/pipeline.controller.js";
import { MeController, PlatformController } from "./platform/platform.controller.js";
import { ProjectsController } from "./projects/projects.controller.js";
import { PublicEnquiryController } from "./public/enquiry.controller.js";
import { IntakeSettingsController } from "./public/intake-settings.controller.js";
import { LeadPlanVisitController } from "./public/lead-plan-visit.controller.js";
import { PortalAccessController } from "./portal/portal-access.controller.js";
import { PortalController } from "./portal/portal.controller.js";
import { PortalDesignController } from "./portal/portal-design.controller.js";
import { PortalProjectController } from "./portal/portal-project.controller.js";
import { PublicIntakeController } from "./public/intake.controller.js";
import { BillingSettingsController } from "./billing/billing-settings.controller.js";
import { ExportsController } from "./billing/exports.controller.js";
import { InvoicesController } from "./billing/invoices.controller.js";
import { PaymentsController } from "./billing/payments.controller.js";
import { ChangeOrdersController } from "./contracts/change-orders.controller.js";
import { ContractTemplatesController } from "./contracts/contract-templates.controller.js";
import { ContractsController } from "./contracts/contracts.controller.js";
import { LetterheadController } from "./letterhead/letterhead.controller.js";
import { PurchaseOrdersController } from "./procurement/purchase-orders.controller.js";
import { RequirementController } from "./procurement/requirement.controller.js";
import { RfqsController } from "./procurement/rfqs.controller.js";
import { ProductionOrdersController } from "./production/production-orders.controller.js";
import { ScheduleController } from "./schedule/schedule.controller.js";
import { DesignsController } from "./design/designs.controller.js";
import { FloorPlansController } from "./floorplan/floor-plans.controller.js";
import { PlanReadingsController } from "./floorplan/plan-readings.controller.js";
import { HandoverController } from "./site/handover.controller.js";
import { InspectionsController } from "./site/inspections.controller.js";
import { SiteItemsController } from "./site/site-items.controller.js";
import { SitePackController } from "./site/site-pack.controller.js";
import { SiteRequestsController } from "./site/site-requests.controller.js";
import { SiteController } from "./site/site.controller.js";
import { StockController } from "./procurement/stock.controller.js";
import { VendorsController } from "./procurement/vendors.controller.js";
import { QuotesController } from "./quotes/quotes.controller.js";
import { TemplatesController } from "./templates/templates.controller.js";
import { TenantController } from "./tenant/tenant.controller.js";
import { requestContext } from "./tenancy/tenant-context.js";

@Module({
  imports: [
    CoreModule,
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? "info",
        redact: ["req.headers.authorization", "req.headers.cookie", "res.headers['set-cookie']"],
        genReqId: (req) => (req.headers["x-request-id"] as string | undefined) ?? crypto.randomUUID(),
        customProps: () => {
          const ctx = requestContext.get();
          return { tenant: ctx?.tenant?.slug, requestId: ctx?.requestId };
        },
        autoLogging: { ignore: (req) => req.url === "/healthz" || req.url === "/readyz" },
      },
    }),
  ],
  controllers: [
    HealthController,
    MetricsController,
    TenantController,
    MeController,
    PlatformController,
    ConsentController,
    LeadsController,
    PipelineController,
    ActivitiesController,
    CrmSettingsController,
    MapController,
    PublicEnquiryController,
    PublicIntakeController,
    IntakeSettingsController,
    LeadPlanVisitController,
    PortalAccessController,
    PortalController,
    PortalDesignController,
    PortalProjectController,
    ImportsController,
    ClientsController,
    ProjectsController,
    NotificationsController,
    TemplatesController,
    CatalogController,
    QuotesController,
    LetterheadController,
    ContractsController,
    ChangeOrdersController,
    VendorsController,
    StockController,
    RequirementController,
    PurchaseOrdersController,
    RfqsController,
    ProductionOrdersController,
    ScheduleController,
    SiteController,
    SiteItemsController,
    InspectionsController,
    SiteRequestsController,
    HandoverController,
    FloorPlansController,
    PlanReadingsController,
    DesignsController,
    SitePackController,
    ContractTemplatesController,
    BillingSettingsController,
    InvoicesController,
    PaymentsController,
    ExportsController,
    AiController,
    AiWorkerController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
