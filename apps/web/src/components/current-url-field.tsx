"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";

function Field({ name }: { name: string }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  return <input type="hidden" name={name} value={`${pathname}${search ? `?${search}` : ""}`} />;
}

/**
 * A hidden field holding the address of the page the person is on now, for a form that lives in a layout. A layout
 * is not rendered again when someone moves between its pages, so an address worked out on the server goes stale;
 * this one follows the browser. `fallback` is used while the address is not known yet (a page built ahead of time).
 */
export function CurrentUrlField({ name, fallback }: { name: string; fallback: string }) {
  return (
    <Suspense fallback={<input type="hidden" name={name} value={fallback} />}>
      <Field name={name} />
    </Suspense>
  );
}
