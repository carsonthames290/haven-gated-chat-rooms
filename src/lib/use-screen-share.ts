import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Json } from "@/integrations/supabase/types";

type Share = Database["public"]["Tables"]["room_screen_shares"]["Row"];
type Signal = Database["public"]["Tables"]["room_screen_signals"]["Row"];
type Peer = { pc: RTCPeerConnection; userId: string; shareId: string; ice: RTCIceCandidateInit[] };

export function useScreenShare(roomId: string, userId: string, enabled: boolean) {
  const [shares, setShares] = useState<Share[]>([]);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [watching, setWatching] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const local = useRef<MediaStream | null>(null);
  const ownShare = useRef<Share | null>(null);
  const watchId = useRef<string | null>(null);
  const watchConnection = useRef<string | null>(null);
  const peers = useRef(new Map<string, Peer>());
  const active = useRef(false);
  const starting = useRef(false);

  const signal = useCallback(async (shareId: string, recipient: string, connection: string, kind: Signal["kind"], payload: object = {}) => {
    const { error } = await supabase.from("room_screen_signals").insert({ share_id: shareId, recipient_id: recipient, connection_id: connection, kind, payload: JSON.parse(JSON.stringify(payload)) as Exclude<Json, null> });
    if (error) throw error;
  }, []);

  const closePeer = useCallback((id: string) => {
    const peer = peers.current.get(id);
    if (peer) { peer.pc.onconnectionstatechange = null; peer.pc.onicecandidate = null; peer.pc.ontrack = null; peer.pc.close(); peers.current.delete(id); }
  }, []);

  const stopWatching = useCallback(() => {
    const id = watchConnection.current;
    const peer = id ? peers.current.get(id) : undefined;
    if (id && peer) { void signal(peer.shareId, peer.userId, id, "leave").catch(() => {}); closePeer(id); }
    watchConnection.current = null;
    watchId.current = null;
    setWatching(null); setRemoteStream(null); setStatus("");
  }, [closePeer, signal]);

  const stopSharing = useCallback(() => {
    const share = ownShare.current;
    ownShare.current = null;
    const stream = local.current;
    local.current = null;
    stream?.getTracks().forEach((track) => { track.onended = null; track.stop(); });
    for (const [id, peer] of peers.current) if (peer.shareId === share?.id) closePeer(id);
    if (share) void supabase.from("room_screen_shares").delete().eq("id", share.id).then(({ error }) => { if (error && active.current) toast.error("The share will close shortly."); });
    setLocalStream(null);
  }, [closePeer]);

  const makePeer = useCallback((id: string, shareId: string, other: string, viewing: boolean) => {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] });
    const peer: Peer = { pc, userId: other, shareId, ice: [] };
    peers.current.set(id, peer);
    pc.onicecandidate = (event) => { if (event.candidate) void signal(shareId, other, id, "ice", event.candidate.toJSON()).catch(() => {}); };
    pc.ontrack = (event) => { if (viewing && watchConnection.current === id) { setRemoteStream(event.streams[0] ?? new MediaStream([event.track])); setStatus(""); } };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") {
        if (viewing && watchConnection.current === id) setStatus("Couldn’t connect. Try watching again; some school or work networks block screen sharing.");
        closePeer(id);
      }
    };
    return peer;
  }, [closePeer, signal]);

  const startSharing = useCallback(async () => {
    if (!enabled || starting.current || ownShare.current) return;
    if (!navigator.mediaDevices?.getDisplayMedia) { toast.error("Screen sharing needs desktop Chrome on a secure website."); return; }
    starting.current = true; setBusy(true);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
      if (!active.current) { stream.getTracks().forEach((track) => track.stop()); return; }
      local.current = stream;
      await supabase.from("room_screen_shares").delete().eq("room_id", roomId).eq("user_id", userId);
      const { data, error } = await supabase.from("room_screen_shares").insert({ room_id: roomId }).select().single();
      if (error) throw error;
      ownShare.current = data;
      if (!active.current || stream.getVideoTracks()[0]?.readyState !== "live") { stopSharing(); return; }
      stream.getVideoTracks().forEach((track) => { track.onended = stopSharing; });
      setLocalStream(stream);
      setShares((current) => [...current.filter((share) => share.user_id !== userId), data]);
    } catch (error) {
      stopSharing();
      if (!(error instanceof DOMException && error.name === "NotAllowedError")) toast.error("Couldn’t start sharing. Check Chrome’s screen-sharing permission and try again.");
    } finally { starting.current = false; setBusy(false); }
  }, [enabled, roomId, userId, stopSharing]);

  const watch = useCallback(async (share: Share) => {
    stopWatching();
    watchId.current = share.id;
    const connection = crypto.randomUUID();
    watchConnection.current = connection;
    setWatching(share.id); setStatus("Connecting to screen…");
    makePeer(connection, share.id, share.user_id, true);
    try { await signal(share.id, share.user_id, connection, "request"); }
    catch { stopWatching(); toast.error("This screen is no longer available."); }
  }, [makePeer, signal, stopWatching]);

  useEffect(() => {
    if (!enabled) { stopSharing(); stopWatching(); setShares([]); return; }
    active.current = true;
    let disposed = false;
    let polling = false;
    let renewing = false;
    const since = new Date().toISOString();
    const seen = new Set<string>();
    const loadShares = async () => {
      const { data, error } = await supabase.from("room_screen_shares").select("*").eq("room_id", roomId).gt("expires_at", new Date().toISOString());
      if (disposed || error) return;
      setShares(data ?? []);
      if (watchId.current && !data?.some((share) => share.id === watchId.current)) stopWatching();
      // Revocation is also checked for each connected viewer, not only on connection setup.
      const { data: members } = await supabase.from("room_members").select("user_id,status,moderation_action,moderation_until").eq("room_id", roomId);
      if (disposed || !members) return;
      for (const [id, peer] of peers.current) {
        const member = members.find((m) => m.user_id === peer.userId);
        if (!member || member.status !== "approved" || ["ban", "challenge"].includes(member.moderation_action) || (["mute", "timeout"].includes(member.moderation_action) && Date.parse(member.moderation_until ?? "") > Date.now())) {
          closePeer(id);
          if (watchConnection.current === id) stopWatching();
        }
      }
    };
    const handle = async (message: Signal) => {
      let peer = peers.current.get(message.connection_id);
      if (message.kind === "request") {
        if (ownShare.current?.id !== message.share_id || !local.current || peer) return;
        peer = makePeer(message.connection_id, message.share_id, message.sender_id, false);
        local.current.getTracks().forEach((track) => peer?.pc.addTrack(track, local.current ?? new MediaStream()));
        await peer.pc.setLocalDescription(await peer.pc.createOffer());
        if (peer.pc.localDescription) await signal(message.share_id, message.sender_id, message.connection_id, "offer", peer.pc.localDescription.toJSON());
        return;
      }
      if (!peer || peer.userId !== message.sender_id || peer.shareId !== message.share_id) return;
      if (message.kind === "leave") { closePeer(message.connection_id); return; }
      if (message.kind === "ice") {
        const ice = message.payload as RTCIceCandidateInit;
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(ice); else peer.ice.push(ice);
      }
      if (message.kind === "offer" || message.kind === "answer") {
        if (message.kind === "offer" && watchConnection.current !== message.connection_id) return;
        await peer.pc.setRemoteDescription(message.payload as unknown as RTCSessionDescriptionInit);
        for (const ice of peer.ice.splice(0)) await peer.pc.addIceCandidate(ice);
        if (message.kind === "offer") {
          await peer.pc.setLocalDescription(await peer.pc.createAnswer());
          if (peer.pc.localDescription) await signal(message.share_id, message.sender_id, message.connection_id, "answer", peer.pc.localDescription.toJSON());
        }
      }
    };
    const pollSignals = async () => {
      if (polling || disposed) return;
      polling = true;
      try {
        const { data } = await supabase.from("room_screen_signals").select("*").eq("recipient_id", userId).gte("created_at", since).order("created_at").limit(200);
        if (disposed) return;
        for (const message of data ?? []) {
          if (disposed) return;
          if (seen.has(message.id)) continue;
          seen.add(message.id);
          try { await handle(message); } catch { if (watchConnection.current === message.connection_id) setStatus("Couldn’t connect. Try watching again."); closePeer(message.connection_id); }
        }
        if (data?.length) await supabase.from("room_screen_signals").delete().in("id", data.map((message) => message.id));
      } finally { polling = false; }
    };
    void loadShares();
    const listing = window.setInterval(() => { void loadShares(); }, 2000);
    const signaling = window.setInterval(() => { void pollSignals(); }, 1000);
    const heartbeat = window.setInterval(async () => {
      if (renewing || !ownShare.current) return;
      renewing = true;
      try {
        const { data, error } = await supabase.from("room_screen_shares").update({ expires_at: new Date().toISOString() }).eq("id", ownShare.current.id).select("id");
        if (!disposed && (error || !data?.length)) stopSharing();
      } finally { renewing = false; }
    }, 5000);
    const unload = () => { local.current?.getTracks().forEach((track) => track.stop()); };
    window.addEventListener("pagehide", unload);
    return () => {
      disposed = true; active.current = false;
      window.clearInterval(listing); window.clearInterval(signaling); window.clearInterval(heartbeat);
      window.removeEventListener("pagehide", unload);
      stopSharing(); stopWatching();
      for (const id of peers.current.keys()) closePeer(id);
    };
  }, [enabled, roomId, userId, closePeer, makePeer, signal, stopSharing, stopWatching]);

  return { shares, localStream, remoteStream, watching, status, busy, startSharing, stopSharing, watch, stopWatching };
}