import { describe, expect, it } from "vitest";
import { builtinBody, messageChoices, templateName, type MessageTemplate } from "../src/lib/templates";

const template = (over: Partial<MessageTemplate>): MessageTemplate => ({
  id: "0b9f7c11-2a3d-4e5f-8a9b-0c1d2e3f4a5b",
  key: null,
  name: null,
  bodies: {},
  active: true,
  position: 0,
  ...over,
});
const values = { name: "Anitha", workspace: "Blacker Interiors", me: "Asha" };

describe("message templates on screen", () => {
  it("names a built-in template in the language of the screen unless the workspace renamed it", () => {
    expect(templateName(template({ key: "hello" }), "en")).toBe("First hello");
    expect(templateName(template({ key: "hello" }), "ta")).toBe("முதல் வணக்கம்");
    expect(templateName(template({ key: "hello", name: "Welcome" }), "ar")).toBe("Welcome");
    expect(templateName(template({ name: "Festival greeting" }), "ta")).toBe("Festival greeting");
    expect(builtinBody("site_visit", "en")).toContain("{name}");
  });

  it("offers a built-in template in every complete language, with the workspace's wording where it has one", () => {
    const [hello] = messageChoices(
      [template({ key: "hello", bodies: { en: "Hi {name}, {me} here." } })],
      "en",
      values,
    );
    expect(hello?.label).toBe("First hello");
    expect(Object.keys(hello?.texts ?? {})).toEqual(["en", "ta", "ar"]);
    expect(hello?.texts.en).toBe("Hi Anitha, Asha here.");
    expect(hello?.texts.ta).toBe(
      "வணக்கம் Anitha, நான் Blacker Interiors நிறுவனத்திலிருந்து Asha. உங்கள் விசாரணைக்கு நன்றி. உங்கள் வீட்டைப் பற்றிப் பேச எந்த நேரம் வசதியாக இருக்கும்?",
    );
    expect(hello?.texts.ar).toContain("مرحبًا Anitha، معك Asha من Blacker Interiors.");
    // Hindi is offered only when the workspace wrote it: there is no built-in Hindi wording yet.
    const [withHindi] = messageChoices(
      [template({ key: "hello", bodies: { hi: "नमस्ते {name}" } })],
      "en",
      values,
    );
    expect(withHindi?.texts.hi).toBe("नमस्ते Anitha");
  });

  it("offers a template of the workspace's own only in the languages it was written in, and only while in use", () => {
    const choices = messageChoices(
      [
        template({ id: "a", name: "Festival greeting", bodies: { ta: "இனிய பொங்கல், {name}!" } }),
        template({ id: "b", name: "Switched off", bodies: { en: "Hello" }, active: false }),
        template({ id: "c", name: "Nothing to say" }),
        template({ id: "d", key: "follow_up", active: false }),
      ],
      "en",
      values,
    );
    expect(choices).toEqual([
      { id: "a", label: "Festival greeting", texts: { ta: "இனிய பொங்கல், Anitha!" } },
    ]);
  });

  it("never treats a person's name as a placeholder", () => {
    const [choice] = messageChoices(
      [template({ name: "x", bodies: { en: "Hi {name} from {workspace}" } })],
      "en",
      {
        ...values,
        name: "{me}",
      },
    );
    expect(choice?.texts.en).toBe("Hi {me} from Blacker Interiors");
  });
});
