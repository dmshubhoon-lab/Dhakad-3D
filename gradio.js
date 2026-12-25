// Minimal Gradio (5.x) queue client for public Hugging Face Spaces. No dependencies.
// Protocol source: the Space's own /agents.md (checked Dec 2026): /config, /gradio_api/upload,
// /gradio_api/queue/join, /gradio_api/queue/data, header X-HF-Authorization.

export class GradioError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function spaceHost(spaceId) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(spaceId || ""))
    throw new GradioError("BAD_SPACE", "Space का नाम 'मालिक/नाम' जैसा होना चाहिए, जैसे microsoft/TRELLIS.2");
  return "https://" + spaceId.toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".hf.space";
}

const QUOTA_RE = /zerogpu|quota|runs limit|exceeded/i;

export class GradioClient {
  constructor({ base, token, fetchImpl, timeoutMs = 10 * 60 * 1000 }) {
    this.base = base.replace(/\/+$/, "");
    this.token = token || "";
    this.fetch = fetchImpl || globalThis.fetch.bind(globalThis);
    this.timeoutMs = timeoutMs;
  }
  headers(extra = {}) {
    return { ...(this.token ? { "X-HF-Authorization": `Bearer ${this.token}` } : {}), ...extra };
  }
  async _fetch(url, init = {}) {
    try { return await this.fetch(url, { ...init, headers: this.headers(init.headers) }); }
    catch (e) { throw new GradioError("NETWORK", "इंटरनेट/सर्वर से कनेक्शन नहीं हो पाया।"); }
  }

  async config() {
    const r = await this._fetch(this.base + "/config");
    if (!r.ok) throw new GradioError("SPACE_DOWN", `Space अभी उपलब्ध नहीं है (HTTP ${r.status})। यह सो रहा या बंद हो सकता है।`);
    try { return await r.json(); }
    catch { throw new GradioError("SPACE_DOWN", "Space ने सही जवाब नहीं दिया (शायद चालू हो रहा है)। थोड़ी देर बाद कोशिश करें।"); }
  }

  async upload(blob, name) {
    const form = new FormData();
    form.append("files", blob, name);
    const r = await this._fetch(this.base + "/gradio_api/upload", { method: "POST", body: form });
    if (r.status === 401 || r.status === 403) throw new GradioError("AUTH", "टोकन स्वीकार नहीं हुआ।");
    if (!r.ok) throw new GradioError("UPLOAD", `फोटो अपलोड नहीं हुई (HTTP ${r.status}).`);
    const paths = await r.json();
    if (!Array.isArray(paths) || !paths[0]) throw new GradioError("UPLOAD", "अपलोड का जवाब समझ नहीं आया।");
    return paths[0];
  }

  static fileData(path, name) {
    return { path, meta: { _type: "gradio.FileData" }, orig_name: name };
  }

  static findDependency(config, apiName) {
    const want = apiName.replace(/^\//, "");
    return (config.dependencies || []).find((d) => (d.api_name || "").replace(/^\//, "") === want);
  }

  /** Build the `data` array from component defaults; `image` gets the uploaded file, `state` gets null. */
  static buildData(config, dep, imageFileData) {
    const byId = new Map((config.components || []).map((c) => [c.id, c]));
    let imageUsed = false;
    return dep.inputs.map((id) => {
      const c = byId.get(id) || {};
      if (c.type === "state") return null;
      if (c.type === "image" && imageFileData && !imageUsed) { imageUsed = true; return imageFileData; }
      const v = c.props ? c.props.value : null;
      return v === undefined ? null : v;
    });
  }

  /** Run one endpoint through the queue. Resolves with output `data`. */
  async run(config, apiName, { image, sessionHash, onProgress } = {}) {
    const dep = GradioClient.findDependency(config, apiName);
    if (!dep) throw new GradioError("API_CHANGED", `इस Space में '${apiName}' नहीं मिला। Space का API बदल गया है।`);
    const data = GradioClient.buildData(config, dep, image);
    const j = await this._fetch(this.base + "/gradio_api/queue/join", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data, event_data: null, fn_index: dep.id, trigger_id: null, session_hash: sessionHash }),
    });
    if (j.status === 401 || j.status === 403) throw new GradioError("AUTH", "टोकन स्वीकार नहीं हुआ।");
    if (!j.ok) {
      const t = await j.text().catch(() => "");
      throw new GradioError(QUOTA_RE.test(t) || j.status === 429 ? "QUOTA" : "SPACE_ERROR", t.slice(0, 300) || `HTTP ${j.status}`);
    }
    const { event_id: eventId } = await j.json();

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.timeoutMs);
    try {
      const r = await this._fetch(`${this.base}/gradio_api/queue/data?session_hash=${encodeURIComponent(sessionHash)}`,
        { headers: { Accept: "text/event-stream" }, signal: ctl.signal });
      if (!r.ok || !r.body) throw new GradioError("SPACE_ERROR", `नतीजा नहीं मिला (HTTP ${r.status}).`);
      const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) throw new GradioError("NETWORK", "सर्वर ने नतीजा आने से पहले कनेक्शन बंद कर दिया।");
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const line = block.split("\n").find((l) => l.startsWith("data:"));
          if (!line) continue;
          let m; try { m = JSON.parse(line.slice(5).trim()); } catch { continue; }
          if (m.event_id && m.event_id !== eventId) continue;
          if (m.msg === "estimation" && onProgress) onProgress({ phase: "queue", rank: m.rank, size: m.queue_size });
          else if (m.msg === "process_starts" && onProgress) onProgress({ phase: "running" });
          else if (m.msg === "unexpected_error") throw new GradioError("SPACE_ERROR", String(m.message || "unexpected error"));
          else if (m.msg === "process_completed") {
            reader.cancel().catch(() => {});
            if (!m.success) {
              const err = String(m.output?.error || m.output?.title || "Space में त्रुटि");
              throw new GradioError(QUOTA_RE.test(err) ? "QUOTA" : "SPACE_ERROR", err);
            }
            return m.output.data;
          }
        }
      }
    } catch (e) {
      if (e.name === "AbortError") throw new GradioError("TIMEOUT", "बहुत देर हो गई, Space ने जवाब नहीं दिया।");
      throw e;
    } finally { clearTimeout(timer); }
  }

  /** Pick the first file-like item from outputs and download it. */
  async downloadFirstFile(outputs, wantExt) {
    const items = (outputs || []).flat ? outputs.flat(2) : outputs;
    for (const o of items) {
      let url = null;
      if (o && typeof o === "object") url = o.url || (o.path ? `${this.base}/gradio_api/file=${o.path}` : null);
      else if (typeof o === "string" && o.startsWith("/")) url = `${this.base}/gradio_api/file=${o}`;
      if (!url || (wantExt && !url.toLowerCase().split("?")[0].endsWith(wantExt))) continue;
      const r = await this._fetch(url);
      if (!r.ok) throw new GradioError("SPACE_ERROR", `मॉडल फ़ाइल डाउनलोड नहीं हुई (HTTP ${r.status}).`);
      return r.arrayBuffer();
    }
    throw new GradioError("SPACE_ERROR", "Space के जवाब में मॉडल फ़ाइल नहीं मिली।");
  }
}
