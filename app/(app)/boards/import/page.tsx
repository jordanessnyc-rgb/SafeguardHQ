import { PageHeader } from "@/components/page-header";
import { requireStaff } from "@/lib/auth/session";
import { BoardImportForm } from "./import-form";

export const metadata = { title: "Import boards" };

/** Bring boards over from Monday.com: groups, columns, items and subitems. */
export default async function BoardImportPage() {
  await requireStaff();
  return (
    <>
      <PageHeader title="Import boards" description="Copy boards from Monday.com into the CRM, with their groups, columns, items, subitems and status colors." />
      <BoardImportForm />
    </>
  );
}
