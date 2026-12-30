import { describe, expect, it } from "vitest";
import { canUseScreenShare } from "@/lib/screen-share-access";

const now = Date.parse("2026-12-30T02:00:00Z");
const member = { status: "approved", moderation_action: "none", moderation_until: null, moderation_reason: "" };

describe("Private room screen access", () => {
  it("allows an approved room member to share or watch", () => {
    expect(canUseScreenShare(member, now)).toBe(true);
  });
  it("does not allow someone waiting for host approval to watch", () => {
    expect(canUseScreenShare({ ...member, status: "pending" }, now)).toBe(false);
  });
  it("does not allow a banned member to watch", () => {
    expect(canUseScreenShare({ ...member, moderation_action: "ban" }, now)).toBe(false);
  });
  it("blocks timed-out members until their timeout ends", () => {
    const timed = { ...member, moderation_action: "timeout", moderation_until: "2026-12-30T02:05:00Z" };
    expect(canUseScreenShare(timed, now)).toBe(false);
    expect(canUseScreenShare(timed, now + 300000)).toBe(true);
  });
  it("does not let challenged members bypass their punishment through sharing", () => {
    expect(canUseScreenShare({ ...member, moderation_action: "challenge" }, now)).toBe(false);
  });
});