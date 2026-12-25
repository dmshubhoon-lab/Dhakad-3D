// Honest part inspection: reports what is actually inside a loaded GLB.
// A model only has "separate parts" if the file contains several named meshes.
import { Mesh } from "three";

// Expected tractor parts -> Hindi label + name keywords (matched against mesh/node names).
export const TRACTOR_PARTS = [
  { key: "bonnet",    hi: "बोनट",          words: ["bonnet", "hood", "boonet"] },
  { key: "tyre",      hi: "टायर",          words: ["tyre", "tire", "wheel"] },
  { key: "rim",       hi: "रिम",           words: ["rim", "hub"] },
  { key: "mudguard",  hi: "मडगार्ड",       words: ["mudguard", "fender", "mud_guard", "mudflap"] },
  { key: "engine",    hi: "इंजन",          words: ["engine", "motor"] },
  { key: "chassis",   hi: "चेसिस",         words: ["chassis", "frame", "body"] },
  { key: "steering",  hi: "स्टीयरिंग",      words: ["steering"] },
  { key: "seat",      hi: "सीट",           words: ["seat"] },
  { key: "exhaust",   hi: "साइलेंसर",       words: ["exhaust", "silencer", "muffler", "chimney"] },
  { key: "light",     hi: "लाइट",          words: ["light", "lamp", "headlight"] },
  { key: "bumper",    hi: "बंपर",          words: ["bumper"] },
  { key: "canopy",    hi: "छत/कैनोपी",      words: ["canopy", "roof", "cabin"] },
];

export function classify(name) {
  const n = (name || "").toLowerCase();
  const hit = TRACTOR_PARTS.find((p) => p.words.some((w) => n.includes(w)));
  return hit || null;
}

export function inspect(root) {
  const parts = [];
  root.traverse((o) => {
    if (o instanceof Mesh || o.isMesh) {
      const label = classify(o.name) || classify(o.parent?.name);
      parts.push({
        object: o,
        name: o.name || o.parent?.name || "(बिना नाम)",
        vertices: o.geometry?.attributes?.position?.count || 0,
        partKey: label?.key || null,
        label: label?.hi || null,
      });
    }
  });
  const found = new Set(parts.map((p) => p.partKey).filter(Boolean));
  return {
    meshCount: parts.length,
    vertexCount: parts.reduce((s, p) => s + p.vertices, 0),
    parts,
    recognized: TRACTOR_PARTS.filter((p) => found.has(p.key)).map((p) => p.hi),
    missing: TRACTOR_PARTS.filter((p) => !found.has(p.key)).map((p) => p.hi),
    separable: parts.length > 1,
  };
}
