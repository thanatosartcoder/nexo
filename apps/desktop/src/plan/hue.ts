/** Wing/door hues tuned for the dark atmospheric themes (shared by the floor and constellation styles). */
export const PALETTE = ['#7B9BD1', '#7DB38E', '#D9895B', '#B08FD8', '#5FB5AE', '#E3B25E', '#D77F9E', '#A3B866'] as const;

export function hueOf(name: string): string {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return PALETTE[(h >>> 0) % PALETTE.length]!;
}
