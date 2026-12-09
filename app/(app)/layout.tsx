import { MobileNav, SideNav } from "@/components/app-nav";
import { CommandPalette } from "@/components/command-palette";
import { InstallApp } from "@/components/install-app";
import { PushPrompt } from "@/components/push-settings";
import { requireStaff } from "@/lib/auth/session";
import { aiEnabled } from "@/lib/ai/enabled";
import { navCounts } from "@/lib/nav-counts";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireStaff();
  // Badge counts for the nav, in one statement (lib/nav-counts.ts). Run as the user, so RLS applies.
  const counts = await user.db((tx) => navCounts(tx, user.id));
  const nav = { isOwner: user.role === "OWNER", ai: aiEnabled(), counts, name: user.fullName ?? user.email, role: user.role === "OWNER" ? "Owner" : "VA" };
  return (
    <div className="flex min-h-svh">
      <SideNav {...nav} />
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileNav {...nav} />
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 pb-[calc(6rem+env(safe-area-inset-bottom))] md:px-8 md:py-7 md:pb-8">
          <InstallApp />
          <PushPrompt />
          {children}
        </main>
      </div>
      <CommandPalette isOwner={nav.isOwner} ai={nav.ai} />
    </div>
  );
}
