"use client";

import { useActionState, type ReactNode } from "react";
import { useFormSubmit } from "@/lib/use-form-submit";

/**
 * A small form around a server action that may refuse what was typed. The fields are plain inputs passed in as
 * children; when the action answers with an error key, the matching message appears and the fields keep their
 * contents. On success the action redirects, so there is nothing to show here.
 */
export function ActionForm<S extends { error?: string }>({
  action,
  messages,
  className,
  children,
}: {
  action: (previous: S, formData: FormData) => Promise<S>;
  /** Error key to translated message. `generic` is used for a key that is not listed. */
  messages: Record<string, string>;
  className?: string;
  children: ReactNode;
}) {
  const [state, dispatch, pending] = useActionState<S, FormData>(action, {} as Awaited<S>);
  const submit = useFormSubmit(dispatch);
  return (
    <form action={dispatch} onSubmit={submit} aria-busy={pending} className={className}>
      {state.error ? (
        <p role="alert" className="rounded-lg bg-bad-tint p-3 text-sm font-semibold text-bad">
          {messages[state.error] ?? messages.generic}
        </p>
      ) : null}
      {children}
    </form>
  );
}
