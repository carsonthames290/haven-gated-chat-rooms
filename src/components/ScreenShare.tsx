import { useEffect, useRef } from "react";
import { Expand, Monitor, MonitorOff, Play, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { useScreenShare } from "@/lib/use-screen-share";

function ScreenVideo({ stream, label }: { stream: MediaStream; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.srcObject = stream;
    void video.play().catch(() => {});
    return () => { video.srcObject = null; };
  }, [stream]);
  return <div className="relative overflow-hidden rounded-lg border bg-background"><video ref={ref} autoPlay playsInline muted aria-label={label} className="aspect-video max-h-[35dvh] w-full object-contain" /><Button variant="secondary" size="icon" className="absolute bottom-2 right-2" aria-label="Fullscreen screen share" title="Fullscreen" onClick={() => { void ref.current?.requestFullscreen().catch(() => {}); }}><Expand /></Button></div>;
}

export function ScreenShare({ screen, userId, names }: { screen: ReturnType<typeof useScreenShare>; userId: string; names: Map<string, string> }) {
  const available = screen.shares.filter((share) => share.user_id !== userId);
  const watched = screen.shares.find((share) => share.id === screen.watching);
  if (!screen.localStream && !available.length && !screen.watching) return null;
  return <section aria-label="Room screen shares" className="shrink-0 space-y-2 border-b px-3 py-3 md:px-5">
    {screen.localStream && <><div className="flex items-center gap-2 text-sm"><Monitor className="h-4 w-4 text-success" /><span className="min-w-0 flex-1">You’re sharing your screen</span><Button variant="destructive" size="sm" onClick={screen.stopSharing}><MonitorOff /> Stop</Button></div><ScreenVideo stream={screen.localStream} label="Your shared screen" /></>}
    {available.length > 0 && <div className="flex flex-wrap gap-2">{available.map((share) => <Button key={share.id} variant={screen.watching === share.id ? "secondary" : "outline"} size="sm" className="max-w-full" onClick={() => { void screen.watch(share); }}><Play /><span className="truncate">Watch {names.get(share.user_id) ?? "member"}</span></Button>)}</div>}
    {screen.watching && <><div className="flex items-center gap-2 text-sm"><Monitor className="h-4 w-4 text-accent" /><span className="min-w-0 flex-1 truncate">{names.get(watched?.user_id ?? "") ?? "Member"}’s screen</span><Button size="icon" variant="ghost" aria-label="Stop watching" title="Stop watching" onClick={screen.stopWatching}><X /></Button></div>{screen.remoteStream ? <ScreenVideo stream={screen.remoteStream} label="Member’s shared screen" /> : <p role="status" className="py-3 text-sm text-muted-foreground">{screen.status || "Connecting to screen…"}</p>}{screen.remoteStream && screen.status && <p role="status" className="text-sm text-muted-foreground">{screen.status}</p>}</>}
  </section>;
}