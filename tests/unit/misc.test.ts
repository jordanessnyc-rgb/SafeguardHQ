import { beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { decryptField, encryptField } from "@/lib/crypto";
import { formatPhone, toE164 } from "@/lib/phone";
import { DriveClient, airnycFolderName, jobFolderName } from "@/lib/integrations/google-drive";
import { guessServiceCode } from "@/lib/money/history";
import { listHref, pageFrom, pageWindow } from "@/lib/list";
import { invoiceStatus, words } from "@/lib/labels";
import { storageTarget } from "@/lib/backup/export";

describe("AIRnyc field encryption", () => {
  beforeAll(() => {
    process.env.AIRNYC_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  });
  it("round-trips and never stores plaintext", () => {
    const enc = encryptField("Maria Rodriguez")!;
    expect(enc).not.toContain("Maria");
    expect(enc.startsWith("v1.")).toBe(true);
    expect(decryptField(enc)).toBe("Maria Rodriguez");
  });
  it("uses a fresh IV each time", () => {
    expect(encryptField("x")).not.toBe(encryptField("x"));
  });
  it("detects tampering", () => {
    const enc = encryptField("Maria")!;
    const parts = enc.split(".");
    parts[3] = Buffer.from("Mbria").toString("base64url");
    expect(() => decryptField(parts.join("."))).toThrow();
  });
  it("passes through empty values", () => {
    expect(encryptField("")).toBeNull();
    expect(decryptField(null)).toBeNull();
  });
});

describe("phone normalization", () => {
  it.each([
    ["929-305-1232", "+19293051232"],
    ["(929) 305 1232", "+19293051232"],
    ["1 929 305 1232", "+19293051232"],
    ["+44 20 7946 0958", "+442079460958"],
    ["305-1232", null],
    ["", null],
  ])("%s → %s", (input, out) => expect(toE164(input)).toBe(out));
  it("formats US numbers", () => expect(formatPhone("+19293051232")).toBe("(929) 305-1232"));
});

describe("Drive folder naming", () => {
  it("follows {JOB_NUMBER}_{ClientLastName}_{Address}", () => {
    expect(jobFolderName("ESS-2026-0042", "O'Brien", "47-58 43rd St, Apt 3/F")).toBe("ESS-2026-0042_O'Brien_47-58 43rd St, Apt 3 F");
    expect(jobFolderName("ESS-2026-0042", null, null)).toBe("ESS-2026-0042_Client_No address");
  });
  it("follows {AIRNYC_ID}_{LastName}_{Address}", () => {
    expect(airnycFolderName("PHS_0148", "Lopez", "100 Main St")).toBe("PHS_0148_Lopez_100 Main St");
  });
});

describe("DriveClient", () => {
  const auth = { getAccessToken: async () => "tok" };
  const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });

  it("lists exports by name prefix (newest first) and trashes with files.update", async () => {
    const seen: { method: string; url: URL; body?: unknown }[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      seen.push({ method: init?.method ?? "GET", url: new URL(url), body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return json({ files: [{ id: "a", name: "ess-crm-export-2026-09-27.zip" }, { id: "b", name: "other ess-crm-export-.zip" }] });
    });
    const d = new DriveClient(auth, fetchMock as unknown as typeof fetch);
    const files = await d.listByPrefix("FOLDER", "ess-crm-export-");
    expect(files.map((f) => f.id)).toEqual(["a"]);
    expect(seen[0].url.searchParams.get("q")).toBe("'FOLDER' in parents and trashed = false and name contains 'ess-crm-export-'");
    expect(seen[0].url.searchParams.get("orderBy")).toBe("createdTime desc");
    await d.trash("a");
    expect(seen[1]).toMatchObject({ method: "PATCH", body: { trashed: true } });
    expect(seen[1].url.pathname).toBe("/drive/v3/files/a");
  });

  it("clones a template tree: folders are created, files are copied", async () => {
    const calls: { method: string; url: string; body?: unknown }[] = [];
    const tree: Record<string, { id: string; name: string; mimeType: string }[]> = {
      TEMPLATE: [
        { id: "f1", name: "Field Photos", mimeType: "application/vnd.google-apps.folder" },
        { id: "d1", name: "Checklist.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
      ],
      f1: [{ id: "d2", name: "README.txt", mimeType: "text/plain" }],
    };
    let n = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      calls.push({ method: init?.method ?? "GET", url: u.pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      expect(u.searchParams.get("supportsAllDrives")).toBe("true");
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
      if ((init?.method ?? "GET") === "GET") {
        const q = u.searchParams.get("q")!;
        if (q.includes("name =")) return json({ files: [] });
        const parent = q.match(/'([^']+)' in parents/)![1];
        return json({ files: tree[parent] ?? [] });
      }
      return json({ id: `new${++n}`, name: "x", mimeType: "x" });
    });
    const drive = new DriveClient(auth, fetchMock as never);
    const res = await drive.ensureFolderFromTemplate({ name: "ESS-2026-0001_Lee_1 Main St", parentId: "PARENT", templateId: "TEMPLATE" });
    expect(res).toEqual({ id: "new1", url: "https://drive.google.com/drive/folders/new1", created: true });
    const writes = calls.filter((c) => c.method === "POST");
    expect(writes.map((w) => [w.url, w.body])).toEqual([
      ["/drive/v3/files", { name: "ESS-2026-0001_Lee_1 Main St", mimeType: "application/vnd.google-apps.folder", parents: ["PARENT"] }],
      ["/drive/v3/files", { name: "Field Photos", mimeType: "application/vnd.google-apps.folder", parents: ["new1"] }],
      ["/drive/v3/files/d2/copy", { name: "README.txt", parents: ["new2"] }],
      ["/drive/v3/files/d1/copy", { name: "Checklist.docx", parents: ["new1"] }],
    ]);
  });

  it("reuses an existing folder on retry instead of duplicating", async () => {
    const fetchMock = vi.fn(async () => json({ files: [{ id: "existing", name: "n", mimeType: "application/vnd.google-apps.folder" }] }));
    const drive = new DriveClient(auth, fetchMock as never);
    const res = await drive.ensureFolderFromTemplate({ name: "n", parentId: "P", templateId: "T" });
    expect(res).toMatchObject({ id: "existing", created: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

import { fromNyInput, toNyInput } from "@/lib/time";

describe("New York time inputs", () => {
  it("interprets form values as New York wall-clock time (EDT and EST)", () => {
    expect(fromNyInput("2026-10-01T10:00").toISOString()).toBe("2026-10-01T14:00:00.000Z");
    expect(fromNyInput("2026-12-01T10:00").toISOString()).toBe("2026-12-01T15:00:00.000Z");
    expect(fromNyInput("2026-12-01").toISOString()).toBe("2026-12-01T22:00:00.000Z"); // default 5pm
  });
  it("round-trips", () => {
    expect(toNyInput(fromNyInput("2026-03-08T09:30"))).toBe("2026-03-08T09:30");
    expect(toNyInput(null)).toBe("");
  });
});

import { hasUnfilledPlaceholder, renderTemplate } from "@/lib/comms/templates";

describe("message templates", () => {
  const tpl = "Hi {{first_name}}, {{brand_name}} is confirmed for {{scheduled_date}} at {{scheduled_time}} at {{address}}.";
  it("fills known tokens and reports missing ones", () => {
    const r = renderTemplate(tpl, { first_name: "Pat", brand_name: "ESS", address: "1 Main St" });
    expect(r.missing).toEqual(["scheduled_date", "scheduled_time"]);
  });
  it("manual compose shows visible placeholders that block sending", () => {
    const r = renderTemplate(tpl, { first_name: "Pat", brand_name: "ESS", address: "1 Main St" }, { missing: "placeholder" });
    expect(r.text).toBe("Hi Pat, ESS is confirmed for [scheduled date] at [scheduled time] at 1 Main St.");
    expect(hasUnfilledPlaceholder(r.text)).toBe("[scheduled date]");
    expect(hasUnfilledPlaceholder("Hi Pat, see you [Tuesday]")).toBeNull();
  });
});

import { titanConfigFromEnv, titanConfigsFromEnv } from "@/lib/integrations/titan-mail";

describe("Titan config", () => {
  const base = { TITAN_USER: "crm@ess-nyc.com", TITAN_PASSWORD: "x" };
  it("defaults to Titan's hosts, implicit TLS on 465, Sent append on", () => {
    expect(titanConfigFromEnv(base as unknown as NodeJS.ProcessEnv)).toMatchObject({ imapHost: "imap.titan.email", smtpHost: "smtp.titan.email", smtpPort: 465, smtpSecure: true, appendToSent: true, allowSelfSigned: false });
  });
  it("587 means STARTTLS; any other port implicit TLS unless overridden", () => {
    expect(titanConfigFromEnv({ ...base, TITAN_SMTP_PORT: "587" } as unknown as NodeJS.ProcessEnv)?.smtpSecure).toBe(false);
    expect(titanConfigFromEnv({ ...base, TITAN_SMTP_PORT: "3465" } as unknown as NodeJS.ProcessEnv)?.smtpSecure).toBe(true);
    expect(titanConfigFromEnv({ ...base, TITAN_SMTP_PORT: "2525", TITAN_SMTP_SECURE: "false" } as unknown as NodeJS.ProcessEnv)?.smtpSecure).toBe(false);
  });
  it("never allows self-signed certificates in production", () => {
    expect(titanConfigFromEnv({ ...base, MAIL_ALLOW_SELF_SIGNED_FOR_LOCAL_TESTING: "true", NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv)?.allowSelfSigned).toBe(false);
  });
  it("is disabled without credentials", () => {
    expect(titanConfigFromEnv({} as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(titanConfigsFromEnv({ TITAN_USER_2: "a@ess-nyc.com", TITAN_PASSWORD_2: "y" } as unknown as NodeJS.ProcessEnv)).toEqual([]);
  });
  it("adds each team member's own mailbox (TITAN_USER_N / TITAN_PASSWORD_N), main one first", () => {
    const cfgs = titanConfigsFromEnv({
      ...base,
      TITAN_IMAP_HOST: "imap.example",
      TITAN_USER_2: "andrea@ess-nyc.com",
      TITAN_PASSWORD_2: "a",
      TITAN_USER_3: "nopass@ess-nyc.com",
      TITAN_USER_4: "CRM@ess-nyc.com",
      TITAN_PASSWORD_4: "dup",
      TITAN_USER_9: "ruvie@ess-nyc.com",
      TITAN_PASSWORD_9: "r",
    } as unknown as NodeJS.ProcessEnv);
    expect(cfgs.map((c) => c.user)).toEqual(["crm@ess-nyc.com", "andrea@ess-nyc.com", "ruvie@ess-nyc.com"]);
    expect(cfgs[1]).toMatchObject({ password: "a", imapHost: "imap.example", readSent: true });
    expect(titanConfigFromEnv({ ...base, TITAN_READ_SENT: "false" } as unknown as NodeJS.ProcessEnv)?.readSent).toBe(false);
    expect(cfgs.map((c) => c.historyDays)).toEqual([0, 0, 0]);
    const h = titanConfigsFromEnv({ ...base, TITAN_HISTORY_DAYS: "abc", TITAN_USER_2: "a@ess-nyc.com", TITAN_PASSWORD_2: "a", TITAN_HISTORY_DAYS_2: "90", TITAN_USER_3: "b@ess-nyc.com", TITAN_PASSWORD_3: "b", TITAN_HISTORY_DAYS_3: "5000" } as unknown as NodeJS.ProcessEnv);
    expect(h.map((c) => c.historyDays)).toEqual([0, 90, 730]);
  });
});

describe("FreshBooks authorize URL", () => {
  it("asks for the app's own scopes unless FRESHBOOKS_SCOPES forces a list", async () => {
    const { authorizeUrl } = await import("@/lib/integrations/freshbooks");
    const cfg = { clientId: "cid", clientSecret: "x", redirectUri: "https://crm.example/api/freshbooks/callback" };
    const plain = new URL(authorizeUrl(cfg, "st", ""));
    expect(plain.searchParams.get("scope")).toBeNull();
    expect(plain.searchParams.get("client_id")).toBe("cid");
    expect(plain.searchParams.get("redirect_uri")).toBe(cfg.redirectUri);
    expect(new URL(authorizeUrl(cfg, "st", "user:profile:read")).searchParams.get("scope")).toBe("user:profile:read");
  });
});

describe("guessServiceCode (FreshBooks history)", () => {
  const g = (name: string, notes?: string) => guessServiceCode({ lines: [{ name }], notes });
  it("reads the service from invoice lines, most specific first", () => {
    expect(g("Local Law 152 Gas Piping Inspection").code).toBe("LL152");
    expect(g("Parapet observation").code).toBe("LL126");
    expect(g("Post-remediation clearance (mold)").code).toBe("MOLD_CLEAR");
    expect(g("Lead dust wipe clearance").code).toBe("LEAD_CLEAR");
    expect(g("Lead in drinking water sampling").code).toBe("LEAD_WATER");
    expect(g("XRF lead paint inspection").code).toBe("LEAD_RA");
    expect(g("Asbestos ACP-5 survey").code).toBe("ASB_SURVEY");
    expect(g("Mold remediation work plan").code).toBe("MOLD_PLAN");
    expect(g("Mold assessment with air sampling").code).toBe("MOLD_ASSESS");
    expect(g("HPD violation removal").code).toBe("VIOLATION");
  });
  it("falls back to a mold assessment and says it guessed", () => {
    expect(g("Site visit")).toEqual({ code: "MOLD_ASSESS", guessed: true });
    expect(guessServiceCode({ lines: [], notes: "AIRnyc referral" })).toEqual({ code: "AIRNYC", guessed: false });
  });
});

describe("backup storage target (no Google Drive)", () => {
  it("lists only CRM exports newest first, uploads to the private bucket and removes old ones", async () => {
    const calls: string[] = [];
    const bucket = {
      list: async () => ({ data: [{ name: "ess-crm-export-2026-09-13.zip" }, { name: "other.zip" }, { name: "ess-crm-export-2026-09-20.zip" }], error: null }),
      upload: async (name: string) => (calls.push(`up:${name}`), { error: null }),
      remove: async (ids: string[]) => (calls.push(`rm:${ids.join(",")}`), { error: null }),
    };
    const sb = { storage: { from: (b: string) => (calls.push(`bucket:${b}`), bucket) } };
    const t = storageTarget(sb as never);
    expect((await t.list()).map((f) => f.name)).toEqual(["ess-crm-export-2026-09-20.zip", "ess-crm-export-2026-09-13.zip"]);
    await t.upload("ess-crm-export-2026-09-27.zip", Buffer.from("x"));
    await t.remove([]);
    await t.remove(["ess-crm-export-2026-09-13.zip"]);
    expect(calls.filter((c) => !c.startsWith("bucket:"))).toEqual(["up:ess-crm-export-2026-09-27.zip", "rm:ess-crm-export-2026-09-13.zip"]);
    expect(new Set(calls.filter((c) => c.startsWith("bucket:")))).toEqual(new Set(["bucket:backups"]));
  });
});

describe("list paging and plain labels (7b)", () => {
  it("windows pages and clamps past the end", () => {
    expect(pageWindow(663, 1)).toMatchObject({ page: 1, pages: 14, offset: 0, from: 1, to: 50 });
    expect(pageWindow(663, 14)).toMatchObject({ page: 14, offset: 650, from: 651, to: 663 });
    expect(pageWindow(663, 99)).toMatchObject({ page: 14 });
    expect(pageWindow(0, 1)).toMatchObject({ page: 1, pages: 1, from: 0, to: 0 });
    expect(pageFrom("3")).toBe(3);
    expect(pageFrom("-1")).toBe(1);
    expect(pageFrom("abc")).toBe(1);
  });
  it("builds list links without empty params or page 1", () => {
    expect(listHref("/properties", { q: "43rd", sort: undefined, show: "", page: 1 })).toBe("/properties?q=43rd");
    expect(listHref("/properties", { page: 2 })).toBe("/properties?page=2");
    expect(listHref("/contacts", {})).toBe("/contacts");
  });
  it("shows FreshBooks statuses and codes in plain words", () => {
    expect(invoiceStatus(null)).toBe("Draft (not sent)");
    expect(invoiceStatus("partial")).toBe("Partly paid");
    expect(invoiceStatus("auto-paid")).toBe("Paid (autopay)");
    expect(words("CITY_RECORD")).toBe("City record");
    expect(words("GO_NO_GO")).toBe("Go no go");
  });
});
