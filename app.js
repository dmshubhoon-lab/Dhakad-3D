import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { ENGINES, DEFAULT_SPACE, explainError } from "./js/engines.js";
import { inspect } from "./js/parts.js";

const $ = (id) => document.getElementById(id);
const MAX_PHOTOS = 8;
const state = { photos: [], glb: null, busy: false };

/* ---------- settings (stored only on this device) ---------- */
function loadSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem("dhakad.settings") || "{}"); } catch {}
  return { engine: "hf", hfToken: "", hfSpace: DEFAULT_SPACE, ownServer: "", ...s };
}
function saveSettings(s) { try { localStorage.setItem("dhakad.settings", JSON.stringify(s)); } catch { say("सेटिंग सेव नहीं हो पाई।"); } }

/* ---------- 3D viewer ---------- */
const canvas = $("view");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xdde4d6);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
let current = null;

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });

function disposeTree(o) {
  o.traverse((n) => {
    n.geometry?.dispose();
    [].concat(n.material || []).forEach((m) => { Object.values(m).forEach((v) => v?.isTexture && v.dispose()); m.dispose(); });
  });
}
async function showGlb(arrayBuffer) {
  const gltf = await new GLTFLoader().parseAsync(arrayBuffer, "");
  if (current) { scene.remove(current); disposeTree(current); }
  current = gltf.scene;
  const box = new THREE.Box3().setFromObject(current);
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  const r = Math.max(size.x, size.y, size.z) || 1;
  current.position.sub(center); scene.add(current);
  camera.near = r / 100; camera.far = r * 100; camera.updateProjectionMatrix();
  camera.position.set(r * 1.2, r * 0.7, r * 1.8);
  controls.target.set(0, 0, 0); controls.update();
  $("stage-empty").hidden = true;
  renderParts(inspect(current));
}

/* ---------- honest parts report ---------- */
function renderParts(rep) {
  const box = $("parts"), list = $("parts-list");
  box.hidden = false; list.replaceChildren();
  $("parts-summary").textContent = rep.separable
    ? `इस फ़ाइल में ${rep.meshCount} अलग मेश (पार्ट) हैं` : "यह मॉडल एक ही टुकड़ा (single mesh) है";
  $("parts-info").textContent = rep.separable
    ? (rep.recognized.length ? `नाम से पहचाने गए: ${[...new Set(rep.recognized)].join(", ")}। नहीं मिले: ${rep.missing.join(", ")}।` : "नामों से ट्रैक्टर के पार्ट नहीं पहचाने जा सके, पर हर मेश दिखा/छुपा सकते हैं।")
    : "इसमें टायर, बोनट आदि अलग-अलग पार्ट नहीं हैं, इसलिए इन्हें अलग से छुपाया या बदला नहीं जा सकता। अलग पार्ट सिर्फ़ तब होते हैं जब GLB फ़ाइल में कई नामी मेश हों (जैसे Blender में बने मॉडल)।";
  if (!rep.separable) return;
  rep.parts.forEach((p, i) => {
    const li = document.createElement("li"), cb = document.createElement("input");
    cb.type = "checkbox"; cb.checked = true; cb.id = "part" + i;
    cb.addEventListener("change", () => { p.object.visible = cb.checked; });
    const lab = document.createElement("label"); lab.htmlFor = cb.id;
    lab.textContent = p.label ? `${p.label} (${p.name})` : p.name;
    li.append(cb, lab); list.append(li);
  });
}

/* ---------- UI helpers ---------- */
function say(text, ok = false) { const el = $("message"); el.hidden = !text; el.textContent = text || ""; el.classList.toggle("ok", ok); }
function setBusy(b) { state.busy = b; $("btn-generate").disabled = b || !state.photos.length; $("photos").disabled = b; }
function setProgress(text, done = false) { const p = $("progress"); p.hidden = !text; p.classList.toggle("done", done); $("progress-text").textContent = text || ""; }
function setModel(buf) { state.glb = buf; $("btn-download").disabled = !buf; }
function setNote(t) { const n = $("notes"); n.hidden = !t; n.textContent = t || ""; }

