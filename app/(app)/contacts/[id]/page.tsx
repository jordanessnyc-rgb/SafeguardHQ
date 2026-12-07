import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth/session";
import { loadComposeData } from "@/lib/comms/compose-data";
import { LEFT_TABS, loadContactWorkspace, PANELS, type LeftTab, type Panel } from "@/lib/contacts/workspace";
import { stageNamer } from "@/lib/pipeline/config";
import { eq } from "drizzle-orm";
import { schema as s } from "@/lib/db";
import { autoKindSql } from "@/lib/contacts/kind";
import { listTags, tagsFor } from "@/lib/tags";
import { ContactWorkspaceView } from "./workspace-view";

/** Contact page: loads the person's workspace (RLS as the viewer) and renders the 3-column view. */
export default async function ContactPage({ params, searchParams }: PageProps<"/contacts/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  const user = await requireStaff();
  const tab: LeftTab = LEFT_TABS.find((t) => t === sp.tab) ?? "fields";
  const panel: Panel = PANELS.find((p) => p === sp.panel) ?? "notes";
  const noteSearch = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const now = new Date();
  const loaded = await user.db(async (tx) => {
    const data = await loadContactWorkspace(tx, id, { noteSearch, now });
    if (!data) return null;
    const [{ auto }] = await tx.select({ auto: autoKindSql() }).from(s.contacts).where(eq(s.contacts.id, id));
    return { data, compose: await loadComposeData(tx), stageName: await stageNamer(tx), organize: { tags: await tagsFor(tx, "contact", id), allTags: await listTags(tx), autoKind: auto } };
  });
  if (!loaded) notFound();
  return <ContactWorkspaceView id={id} {...loaded} viewer={{ role: user.role }} tab={tab} panel={panel} noteSearch={noteSearch} now={now} />;
}
