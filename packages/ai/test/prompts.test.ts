import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  listPrompts,
  parsePrompt,
  promptProblem,
  PromptError,
  promptsDir,
  readPrompt,
} from "../src/index.js";

const TASKS = ["floorplan.read", "text.generate", "moderation.check"];

describe("prompt files", () => {
  it("are all readable, each for a task there is, and none names a model", () => {
    const names = listPrompts();
    expect(names).toContain("deck-wording.v1");
    for (const name of names) {
      const prompt = readPrompt(name);
      expect(TASKS).toContain(prompt.task);
      expect(prompt.messages.at(-1)?.role).toBe("human");
      // Which model answers is the allow-list's business alone (Rule 3).
      for (const message of prompt.messages) expect(message.text).not.toMatch(/gemma|gemini|qwen|gpt|llama/i);
    }
  });

  it("gives the words for a room what they need", () => {
    const prompt = readPrompt("deck-wording.v1");
    expect(prompt.task).toBe("text.generate");
    expect(prompt.messages.map((m) => m.role)).toEqual(["system", "human"]);
    expect(prompt.variables).toEqual(["chosen", "items", "kind", "language", "notes", "room", "style"]);
    // The words for a client never speak of money: prices come from the estimate alone.
    expect(prompt.messages[0]?.text).toMatch(/Say nothing about prices/);
  });

  it("reads messages, what is to be filled in, and braces that are meant as braces", () => {
    const prompt = parsePrompt(
      "x.v1",
      'task: moderation.check\r\n\r\n--- system\nAnswer as {{"ok": true}}.\n--- human\n{text}\n\nIn {language}, {text}\n',
    );
    expect(prompt).toEqual({
      version: "x.v1",
      task: "moderation.check",
      messages: [
        { role: "system", text: 'Answer as {{"ok": true}}.' },
        { role: "human", text: "{text}\n\nIn {language}, {text}" },
      ],
      variables: ["language", "text"],
    });
  });

  it("says what is wrong with a file rather than guessing", () => {
    const bad: [string, RegExp][] = [
      ["--- human\nHello", /first line must name the task/],
      ["task: text.generate\nHello\n--- human\nHi", /text before the first message/],
      ["task: text.generate\n--- system\nBe kind", /needs a human message/],
      ["task: text.generate\n--- system\n\n--- human\nHi", /system message is empty/],
      ["task: text.generate\n--- human\nA {brace", /single brace/],
      ["task: text.generate\n--- human\nA {Wrong} name", /single brace/],
    ];
    for (const [text, message] of bad) expect(() => parsePrompt("x.v1", text)).toThrow(message);
    expect(() => parsePrompt("x.v1", "")).toThrow(PromptError);
  });

  it("finds a prompt by its name only, never by a path", () => {
    expect(() => readPrompt("../prompts/deck-wording.v1")).toThrow(/not a prompt's name/);
    expect(() => readPrompt("deck-wording")).toThrow(/not a prompt's name/);
    expect(() => readPrompt("nothing-here.v9")).toThrow(/no such prompt/);
    expect(promptsDir()).toMatch(/packages\/ai\/prompts\/$/);
    // Only files named like a prompt are listed.
    const dir = mkdtempSync(join(tmpdir(), "prompts-"));
    writeFileSync(join(dir, "b.v2"), "task: text.generate\n--- human\nHi");
    writeFileSync(join(dir, "a.v1"), "task: text.generate\n--- human\nHi");
    writeFileSync(join(dir, "README.md"), "not a prompt");
    expect(listPrompts(dir)).toEqual(["a.v1", "b.v2"]);
    expect(readPrompt("a.v1", dir).variables).toEqual([]);
  });

  it("says why a job could never be answered with a prompt", () => {
    const prompt = readPrompt("deck-wording.v1");
    const input = {
      chosen: "flooring: oak",
      items: "sofa",
      kind: "living room",
      language: "English",
      notes: "",
      room: "Living",
      style: "modern",
    };
    expect(promptProblem(prompt, "text.generate", input)).toBeNull();
    expect(promptProblem(prompt, "floorplan.read", input)).toBe(
      "deck-wording.v1 is a prompt for text.generate, not for floorplan.read",
    );
    expect(promptProblem(prompt, "text.generate", { ...input, room: undefined, style: null })).toBe(
      "deck-wording.v1 needs room, style",
    );
  });
});
