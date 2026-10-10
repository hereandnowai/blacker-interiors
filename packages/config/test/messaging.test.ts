import { describe, expect, it } from "vitest";
import {
  BUILTIN_TEMPLATE_KEYS,
  DEFAULT_ROLE_PERMISSIONS,
  fillTemplate,
  ROLE_KEYS,
  templateBodiesSchema,
  templateNameSchema,
  unknownPlaceholders,
  whatsappLink,
} from "../src/index.js";

describe("message templates", () => {
  const values = { name: "Anitha", workspace: "Blacker Interiors", me: "Asha" };

  it("fills the three placeholders and leaves everything else alone", () => {
    expect(fillTemplate("Hello {name}, this is {me} from {workspace}.", values)).toBe(
      "Hello Anitha, this is Asha from Blacker Interiors.",
    );
    expect(fillTemplate("{name} {name} {price} {} { name }", values)).toBe(
      "Anitha Anitha {price} {} { name }",
    );
    // A value is text: braces inside a name are not filled in a second time.
    expect(fillTemplate("Hi {name}", { ...values, name: "{me}" })).toBe("Hi {me}");
    expect(BUILTIN_TEMPLATE_KEYS).toEqual(["hello", "site_visit", "follow_up"]);
  });

  it("finds words in braces that are not placeholders", () => {
    expect(unknownPlaceholders("Hello {name}, from {workspace} and {me}")).toEqual([]);
    expect(unknownPlaceholders("Hello {Name}, your {price} and {price} and {}")).toEqual([
      "Name",
      "price",
      "",
    ]);
  });

  it("validates the text per language", () => {
    expect(templateBodiesSchema.parse({ en: "  Hello {name}  ", ta: null })).toEqual({
      en: "Hello {name}",
      ta: null,
    });
    expect(templateBodiesSchema.safeParse({ en: "" }).success).toBe(false);
    expect(templateBodiesSchema.safeParse({ en: "Total {price}" }).success).toBe(false);
    expect(templateBodiesSchema.safeParse({ en: "x".repeat(1001) }).success).toBe(false);
    expect(templateBodiesSchema.safeParse({ fr: "Bonjour" }).success).toBe(false);
    expect(templateNameSchema.parse("  First hello ")).toBe("First hello");
    expect(templateNameSchema.safeParse("n".repeat(81)).success).toBe(false);
  });

  it("builds a click-to-chat address from an international number", () => {
    expect(whatsappLink("+919884225678", "Hello Anitha, வணக்கம் & welcome?")).toBe(
      "https://wa.me/919884225678?text=Hello%20Anitha%2C%20%E0%AE%B5%E0%AE%A3%E0%AE%95%E0%AF%8D%E0%AE%95%E0%AE%AE%E0%AF%8D%20%26%20welcome%3F",
    );
    expect(whatsappLink("+971501239876", "  ")).toBe("https://wa.me/971501239876");
    for (const bad of ["9884225678", "+0919884225678", "+91 98842 25678", "+91", "", "+9198842256789012345"])
      expect(whatsappLink(bad, "Hi"), bad).toBeNull();
  });

  it("lets the owner and the sales manager change templates, nobody else", () => {
    const can = ROLE_KEYS.filter((r) =>
      (DEFAULT_ROLE_PERMISSIONS[r] as readonly string[]).includes("templates.manage"),
    );
    expect(can).toEqual(["owner_admin", "sales_manager"]);
  });
});
