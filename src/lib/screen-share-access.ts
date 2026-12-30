import { activeModeration, type ModerationState } from "@/lib/moderation";

export function canUseScreenShare(member: (ModerationState & { status: string }) | undefined, now: number) {
  return member?.status === "approved" && !["ban", "challenge", "mute", "timeout"].includes(activeModeration(member, now));
}