import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The prompt files the Python AI worker fills in (PRD 7.7; the format is in this package's README). The web stack
 * reads them only to refuse, before anything is queued, a job that could never be answered: a prompt that does
 * not exist, one that is for another task, or an input that lacks something the prompt needs.
 */
export interface Prompt {
  /** The file's name: a name and a version ("deck-wording.v1"). */
  version: string;
  task: string;
  messages: { role: "system" | "human"; text: string }[];
  /** What the job's input must hold. */
  variables: string[];
}

export class PromptError extends Error {}

export const PROMPT_NAME = /^[a-z0-9-]+\.v[0-9]+$/;
export const promptsDir = (): string => fileURLToPath(new URL("../prompts/", import.meta.url));

const TASK = /^task:\s*([a-z.]+)\s*$/;
const ROLE = /^--- (system|human)\s*$/;
// `{name}` is to be filled in; `{{` and `}}` are braces that are meant as braces.
const VARIABLE = /\{([a-z_][a-z0-9_]*)\}/g;

/** Reads a prompt file's text. Says what is wrong with it rather than guessing. */
export function parsePrompt(version: string, text: string): Prompt {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const task = TASK.exec(lines[0] ?? "")?.[1];
  if (!task) throw new PromptError(`${version}: the first line must name the task ("task: text.generate")`);
  const messages: Prompt["messages"] = [];
  let open: { role: "system" | "human"; lines: string[] } | null = null;
  const close = (): void => {
    if (!open) return;
    const body = open.lines.join("\n").trim();
    if (!body) throw new PromptError(`${version}: the ${open.role} message is empty`);
    messages.push({ role: open.role, text: body });
  };
  for (const line of lines.slice(1)) {
    const role = ROLE.exec(line)?.[1] as "system" | "human" | undefined;
    if (role) {
      close();
      open = { role, lines: [] };
    } else if (open) open.lines.push(line);
    else if (line.trim()) throw new PromptError(`${version}: text before the first message`);
  }
  close();
  if (!messages.some((m) => m.role === "human"))
    throw new PromptError(`${version}: a prompt needs a human message`);
  const variables = new Set<string>();
  for (const message of messages) {
    const plain = message.text.replaceAll("{{", "").replaceAll("}}", "");
    for (const found of plain.matchAll(VARIABLE)) variables.add(found[1] ?? "");
    if (/[{}]/.test(plain.replace(VARIABLE, "")))
      throw new PromptError(`${version}: a single brace that is not a {name}; write {{ or }} for a brace`);
  }
  return { version, task, messages, variables: [...variables].sort() };
}

/** The names of the prompt files there are, in order. */
export function listPrompts(dir = promptsDir()): string[] {
  return readdirSync(dir)
    .filter((name) => PROMPT_NAME.test(name))
    .sort();
}

/** A prompt by its name and version. The name is checked first, so that it can never reach outside the folder. */
export function readPrompt(version: string, dir = promptsDir()): Prompt {
  if (!PROMPT_NAME.test(version)) throw new PromptError(`${version}: not a prompt's name`);
  let text: string;
  try {
    text = readFileSync(`${dir}/${version}`, "utf8");
  } catch {
    throw new PromptError(`${version}: there is no such prompt`);
  }
  return parsePrompt(version, text);
}

/**
 * Why a job could never be answered with this prompt, or null: the prompt is for another task, or the input
 * lacks (or leaves empty) something the prompt needs.
 */
export function promptProblem(prompt: Prompt, task: string, input: Record<string, unknown>): string | null {
  if (prompt.task !== task) return `${prompt.version} is a prompt for ${prompt.task}, not for ${task}`;
  const missing = prompt.variables.filter((name) => input[name] === undefined || input[name] === null);
  return missing.length > 0 ? `${prompt.version} needs ${missing.join(", ")}` : null;
}
