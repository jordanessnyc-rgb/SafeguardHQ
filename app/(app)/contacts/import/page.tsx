import { PageHeader } from "@/components/page-header";
import { requireStaff } from "@/lib/auth/session";
import { ImportForm } from "./import-form";

/** Contacts → Import: upload a CSV, preview new / duplicate / problem rows, then import the new ones. */
export default async function ImportContactsPage() {
  await requireStaff();
  return (
    <>
      <PageHeader title="Import contacts" description="Add many people at once from a spreadsheet. Duplicates (same email or phone) are skipped, so importing the same file twice adds nothing." />
      <ImportForm />
    </>
  );
}
