"use client";

import { buttonClass, inputClass } from "@designos/ui";
import { useState, type ChangeEvent } from "react";
import { shrinkPhoto } from "@/lib/shrink-photo";

/**
 * The file field and the button of a form that sends photos. The photos are made smaller here, in the browser,
 * as soon as they are chosen; the button waits until that is done. Without scripts the field still works: the
 * photos then go as they are.
 */
export function PhotoPicker({
  id,
  name,
  label,
  submit,
  working,
}: {
  id: string;
  name: string;
  label: string;
  submit: string;
  /** What the button says while photos are being made smaller. */
  working: string;
}) {
  const [busy, setBusy] = useState(false);
  const shrink = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const input = event.currentTarget;
    const chosen = [...(input.files ?? [])];
    if (chosen.length === 0 || typeof DataTransfer !== "function") return;
    setBusy(true);
    try {
      const smaller = new DataTransfer();
      for (const file of chosen) smaller.items.add(await shrinkPhoto(file));
      input.files = smaller.files;
    } catch {
      // The photos stay as they were chosen.
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor={id} className="text-sm font-semibold text-ink">
          {label}
        </label>
        <input
          id={id}
          name={name}
          type="file"
          required
          multiple
          accept="image/jpeg,image/png"
          onChange={(event) => void shrink(event)}
          className={`${inputClass} py-2`}
        />
      </div>
      <button type="submit" disabled={busy} aria-busy={busy} className={buttonClass("secondary")}>
        {busy ? working : submit}
      </button>
    </div>
  );
}
