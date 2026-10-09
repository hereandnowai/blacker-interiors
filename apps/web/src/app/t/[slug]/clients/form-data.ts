import "server-only";
import { getMe, rawApi } from "@/lib/api";
import type { ClientFormProps } from "@/components/client-form";
import type { Client } from "@/lib/clients";
import { memberLabel, type Member } from "@/lib/leads";

/** What the client form needs besides the client itself: who it may be handed to (for people who may do that). */
export async function clientFormProps(
  slug: string,
  returnTo: string,
  client?: Client,
): Promise<Omit<ClientFormProps, "cancelHref">> {
  const me = await getMe(slug, returnTo);
  let members: ClientFormProps["members"];
  if (me.permissions.includes("clients.read_all") && me.permissions.includes("users.read")) {
    const result = await rawApi<{ items: Member[] }>("/members", slug);
    const items = result?.status === 200 ? (result.body as { items: Member[] }).items : [];
    members = items.map((m) => ({ userId: m.userId, label: memberLabel(m) }));
  }
  return {
    slug,
    ...(client ? { id: client.id } : {}),
    ...(members ? { members } : {}),
    initial: {
      kind: client?.kind ?? "individual",
      name: client?.name ?? "",
      phone: client?.phone ?? "",
      email: client?.email ?? "",
      notes: client?.notes ?? "",
      ownerUserId: client?.owner?.userId ?? "",
    },
  };
}