/* ---------- photos ---------- */
$("photos").addEventListener("change", (e) => {
  for (const f of [...e.target.files].filter((f) => f.type.startsWith("image/"))) {
    if (state.photos.length >= MAX_PHOTOS) { say(`अधिकतम ${MAX_PHOTOS} फोटो चुन सकते हैं।`); break; }
    state.photos.push({ file: f, url: URL.createObjectURL(f) });
  }
  e.target.value = ""; renderThumbs();
});
function renderThumbs() {
  const box = $("thumbs"); box.replaceChildren();
  state.photos.forEach((p, i) => {
    const fig = document.createElement("figure"); if (i === 0) fig.className = "main";
    const img = new Image(); img.src = p.url; img.alt = `फोटो ${i + 1}`;
    img.addEventListener("click", () => { state.photos.unshift(state.photos.splice(i, 1)[0]); renderThumbs(); });
    const x = document.createElement("button"); x.type = "button"; x.textContent = "×"; x.setAttribute("aria-label", "फोटो हटाएँ");
    x.addEventListener("click", () => { URL.revokeObjectURL(p.url); state.photos.splice(i, 1); renderThumbs(); });
    fig.append(img, x); box.append(fig);
  });
  $("btn-generate").disabled = state.busy || !state.photos.length;
  setNote(state.photos.length ? "पीली बॉर्डर वाली फोटो ही 3D बनाने में इस्तेमाल होती है। सबसे साफ़, पूरे ट्रैक्टर वाली (तिरछे सामने-बगल से) फोटो पहले रखें: उस पर टैप करें।" : "");
}
async function shrink(file, maxSide = 1600) {
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return (await new Promise((r) => c.toBlob(r, "image/jpeg", 0.92))) || file;
  } catch { return file; }
}

/* ---------- generation ---------- */
$("btn-generate").addEventListener("click", generate);
async function generate() {
  say(""); setModel(null); setNote(""); setBusy(true);
  const settings = loadSettings(), engine = ENGINES[settings.engine] || ENGINES.hf;
  try {
    setProgress("फोटो तैयार हो रही हैं…");
    const photos = [];
    for (const [i, p] of state.photos.entries()) photos.push({ blob: await shrink(p.file), name: `photo${i}.jpg` });
    const buf = await engine.run({ photos, settings, onStatus: (t) => setProgress(t) });
    await showGlb(buf.slice(0)); setModel(buf);
    setProgress("मॉडल तैयार है", true);
    say("असली AI मॉडल बन गया। घुमाकर देखें, फिर GLB डाउनलोड करें।", true);
    setNote(engine.notes.join(" "));
  } catch (e) { setProgress(""); say(explainError(e)); }
  finally { setBusy(false); }
}

/* ---------- local GLB preview ---------- */
$("glb-file").addEventListener("change", async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const buf = await f.arrayBuffer(); await showGlb(buf.slice(0)); setModel(buf);
    setProgress(""); say("फ़ाइल खुल गई (यह AI से नहीं बनी, आपकी चुनी हुई फ़ाइल है)।", true);
  } catch { say("यह मान्य GLB फ़ाइल नहीं है।"); }
});

/* ---------- download ---------- */
$("btn-download").addEventListener("click", () => {
  if (!state.glb) return;
  const name = `dhakad3d-tractor-${Date.now()}.glb`;
  if (window.Android?.saveGlb) {
    const bytes = new Uint8Array(state.glb); let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    window.Android.saveGlb(btoa(bin), name);
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([state.glb], { type: "model/gltf-binary" })); a.download = name; a.click();
  }
});
window.onGlbSaved = (ok, info) => say(ok ? `सेव हो गया: Downloads फोल्डर में ${info}` : "सेव नहीं हो पाया: " + info, ok);

/* ---------- settings dialog ---------- */
const dlg = $("dlg-settings");
const engineRadios = () => [...document.querySelectorAll('input[name="engine"]')];
function syncEngineUi() {
  const v = engineRadios().find((r) => r.checked)?.value;
  $("set-hf").hidden = v !== "hf"; $("set-own").hidden = v !== "own";
}
engineRadios().forEach((r) => r.addEventListener("change", syncEngineUi));
function readForm() {
  return { engine: engineRadios().find((r) => r.checked)?.value || "hf", hfToken: $("hf-token").value.trim(),
    hfSpace: $("hf-space").value.trim() || DEFAULT_SPACE, ownServer: $("own-url").value.trim() };
}
$("btn-settings").addEventListener("click", () => {
  const s = loadSettings();
  engineRadios().forEach((r) => (r.checked = r.value === s.engine));
  $("hf-token").value = s.hfToken; $("hf-space").value = s.hfSpace; $("own-url").value = s.ownServer;
  $("server-status").textContent = ""; syncEngineUi(); dlg.showModal();
});
$("btn-save").addEventListener("click", () => saveSettings(readForm()));
$("btn-test").addEventListener("click", async () => {
  const st = $("server-status"), s = readForm();
  st.textContent = "जाँच रही है…";
  try { st.textContent = await ENGINES[s.engine].check(s); }
  catch (e) { st.textContent = explainError(e); }
});
if (!loadSettings().hfToken && loadSettings().engine === "hf")
  setNote("शुरू करने से पहले 'सेटिंग' में अपना मुफ़्त Hugging Face टोकन डालें।");
