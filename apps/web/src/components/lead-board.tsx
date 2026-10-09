"use client";

import { buttonClass, focusRing, inputClass } from "@designos/ui";
import Link from "next/link";
import { useState, useTransition, type DragEvent } from "react";
import { moveLead } from "@/lib/lead-actions";

export interface BoardCard {
  id: string;
  name: string;
  href: string;
  property: string | null;
  budget: string | null;
  owner: string | null;
}

export interface BoardColumn {
  id: string;
  label: string;
  /** All leads in the stage that the user may see; `cards` may hold fewer. */
  count: number;
  cards: BoardCard[];
}

/**
 * The pipeline as columns of cards. A card can be dragged to another column (mouse), or moved with the "Move" control
 * on the card, which is a plain form and so works with the keyboard, on touch screens and without JavaScript.
 */
export function LeadBoard({
  slug,
  columns,
  labels,
}: {
  slug: string;
  columns: BoardColumn[];
  labels: { move: string; moveTo: string; empty: string };
}) {
  const [over, setOver] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const drop = (event: DragEvent, stageId: string): void => {
    event.preventDefault();
    setOver(null);
    const id = event.dataTransfer.getData("text/x-designos-lead");
    const from = event.dataTransfer.getData("text/x-designos-stage");
    if (!id || from === stageId) return;
    const data = new FormData();
    data.set("slug", slug);
    data.set("id", id);
    data.set("stageId", stageId);
    data.set("back", "board");
    startTransition(() => moveLead(data));
  };

  return (
    <div className="overflow-x-auto pb-2" aria-busy={pending}>
      <div className="flex w-max items-start gap-3.5">
        {columns.map((column) => (
          <section
            key={column.id}
            aria-labelledby={`stage-${column.id}`}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(column.id);
            }}
            onDragLeave={() => {
              setOver((current) => (current === column.id ? null : current));
            }}
            onDrop={(event) => {
              drop(event, column.id);
            }}
            className={`flex w-68 flex-col gap-2.5 rounded-xl p-3 ${
              over === column.id ? "bg-line-strong" : "bg-tint"
            }`}
          >
            <div className="flex items-center justify-between gap-2 px-1">
              <h2 id={`stage-${column.id}`} className="text-sm font-bold text-ink">
                {column.label}
              </h2>
              <span className="rounded-full bg-surface px-2.5 py-0.5 text-sm font-bold text-ink-soft tabular-nums">
                {column.count}
              </span>
            </div>
            {column.cards.length === 0 ? (
              <p className="px-1 py-3 text-sm text-muted">{labels.empty}</p>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {column.cards.map((card) => (
                  <li
                    key={card.id}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData("text/x-designos-lead", card.id);
                      event.dataTransfer.setData("text/x-designos-stage", column.id);
                      event.dataTransfer.effectAllowed = "move";
                    }}
                    className="flex cursor-grab flex-col gap-2 rounded-lg border border-line bg-surface p-3.5"
                  >
                    <Link
                      href={card.href}
                      className={`rounded font-semibold text-ink underline-offset-4 hover:underline ${focusRing}`}
                    >
                      {card.name}
                    </Link>
                    {card.property ? <span className="text-sm text-muted">{card.property}</span> : null}
                    {card.budget ? (
                      <span className="text-sm font-semibold text-ink-soft">{card.budget}</span>
                    ) : null}
                    {card.owner ? <span className="text-xs text-muted">{card.owner}</span> : null}
                    <details>
                      <summary
                        className={`cursor-pointer rounded text-sm font-semibold text-accent ${focusRing}`}
                      >
                        {labels.move}
                      </summary>
                      <form action={moveLead} className="mt-2 flex flex-col gap-2">
                        <input type="hidden" name="slug" value={slug} />
                        <input type="hidden" name="id" value={card.id} />
                        <input type="hidden" name="back" value="board" />
                        <label htmlFor={`move-${card.id}`} className="text-xs font-semibold text-ink-soft">
                          {labels.moveTo}
                        </label>
                        <select
                          id={`move-${card.id}`}
                          name="stageId"
                          defaultValue={column.id}
                          className={inputClass}
                        >
                          {columns.map((target) => (
                            <option key={target.id} value={target.id}>
                              {target.label}
                            </option>
                          ))}
                        </select>
                        <button type="submit" className={buttonClass("secondary")}>
                          {labels.move}
                        </button>
                      </form>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
