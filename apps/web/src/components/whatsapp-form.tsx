"use client";

import { buttonClass, Field, inputClass } from "@designos/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";

export interface WhatsAppChoice {
  id: string;
  label: string;
  /** Language code to the message, placeholders already filled in. */
  texts: Record<string, string>;
}

/**
 * Picks a template and a language, lets the sender adjust the words, and opens WhatsApp in a new tab. The form posts
 * to the app first, which notes the chat on the timeline and only then hands over to WhatsApp, so a message is never
 * sent without being logged. Works as a plain form too: without scripts the first template is offered as it is.
 */
export function WhatsAppForm({
  action,
  choices,
  languages,
  preferred,
  labels,
}: {
  action: string;
  choices: WhatsAppChoice[];
  languages: { code: string; label: string }[];
  /** The language to start with when the chosen template has it. */
  preferred: string;
  labels: { template: string; language: string; message: string; open: string };
}) {
  const router = useRouter();
  const pick = (choice: WhatsAppChoice | undefined, wanted: string): string =>
    choice ? (wanted in choice.texts ? wanted : (Object.keys(choice.texts)[0] ?? wanted)) : wanted;
  const [templateId, setTemplateId] = useState(choices[0]?.id ?? "");
  const [language, setLanguage] = useState(pick(choices[0], preferred));
  const [message, setMessage] = useState(choices[0]?.texts[pick(choices[0], preferred)] ?? "");
  const current = choices.find((c) => c.id === templateId);
  const offered = languages.filter((l) => current && l.code in current.texts);

  const choose = (id: string, wanted: string): void => {
    const next = choices.find((c) => c.id === id);
    const lang = pick(next, wanted);
    setTemplateId(id);
    setLanguage(lang);
    setMessage(next?.texts[lang] ?? "");
  };

  return (
    <form
      method="post"
      action={action}
      target="_blank"
      className="flex flex-col gap-3"
      onSubmit={() => {
        // The chat is logged by the new tab's request; show it on the timeline here once that has happened.
        window.setTimeout(() => {
          router.refresh();
        }, 2_500);
      }}
    >
      {choices.length === 0 ? null : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={labels.template} htmlFor="wa-template">
            <select
              id="wa-template"
              className={inputClass}
              value={templateId}
              onChange={(e) => {
                choose(e.target.value, language);
              }}
            >
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label={labels.language} htmlFor="wa-language">
            <select
              id="wa-language"
              className={inputClass}
              value={language}
              onChange={(e) => {
                choose(templateId, e.target.value);
              }}
            >
              {offered.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}
      <Field label={labels.message} htmlFor="wa-message">
        <textarea
          id="wa-message"
          name="message"
          rows={5}
          maxLength={1000}
          required
          dir="auto"
          className={inputClass}
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
          }}
        />
      </Field>
      <button type="submit" className={`${buttonClass("primary")} self-start`}>
        {labels.open}
      </button>
    </form>
  );
}
