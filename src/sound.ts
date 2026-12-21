// Real soundtrack previews (30 seconds) streamed from Apple, never stored by us.
import { useSyncExternalStore } from 'react';

const THEMES: Record<string, number> = {
  home: 1443799690, Thriller: 921323591, Drama: 1167269284, Crime: 1440844677, Comedy: 1632196124, Animation: 883501723, Action: 1812724965,
  'Sci-Fi': 1533984393, Fantasy: 323714096, Adventure: 1400941657, Horror: 1272202230, Romance: 1440863816, Family: 1440617708, Documentary: 1453571333,
};
type Track = { trackId: number; trackName: string; artistName: string; previewUrl: string; trackViewUrl: string };
const tracks = new Map<number, Track>();
let audio: HTMLAudioElement | null = null, wanted = THEMES.home, fade = 0;
let snap: { on: boolean; now: Track | null } = { on: false, now: null };
const ears = new Set<() => void>();
const set = (s: Partial<typeof snap>) => { snap = { ...snap, ...s }; ears.forEach((f) => f()); };

export async function loadTracks(ids: number[]) {
  const need = [...new Set([...Object.values(THEMES), ...ids])].filter((i) => !tracks.has(i));
  if (!need.length) return;
  try {
    const r = await (await fetch(`https://itunes.apple.com/lookup?id=${need.slice(0, 150).join(',')}`)).json();
    for (const t of r.results as Track[]) if (t.previewUrl) tracks.set(t.trackId, t);
    if (snap.on) start();
  } catch { /* no music tonight, everything else still works */ }
}
function start() {
  if (!audio || !snap.on) return;
  const t = tracks.get(wanted) ?? tracks.get(THEMES.home);
  if (!t) return;
  if (snap.now?.trackId === t.trackId && !audio.paused) return;
  clearInterval(fade);
  audio.src = t.previewUrl; audio.volume = 0;
  audio.play().then(() => set({ now: t })).catch(() => set({ now: null }));
  fade = window.setInterval(() => { if (audio!.volume >= 0.5) clearInterval(fade); else audio!.volume = Math.min(0.5, audio!.volume + 0.05); }, 80);
}
export function mood(genre?: string | null, track?: number | null) {
  const next = track && tracks.has(track) ? track : THEMES[genre ?? 'home'] ?? THEMES.home;
  if (next === wanted) return;
  wanted = next; start();
}
export function toggleSound() {
  if (snap.on) { clearInterval(fade); audio?.pause(); set({ on: false, now: null }); return; }
  if (!audio) { audio = new Audio(); audio.loop = true; }
  set({ on: true }); start();
}
document.addEventListener('visibilitychange', () => { if (!audio || !snap.on) return; if (document.hidden) audio.pause(); else audio.play().catch(() => {}); });
export const useSound = () => useSyncExternalStore((f) => { ears.add(f); return () => ears.delete(f); }, () => snap);
