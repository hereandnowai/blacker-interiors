import { z } from "zod";

/**
 * The wording of a contract (PRD M9: templates with merge fields and a clause library; Phase 4 S3). A contract's
 * document is sections, each a heading and its clauses in plain text. A clause may name merge fields in double
 * braces, `{{client.name}}`, which are filled in from the contract when it is shown and for good when it goes out.
 * What a contract is worth, its payment schedule and the signature lines are not wording: they are added to the
 * document from the contract itself.
 */
export const MERGE_FIELDS = [
  "workspace.name",
  "client.name",
  "project.name",
  "property.address",
  "contract.number",
  "contract.date",
  "contract.total",
  "contract.total_words",
  "quote.number",
] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];
export type MergeValues = Partial<Record<MergeField, string>>;

export const CONTRACT_DOCUMENT_LIMITS = { sections: 40, clauses: 40, heading: 200, clause: 5000 };

const text = (max: number) => z.string().trim().min(1).max(max);

export const contractDocumentSchema = z
  .object({
    sections: z
      .array(
        z
          .object({
            heading: text(CONTRACT_DOCUMENT_LIMITS.heading),
            clauses: z.array(text(CONTRACT_DOCUMENT_LIMITS.clause)).max(CONTRACT_DOCUMENT_LIMITS.clauses),
          })
          .strict(),
      )
      .max(CONTRACT_DOCUMENT_LIMITS.sections),
  })
  .strict();
export type ContractDocumentContent = z.infer<typeof contractDocumentSchema>;
export const EMPTY_CONTRACT_DOCUMENT: ContractDocumentContent = { sections: [] };

/** A named wording that new contracts start from. One of a workspace's templates is the default. */
export const contractTemplateSchema = z
  .object({ name: text(120), content: contractDocumentSchema, isDefault: z.boolean().optional() })
  .strict();

/** A clause kept in the workspace's library, to be put into a template or a contract. */
export const contractClauseSchema = z
  .object({ title: text(200), body: text(CONTRACT_DOCUMENT_LIMITS.clause) })
  .strict();

const BRACES = /\{\{([^{}]*)\}\}/g;
const isMergeField = (name: string): name is MergeField => (MERGE_FIELDS as readonly string[]).includes(name);

export interface Merged<T> {
  merged: T;
  /** Written like a merge field, but none: left as written. */
  unknown: string[];
  /** Merge fields that have no value yet (a project without an address): left as written. */
  empty: MergeField[];
}

/** Fills the merge fields of a text in. What cannot be filled in stays as it was written, and is reported. */
export function mergeText(source: string, values: MergeValues): Merged<string> {
  const unknown = new Set<string>();
  const empty = new Set<MergeField>();
  const merged = source.replace(BRACES, (written: string, inner: string) => {
    const name = inner.trim();
    if (!isMergeField(name)) {
      unknown.add(name);
      return written;
    }
    const value = values[name]?.trim();
    if (!value) {
      empty.add(name);
      return written;
    }
    return value;
  });
  return { merged, unknown: [...unknown], empty: [...empty] };
}

/** The same for a whole document: headings and clauses. */
export function mergeDocument(
  content: ContractDocumentContent,
  values: MergeValues,
): Merged<ContractDocumentContent> {
  const unknown = new Set<string>();
  const empty = new Set<MergeField>();
  const fill = (source: string): string => {
    const result = mergeText(source, values);
    for (const name of result.unknown) unknown.add(name);
    for (const name of result.empty) empty.add(name);
    return result.merged;
  };
  const merged = {
    sections: content.sections.map((section) => ({
      heading: fill(section.heading),
      clauses: section.clauses.map(fill),
    })),
  };
  return { merged, unknown: [...unknown], empty: MERGE_FIELDS.filter((name) => empty.has(name)) };
}
