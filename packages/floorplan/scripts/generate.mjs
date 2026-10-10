#!/usr/bin/env node
// Writes src/generated/<name>.ts (Zod checks and their types) from schema/<name>.schema.json, which is the one
// place a floor plan's shape is defined (ADR-0005, ADR-0012). The generated files are never edited by hand.
// Run: node packages/floorplan/scripts/generate.mjs [--check]. The guard `check-schema-freshness` uses --check.
//
// It reads the part of JSON Schema that our schemas use and stops at anything else, so that nothing a schema
// says is silently left out of the checks.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const check = process.argv.includes("--check");

const KNOWN = new Set([
  "$schema",
  "$id",
  "$defs",
  "$ref",
  "title",
  "description",
  "type",
  "const",
  "enum",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "minItems",
  "maxItems",
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
]);
const FORMATS = { uuid: "z.uuid()", "date-time": "z.iso.datetime({ offset: true })" };

const lower = (name) => name.charAt(0).toLowerCase() + name.slice(1);
const fail = (where, message) => {
  throw new Error(`${where}: ${message}`);
};

/** The Zod expression for one schema node. */
function zod(node, where, pad) {
  for (const key of Object.keys(node))
    if (!KNOWN.has(key)) fail(where, `"${key}" is not read by the generator`);
  if (node.$ref !== undefined) {
    const found = /^#\/\$defs\/([A-Za-z][A-Za-z0-9]*)$/.exec(node.$ref);
    if (!found) fail(where, `only "#/$defs/Name" references are read, not ${node.$ref}`);
    return `${lower(found[1])}Schema`;
  }
  if (node.const !== undefined) return `z.literal(${JSON.stringify(node.const)})`;
  if (node.enum !== undefined) {
    if (!node.enum.every((v) => typeof v === "string")) fail(where, "an enum lists text values only");
    return `z.enum(${JSON.stringify(node.enum)})`;
  }
  switch (node.type) {
    case "string": {
      let out = node.format === undefined ? "z.string()" : FORMATS[node.format];
      if (!out) fail(where, `the format "${node.format}" is not read by the generator`);
      if (node.format !== undefined && (node.minLength ?? node.maxLength ?? node.pattern) !== undefined)
        fail(where, "a format stands alone");
      if (node.minLength !== undefined) out += `.min(${node.minLength})`;
      if (node.maxLength !== undefined) out += `.max(${node.maxLength})`;
      if (node.pattern !== undefined) out += `.regex(new RegExp(${JSON.stringify(node.pattern)}))`;
      return out;
    }
    case "integer":
    case "number": {
      let out = node.type === "integer" ? "z.number().int()" : "z.number()";
      if (node.minimum !== undefined) out += `.min(${node.minimum})`;
      if (node.maximum !== undefined) out += `.max(${node.maximum})`;
      if (node.exclusiveMinimum !== undefined) out += `.gt(${node.exclusiveMinimum})`;
      if (node.exclusiveMaximum !== undefined) out += `.lt(${node.exclusiveMaximum})`;
      return out;
    }
    case "boolean":
      return "z.boolean()";
    case "array": {
      if (!node.items) fail(where, "an array says what it holds");
      let out = `z.array(${zod(node.items, `${where}[]`, pad)})`;
      if (node.minItems !== undefined) out += `.min(${node.minItems})`;
      if (node.maxItems !== undefined) out += `.max(${node.maxItems})`;
      return out;
    }
    case "object": {
      if (node.additionalProperties !== false) fail(where, "an object says additionalProperties: false");
      const required = new Set(node.required ?? []);
      const properties = node.properties ?? {};
      for (const name of required)
        if (!(name in properties)) fail(where, `"${name}" is required but not described`);
      const inner = `${pad}  `;
      const lines = Object.entries(properties).map(([name, child]) => {
        const expression = zod(child, `${where}.${name}`, inner);
        const note = child.description ? `${inner}/** ${child.description} */\n` : "";
        return `${note}${inner}${JSON.stringify(name)}: ${expression}${required.has(name) ? "" : ".optional()"},`;
      });
      return `z\n${inner}.object({\n${lines.map((l) => l.replace(/^/gm, "  ")).join("\n")}\n${inner}})\n${inner}.strict()`;
    }
    default:
      return fail(where, `the type "${String(node.type)}" is not read by the generator`);
  }
}

/** The definitions in an order in which each one comes after what it refers to. */
function ordered(defs) {
  const out = [];
  const state = new Map();
  const refs = (node) =>
    node && typeof node === "object"
      ? Object.entries(node).flatMap(([key, value]) =>
          key === "$ref" ? [String(value).replace("#/$defs/", "")] : refs(value),
        )
      : [];
  const visit = (name, path) => {
    if (state.get(name) === "done") return;
    if (!(name in defs)) fail(path.join(" > "), `"${name}" is not defined`);
    if (state.get(name) === "open")
      fail([...path, name].join(" > "), "definitions refer to each other in a circle");
    state.set(name, "open");
    for (const needed of refs(defs[name])) visit(needed, [...path, name]);
    state.set(name, "done");
    out.push(name);
  };
  for (const name of Object.keys(defs)) visit(name, []);
  return out;
}

function generate(file) {
  const schema = JSON.parse(readFileSync(`${root}schema/${file}`, "utf8"));
  const title = schema.title;
  if (!/^[A-Z][A-Za-z0-9]*$/.test(title ?? "")) fail(file, "the schema has a title that names its type");
  const defs = schema.$defs ?? {};
  const parts = [...ordered(defs).map((name) => [name, defs[name]]), [title, schema]].map(([name, node]) => {
    const note = node.description ? `/** ${node.description} */\n` : "";
    return `${note}export const ${lower(name)}Schema = ${zod(node, `${file}#${name}`, "")};\nexport type ${name} = z.infer<typeof ${lower(name)}Schema>;\n`;
  });
  return `// GENERATED from schema/${file} by scripts/generate.mjs. Do not edit: change the schema and run\n// \`pnpm --filter @designos/floorplan run generate\`.\nimport { z } from "zod";\n\n/** The JSON Schema itself, for prompts and for other languages. */\nexport const ${lower(title)}JsonSchema = ${JSON.stringify(schema, null, 2)} as const;\n\n${parts.join("\n")}`;
}

let stale = 0;
for (const file of readdirSync(`${root}schema`)
  .filter((f) => f.endsWith(".schema.json"))
  .sort()) {
  const target = `${root}src/generated/${file.replace(/\.schema\.json$/, "")}.ts`;
  const wanted = generate(file);
  if (!check) {
    writeFileSync(target, wanted);
    continue;
  }
  const have = existsSync(target) ? readFileSync(target, "utf8") : "";
  if (have !== wanted) {
    stale += 1;
    console.error(
      `${target} is not what schema/${file} generates: run "pnpm --filter @designos/floorplan run generate".`,
    );
  }
}
if (stale > 0) process.exit(1);
