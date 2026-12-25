// Pluggable generation engines. Each engine: { id, label, check(settings), run({photos, settings, onStatus}) -> ArrayBuffer(GLB) }
// An engine must return a real GLB made from the photos or throw. It must never return placeholder geometry.
import { GradioClient, GradioError, spaceHost } from "./gradio.js";

export const DEFAULT_SPACE = "microsoft/TRELLIS.2";
const GLB_MAGIC = [0x67, 0x6c, 0x54, 0x46]; // "glTF"
export function isGlb(buf) {
  const b = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
  return b.length === 4 && GLB_MAGIC.every((v, i) => b[i] === v);
}

/* ---- Free hosted engine: public Hugging Face Space on ZeroGPU, using the user's own free HF token ---- */
export const hfEngine = {
  id: "hf",
  label: "मुफ़्त Hugging Face AI",
  notes: ["सिर्फ़ मुख्य फोटो इस्तेमाल होती है।", "नतीजा एक ही मेश है; टायर/बोनेट आदि अलग पार्ट नहीं बनते।"],
  makeClient(settings, fetchImpl) {
    if (!settings.hfToken) throw new GradioError("NO_TOKEN", "Hugging Face टोकन नहीं डाला है।");
    return new GradioClient({ base: spaceHost(settings.hfSpace || DEFAULT_SPACE), token: settings.hfToken, fetchImpl });
  },
  async check(settings, fetchImpl) {
    const client = this.makeClient(settings, fetchImpl);
    const cfg = await client.config();
    const need = ["image_to_3d", "extract_glb"].filter((n) => !GradioClient.findDependency(cfg, n));
    if (need.length) throw new GradioError("API_CHANGED", `Space में ये हिस्से नहीं मिले: ${need.join(", ")}`);
    return "Space चालू है और टोकन मौजूद है (टोकन की वैधता असली कॉल पर ही पता चलती है)।";
  },
  async run({ photos, settings, onStatus, fetchImpl }) {
    const client = this.makeClient(settings, fetchImpl);
    onStatus("Space से जुड़ रहा है…");
    const cfg = await client.config();
    onStatus("फोटो भेजी जा रही है…");
    const main = photos[0];
    const path = await client.upload(main.blob, main.name);
    const image = GradioClient.fileData(path, main.name);
    const session = (globalThis.crypto?.randomUUID?.() || String(Math.random()).slice(2)).replace(/-/g, "").slice(0, 12);
    const prog = (label) => (p) => onStatus(p.phase === "queue"
      ? `${label}: कतार में (आगे ${p.rank ?? "?"} / कुल ${p.size ?? "?"})…` : `${label}: AI काम कर रहा है…`);
    await client.run(cfg, "image_to_3d", { image, sessionHash: session, onProgress: prog("चरण 1/2 आकार बनाना") });
    const out = await client.run(cfg, "extract_glb", { sessionHash: session, onProgress: prog("चरण 2/2 GLB बनाना") });
    onStatus("मॉडल डाउनलोड हो रहा है…");
    const buf = await client.downloadFirstFile(out, ".glb");
    if (!isGlb(buf)) throw new GradioError("BAD_GLB", "Space की फ़ाइल मान्य GLB नहीं थी।");
    return buf;
  },
};

/* ---- Your own server (backend/ in this project). Needs a computer/server you run yourself. ---- */
export const ownServerEngine = {
  id: "own",
  label: "अपना सर्वर (एडवांस्ड)",
  notes: ["सिर्फ़ मुख्य फोटो इस्तेमाल होती है।", "नतीजा एक ही मेश है।"],
  base(s) { const b = (s.ownServer || "").replace(/\/+$/, ""); if (!b) throw new GradioError("NO_SERVER", "सर्वर का पता नहीं डाला।"); return b; },
  async check(settings, fetchImpl = globalThis.fetch.bind(globalThis)) {
    let r; try { r = await fetchImpl(this.base(settings) + "/api/health"); } catch { throw new GradioError("NETWORK", "सर्वर से कनेक्ट नहीं हो पाया।"); }
    const h = await r.json();
    if (!h.engine_ready) throw new GradioError("SPACE_ERROR", "सर्वर चालू है पर इंजन तैयार नहीं: " + h.detail);
    return `सर्वर तैयार है (इंजन: ${h.engine})`;
  },
  async run({ photos, settings, onStatus, fetchImpl = globalThis.fetch.bind(globalThis), pollMs = 2000 }) {
    const base = this.base(settings);
    await this.check(settings, fetchImpl);
    onStatus("फोटो भेजी जा रही हैं…");
    const form = new FormData();
    photos.forEach((p, i) => form.append("photos", p.blob, `photo${i}.jpg`));
    const r = await fetchImpl(base + "/api/jobs", { method: "POST", body: form });
    if (!r.ok) throw new GradioError("SPACE_ERROR", await r.text());
    const { id } = await r.json();
    const t0 = Date.now();
    for (;;) {
      if (Date.now() - t0 > 20 * 60 * 1000) throw new GradioError("TIMEOUT", "20 मिनट में पूरा नहीं हुआ।");
      await new Promise((res) => setTimeout(res, pollMs));
      const s = await (await fetchImpl(`${base}/api/jobs/${id}`)).json();
      if (s.status === "queued") onStatus("कतार में है…");
      else if (s.status === "running") onStatus(`AI मॉडल बना रहा है… ${Math.round(s.elapsed_s)} सेकंड`);
      else if (s.status === "failed") throw new GradioError("SPACE_ERROR", s.error);
      else if (s.status === "done") break;
    }
    const g = await fetchImpl(`${base}/api/jobs/${id}/model.glb`);
    if (!g.ok) throw new GradioError("SPACE_ERROR", "मॉडल फ़ाइल नहीं मिली।");
    const buf = await g.arrayBuffer();
    if (!isGlb(buf)) throw new GradioError("BAD_GLB", "सर्वर की फ़ाइल मान्य GLB नहीं थी।");
    return buf;
  },
};

export const ENGINES = { hf: hfEngine, own: ownServerEngine };

export function explainError(e) {
  switch (e.code) {
    case "NO_TOKEN": return "पहले ऊपर 'सेटिंग' में अपना मुफ़्त Hugging Face टोकन डालें (README में तरीका है)।";
    case "NO_SERVER": return "पहले 'सेटिंग' में अपने सर्वर का पता डालें।";
    case "AUTH": return "Hugging Face ने टोकन स्वीकार नहीं किया। नया टोकन बनाकर सेटिंग में डालें।";
    case "QUOTA": return "आज का मुफ़्त GPU कोटा खत्म हो गया है (मुफ़्त अकाउंट: रोज़ 5 GPU-मिनट; पहले इस्तेमाल के 24 घंटे बाद रीसेट)। कल फिर कोशिश करें। कोई मॉडल नहीं बना।";
    case "SPACE_DOWN": return e.message + " कोई मॉडल नहीं बना।";
    case "API_CHANGED": return e.message + " सेटिंग में दूसरा Space चुनें या ऐप अपडेट करें।";
    case "NETWORK": return e.message + " कोई मॉडल नहीं बना।";
    case "TIMEOUT": return e.message;
    default: return "मॉडल बनाने में विफलता: " + (e.message || e);
  }
}
