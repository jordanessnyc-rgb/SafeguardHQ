/**
 * Messages is split in two: Email, and Phone (texts and calls from the phone system). Every list,
 * thread, count and read marker works on one channel at a time, so an email never shows among texts.
 */
import { sql, type SQL } from "drizzle-orm";
import { schema as s } from "@/lib/db";
import { col } from "@/lib/db/sql";

export const CHANNELS = ["email", "phone"] as const;
export type MsgChannel = (typeof CHANNELS)[number];

export const CHANNEL_LABEL: Record<MsgChannel, string> = { email: "Email", phone: "Phone & texts" };
export const CHANNEL_TYPES = { email: ["EMAIL_IN", "EMAIL_OUT"], phone: ["SMS", "CALL"] } as const satisfies Record<MsgChannel, readonly string[]>;

export const isChannel = (v: unknown): v is MsgChannel => v === "email" || v === "phone";
/** The channel a message of this activity type belongs to (anything that isn't a text or call is email). */
export const channelOf = (type: string | null | undefined): MsgChannel => (type === "SMS" || type === "CALL" ? "phone" : "email");

/** SQL: this `activities` row is a message of the channel. */
export const channelTypeSql = (ch: MsgChannel): SQL =>
  ch === "phone" ? sql`${col(s.activities.type)}::text in ('SMS', 'CALL')` : sql`${col(s.activities.type)}::text in ('EMAIL_IN', 'EMAIL_OUT')`;

/**
 * Where "I've read this conversation" is stored for a channel. Reading someone's emails must not mark
 * their texts read, so each channel keeps its own marker: "<conversation key>#email" / "#phone".
 * Markers saved before the split have no suffix and count for both channels.
 */
export const readKey = (conversationKey: string, ch: MsgChannel) => `${conversationKey}#${ch}`;
