"use client";

import { startTransition, type SyntheticEvent } from "react";

/**
 * Submits a form to a server action without React's automatic form reset. That reset runs after every action, also
 * when the action sends the form back with errors, and it puts selects, radio buttons and checkboxes back to their
 * first state while the page still shows (and believes) what the user chose. With this handler the fields simply keep
 * what was typed. Without JavaScript the form's own `action` still posts as usual.
 */
export function useFormSubmit(
  action: (data: FormData) => void,
): (event: SyntheticEvent<HTMLFormElement>) => void {
  return (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => {
      action(data);
    });
  };
}
