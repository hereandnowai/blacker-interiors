import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import {
  deleteDocuments,
  getDocument,
  requestDocument,
  type DocumentKind,
  type DocumentRow,
  type TenantTx,
} from "@designos/db";
import { LOCALES, type Locale } from "@designos/i18n/locales";
import type { ObjectStore } from "@designos/integrations-storage";
import { createHash } from "node:crypto";
import type { Response } from "express";
import { z } from "zod";
import type { JobQueue } from "../imports/job-queue.js";
import { hashStable } from "../quotes/quote-pdf.js";
import { requestContext } from "../tenancy/tenant-context.js";
import { TenantDb } from "../tenancy/tenant-db.service.js";
import { JOB_QUEUE, STORAGE } from "../tokens.js";

/** In which language to print (the workspace's own unless given). */
export const printRequest = z.object({ locale: z.enum(LOCALES).optional() }).strict();
export const printedView = z.object({
  id: z.uuid(),
  /** `pending` while the worker is printing it, `ready` when the file can be fetched, `failed` when it could not be made. */
  status: z.enum(["pending", "ready", "failed"]),
  locale: z.enum(LOCALES),
  /** The name the downloaded file gets. */
  fileName: z.string(),
  bytes: z.number().int().nullable(),
  pages: z.number().int().nullable(),
  sha256: z.string().nullable(),
});
export type PrintedView = z.infer<typeof printedView>;

/** "RCT-26-27-0001-en.pdf": the name a downloaded file gets. Only plain characters, whatever the number holds. */
export const printedFileName = (number: string, locale: string, fallback: string): string =>
  `${number.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || fallback}-${locale}.pdf`;

/**
 * Printed documents of the kinds kept in `app.documents` (ADR-0003): asking for one, saying where it stands, and
 * handing out the file. The caller decides who may see the thing and what the document says; this does the part
 * that is the same for every kind. The same thing, language and content asked for again is the same document; a
 * stored file that is gone or changed is forgotten, so that asking again prints it afresh.
 */
@Injectable()
export class PrintedDocuments {
  constructor(
    @Inject(TenantDb) private readonly tdb: TenantDb,
    @Inject(JOB_QUEUE) private readonly queue: JobQueue,
    @Inject(STORAGE) private readonly storage: ObjectStore,
  ) {}

  view(document: DocumentRow, fileName: string): PrintedView {
    return {
      id: document.id,
      status: document.status,
      locale: document.locale as Locale,
      fileName,
      bytes: document.bytes,
      pages: document.pages,
      sha256: document.sha256,
    };
  }

  /** Keeps what is to be printed and hands it to the worker, unless the very same document is there already. */
  async request(
    tx: TenantTx,
    o: { kind: DocumentKind; entityId: string; locale: Locale; input: object },
  ): Promise<DocumentRow> {
    const tenantId = requestContext.requireTenant().id;
    const { document, queued } = await requestDocument(tx, {
      tenantId,
      userId: requestContext.require().principal?.userId ?? null,
      kind: o.kind,
      entityId: o.entityId,
      locale: o.locale,
      input: o.input as Record<string, unknown>,
      inputHash: hashStable(o.input),
    });
    if (queued) {
      try {
        // Inside the transaction: if the queue cannot take the job, nothing was asked for and it can be tried again.
        await this.queue.enqueue("document-pdf", { tenantId, documentId: document.id });
      } catch {
        throw new ServiceUnavailableException({
          code: "queue_unavailable",
          message: "The PDF could not be started right now. Please try again in a moment.",
        });
      }
    }
    return document;
  }

  /** The document of this thing with this id; "not found" for one of another thing or kind. */
  async find(tx: TenantTx, kind: DocumentKind, entityId: string, documentId: string): Promise<DocumentRow> {
    const document = await getDocument(tx, documentId);
    if (document?.kind !== kind || document.entityId !== entityId)
      throw new NotFoundException({ code: "not_found", message: "Document not found" });
    return document;
  }

  /** The file of a document that is ready, checked against its checksum, as a download named `fileName`. */
  async send(res: Response, document: DocumentRow, fileName: string): Promise<StreamableFile> {
    if (document.status !== "ready" || !document.objectKey) {
      throw new ConflictException({ code: "not_ready", message: "The PDF is not ready yet" });
    }
    const file = await this.storage.get(document.objectKey).catch(() => {
      throw new ServiceUnavailableException({
        code: "storage_unavailable",
        message: "The PDF cannot be read right now. Please try again in a moment.",
      });
    });
    if (!file || createHash("sha256").update(file.body).digest("hex") !== document.sha256) {
      // The file is gone or is not what was stored: forget the document, so that asking again prints it afresh.
      const stale = await this.tdb.run((tx) =>
        deleteDocuments(tx, { kind: document.kind, entityId: document.entityId, id: document.id }),
      );
      await Promise.all(stale.map((key) => this.storage.delete(key).catch(() => undefined)));
      throw new NotFoundException({ code: "file_missing", message: "The PDF has to be made again" });
    }
    // Set only on success so that error responses keep the JSON content type of the common error shape.
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.body);
  }
}
