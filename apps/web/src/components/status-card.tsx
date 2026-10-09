import { buttonClass, Card } from "@designos/ui";
import Link from "next/link";

/** Title, explanation and one way out: used by the forbidden and not-found pages, inside or outside a workspace. */
export function StatusCard({
  title,
  body,
  href,
  action,
}: {
  title: string;
  body: string;
  href: string;
  action: string;
}) {
  return (
    <Card className="max-w-2xl">
      <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
      <p className="mt-2 text-ink-soft">{body}</p>
      <Link href={href} className={`${buttonClass("secondary")} mt-6`}>
        {action}
      </Link>
    </Card>
  );
}
