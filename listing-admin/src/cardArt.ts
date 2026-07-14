/** Deterministic gradient for a card/product art placeholder, keyed off name (falls back to id/seed). */
export function cardGradient(name?: string | null, seed?: string | null): string {
  const str = name ?? seed ?? "";
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  const palettes = [
    "linear-gradient(150deg,#ff7043 0%,#c62828 100%)",
    "linear-gradient(150deg,#42a5f5 0%,#1565c0 100%)",
    "linear-gradient(150deg,#ce93d8 0%,#6a1b9a 100%)",
    "linear-gradient(150deg,#fff59d 0%,#f57f17 100%)",
    "linear-gradient(150deg,#9575cd 0%,#bf360c 100%)",
    "linear-gradient(150deg,#90a4ae 0%,#37474f 100%)",
    "linear-gradient(150deg,#66bb6a 0%,#1b5e20 100%)",
    "linear-gradient(150deg,#ff8a65 0%,#bf360c 100%)",
    "linear-gradient(150deg,#7e57c2 0%,#12003e 100%)",
    "linear-gradient(150deg,#b0bec5 0%,#263238 100%)",
  ];
  return palettes[Math.abs(h) % palettes.length];
}
