(() => {
"use strict";
let D = null;
const nf = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const fmt = (x) => nf.format(Math.abs(x) < 1e-9 ? 0 : x);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};
const EPS = 1e-9;

/* Recipe choices (item -> recipe id, "" = external input) exist only in "Mon usine".
   Part sheets always show the standard recipes. */
/* The active factory's data (see "factories" below): goals [{c, rate}], recipe choices, and extraction settings of raw
   resources: item -> {m: extractor (absent = smallest that fits), p: purity (absent = Normal)}. */
let factory = [], choiceF = {}, extF = {};
let choice = {};
function useChoices() { choice = view === "factory" ? choiceF : {}; }
let sel = null, bsel = null;                 // part and building shown in their sheets
let view = "item";                           // "item" | "building" | "factory" | "transport"
let sheetKind = "item";                      // last sheet opened ("item" or "building"): the first tab goes back to it
const catOpen = {};                          // catalogue groups unfolded or folded by the user (memory only)
const othersOpen = { main: false, byp: false };   // item sheet: "Autres recettes" / "Obtenu en sous-produit" unfolded
const foldOpen = { "b-Architecture": false, "r-fic": false };   // "Utilisé pour construire": building groups (data-fold), open unless set here; kept across parts
let qMode = store.get("sp-qmode", "unit");   // "unit" = for 1 part, "machine" = per minute for 1 machine
let tab = "uses", tabI = store.get("sp-tab-i", "uses"), tabF = store.get("sp-tab-f", "steps");
let flash = "";
const openRows = new Set();
const treeOpen = new Map();   // tree node "scope|path" → open; memory only, so re-renders keep what the user unfolded
const uF = { q: "", cat: "", alt: true, ev: false };
const hashOf = (c) => c.toLowerCase().replace(/_/g, "-");
const bHash = (r) => "bat-" + r.replace(/^Recipe_|_C$/g, "").toLowerCase();   // building sheet: #bat-constructormk1
// search text: lower case, accents dropped (« boitier » finds « Boîtier », « petrole » finds « Pétrole »)
const fold = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const CLEAR_X = `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;   // centred, unlike a "×" glyph
const hit = (it, q) => fold(it.fr).includes(q) || fold(it.en).includes(q);   // q already folded

/* ---------- data helpers ---------- */
const name = (c) => (D.items[c] ? D.items[c].fr : c);
const unit = (c) => (D.items[c] && D.items[c].fl ? " m³" : "");
const bIcon = (b) => b.ico   // building icon, placeholder when the icon is missing
  ? `<img class="ico sm" src="assets/images/buildings/${b.ico}.png" alt="" loading="lazy" width="64" height="64">`
  : `<span class="ico ph sm" aria-hidden="true"></span>`;
const icon = (c, cls = "") => D.items[c] && D.items[c].ico
  ? `<img class="ico ${cls}" src="assets/images/items/${c}.png" alt="" loading="lazy" width="64" height="64">`
  : `<span class="ico ph ${cls}" aria-hidden="true"></span>`;
const recipeOf = (c) => (Object.prototype.hasOwnProperty.call(choice, c) ? choice[c] || null : D.std[c] || null);
/* Parts with no standard machine recipe whose main output is the part: their default (D.std) is an alternate recipe,
   or there is none. A by-product is never a default. mainAlts: the alternates that make the part as main output. */
const noStd = (c) => !D.items[c].raw && (!D.std[c] || D.recipes[D.std[c]].alt);
const mainAlts = (c) => (D.opts[c] || []).filter((r) => D.recipes[r].alt && D.recipes[r].o[0][0] === c);
const bypOf = (c) => (D.opts[c] || []).filter((r) => D.recipes[r].o[0][0] !== c);
const isByp = (c) => noStd(c) && bypOf(c).length > 0;
/* "Alt." tag of alternate recipes; its tooltip says how the recipe is unlocked: a hard drive, or M.A.M. research (mam) */
const altTip = (rs) => `Recette alternative, débloquée ${rs.every((r) => D.recipes[r].mam) ? "par une recherche du M.A.M." : "avec un disque dur"}`;
const altTag = (rs) => `<span class="tag alt" data-tip="${altTip(rs)}">Alt.</span>`;
const perMin = (r, c, side) => { const R = D.recipes[r]; const e = R[side].find((x) => x[0] === c); return e ? e[1] * 60 / R.t : 0; };
const mName = (m) => D.machines[m] || m;
const mIcon = (m) => `<img class="ico sm mico" src="assets/images/machines/${m}.png" alt="" loading="lazy" width="64" height="64">`;
/* Buildings: machine, extractor or power plant class (Build_…) -> building (its build recipe), filled at load */
let byM = {};
const hitB = (b, q) => fold(b.fr).includes(q) || (b.en && fold(b.en).includes(q));   // q already folded
/* Machine name as a link to its building sheet (cost and power in its tooltip); plain text if the building is unknown */
const mLink = (m, label) => { const r = byM[m], t = esc(label == null ? mName(m) : label); return r ? `<button class="link blink" type="button" data-bpick="${r}">${t}</button>` : t; };
const qChip = (x, a, per = "") => `<button class="chip" data-pick="${x}">${icon(x, "sm")}<span class="num qn">${fmt(a)}${unit(x)}${per}</span>${esc(name(x))}</button>`;
/* Power of n machines (n may be fractional) drawing mw each at 100 %. The game draws mw × clock^PEXP
   (mPowerConsumptionExponent: 1,321929 = log2(2,5) for production machines and extractors), so a machine at 50 % uses
   40 % of its power. real: floor(n) machines at 100 %, the last one at the clock it needs; full: every machine at 100 %. */
const PEXP = 1.321929;
function powerOf(n, mw, clock = 100) {   // clock: % of the machines (extractors with power shards); the last one runs slower
  const c = clock / 100, whole = Math.ceil(n - 1e-6), full = Math.floor(n + 1e-6), frac = n - full;
  return { real: (full * Math.pow(c, PEXP) + (frac > 1e-6 ? Math.pow(frac * c, PEXP) : 0)) * mw, full: whole * Math.pow(c, PEXP) * mw };
}
/* Clock of extractors (Mon usine, ext.k): 1 to 250 %; above 100 %, 1 power shard per started 50 % (3 shards = 250 %) */
const MAX_CLOCK = 250;
const clockOf = (ch) => { const k = +(ch && ch.k); return k >= 1 && k <= MAX_CLOCK ? k : 100; };
const shardsFor = (k) => (k > 100 + 1e-9 ? Math.ceil((k - 100) / 50 - 1e-9) : 0);
const fmtIn = (x) => String(+(+x).toFixed(2)).replace(".", ",");
const round2 = (x) => Math.round(x * 100) / 100;
const MAX_RATE = 100000;
const clampRate = (x) => Math.min(MAX_RATE, round2(x));
const parseNum = (s) => { const v = parseFloat(String(s).replace(/\s/g, "").replace(",", ".")); return v >= 0 && isFinite(v) ? v : null; };
const defaultRate = (c) => { const r = recipeOf(c); return r ? perMin(r, c, "o") : 60; };

/* ---------- factories: up to MAX_FACTORIES, one active ----------
   sp-factories = { cur: id, list: [{ id, name, goals, choices, ext, via }] }; via = transport choice per resource.
   Mon usine, Transport (Ressources de Mon usine) and the share link work on the active factory. */
const MAX_FACTORIES = 5, NAME_MAX = 30;
const FULL_TIP = `Maximum de ${MAX_FACTORIES} usines atteint : supprimez-en une pour en créer une autre.`;
const isObj = (o) => !!o && typeof o === "object" && !Array.isArray(o);
function loadFactories() {
  const goalsOf = (g) => (Array.isArray(g) ? g.filter((x) => x && typeof x.c === "string" && +x.rate >= 0).map((x) => ({ c: x.c, rate: clampRate(+x.rate) })) : []);
  const s = store.get("sp-factories", null);
  if (isObj(s) && Array.isArray(s.list)) {
    const list = s.list.filter(isObj).slice(0, MAX_FACTORIES).map((f, i) => ({ id: f.id, name: String(f.name || "").trim().slice(0, NAME_MAX) || String(i + 1),
      goals: goalsOf(f.goals), choices: isObj(f.choices) ? f.choices : {}, ext: isObj(f.ext) ? f.ext : {}, via: isObj(f.via) ? f.via : {} }));
    if (list.some((f, i) => !Number.isInteger(f.id) || list.findIndex((g) => g.id === f.id) !== i)) list.forEach((f, i) => { f.id = i + 1; });   // unreadable or duplicate ids
    return { cur: list.some((f) => f.id === s.cur) ? s.cur : list.length ? list[0].id : null, list };
  }
  // before several factories: a single one in sp-factory, sp-choice-f (or sp-choice) and sp-extract; transport choices in sp-transport
  const goals = goalsOf(store.get("sp-factory", [])), choices = store.get("sp-choice-f", null) || store.get("sp-choice", {});
  if (!goals.length) return { cur: null, list: [] };
  const ext = store.get("sp-extract", {}), T0 = store.get("sp-transport", {});
  return { cur: 1, list: [{ id: 1, name: "1", goals, choices: isObj(choices) ? choices : {}, ext: isObj(ext) ? ext : {}, via: isObj(T0) && isObj(T0.via) ? { ...T0.via } : {} }] };
}
const FS = loadFactories();
const curF = () => FS.list.find((f) => f.id === FS.cur) || null;
function bindFactory() { const f = curF(); factory = f ? f.goals : []; choiceF = f ? f.choices : {}; extF = f ? f.ext : {}; useChoices(); }
function saveFS() {
  const f = curF();
  if (f) { f.goals = factory; f.choices = choiceF; f.ext = extF; }
  store.set("sp-factories", FS);
}
const saveFactory = saveFS, saveChoice = saveFS, saveExt = saveFS;
function setFactory(id) { saveFS(); FS.cur = id; bindFactory(); saveFS(); syncNav(); }
function createFactory(nm) {
  const id = Math.max(0, ...FS.list.map((f) => f.id)) + 1;
  FS.list.push({ id, name: (nm || "").trim().slice(0, NAME_MAX) || defaultFactoryName(), goals: [], choices: {}, ext: {}, via: {} });
  setFactory(id);
  return curF();
}
function deleteFactory(id) {
  const i = FS.list.findIndex((f) => f.id === id);
  if (i < 0) return;
  saveFS();
  FS.list.splice(i, 1);
  if (FS.cur === id) FS.cur = FS.list.length ? FS.list[Math.min(i, FS.list.length - 1)].id : null;
  bindFactory(); saveFS(); syncNav();
}
/* Copy of a factory (parts, recipes, extraction and transport settings) under a new name; it becomes the active one */
function duplicateFactory(src, nm) {
  saveFS();
  const id = Math.max(0, ...FS.list.map((f) => f.id)) + 1, cp = JSON.parse(JSON.stringify(src));
  FS.list.push({ ...cp, id, name: nm.trim().slice(0, NAME_MAX) });
  setFactory(id);
  return curF();
}
function copyName(nm) {   // "Nord (copie)", then "Nord (copie 2)"…; cut to NAME_MAX, unique among the factories
  for (let i = 1; ; i++) {
    const suf = i === 1 ? " (copie)" : ` (copie ${i})`, s = nm.slice(0, NAME_MAX - suf.length).trimEnd() + suf;
    if (!factoryNameErr(s, null)) return s;
  }
}
function defaultFactoryName() { for (let i = 1; ; i++) if (!FS.list.some((f) => f.name === String(i))) return String(i); }
function factoryNameErr(nm, id) {
  nm = nm.trim().toLocaleLowerCase("fr");
  if (!nm) return "Donnez un nom à l'usine.";
  return FS.list.some((f) => f.id !== id && f.name.toLocaleLowerCase("fr") === nm) ? "Une autre usine porte déjà ce nom." : "";
}
const fLabelTxt = (f) => (/^\d+$/.test(f.name) ? `l'usine ${f.name}` : `l'usine « ${f.name} »`);   // "l'usine 2", "l'usine « Nord »"
const fLabel = (f) => esc(fLabelTxt(f));
const sameFactory = (f, S) => shareCode(f.goals, f.choices, f.ext) === shareCode(S.goals, S.choices, S.ext);

/* Structural depth (steps from raw inputs) under current choices. */
let lvlMemo = {};
function lvlOf(c, stack = []) {
  if (c in lvlMemo) return lvlMemo[c];
  const r = recipeOf(c);
  if (!r || stack.includes(c)) return 0;
  let l = 0;
  for (const [i] of D.recipes[r].i) if (!stack.includes(i) && i !== c) l = Math.max(l, lvlOf(i, stack.concat(c)) + (recipeOf(i) ? 1 : 0));
  if (!stack.length) lvlMemo[c] = l;
  return l;
}
/* Does the production tree of c (current choices) consume x? */
let needMemo = {};
function needs(c, x, stack = []) {
  const key = c + "|" + x;
  if (key in needMemo) return needMemo[key];
  const r = recipeOf(c);
  let v = false;
  if (r && !stack.includes(c)) {
    for (const [i] of D.recipes[r].i) {
      if (i === x || (!stack.includes(i) && needs(i, x, stack.concat(c)))) { v = true; break; }
    }
  }
  if (!stack.length) needMemo[key] = v;
  return v;
}

/* ---------- planner: targets -> net production, with by-product recovery ---------- */
function plan(targets, given = {}) {   // given: extra supply from outside the chain (by-products of a recipe card)
  let produce = {}, res = null, converged = false;
  for (let it = 0; it < 400; it++) {
    const demand = {}, supply = { ...given }, mach = {}, supplyBy = {};
    for (const t of targets) demand[t.c] = (demand[t.c] || 0) + t.rate;
    for (const c in produce) {
      const q = produce[c];
      if (q <= EPS) continue;
      const r = recipeOf(c), R = D.recipes[r];
      const n = q / perMin(r, c, "o");
      mach[c] = { r, n };
      for (const [i, a] of R.i) demand[i] = (demand[i] || 0) + a * 60 / R.t * n;
      for (const [b, a] of R.o) if (b !== c) {
        supply[b] = (supply[b] || 0) + a * 60 / R.t * n;
        (supplyBy[b] ||= {})[c] = (supplyBy[b][c] || 0) + a * 60 / R.t * n;
      }
    }
    const next = {};
    let delta = 0;
    for (const c in demand) {
      if (!recipeOf(c)) continue;
      const v = Math.max(0, demand[c] - (supply[c] || 0));
      if (v > EPS) next[c] = v;
      delta = Math.max(delta, Math.abs(v - (produce[c] || 0)));
    }
    for (const c in produce) if (!(c in next)) delta = Math.max(delta, produce[c]);
    res = { demand, supply, mach, produce, supplyBy };
    produce = next;
    if (delta < 1e-7) { converged = true; break; }
  }
  const { demand, supply, mach, supplyBy } = res;
  const raw = {}, recovered = {}, surplus = {};
  for (const c in demand) if (!recipeOf(c)) { const v = demand[c] - (supply[c] || 0); if (v > EPS) raw[c] = v; }
  for (const b in supply) {
    const used = Math.min(supply[b], demand[b] || 0);
    if (used > EPS) recovered[b] = used;
    if (supply[b] - used > EPS) surplus[b] = supply[b] - used;
  }
  const flows = {};
  for (const t of targets) (flows[t.c] ||= {})["__goal"] = ((flows[t.c] || {})["__goal"] || 0) + t.rate;
  for (const c in mach) {
    const R = D.recipes[mach[c].r];
    for (const [i, a] of R.i) (flows[i] ||= {})[c] = ((flows[i] || {})[c] || 0) + a * 60 / R.t * mach[c].n;
  }
  let nMach = 0, mw = 0, mwFull = 0;   // mw: real power (powerOf), mwFull: every machine at 100 %
  for (const c in mach) { nMach += Math.ceil(mach[c].n - 1e-6); const p = powerOf(mach[c].n, D.recipes[mach[c].r].mw); mw += p.real; mwFull += p.full; }
  return { demand, supply, mach, raw, recovered, surplus, nMach, mw, mwFull, converged, flows, supplyBy };
}

/* ---------- catalogue ---------- */
function renderCatalogue() {
  const q = fold(document.getElementById("q").value.trim());
  const groups = {};
  for (const c in D.items) {
    const it = D.items[c];
    if (q && !hit(it, q)) continue;
    (groups[it.cat] ||= []).push(c);
  }
  let h = "";
  const isOpen = (key, def) => (q ? true : catOpen[key] === undefined ? def : catOpen[key]);
  for (const g of D.cats) {
    const list = groups[g];
    if (!list) continue;
    list.sort((a, b) => name(a).localeCompare(name(b), "fr"));
    h += `<details class="cat-group" data-cg="i-${esc(g)}" ${isOpen("i-" + g, !(g === "Autres" || g.startsWith("FICSMAS"))) ? "open" : ""}><summary>${esc(g)} <span class="num">${list.length}</span></summary>` +
      list.map((c) => `<div class="pickrow"><button class="pick${view === "item" && c === sel ? " on" : ""}" data-pick="${c}">${icon(c, "sm")}<span>${esc(name(c))}</span></button>${D.std[c] ? `<button class="padd" type="button" data-quickadd="${c}" aria-haspopup="dialog" data-tip="Ajouter à mon usine" aria-label="Ajouter ${esc(name(c))} à mon usine"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 2.5v11M2.5 8h11" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>` : ""}</div>`).join("") +
      `</details>`;
  }
  // buildings, grouped like the build menu; cost and power in the tooltip
  const bs = Object.keys(D.buildings).filter((r) => !q || hitB(D.buildings[r], q));
  if (bs.length) {
    h += `<div class="cat-sep">Bâtiments <span class="num">${bs.length}</span></div>`;
    for (const g of D.bcats) {
      const list = bs.filter((r) => D.buildings[r].g === g).sort((a, b) => D.buildings[a].fr.localeCompare(D.buildings[b].fr, "fr"));
      if (!list.length) continue;
      h += `<details class="cat-group" data-cg="b-${esc(g)}" ${isOpen("b-" + g, !["Architecture", "Autres", "FICSMAS (événement)"].includes(g)) ? "open" : ""}><summary>${esc(g)} <span class="num">${list.length}</span></summary>` +
        list.map((r) => `<div class="pickrow"><button class="pick${view === "building" && r === bsel ? " on" : ""}" data-bpick="${r}">${bIcon(D.buildings[r])}<span>${esc(D.buildings[r].fr)}</span></button></div>`).join("") + `</details>`;
    }
  }
  document.getElementById("catlist").innerHTML = h || `<p class="empty" style="padding:10px">Aucune pièce ni aucun bâtiment ne correspond.</p>`;
}

/* ---------- formatting ---------- */
function machinesTxt(n, m) {
  const whole = Math.ceil(n - 1e-6);
  let sub = "";
  if (whole > 0 && Math.abs(n - Math.round(n)) > 1e-4) {
    if (whole === 1) sub = `1 machine à ${fmt(n * 100)} %`;
    else sub = `${whole} machines, dont 1 à ${fmt((n - Math.floor(n + 1e-6)) * 100)} %`;
  }
  return `<span class="mach"><span class="mline">${mIcon(m)}<span><span class="num">${fmt(n)}</span> × ${mLink(m)}</span></span>${sub ? `<small>${sub}</small>` : ""}</span>`;
}
const BELTS = [[60, "Mk.1"], [120, "Mk.2"], [270, "Mk.3"], [480, "Mk.4"], [780, "Mk.5"], [1200, "Mk.6"]];
const PIPES = [[300, "Mk.1"], [600, "Mk.2"]];
function transportTxt(c, r) {
  const fl = D.items[c].fl, list = fl ? PIPES : BELTS, top = list[list.length - 1];
  const fit = list.find(([cap]) => r <= cap + EPS);
  if (fit) return `1 ${fl ? "tuyau" : "tapis"} ${fit[1]}`;
  return `${Math.ceil(r / top[0] - EPS)} ${fl ? "tuyaux" : "tapis"} ${top[1]}`;
}
/* ---------- extraction of raw resources (Mon usine) ---------- */
const PURITY = [["Impure", "impur", 0.5], ["Normal", "normal", 1], ["Pure", "pur", 2]];
const purOf = (p) => PURITY.find((x) => x[0] === p) || PURITY[1];
const pluralName = (s, n) => (n > 1 ? s.replace(/^(\S*?)(s?)(\s|$)/, (m, w, s2, sp) => w + "s" + sp) : s);
function extOptions(c) {                 // extractors able to take c, smallest first
  if (!D.extractors || !D.items[c] || !D.items[c].raw) return [];
  return Object.keys(D.extractors).filter((k) => { const r = D.extractors[k].res; return r === "solid" ? !D.items[c].fl : r.includes(c); });
}
/* Default extractor: the smallest one that covers the need alone on the chosen node; above that, several of the largest. */
function autoExtractor(opts, rate, mul) {
  return opts.find((k) => rate <= D.extractors[k].rate * mul + EPS) || opts[opts.length - 1];
}
function extractionOf(c, rate) {         // { m, p, auto, per, n, whole, press, mw, mwFull } or null; mw real, mwFull all at 100 % (powerOf)
  const opts = extOptions(c);
  if (!opts.length || !(rate > EPS)) return null;
  const ch = extF[c] || {}, pur = D.extractors[opts[0]].pur;
  const p = pur ? purOf(ch.p)[0] : "", k = clockOf(ch), mul = (pur ? purOf(p)[2] : 1) * k / 100;   // purity × clock
  const m = ch.m && opts.includes(ch.m) ? ch.m : autoExtractor(opts, rate, mul);
  const X = D.extractors[m], per = X.rate * mul, n = rate / per;
  const press = X.press ? 1 : 0;         // one pressurizer per resource well; counted as a single well
  // a resource well is overclocked through its pressurizer (one per well); other extractors each take their shards,
  // the last one only what its own lower clock needs
  const pw = powerOf(n, X.mw, k), pm = press ? X.press.mw * Math.pow(k / 100, PEXP) : 0;
  const fl = Math.floor(n + 1e-6), fr = n - fl;
  const shards = press ? shardsFor(k) : fl * shardsFor(k) + (fr > 1e-6 ? shardsFor(fr * k) : 0);
  return { c, m, p, k, shards, opts, auto: m === autoExtractor(opts, rate, mul), per, n, whole: Math.ceil(n - 1e-6), press, mw: pw.real + pm, mwFull: pw.full + pm };
}
function extractionTotals(P) {
  const list = Object.keys(P.raw).map((k) => extractionOf(k, P.raw[k])).filter(Boolean);
  return { list, n: list.reduce((s, x) => s + x.whole + x.press, 0), mw: list.reduce((s, x) => s + x.mw, 0), mwFull: list.reduce((s, x) => s + x.mwFull, 0),
    shards: list.reduce((s, x) => s + x.shards, 0), clocked: list.some((x) => x.k !== 100) };
}
const extName = (x) => `${x.whole} ${pluralName(D.extractors[x.m].fr, x.whole)}`;
const fullTxt = (real, full, k = 100) => (full - real > 0.005 ? ` (<span class="num">${fmt(full)}</span> à ${fmt(k)} %)` : "");   // "(15 à 100 %)" when it differs
const shardTxt = (n) => (n ? `${n} éclat${n > 1 ? "s" : ""} de charge` : "aucun éclat de charge");
function extLine(x) {
  const editable = true;                 // the clock can always be set
  const lbl = esc(extName(x));
  const sub = [`<span class="num">${fmt(x.mw)}</span> MW${fullTxt(x.mw, x.mwFull, x.k)}`, x.press && "+ 1 pressuriseur", x.p && `gisement ${purOf(x.p)[1]}`,
    x.k !== 100 && `cadence <span class="num">${fmt(x.k)}</span> %`, x.shards && shardTxt(x.shards)].filter(Boolean)
    .map((t, i, l) => `<span class="nw">${t}${i < l.length - 1 ? " ·" : ""}</span>`).join(" ");
  return `<small class="ext">${editable
    ? `<button type="button" class="ext-btn" id="xb-${x.c}" data-xpick="${x.c}" aria-haspopup="dialog" aria-expanded="false" aria-label="Extraction de ${esc(name(x.c))} : ${lbl}${x.p ? ", gisement " + purOf(x.p)[1] : ""}${x.k !== 100 ? `, cadence ${fmt(x.k)} %` : ""}">${lbl}</button>`
    : `<span>${lbl}</span>`}<span class="sub">${sub}</span></small>`;
}
/* extraction settings: a small dialog under the button */
const xmenu = document.createElement("div");
xmenu.id = "xmenu"; xmenu.setAttribute("role", "dialog"); xmenu.hidden = true;
document.body.appendChild(xmenu);
let xBtn = null;
function xShardLine(x, s1, X) {         // where the power shards go
  if (X.press) return `${shardTxt(s1)} dans le pressuriseur`;
  const lastK = (x.n - Math.floor(x.n + 1e-6)) * x.k;   // clock of the last, slower extractor (0 when all are whole)
  if (x.whole === 1) return `1 extracteur à <span class="num">${fmt(lastK > 1e-6 ? lastK : x.k)}</span> % : <b>${shardTxt(x.shards)}</b>`;
  return `${shardTxt(s1)} par extracteur${x.shards !== x.whole * s1 ? `, le dernier à <span class="num">${fmt(lastK)}</span> % : ${shardTxt(shardsFor(lastK))}` : ""} · <b>${shardTxt(x.shards)}</b> au total`;
}
function fillXmenu() {
  const c = xBtn.dataset.xpick, P = plan(factory.filter((f) => f.rate > 0)), x = extractionOf(c, P.raw[c] || 0);
  if (!x) { closeXmenu(false); return; }
  const X = D.extractors[x.m], short = (k) => D.extractors[k].fr.replace(/^Foreuse /, "");
  const seg = (label, items) => `<div class="lbl">${label}</div><div class="seg" role="group" aria-label="${label}">${items.join("")}</div>`;
  let h = `<h4 id="xm-title">Extraction · ${esc(name(c))}</h4>`;
  if (x.opts.length > 1) h += seg("Extracteur", x.opts.map((k, i) => `<button type="button" data-xm="${k}" aria-pressed="${k === x.m}">${esc(i ? short(k) : D.extractors[k].fr)}</button>`));
  if (x.p) h += seg("Pureté du gisement", PURITY.map(([k, l]) => `<button type="button" data-xpur="${k}" aria-pressed="${k === x.p}">${l[0].toUpperCase() + l.slice(1)}</button>`));
  const KS = [100, 150, 200, 250];
  h += `<div class="lbl" id="xk-lbl">Cadence${X.press ? " du pressuriseur" : ""} (éclats de charge)</div><div class="xk"><div class="seg" role="group" aria-labelledby="xk-lbl">` +
    KS.map((k) => `<button type="button" data-xk="${k}" aria-pressed="${k === x.k}">${k} %</button>`).join("") +
    `</div><label class="xk-in"><input id="xk-in" type="text" inputmode="decimal" autocomplete="off" value="${fmtIn(x.k)}" aria-label="Autre cadence, en %, de 1 à ${MAX_CLOCK}"> %</label></div>`;
  const s1 = shardsFor(x.k);
  h += `<div class="res"><span><span class="num">${fmt(x.per)}${unit(c)}</span> / min par extracteur</span><b>${esc(extName(x))} · ${fmt(x.mw)} MW${fullTxt(x.mw, x.mwFull, x.k)}</b>` +
    (s1 ? `<span class="xk-sh">${xShardLine(x, s1, X)}</span>` : "") + `</div>`;
  const foot = ["Au-delà de 100 % : 1 éclat de charge par tranche de 50 % (250 % au plus). Puissance : cadence élevée à 1,32."];
  if (x.opts.length > 1) foot.push("Par défaut : la plus petite foreuse qui suffit seule sur ce gisement, à cette cadence.");
  if (X.press) foot.push(`Compté pour un seul puits : 1 ${esc(X.press.fr.toLowerCase())} (${fmt(X.press.mw)} MW) par puits, extracteurs sans consommation.`);
  if (foot.length) h += `<p class="foot">${foot.join(" ")}</p>`;
  if (byM[x.m]) h += `<p class="foot">Fiche : ${mLink(x.m, X.fr)}${X.press && byM[x.m.replace("FrackingExtractor", "FrackingSmasher")] ? ` · ${mLink(x.m.replace("FrackingExtractor", "FrackingSmasher"), X.press.fr)}` : ""}</p>`;
  if (extF[c]) h += `<button type="button" class="btn" data-xreset="1">Revenir au réglage par défaut</button>`;
  xmenu.innerHTML = h;
  xmenu.setAttribute("aria-labelledby", "xm-title");
}
function placeXmenu() {
  const b = xBtn.getBoundingClientRect();
  const w = Math.min(320, innerWidth - 16);
  xmenu.style.width = w + "px";
  const h = xmenu.offsetHeight, below = innerHeight - b.bottom - 12;
  xmenu.style.left = Math.max(8, Math.min(b.left, innerWidth - w - 8)) + "px";
  const top = below >= h || below >= b.top - 12 ? b.bottom + 6 : b.top - h - 6;
  xmenu.style.top = Math.max(8, Math.min(top, innerHeight - h - 8)) + "px";   // always inside the window (it scrolls if taller)
}
function openXmenu(btn) {
  hideTip(); closeMenu(false);
  xBtn = btn; btn.setAttribute("aria-expanded", "true");
  xmenu.hidden = false; fillXmenu();
  if (xmenu.hidden) return;
  placeXmenu();
  const f = xmenu.querySelector('[aria-pressed="true"]') || xmenu.querySelector("button");
  if (f) f.focus({ preventScroll: true });
}
function closeXmenu(focusBtn) {
  if (xmenu.hidden) return;
  xmenu.hidden = true;
  if (xBtn) { xBtn.setAttribute("aria-expanded", "false"); if (focusBtn && xBtn.isConnected) xBtn.focus(); }
  xBtn = null;
}
function setExtraction(c, key, val) {    // val "" = back to the default
  const ch = { ...(extF[c] || {}) };
  if (val) ch[key] = val; else delete ch[key];
  if (ch.p === "Normal") delete ch.p;
  if (ch.m) {                            // a choice equal to the default is not kept: the default follows the need
    const P = plan(factory.filter((f) => f.rate > 0)), opts = extOptions(c);
    const pur = opts.length && D.extractors[opts[0]].pur;
    if (ch.m === autoExtractor(opts, P.raw[c] || 0, (pur ? purOf(ch.p)[2] : 1) * clockOf(ch) / 100)) delete ch.m;
  }
  if (Object.keys(ch).length) extF[c] = ch; else delete extF[c];
  saveExt();
  const focusKey = key === "m" ? `[data-xm="${val}"]` : key === "p" ? `[data-xpur="${val}"]` : key === "k" ? (xFromInput ? "#xk-in" : `[data-xk="${val || 100}"]`) : "[data-xm], [data-xpur]";
  updateResults();
  const nb = document.getElementById("xb-" + c);
  if (!nb) { closeXmenu(false); return; }
  xBtn = nb; nb.setAttribute("aria-expanded", "true");
  fillXmenu(); placeXmenu();
  const f = xmenu.querySelector(focusKey) || xmenu.querySelector('[aria-pressed="true"]');
  if (f) f.focus({ preventScroll: true });
}
xmenu.addEventListener("click", (e) => {
  if (!xBtn) return;
  const c = xBtn.dataset.xpick;
  const m = e.target.closest("[data-xm]"), p = e.target.closest("[data-xpur]"), k = e.target.closest("[data-xk]");
  if (m) setExtraction(c, "m", m.dataset.xm);
  else if (p) setExtraction(c, "p", p.dataset.xpur);
  else if (k) setClock(c, +k.dataset.xk, false);
  else if (e.target.closest("[data-xreset]")) { delete extF[c]; setExtraction(c, "", ""); }
});
/* Clock typed in the field: applied on Enter or when the field is left (never re-rendered while typing) */
let xFromInput = false;
function setClock(c, v, fromInput) {
  const k = v >= 1 ? Math.min(MAX_CLOCK, round2(v)) : clockOf(extF[c]);   // empty or below 1 %: back to the current value
  xFromInput = fromInput;
  setExtraction(c, "k", k === 100 ? "" : k);
  xFromInput = false;
}
const applyClockInput = (el) => { if (xBtn) setClock(xBtn.dataset.xpick, parseNum(el.value) || 0, true); };
xmenu.addEventListener("input", (e) => { if (e.target.id === "xk-in") sanitizeDec(e.target); });
xmenu.addEventListener("change", (e) => { if (e.target.id === "xk-in") applyClockInput(e.target); });
xmenu.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.id === "xk-in") { e.preventDefault(); applyClockInput(e.target); return; }
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeXmenu(true); }
});
document.addEventListener("pointerdown", (e) => {
  if (!xmenu.hidden && !xmenu.contains(e.target) && !(e.target.closest && e.target.closest("[data-xpick]") === xBtn)) closeXmenu(false);
}, true);
document.addEventListener("focusin", (e) => {
  if (!xmenu.hidden && !xmenu.contains(e.target) && e.target !== xBtn) closeXmenu(false);
});
document.addEventListener("scroll", (e) => {
  if (xmenu.hidden || xmenu.contains(e.target) || !xBtn) return;
  const b = xBtn.getBoundingClientRect();
  if (!xBtn.isConnected || b.bottom < 0 || b.top > innerHeight) closeXmenu(false); else placeXmenu();
}, true);
window.addEventListener("resize", () => closeXmenu(false));

function recipeLabel(c, r) {
  if (!r) return { tag: "", name: D.items[c].raw ? "Extraction (ressource brute)" : D.std[c] ? "Fourni de l'extérieur" : "Entrée externe", m: null };
  const R = D.recipes[r];
  return { tag: R.alt ? "alt" : r === D.std[c] ? "std" : "", name: R.fr.replace(/\s*\(alternative\)\s*$/i, ""), m: R.m };
}
/* Recipes Mon usine can choose for c: only those whose main output is c. A recipe that gives c as a by-product is
   never offered: planning c with it would run machines for another part (Compacted Coal from Ionized Fuel). */
const mainOpts = (c) => (D.opts[c] || []).filter((r) => D.recipes[r].o[0][0] === c);
function recipeValues(c) {
  const std = D.std[c], raw = D.items[c].raw;
  return (raw || !std ? [""] : []).concat(mainOpts(c), !raw && std ? [""] : []);
}
function recipeSelect(c, id) {
  if (!mainOpts(c).length) return "";
  const cur = recipeOf(c) || "", L = recipeLabel(c, cur);
  return `<button type="button" class="rpick${L.tag === "alt" ? " alt" : ""}" id="${id}" data-rpick="${c}" aria-haspopup="listbox" aria-expanded="false" aria-label="Recette pour ${esc(name(c))} : ${esc(L.name)}">${L.m ? mIcon(L.m) : icon(c, "sm")}${L.tag === "alt" ? '<span class="tag alt">Alt.</span>' : ""}<span class="rp-txt">${esc(L.name)}</span><span class="rp-chev" aria-hidden="true">▾</span></button>`;
}
function optionHtml(c, r, cur, idx, curTag = true) {
  const L = recipeLabel(c, r);
  let body;
  if (r) {
    const R = D.recipes[r], f = 60 / R.t;
    const it = ([x, a], main) => `<span class="ro-it${main === false ? " byp" : ""}">${icon(x, "sm")}<span><span class="num">${fmt(a * f)}${unit(x)}</span> ${esc(name(x))}</span></span>`;
    body = `<div class="ro-mach">${mIcon(R.m)}<span>${esc(mName(R.m))} · par machine et par minute</span></div>
      <div class="ro-flow"><div class="ro-col">${R.i.map((e) => it(e)).join("")}</div><span class="ro-arrow" aria-hidden="true">→</span><div class="ro-col">${R.o.map((e) => it(e, e[0] === c)).join("")}</div></div>`;
  } else body = `<div class="ro-mach"><span>${D.items[c].raw ? "Ressource à amener, aucune machine." : "Arrive de l'extérieur, non calculée."}</span></div>`;
  const tag = L.tag === "std" ? '<span class="tag std">Standard</span>' : L.tag === "alt" ? '<span class="tag alt">Alt.</span>' : "";
  return `<div class="ropt" role="option" id="ro-${idx}" data-val="${r}" aria-selected="${r === cur}" tabindex="-1"><div class="ro-name">${tag}<span class="ro-nm">${esc(L.name)}</span>${r ? speedTag(c, r) : ""}${r === cur && curTag ? '<span class="ro-cur">Utilisée</span>' : ""}</div>${body}</div>`;
}
/* custom listbox for recipes, also used for the drone fuel (button with data-fpick) */
const rmenu = document.createElement("div");
rmenu.id = "rmenu"; rmenu.setAttribute("role", "listbox"); rmenu.hidden = true;
document.body.appendChild(rmenu);
let rmBtn = null;
function openMenu(btn) {
  hideTip();
  if (btn.dataset.fpick != null) {
    rmenu.innerHTML = DRONE_FUELS.map((c, i) => fuelOptHtml(c, i)).join("");
    rmenu.setAttribute("aria-label", "Carburant des drones");
  } else {
    const c = btn.dataset.rpick, cur = recipeOf(c) || "";
    rmenu.innerHTML = recipeValues(c).map((r, i) => optionHtml(c, r, cur, i)).join("");
    rmenu.setAttribute("aria-label", "Recettes pour " + name(c));
  }
  rmenu.hidden = false; rmBtn = btn; btn.setAttribute("aria-expanded", "true");
  rmenu.style.maxHeight = ""; rmenu.scrollTop = 0;
  placeMenu();
  const sel0 = rmenu.querySelector('[aria-selected="true"]') || rmenu.querySelector(".ropt");
  if (sel0) { sel0.focus({ preventScroll: true }); showOpt(sel0); }
}
function placeMenu() {
  const btn = rmBtn;
  const b = btn.getBoundingClientRect();
  const w = Math.min(Math.max(b.width, btn.dataset.fpick != null ? 320 : 440), innerWidth - 16);
  rmenu.style.width = w + "px";
  const below = innerHeight - b.bottom - 12, above = b.top - 12;
  // natural height, borders included (max-height is border-box) and rounded up: scrollHeight alone left a 2px overflow, so a scrollbar showed on menus that fit
  const h = Math.min(Math.ceil(rmenu.getBoundingClientRect().height), Math.max(below, above), innerHeight * 0.7);
  rmenu.style.maxHeight = h + "px";
  rmenu.style.left = Math.max(8, Math.min(b.left, innerWidth - w - 8)) + "px";
  rmenu.style.top = (below >= h || below >= above ? b.bottom + 6 : b.top - h - 6) + "px";
}
function showOpt(o) {   // scroll inside the menu only, never the page
  if (o.offsetTop < rmenu.scrollTop) rmenu.scrollTop = o.offsetTop - 6;
  else if (o.offsetTop + o.offsetHeight > rmenu.scrollTop + rmenu.clientHeight) rmenu.scrollTop = o.offsetTop + o.offsetHeight - rmenu.clientHeight + 6;
}
function closeMenu(focusBtn) {
  if (rmenu.hidden) return;
  rmenu.hidden = true;
  if (rmBtn) { rmBtn.setAttribute("aria-expanded", "false"); if (focusBtn) rmBtn.focus(); }
  rmBtn = null;
}
function chooseRecipe(c, val, btnId) {
  const def = D.items[c].raw ? "" : (D.std[c] || "");
  if (val === def) delete choice[c]; else choice[c] = val;
  saveChoice();
  closeMenu(false);
  render();
  const again = document.getElementById(btnId); if (again) again.focus();
}
function chooseOpt(val) {
  if (!rmBtn) return;
  if (rmBtn.dataset.fpick == null) { chooseRecipe(rmBtn.dataset.rpick, val, rmBtn.id); return; }
  T.fuel = val; saveT(); closeMenu(false); render();
  const again = document.getElementById("tfuel"); if (again) again.focus();
}
rmenu.addEventListener("click", (e) => {
  const o = e.target.closest(".ropt");
  if (o) chooseOpt(o.dataset.val);
});
rmenu.addEventListener("keydown", (e) => {
  const opts = [...rmenu.querySelectorAll(".ropt")];
  const i = opts.indexOf(document.activeElement);
  const go = (j) => { const o = opts[Math.max(0, Math.min(opts.length - 1, j))]; if (o) { o.focus({ preventScroll: true }); showOpt(o); } };
  if (e.key === "ArrowDown") { e.preventDefault(); go(i + 1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); go(i - 1); }
  else if (e.key === "Home") { e.preventDefault(); go(0); }
  else if (e.key === "End") { e.preventDefault(); go(opts.length - 1); }
  else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (opts[i]) chooseOpt(opts[i].dataset.val); }
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
  else if (e.key === "Tab") closeMenu(true);
});
document.addEventListener("keydown", (e) => {
  const b = e.target.closest && e.target.closest("[data-rpick], [data-fpick]");
  if (b && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); openMenu(b); }
});
document.addEventListener("pointerdown", (e) => {
  if (!rmenu.hidden && !rmenu.contains(e.target) && !(e.target.closest && e.target.closest("[data-rpick], [data-fpick]") === rmBtn)) closeMenu(false);
}, true);
document.addEventListener("scroll", (e) => {
  if (rmenu.hidden || rmenu.contains(e.target) || !rmBtn) return;
  const b = rmBtn.getBoundingClientRect();
  if (!rmBtn.isConnected || b.bottom < 0 || b.top > innerHeight) closeMenu(false); else placeMenu();   // follow the button
}, true);
window.addEventListener("resize", () => closeMenu(false));

function choiceNote() {
  const k = Object.keys(choice);
  if (!k.length) return "";
  const s = k.length > 1 ? "s" : "";
  return `<div class="choices"><div class="choices-head"><p class="note">${k.length} recette${s} modifiée${s} :</p><button class="btn" data-reset="1">Revenir aux recettes standard</button></div><div class="chips">` +
    k.map((x) => {
      const R = choice[x] ? D.recipes[choice[x]] : null;
      return `<span class="chip cchip">${icon(x, "sm")}<button class="link" data-pick="${x}">${esc(name(x))}</button>${R && R.alt ? " " + altTag([choice[x]]) : ""}<button class="cx" type="button" data-unchoose="${x}" aria-label="Revenir à la recette standard pour ${esc(name(x))}">×</button></span>`;
    }).join("") + `</div></div>`;
}

/* ---------- shared result blocks ---------- */
const MW_TIP = "Consommation réelle : dans chaque étape, les machines entières tournent à 100 % et la dernière à la cadence nécessaire ; sa puissance suit la cadence élevée à la puissance 1,32 (à 50 %, 40 % de sa puissance).\nSi tout tourne à 100 % : chaque machine entière à pleine cadence, la capacité électrique à prévoir.";
function resultSections(P, targets) {
  const rawK = Object.keys(P.raw).sort((a, b) => P.raw[b] - P.raw[a]);
  const steps = Math.max(0, ...targets.map((t) => (recipeOf(t.c) ? lvlOf(t.c) + 1 : 0)));
  const E = view === "factory" ? extractionTotals(P) : { list: [], n: 0, mw: 0, mwFull: 0 };
  const ext = Object.fromEntries(E.list.map((x) => [x.c, x]));
  let h = `<section><div class="stats">
      <div class="stat"><b>${P.nMach + E.n}</b><span>machines au total</span>${E.n ? `<em>dont <span class="num">${E.n}</span> extracteur${E.n > 1 ? "s" : ""}</em>` : ""}</div>
      <div class="stat" data-tip="${MW_TIP}"><b>${fmt(P.mw + E.mw)}</b><span>MW consommés</span><em><span class="num">${fmt(P.mwFull + E.mwFull)}</span> MW ${E.clocked ? "si aucune machine n'est ralentie" : "si tout tourne à 100 %"}</em>${E.n ? `<em>dont <span class="num">${fmt(E.mw)}</span> MW d'extraction</em>` : ""}</div>
      <div class="stat"><b>${steps}</b><span>étapes de production</span></div>
      <div class="stat"><b>${rawK.length}</b><span>entrées brutes</span></div>
    </div></section>`;
  const lg = rawK.length && view === "factory" ? logistics(rawK.map((k) => ({ c: k, rate: P.raw[k] }))) : null;
  h += `<section><div class="sec-head"><h3 style="margin:0">Ressources à amener</h3>${rawK.length && view === "factory" ? `<button class="btn" data-view="transport" data-tsrc="factory">Transport : tapis, train, drones</button>` : ""}</div>` + (rawK.length ? `<div class="raws">` +
    rawK.map((k) => `<div class="raw">${icon(k)}<div><button class="link" data-pick="${k}">${esc(name(k))}</button><b>${fmt(P.raw[k])}${unit(k)} / min</b><small>${viaTxt(k, P.raw[k])}${D.items[k].raw ? "" : " · entrée non calculée"}</small>${ext[k] ? extLine(ext[k]) : ""}</div></div>`).join("") +
    `</div>` : `<p class="empty">Aucune.</p>`) +
    (E.shards ? `<p class="note">Cadences réglées : <b class="num">${shardTxt(E.shards)}</b> à poser dans les extracteurs.</p>` : "") +
    (lg && (lg.trainW || lg.drones) ? `<p class="note">Logistique choisie : ${lg.summary} · <span class="num">${fmt(lg.mw)}</span> MW pour les gares, quais et héliports (en plus des machines).</p>` : "") +
    (P.converged ? "" : `<p class="note"><span class="tag loop">Boucle</span> Les recettes choisies forment une boucle qui ne se stabilise pas : les quantités sont indicatives.</p>`) + `</section>`;
  const rec = Object.keys(P.recovered), sur = Object.keys(P.surplus);
  if (rec.length || sur.length) {
    h += `<section><h3 style="margin-bottom:10px">Sous-produits</h3>`;
    if (rec.length) h += `<p class="note" style="margin:0 0 6px">Récupérés et réutilisés dans la chaîne (déjà déduits des besoins) :</p><div class="chips">` +
      rec.map((k) => `<button class="chip" data-pick="${k}">${icon(k, "sm")}${esc(name(k))} <span class="num">${fmt(P.recovered[k])}${unit(k)}/min</span></button>`).join("") + `</div>`;
    if (sur.length) h += `<p class="note" style="margin:${rec.length ? 12 : 0}px 0 6px">En surplus, à évacuer ou stocker :</p><div class="chips">` +
      sur.map((k) => `<button class="chip" data-pick="${k}">${icon(k, "sm")}${esc(name(k))} <span class="num">+${fmt(P.surplus[k])}${unit(k)}/min</span></button>`).join("") + `</div>`;
    h += `</section>`;
  }
  return h;
}

let lastP = null;
function byprodOf(P, k, pool) {   // part of P[pool] (surplus or recovered) attributable to the machines making k
  const m = P.mach[k];
  if (!m) return [];
  const R = D.recipes[m.r], out = [];
  for (const [b, a] of R.o) {
    if (b === k || !P[pool][b]) continue;
    const amt = a * 60 / R.t * m.n;
    out.push([b, P[pool][b] * amt / P.supply[b]]);
  }
  return out.filter(([, v]) => v > EPS);
}
const surplusOf = (P, k) => byprodOf(P, k, "surplus");
function stepsHtml(P, targets) {
  lastP = P;
  const tset = new Set(targets.map((t) => t.c));
  const rows = Object.keys(P.mach).filter((k) => P.mach[k].n > EPS);
  for (const t of targets) if (!P.mach[t.c] && recipeOf(t.c) && P.recovered[t.c]) rows.push(t.c);
  rows.sort((a, b) => lvlOf(b) - lvlOf(a) || name(a).localeCompare(name(b), "fr"));
  if (!rows.length) return `<p class="empty">Rien à fabriquer.</p>`;
  let h = `<div class="tbl"><table><thead><tr><th>Pièce</th><th class="r">Débit</th><th>Machines</th><th class="r">MW</th><th>Recette</th></tr></thead><tbody>`;
  let cur = null;
  for (const k of rows) {
    const L = lvlOf(k) + 1;
    if (L !== cur) { cur = L; h += `<tr class="step-row"><td colspan="5">Étape ${L}</td></tr>`; }
    if (!P.mach[k]) {
      h += `<tr id="row-${k}"><td><div class="it">${icon(k, "sm")}<button class="link" data-pick="${k}">${esc(name(k))}</button> <span class="tag tgt" data-tip="Pièce demandée dans votre usine">Objectif</span></div></td>
        <td class="r num">0${unit(k)}/min<small class="sub">+ ${fmt(P.recovered[k])} récupérés</small></td><td><span class="empty">Aucune : entièrement couvert par des sous-produits</span></td><td class="r num">0</td><td>${recipeSelect(k, "rs-" + k)}</td></tr>`;
      continue;
    }
    const { r, n } = P.mach[k], R = D.recipes[r];
    const q = n * perMin(r, k, "o");
    const sur = surplusOf(P, k);
    const isOpen = openRows.has(k);
    h += `<tr id="row-${k}" class="${isOpen ? "xopen" : ""}"><td><div class="it"><button class="xp" data-xp="${k}" aria-expanded="${isOpen}" aria-label="${isOpen ? "Replier" : "Déplier"} le détail de ${esc(name(k))}"><span aria-hidden="true">▸</span></button>${icon(k, "sm")}<button class="link" data-pick="${k}">${esc(name(k))}</button>${tset.has(k) ? ' <span class="tag tgt" data-tip="Pièce demandée dans votre usine">Objectif</span>' : ""}${R.alt ? " " + altTag([r]) : ""}</div></td>
      <td class="r num">${fmt(q)}${unit(k)}/min${sur.map(([b, v]) => `<small class="sur" data-tipitem="${b}">+ ${fmt(v)}${unit(b)} ${esc(name(b))} en surplus</small>`).join("")}</td><td>${machinesTxt(n, R.m)}</td><td class="r num">${fmt(powerOf(n, R.mw).real)}</td>
      <td>${recipeSelect(k, "rs-" + k)}</td></tr>`;
    if (isOpen) h += `<tr class="xrow"><td colspan="5">${rowDetail(P, k, q)}</td></tr>`;
  }
  return h + `</tbody></table></div><p class="note">De la pièce finale (en haut) vers les ressources brutes. MW : consommation réelle, la dernière machine réglée à la cadence nécessaire. Le triangle à gauche d'une ligne déplie sa chaîne de fabrication et sa destination ; un clic sur une destination ouvre l'étape correspondante. Changer une recette ici l'applique partout où cette pièce apparaît.</p>`;
}
function rowDetail(P, k, q) {
  const fl = P.flows[k] || {};
  const dest = Object.keys(fl).sort((a, b) => fl[b] - fl[a]);
  const sur = surplusOf(P, k), reu = byprodOf(P, k, "recovered");
  let h = `<div class="xbox"><div class="xcol"><div class="eyebrow">Fabrication de ${fmt(q)}${unit(k)}/min</div><div class="tree">${treeKids(k, q, 0, [k], "x")}</div></div>`;
  h += `<div class="xcol"><div class="eyebrow">Destination</div><div class="chips" style="margin-top:6px">` +
    dest.map((d) => {   // quantity first, then what it feeds: "225/min pour Lingot d'aluminium"
      const q = `<span class="num">${fmt(fl[d])}${unit(k)}/min</span><span class="pour">pour</span>`;
      return d === "__goal" ? `<span class="chip static">${q}<span class="tag tgt">Objectif</span></span>`
        : `<button class="chip" data-goto="${d}" data-tipitem="${d}">${q}${icon(d, "sm")}${esc(name(d))}</button>`;
    }).join("") +
    `</div>${P.recovered[k] ? `<p class="note">Consommé au total : ${fmt(P.demand[k])}${unit(k)}/min, dont ${fmt(P.recovered[k])}${unit(k)}/min récupérés en sous-produit de ${recFrom(P, k, P.recovered[k])}</p>` : ""}` +
    (reu.length ? `<div class="eyebrow" style="margin-top:14px">Surplus réutilisé</div>` +
      reu.map(([b, v]) => {
        const body = `${icon(b, "sm")}${esc(name(b))} <span class="num">+${fmt(v)}${unit(b)}/min</span>`;
        const chip = P.mach[b] ? `<button class="chip" data-goto="${b}" data-tipitem="${b}">${body}</button>` : `<span class="chip static" data-tipitem="${b}">${body}</span>`;
        return `<div class="reu">${chip}<span class="fromg"><span class="from">pour</span>${usedFor(P, b, v)}</span></div>`;
      }).join("") : "") +
    (sur.length ? `<div class="eyebrow" style="margin-top:14px">Surplus à évacuer</div><div class="chips" style="margin-top:6px">` +
      sur.map(([b, v]) => `<span class="chip static" data-tipitem="${b}">${icon(b, "sm")}${esc(name(b))} <span class="num">+${fmt(v)}${unit(b)}/min</span></span>`).join("") + `</div>` : "") +
    `</div></div>`;
  return h;
}

/* Trees take by-products into account: each node shows what it consumes, the part covered by
   recovered by-products, and only the remainder is produced (or brought in). */
function recFrom(P, k, amount) {      // by-product sources for a recovered amount, as links to their step
  const by = (P.supplyBy || {})[k] || {}, tot = P.supply[k] || 0;
  return Object.keys(by).sort((a, b) => by[b] - by[a]).map((src) =>
    `<button class="srcl" data-goto="${src}" data-tipitem="${src}">${icon(src, "sm")}${esc(name(src))}${Object.keys(by).length > 1 ? ` <span class="num">${fmt(amount * by[src] / tot)}${unit(k)}</span>` : ""}</button>`).join(" ");
}
function usedFor(P, b, amount) {     // consumers of a reused by-product, as links to their step (amounts split pro rata)
  const fl = P.flows[b] || {}, tot = P.demand[b] || 0, us = Object.keys(fl).sort((x, y) => fl[y] - fl[x]);
  return us.map((d) => {
    const amt = us.length > 1 ? ` <span class="num">${fmt(amount * fl[d] / tot)}${unit(b)}</span>` : "";
    return d === "__goal" ? `<span class="srcl static"><span class="tag tgt">Objectif</span>${amt}</span>`
      : `<button class="srcl" data-goto="${d}" data-tipitem="${d}">${icon(d, "sm")}${esc(name(d))}${amt}</button>`;
  }).join(" ");
}
function netSplit(k, q) {
  const P = lastP;
  const dem = P && P.demand[k] ? P.demand[k] : 0;
  if (!dem) return { made: q, rec: 0 };
  const rec = Math.min(q, q * (P.recovered[k] || 0) / dem);
  return { made: Math.max(0, q - rec), rec };
}
function treeNode(k, q, depth, path, sc) {   // sc: tree scope, "t" (Arbres tab) or "x" (step detail)
  const r = recipeOf(k);
  const { made, rec } = netSplit(k, q);
  const recTag = rec > EPS ? `<span class="recl"><span class="tag ok" data-tip="Partie couverte par un sous-produit d'une autre étape de la chaîne">dont ${fmt(rec)}${unit(k)} récupérés</span><span class="fromg"><span class="from">sous-produit de</span>${recFrom(lastP, k, rec)}</span></span>` : "";
  const lab = `<span class="nh">${icon(k, "sm")}<span class="num q" data-tip="${rec > EPS ? "Quantité consommée au total, part récupérée comprise" : "Quantité consommée"}">${fmt(q)}${unit(k)}/min</span><button class="link" data-pick="${k}">${esc(name(k))}</button></span>${recTag}`;
  if (!r) return `<div class="leaf">${lab}<span class="tag raw" data-tip="${D.items[k].raw ? "Ressource extraite, à amener à l'usine" : "Pièce fournie de l'extérieur, non calculée"}">${D.items[k].raw ? "brut" : "entrée"}</span>${rec > EPS && made > EPS ? `<span class="rest">reste <span class="num">${fmt(made)}${unit(k)}/min</span> à amener</span>` : rec > EPS ? `<span class="rest">rien à amener</span>` : ""}</div>`;
  if (path.includes(k)) return `<div class="leaf">${lab}<span class="tag loop" data-tip="Cette pièce se consomme elle-même plus haut dans la chaîne : l'arbre s'arrête ici.">boucle</span></div>`;
  if (made <= EPS) return `<div class="leaf">${lab}<span class="rest">entièrement couvert, rien à fabriquer</span></div>`;
  const R = D.recipes[r], n = made / perMin(r, k, "o"), p = path.concat(k).join(",");
  const st = treeOpen.get(sc + "|" + p), open = st === undefined ? depth === 0 : st;   // by default only the first level below a tree is shown
  return `<details data-k="${k}" data-q="${made}" data-d="${depth}" data-s="${sc}" data-p="${p}"${open ? " open" : ""}><summary><span class="row">${lab}<span class="mk">${mIcon(R.m)}<span class="num q">${fmt(n)} ×</span>${mLink(R.m)}</span>${rec > EPS ? `<span class="rest">pour les <span class="num">${fmt(made)}${unit(k)}/min</span> restants</span>` : ""}</span></summary>${open ? treeKids(k, made, depth, path.concat(k), sc) : ""}</details>`;
}
function treeKids(k, q, depth, path, sc) {
  const r = recipeOf(k), R = D.recipes[r], n = q / perMin(r, k, "o");
  return R.i.map(([i, a]) => treeNode(i, a * 60 / R.t * n, depth + 1, path, sc)).join("");
}
function treesHtml(targets, P) {
  lastP = P;
  return targets.map((t) => `<div class="tree">${treeNode(t.c, t.rate, 0, [], "t")}</div>`).join(`<hr class="sep">`) +
    `<p class="note">Les sous-produits récupérés sont déduits : une ligne indique ce qui est consommé et la part couverte par des sous-produits ; seul le reste est fabriqué. Dépliez une ligne pour remonter la chaîne.</p>`;
}

function filterBar(kind) {
  return `<div class="ufilters">
    <div class="sfield"><input id="uq" type="search" placeholder="Filtrer (ex. turbo)" autocomplete="off" value="${esc(uF.q)}" aria-label="Filtrer la liste"><button class="sclear" type="button" data-clear-for="uq" aria-label="Effacer le filtre">${CLEAR_X}</button></div>
    <select id="ucat" aria-label="Catégorie"><option value="">Toutes les catégories</option>${D.cats.map((g) => `<option${g === uF.cat ? " selected" : ""}>${esc(g)}</option>`).join("")}</select>
  </div>
  <div class="uchecks">
    ${kind === "uses" ? `<label class="ucheck"><input type="checkbox" id="ualt"${uF.alt ? " checked" : ""}> Inclure les recettes alternatives</label>` : ""}
    <label class="ucheck"><input type="checkbox" id="uev"${uF.ev ? " checked" : ""}> Inclure les éléments FICSMAS</label>
  </div><div id="ulist">${kind === "uses" ? usesList(sel) : withoutList(sel)}</div>`;
}
const uMatch = (k) => {
  const it = D.items[k], q = fold(uF.q.trim());
  if (it.ev && !uF.ev && uF.cat !== it.cat) return false;   // FICSMAS hidden unless asked for
  return (!uF.cat || it.cat === uF.cat) && (!q || hit(it, q));
};
const chipOf = (p, extra = "") => `<button class="chip" data-pick="${p}"${extra}>${icon(p, "sm")}${esc(name(p))}</button>`;
function byStep(list, empty) {
  const g = {};
  for (const k of list) (g[recipeOf(k) ? lvlOf(k) + 1 : 0] ||= []).push(k);
  const steps = Object.keys(g).map(Number).sort((a, b) => a - b);
  return steps.length ? steps.map((s) => `<div class="dep-step"><div>${s}</div><div class="chips">` +
    g[s].sort((a, b) => name(a).localeCompare(name(b), "fr")).map((p) => chipOf(p)).join("") + `</div></div>`).join("") : `<p class="empty">${empty}</p>`;
}
function usesList(c) {
  const direct = Object.keys(D.recipes).filter((r) => D.recipes[r].i.some(([i]) => i === c) && (uF.alt || !D.recipes[r].alt));
  const prods = [...new Set(direct.map((r) => D.recipes[r].o[0][0]))].filter(uMatch).sort((a, b) => name(a).localeCompare(name(b), "fr"));
  let h = usec("u-direct", `Directement · ${prods.length} pièce${prods.length > 1 ? "s" : ""}`, prods.length ? `<div class="chips">` + prods.map((p) => {
    const rs = direct.filter((r) => D.recipes[r].o[0][0] === p);
    const alt = rs.every((r) => D.recipes[r].alt);
    return `<button class="chip" data-pick="${p}" data-tip-extra="${esc((rs.length > 1 ? "Recettes : " : "Recette : ") + rs.map((r) => (D.recipes[r].alt ? "Alt. " : "") + D.recipes[r].fr.replace(/\s*\(alternative\)\s*$/i, "")).join(" · "))}">${icon(p, "sm")}${esc(name(p))}${alt ? " " + altTag(rs) : ""}</button>`;
  }).join("") + `</div>` : `<p class="empty">Aucune pièce ne correspond.</p>`);
  const dep = Object.keys(D.items).filter((k) => k !== c && recipeOf(k) && needs(k, c) && uMatch(k));
  h += usec("u-dep", `Tout ce qui en dépend, avec vos recettes actuelles · ${dep.length}`, byStep(dep, "Aucune pièce ne correspond.") +
    `<p class="note">Le chiffre à gauche est l'étape de production de la pièce, comptée depuis les ressources brutes.</p>`);
  return h + buildList(c);
}
const usec = (key, title, body) => `<section class="usec" data-sec="${key}"><h3 class="uh">${title}</h3>${body}</section>`;   // section of the "Utilisé dans" tab
/* Foldable building group: open by default, state kept in foldOpen across re-renders and parts. */
function foldSec(key, title, body) {
  return `<details class="bldg" data-fold="${key}"${foldOpen[key] === false ? "" : " open"}><summary><span class="eyebrow">${title}</span></summary>${body}</details>`;
}
/* Buildings whose construction cost includes the part (direct ingredient only), grouped like the build menu.
   Architecture is folded: dozens of foundations, walls and ramps would bury the rest. */
function buildList(c) {
  const q = fold(uF.q.trim()), FIC = "FICSMAS (événement)";
  const bs = Object.keys(D.buildings).filter((r) => { const b = D.buildings[r]; return b.i.some(([i]) => i === c) && (uF.ev || b.g !== FIC) && (!q || fold(b.fr).includes(q)); })
    .map((r) => ({ r, ...D.buildings[r] }));
  // icon and name only; the cost is in the tooltip (bTip), the part of this sheet in orange; a click opens the building sheet
  const chip = (b) => `<button class="chip" type="button" data-bpick="${b.r}" data-bfor="${c}">${bIcon(b)}${esc(b.fr)}</button>`;
  const grp = (g, list) => `<div class="chips">${list.sort((a, b) => a.fr.localeCompare(b.fr, "fr")).map(chip).join("")}</div>`;
  const title = `Utilisé pour construire · ${bs.length} bâtiment${bs.length > 1 ? "s" : ""}`;
  if (!bs.length) return usec("u-build", title, `<p class="empty">Aucun bâtiment ne correspond.</p>`);
  let h = "";
  for (const g of D.bcats) {
    const list = bs.filter((b) => b.g === g);
    if (list.length) h += foldSec("b-" + g, `${g} · ${list.length}`, grp(g, list));
  }
  return usec("u-build", title, h + `<p class="note">Survolez un bâtiment pour voir son coût de construction (la quantité de cette pièce y est en orange) ; un clic ouvre sa fiche.</p>`);
}
function withoutList(c) {
  const list = Object.keys(D.items).filter((k) => k !== c && recipeOf(k) && !needs(k, c) && uMatch(k));
  return `<h3 class="uh">Fabriqué sans ${esc(name(c))}, avec vos recettes actuelles · ${list.length}</h3>` + byStep(list, "Aucune pièce ne correspond.") +
    `<p class="note">Pièces dont la chaîne complète n'utilise pas cette pièce. Changer une recette alternative peut faire entrer ou sortir une pièce de cette liste.</p>`;
}

function tabsCard(list, body) {
  if (!list.find((t) => t[0] === tab)) tab = list[0][0];
  return `<div class="card"><div class="tabs" role="tablist">` +
    list.map(([k, l]) => `<button class="tab" role="tab" id="tab-${k}" aria-selected="${k === tab}" data-tab="${k}">${l}</button>`).join("") +
    `</div><section id="tabbody">${body(tab)}</section></div>`;
}

/* ---------- views ---------- */
function modeBar() {
  const n = factory.length;
  return `<div class="modes" role="tablist" aria-label="Vue">
    <button class="mode" role="tab" aria-selected="${view === "item" || view === "building"}" data-view="item">${sheetKind === "building" && bsel ? `Fiche bâtiment · ${esc(D.buildings[bsel].fr)}` : `Fiche pièce${sel ? ` · ${esc(name(sel))}` : ""}`}</button>
    <button class="mode" role="tab" aria-selected="${view === "factory"}" data-view="factory">Mon usine <span class="count">${n}</span></button>
    <button class="mode" role="tab" aria-selected="${view === "transport"}" data-view="transport">Transport</button>
  </div>`;
}

function qChips(c, r, list) {           // ingredients / by-products with the amount for 1 part or for 1 machine
  const R = D.recipes[r], main = R.o.find(([o]) => o === c)[1];
  return list.map(([x, a]) => {
    const q = qMode === "unit" ? a / main : a * 60 / R.t;
    return `<button class="chip" data-pick="${x}">${icon(x, "sm")}<span class="num qn">${fmt(q)}${unit(x)}${qMode === "unit" ? "" : "/min"}</span>${esc(name(x))}</button>`;
  }).join("");
}
const outTxt = (c, r) => { const R = D.recipes[r]; return `${fmt(R.o.find(([o]) => o === c)[1] * 60 / R.t)}${unit(c)}/min`; };
const outOf = (c, r) => { const R = D.recipes[r]; return R.o.find(([o]) => o === c)[1] * 60 / R.t; };
function speedTag(c, r) {             // machine output compared with the standard recipe
  const std = D.std[c];
  if (!std || std === r || noStd(c)) return "";   // no standard recipe to compare with
  const k = outOf(c, r) / outOf(c, std);
  if (Math.abs(k - 1) < 0.005) return ` <span class="tag" data-tip="Une machine produit autant qu'avec la recette standard">= standard</span>`;
  const up = k > 1;
  return ` <span class="tag ${up ? "ok" : "loop"}" data-tip="Une machine produit ${fmt(k)} fois ${up ? "plus" : "moins"} qu'avec la recette standard (${fmt(outOf(c, std))}${unit(c)}/min)">×${fmt(k)} par machine</span>`;
}
function rawLine(c, r) {              // raw resources for 1 part (or 1 machine), sub-parts in standard recipes
  /* Only this machine uses recipe r: its inputs are planned with the standard recipes, its other outputs offset
     their needs. Planning c itself with r would loop when r's own chain consumes c (water as a by-product of
     Rebuts d'aluminium or Batterie: the alumina solution needs more water than the recipe gives back). */
  const R = D.recipes[r], n = (qMode === "unit" ? 1 : outOf(c, r)) / outOf(c, r), f = 60 / R.t * n;
  const given = {};
  for (const [o, a] of R.o) if (o !== c) given[o] = (given[o] || 0) + a * f;
  const prev = choice; choice = {}; lvlMemo = {}; needMemo = {};
  const P = plan(R.i.map(([i, a]) => ({ c: i, rate: a * f })), given);
  choice = prev; lvlMemo = {}; needMemo = {};
  const raws = Object.keys(P.raw).sort((a, b) => P.raw[b] - P.raw[a]);
  if (!raws.length) return "";
  return `<div class="rc-raw"><span>${qMode === "unit" ? "Ressources brutes au total :" : "Ressources brutes au total, par minute :"}</span><div class="chips">${raws.map((x) =>
    `<button class="chip" data-pick="${x}">${icon(x, "sm")}<span class="num qn">${fmt(P.raw[x])}${unit(x)}${qMode === "unit" ? "" : "/min"}</span>${esc(name(x))}</button>`).join("")}</div></div>`;
}
function recipeCard(c, r) {
  const R = D.recipes[r], byp = R.o.filter(([o]) => o !== c);
  const tag = R.alt ? altTag([r])
    : r === D.std[c] ? '<span class="tag std">Standard</span>' : "";
  return `<div class="rcard${R.alt ? " alt" : ""}">
    <div class="rc-head">${tag}<b>${esc(recipeLabel(c, r).name)}</b><span class="rc-mach">${mIcon(R.m)}${mLink(R.m)} · 1 machine produit <span class="num">${outTxt(c, r)}</span>${speedTag(c, r)}</span></div>
    <div class="rc-flow"><div class="chips">${qChips(c, r, R.i)}</div>${byp.length ? `<div class="rc-byp"><span>Produit aussi :</span><div class="chips">${qChips(c, r, byp)}</div></div>` : ""}${rawLine(c, r)}</div>
  </div>`;
}
/* "Fabriqué dans" of a part with no standard machine recipe: why, and where it comes from (recipes listed below) */
function noStdNote(c) {
  const it = D.items[c], P = it.fl ? "ce fluide" : "cette pièce", E = it.fl ? "Il" : "Elle";
  const byp = bypOf(c), bs = byp.filter((r) => !D.recipes[r].alt).length, k = mainAlts(c).length;
  const alts = k === 1 ? "une recette alternative" : `${k} recettes alternatives`, direct = k ? `, ou se fabrique directement avec ${alts}` : "";
  let t = bs ? `Aucune recette standard ne fabrique ${P} en produit principal. ${E} sort en sous-produit de ${bs === 1 ? "1 recette" : bs + " recettes"} standard${direct}.`
    : byp.length ? `Aucune recette standard ne fabrique ${P}. ${E} ne sort qu'en sous-produit de recettes alternatives${direct}.`
    : `Aucune recette standard ne fabrique ${P} en machine. ${E} se fabrique avec ${alts}.`;
  if (k === 1) t += " « Ajouter à mon usine » utilise cette recette alternative.";
  else if (k > 1) t += " « Ajouter à mon usine » vous demande laquelle utiliser.";
  let h = `<p class="note" style="margin:0">${esc(t)}</p>`;
  if (it.ws) h += `<p class="note" style="margin:10px 0 6px">Sa recette standard se fabrique à la main, à l'atelier d'équipement, pour 1 ${it.fl ? "m³" : "pièce"} :</p><div class="chips">` +
    it.ws.map(([x, a]) => `<button class="chip" data-pick="${x}">${icon(x, "sm")}<span class="num qn">${fmt(a)}${unit(x)}</span>${esc(name(x))}</button>`).join("") + `</div>`;
  return h;
}
function renderItem() {
  const c = sel, it = D.items[c], ns = noStd(c), r = D.std[c];
  const others = (D.opts[c] || []).filter((x) => ns || x !== r);   // no standard recipe: its alternate default is listed below too
  let h = modeBar() + `<div class="card">
    <section class="head">${icon(c, "lg")}
      <div><div class="eyebrow">${esc(it.cat)}${r ? ` · ${lvlOf(c) + 1} étape${lvlOf(c) ? "s" : ""} depuis les ressources brutes` : it.raw ? " · ressource brute" : ""}</div>
      <h2>${esc(it.fr)}${isByp(c) ? ` <span class="tag byp" data-tip="S'obtient en sous-produit d'autres recettes : aucune recette standard n'en fait son produit principal">Sous-produit</span>` : ""}</h2><div class="en">${esc(it.en)}</div></div>
      ${r ? `<button class="btn primary" data-quickadd="${c}" aria-haspopup="dialog" data-tip="Choisir le débit et l'usine ; si la pièce y est déjà, son débit augmente d'autant">+ Ajouter à mon usine</button>` : ""}
    </section>
    <section><div class="sec-head"><h3 class="uh" style="margin:0">Fabriqué dans</h3>${(D.opts[c] || []).length ? `<div class="seg" role="group" aria-label="Quantités affichées">
        <button class="segb" data-qmode="unit" aria-pressed="${qMode === "unit"}">Pour 1 ${D.items[c].fl ? "m³" : "pièce"}</button><button class="segb" data-qmode="machine" aria-pressed="${qMode === "machine"}">Pour 1 machine/min</button></div>` : ""}</div>`;
  if (ns) h += noStdNote(c);
  else if (r) {
    const R = D.recipes[r];
    const byp = R.o.filter(([o]) => o !== c);
    h += `<div class="made">${mIcon(R.m).replace('ico sm', 'ico')}<div><b>${mLink(R.m)}</b><div class="note" style="margin:0">Recette standard${R.fr !== it.fr ? ` « ${esc(R.fr)} »` : ""} · 1 machine produit <span class="num">${outTxt(c, r)}</span></div></div></div>
      <div class="chips">${qChips(c, r, R.i)}</div>
      ${byp.length ? `<div class="rc-byp" style="margin-top:8px"><span>Produit aussi :</span><div class="chips">${qChips(c, r, byp)}</div></div>` : ""}
      <div style="margin-top:8px">${rawLine(c, r)}</div>`;
  } else if (it.raw) h += `<p class="note" style="margin:0">Ressource brute : elle s'extrait d'un gisement et ne se fabrique dans aucune machine.</p>`;
  h += `</section>`;
  // recipes whose main output is c, then recipes of other parts that also give c (by-product)
  const mains = others.filter((x) => D.recipes[x].o[0][0] === c), byps = others.filter((x) => D.recipes[x].o[0][0] !== c);
  // folded by default; the Alt. tag stays on each recipe card, not on the group title
  const group = (grp, list, title, note) => `<section><details class="others" data-grp="${grp}"${othersOpen[grp] ? " open" : ""}><summary><h3 class="uh" style="display:inline">${title} · ${list.length}</h3></summary>${note}<div class="rcards">${list.map((x) => recipeCard(c, x)).join("")}</div></details></section>`;
  if (mains.length) h += group("main", mains, "Autres recettes", "");
  if (byps.length) h += group("byp", byps, "Obtenu en sous-produit",
    `<p class="note">Recettes d'autres pièces, qui en donnent aussi. Les quantités suivent le choix « Pour 1 ${D.items[c].fl ? "m³" : "pièce"} / Pour 1 machine/min » ci-dessus.</p>`);
  h += `</div>`;
  tab = tabI;
  const tabs = [["uses", "Utilisé dans"], ["without", "Sans cette pièce"]];
  return h + tabsCard(tabs, (t) => filterBar(t));
}
/* ---------- building sheet ---------- */
const HAND = ["Recipe_WorkBench_C", "Recipe_Workshop_C"];   // made by hand: their recipes are not in the data
function powerTxt(b) {          // one line about the power of a building ("" if none)
  const G = b.gen;
  if (G && G.geo) return "Production : variable selon le geyser, sans carburant";
  if (G && G.mw) return `Production : <span class="num">${fmt(G.mw)}</span> MW${G.boost ? ` + ${fmt(G.boost * 100)} % sur le réseau` : ""}`;
  if (b.mw) return `Consommation : <span class="num">${fmt(b.mw)}</span> MW à 100 %`;
  if (b.mwr) return `Consommation : <span class="num">${fmt(b.mwr[0])}</span> à <span class="num">${fmt(b.mwr[1])}</span> MW, variable`;
  return "";
}
function bRawHtml(b) {          // raw resources for the whole cost, sub-parts in standard recipes
  const prev = choice; choice = {}; lvlMemo = {}; needMemo = {};
  const P = plan(b.i.map(([i, a]) => ({ c: i, rate: a })));
  choice = prev; lvlMemo = {}; needMemo = {};
  const raws = Object.keys(P.raw).sort((x, y) => P.raw[y] - P.raw[x]);
  return raws.length ? `<div class="rc-raw" style="margin-top:10px"><span>Ressources brutes au total, avec les recettes standard :</span><div class="chips">${raws.map((x) => qChip(x, P.raw[x])).join("")}</div></div>` : "";
}
/* A recipe of a production machine, as a button to its main output's sheet: icon, name, output per minute (1 machine at 100 %).
   An alternative shows its own name (the icon tells the part); a small line gives what tells recipes apart: the variant of a
   standard recipe, by-products, the average power of variable machines. */
function bRecipeBtn(k) {
  const R = D.recipes[k], f = 60 / R.t, [main, q] = R.o[0];
  const rn = R.fr.replace(/\s*\(alternative\)\s*$/i, ""), pn = name(main);
  const label = R.alt ? rn : pn;
  const subs = [];
  if (!R.alt && rn !== pn) subs.push(esc(rn.startsWith(pn + " (") && rn.endsWith(")") ? rn.slice(pn.length + 2, -1) : rn));
  for (const [x, a] of R.o.slice(1)) subs.push(`+ <span class="num">${fmt(a * f)}${unit(x)}/min</span> ${esc(name(x))}`);
  const b = D.buildings[byM[R.m]];
  if (b && b.mwr) subs.push(`<span class="num">${fmt(R.mw)}</span> MW en moyenne`);
  return `<button class="chip rbtn${R.alt ? " alt" : ""}" type="button" data-pick="${main}" data-s="${esc(fold([label, rn, pn, D.items[main].en, R.en || "", ...R.o.slice(1).map(([x]) => name(x))].join(" ")))}">` +
    `${icon(main, "sm")}<span class="rb-t"><b>${esc(label)}${R.alt ? " " + altTag([k]) : ""}</b>${subs.map((x) => `<small>${x}</small>`).join("")}</span>` +
    `<span class="num rb-q">${fmt(q * f)}${unit(main)}/min</span></button>`;
}
let bRq = "";                     // recipe filter of the building sheet, kept while the same building stays open
const bRqWords = () => fold(bRq.trim()).split(/\s+/).filter(Boolean);
function bRecipesHtml(m) {
  const rs = Object.keys(D.recipes).filter((k) => D.recipes[k].m === m);
  const lab = (k) => (D.recipes[k].alt ? D.recipes[k].fr : name(D.recipes[k].o[0][0]));
  const by = (a, b) => lab(a).localeCompare(lab(b), "fr") || D.recipes[a].fr.localeCompare(D.recipes[b].fr, "fr");
  const ev = (k) => D.items[D.recipes[k].o[0][0]].ev;
  const std = rs.filter((k) => !D.recipes[k].alt && !ev(k)).sort(by), alt = rs.filter((k) => D.recipes[k].alt && !ev(k)).sort(by), fic = rs.filter(ev).sort(by);
  const part = (key, title, list) => (list.length ? foldSec(key, `${title} · <span class="rcnt" data-n="${list.length}">${list.length}</span>`, `<div class="rbtns">${list.map(bRecipeBtn).join("")}</div>`).replace("<details ", `<details data-rgrp="${key}" `) : "");
  return `<section class="rsec"><div class="sec-head"><h3 class="uh" style="margin:0">Recettes · ${rs.length}</h3>` +
    `<div class="sfield rsearch"><input id="brq" type="search" placeholder="Filtrer les recettes (ex. vis, acier)" autocomplete="off" value="${esc(bRq)}" aria-label="Filtrer les recettes"><button class="sclear" type="button" data-clear-for="brq" aria-label="Effacer le filtre">${CLEAR_X}</button></div></div>` +
    `<p class="note" style="margin:6px 0 0">Sortie par minute, pour 1 machine à 100 %.</p><p class="note rempty" hidden></p>` +
    part("r-std", "Standard", std) + part("r-alt", "Alternatives", alt) + part("r-fic", "FICSMAS (événement)", fic) + `</section>`;
}
/* Applies bRq to the recipe buttons in place (never re-renders the field being typed in). While filtering, groups with a hit
   open and the others hide; their saved state (foldOpen) comes back when the filter is cleared. */
function filterBRecipes() {
  const sec = document.querySelector("#sheet .rsec");
  if (!sec) return;
  const w = bRqWords();
  let total = 0;
  for (const g of sec.querySelectorAll("details[data-rgrp]")) {
    let n = 0;
    for (const b of g.querySelectorAll(".rbtn")) { const ok = w.every((x) => b.dataset.s.includes(x)); b.hidden = !ok; if (ok) n++; }
    const c = g.querySelector(".rcnt");
    c.textContent = w.length ? `${n} / ${c.dataset.n}` : c.dataset.n;
    g.hidden = w.length > 0 && !n;
    g.open = w.length ? n > 0 : foldOpen[g.dataset.fold] !== false;
    total += n;
  }
  const e = sec.querySelector(".rempty");
  e.hidden = !w.length || total > 0;
  e.textContent = `Aucune recette ne correspond à « ${bRq.trim()} ».`;
}
function bExtractorHtml(m) {
  const X = D.extractors[m];
  const rows = X.pur ? PURITY.map(([, l, k]) => [`Gisement ${l}`, X.rate * k]) : [["Sur l'eau", X.rate]];
  const res = X.res === "solid" ? Object.keys(D.items).filter((c) => D.items[c].raw && !D.items[c].fl).sort((a, b) => name(a).localeCompare(name(b), "fr")) : X.res;
  const u = X.res === "solid" ? "" : " m³";
  let h = `<section><h3 class="uh">Extraction</h3><div class="tbl"><table><thead><tr><th>Gisement</th><th class="r">Débit à 100 %</th></tr></thead><tbody>` +
    rows.map(([l, v]) => `<tr><td>${esc(l)}</td><td class="r num">${fmt(v)}${u}/min</td></tr>`).join("") + `</tbody></table></div>` +
    `<p class="note">${X.res === "solid" ? "Toutes les ressources solides :" : "Ressource :"}</p><div class="chips">${res.map((c) => `<button class="chip" data-pick="${c}">${icon(c, "sm")}${esc(name(c))}</button>`).join("")}</div>`;
  if (X.press) h += `<p class="note">Se pose sur les nœuds d'un puits de ressources, activé par un ${mLink(m.replace("FrackingExtractor", "FrackingSmasher"), X.press.fr.toLowerCase())} (<span class="num">${fmt(X.press.mw)}</span> MW) ; l'extracteur lui-même ne consomme rien. Le débit du puits dépend de ses nœuds.</p>`;
  return h + `</section>`;
}
function bGenHtml(b) {
  const G = b.gen;
  if (G.geo) return `<section><h3 class="uh">Production</h3><p class="note" style="margin:0">Se pose sur un geyser, sans carburant. Sa production varie en continu selon la pureté du geyser : en moyenne 100 MW (impur), 200 MW (normal) ou 400 MW (pur).</p></section>`;
  if (G.bf) {
    const [f, per, k] = G.bf;
    return `<section><h3 class="uh">Production</h3><p class="note" style="margin:0">Produit <span class="num">${fmt(G.mw)}</span> MW et augmente de ${fmt(G.boost * 100)} % la production de tout le réseau électrique.</p>` +
      `<p class="note">Avec ${esc(name(f))} : ${fmt(k * 100)} % de plus, pendant <span class="num">${fmt(60 / per)}</span> s par unité, soit :</p><div class="chips">${qChip(f, per, "/min")}</div></section>`;
  }
  // one card per fuel (a table would scroll sideways on a phone)
  const line = (l, v) => `<div class="fl"><span>${l}</span>${v}</div>`;
  return `<section><h3 class="uh">Carburants · ${G.fuels.length}</h3><div class="fuels">` +
    G.fuels.map(([f, per, wf, wq]) => `<div class="fuel"><div class="it">${icon(f, "sm")}<button class="link" data-pick="${f}">${esc(name(f))}</button></div>` +
      line("Énergie", `<span class="num">${fmt(G.mw * 60 / per)} MJ${unit(f) ? "/m³" : ""}</span>`) +
      line("Consommation", `<span class="num">${fmt(per)}${unit(f)}/min</span>`) +
      (G.w ? line("Eau", `<span class="num">${fmt(G.w)} m³/min</span>`) : "") +
      line("Déchets", wf ? `<span><span class="num">${fmt(wq)}/min</span> <button class="link" data-pick="${wf}">${esc(name(wf))}</button></span>` : `<span class="empty">Aucun</span>`) + `</div>`).join("") +
    `</div><p class="note">Pour 1 générateur à ${fmt(G.mw)} MW (100 %).${G.w ? " L'eau est consommée quel que soit le carburant." : ""}</p></section>`;
}
function renderBuilding() {
  const r = bsel, b = D.buildings[r], m = b.m, G = b.gen;
  let h = modeBar() + `<div class="card"><section class="head">${bIcon(b).replace("ico sm", "ico lg")}
      <div><div class="eyebrow">Bâtiment · ${esc(b.g)}</div><h2>${esc(b.fr)}</h2>${b.en && b.en !== b.fr ? `<div class="en">${esc(b.en)}</div>` : ""}</div></section>`;
  h += `<section><h3 class="uh">Coût de construction</h3><div class="chips">${b.i.map(([x, a]) => qChip(x, a)).join("")}</div>${bRawHtml(b)}</section>`;
  const tile = (v, l, sub) => `<div class="stat"><b>${v}</b><span>${l}</span>${sub ? `<em>${sub}</em>` : ""}</div>`;
  let t = "";
  if (G && G.geo) t = tile("100 à 400", "MW produits en moyenne", "selon la pureté du geyser");
  else if (G && G.mw) t = tile(fmt(G.mw), "MW produits", G.boost ? `+ ${fmt(G.boost * 100)} % sur le réseau` : "");
  else if (b.mw) t = tile(fmt(b.mw), "MW consommés à 100 %");
  else if (b.mwr) t = tile(`${fmt(b.mwr[0])} à ${fmt(b.mwr[1])}`, "MW consommés", m && D.machines[m] ? "selon la recette et son cycle" : "selon l'effort");
  h += `<section><h3 class="uh">Électricité</h3>${t ? `<div class="stats bstats">${t}</div>` : `<p class="note" style="margin:0">Aucune consommation ni production électrique.</p>`}</section>`;
  if (m && D.machines[m]) h += bRecipesHtml(m);
  else if (m && D.extractors[m]) h += bExtractorHtml(m);
  if (G) h += bGenHtml(b);
  if (HAND.includes(r)) h += `<section><p class="note" style="margin:0">Fabrication à la main : ses recettes ne sont pas reprises dans le planificateur, qui ne compte que les machines.</p></section>`;
  return h + `</div>`;
}
function compoHtml(c) {                 // every part involved, standard recipes, no quantities
  const seen = new Set();
  const walk = (k, path) => {
    const r = recipeOf(k);
    if (!r || path.includes(k)) return;
    for (const [i] of D.recipes[r].i) if (!seen.has(i)) { seen.add(i); walk(i, path.concat(k)); }
  };
  walk(c, []);
  seen.delete(c);
  const raws = [...seen].filter((k) => !recipeOf(k)).sort((a, b) => name(a).localeCompare(name(b), "fr"));
  const parts = [...seen].filter((k) => recipeOf(k));
  let h = `<h3 class="uh">Ressources brutes · ${raws.length}</h3><div class="chips">${raws.map((k) => chipOf(k)).join("")}</div>`;
  h += `<h3 class="uh" style="margin-top:20px">Pièces intermédiaires · ${parts.length}</h3>`;
  h += parts.length ? byStep(parts, "") : `<p class="empty">Aucune : elle se fabrique directement à partir des ressources brutes.</p>`;
  return h + `<p class="note">Tout ce qui entre dans sa fabrication avec les recettes standard, rangé par étape depuis les ressources brutes. Les quantités se calculent dans Mon usine.</p>`;
}

/* Factory selector: one button per factory; in Mon usine, a "+" to create one (greyed out at the maximum). */
function factoryTabs(withAdd) {
  const full = FS.list.length >= MAX_FACTORIES;
  return `<div class="fsel" role="group" aria-label="Usines">` + FS.list.map((f) => `<button type="button" class="fbtn" data-fsel="${f.id}" data-ftip="${f.id}" aria-pressed="${f.id === FS.cur}" aria-label="Usine ${esc(f.name)}, ${f.goals.length} pièce${f.goals.length > 1 ? "s" : ""}"><span class="fname">${esc(f.name)}</span>${withAdd ? `<span class="count">${f.goals.length}</span>` : ""}</button>`).join("") +
    (withAdd ? `<button type="button" class="fbtn fadd" data-fnew="1" aria-disabled="${full}" data-tip="${full ? FULL_TIP : "Créer une usine"}" aria-label="${full ? FULL_TIP : "Créer une usine"}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 2.5v11M2.5 8h11" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>` : "") + `</div>`;
}
/* "Dupliquer": greyed out (aria-disabled, keeps its tooltip) at MAX_FACTORIES; a click then explains in a toast */
function dupBtn() {
  const full = FS.list.length >= MAX_FACTORIES, t = full ? FULL_TIP : "Créer une nouvelle usine avec les mêmes pièces, recettes et réglages";
  return `<button class="btn" type="button" data-fdup="1" aria-haspopup="dialog" aria-disabled="${full}" data-tip="${t}">Dupliquer</button>`;
}
/* Tooltip of a factory button: the parts asked for, their rate, and the recipe when it is an alternate one */
function factoryTip(f) {
  let h = `<div class="t-meta" style="margin-top:0">Usine ${esc(f.name)} · ${f.goals.length ? `${f.goals.length} pièce${f.goals.length > 1 ? "s" : ""}` : "vide"}</div>`;
  if (!f.goals.length) return h + `<div class="t-row"><span>Aucune pièce demandée.</span></div>`;
  return h + `<div class="t-row t-goals">` + f.goals.map((g) => {
    const r = Object.prototype.hasOwnProperty.call(f.choices, g.c) ? f.choices[g.c] || null : D.std[g.c] || null, R = r && D.recipes[r];
    return `<div class="t-goal">${icon(g.c, "sm")}<div><b>${esc(name(g.c))}</b> <span class="num">${fmt(g.rate)}${unit(g.c)}/min</span>` +
      (R && R.alt ? `<div class="t-alt"><span class="tag alt">Alt.</span> ${esc(R.fr.replace(/\s*\(alternative\)\s*$/i, ""))}</div>` : "") + `</div></div>`;
  }).join("") + `</div>`;
}
const pieceTxt = "Ajoutez les pièces que vous voulez produire avec le bouton ci-dessous, ou avec le « + » qui apparaît au survol d'une pièce dans le catalogue.";
function renderFactory() {
  let h = modeBar();
  const f = curF();
  if (!f) {
    return h + `<div class="card"><section>
      <h2 style="font-size:34px">Mon usine</h2>
      <p class="lede">Vous n'avez pas encore d'usine. ${pieceTxt} Une usine est créée au premier ajout ; vous pouvez en avoir jusqu'à ${MAX_FACTORIES}. Les pièces intermédiaires communes sont regroupées et les sous-produits réutilisés.</p>
      <div class="hbtns" style="margin-top:14px;display:flex;flex-wrap:wrap;align-items:center;gap:8px"><button class="btn primary addgoal" data-addline="1" aria-haspopup="listbox">+ Ajouter une pièce</button><button class="btn" data-fnew="1">Créer une usine</button><button class="btn" data-import="1">Importer une usine</button></div>
    </section></div>`;
  }
  const n = factory.length;
  h += `<div class="card"><section class="head"><div><div class="eyebrow">${n ? `${n} pièce${n > 1 ? "s" : ""} demandée${n > 1 ? "s" : ""}` : "Usine vide"}</div><h2>Mon usine</h2></div>
      <div class="hbtns">${n ? `<button class="btn" data-share="1">Partager</button>` : ""}<button class="btn" data-import="1">Importer</button></div></section>
    <section class="fbar">${factoryTabs(true)}<div class="fact"><button class="btn" data-frename="1">Renommer</button>${n ? `${dupBtn()}<button class="btn" data-clear="1">Vider l'usine</button>` : ""}<button class="btn fdel" data-fdel="1">Supprimer l'usine</button></div></section>`;
  if (!n) {
    return h + `<section><p class="lede" style="margin:0">Cette usine est vide. ${pieceTxt}</p>
      <button class="btn primary addgoal" data-addline="1" aria-haspopup="listbox">+ Ajouter une pièce</button></section></div>`;
  }
  h += `<section><div class="goals">` +
    factory.map((f, i) => `<div class="goal" id="goalrow-${f.c}">${icon(f.c)}<div class="g-name"><button class="link" data-pick="${f.c}">${esc(name(f.c))}</button></div>
        <div class="g-recipe">${recipeSelect(f.c, "goal-r-" + f.c)}</div>
        <label class="g-rate"><input type="text" inputmode="decimal" autocomplete="off" value="${fmtIn(f.rate)}" data-goal="${i}" id="goal-${f.c}" aria-label="Débit de ${esc(name(f.c))}"> <span class="num">${unit(f.c).trim() || ""} / min</span></label>
        <button class="btn icon" data-remove="${i}" aria-label="Retirer ${esc(name(f.c))}">Retirer</button></div>`).join("") +
    `</div><button class="btn addgoal" data-addline="1" aria-haspopup="listbox">+ Ajouter une pièce</button>${choiceNote()}</section>`;
  const R = factoryResults();
  return h + `<div id="res-a" class="contents">${R.a}</div></div><div id="res-b">${R.b}</div>`;
}
function factoryResults() {
  const targets = factory.filter((f) => f.rate > 0), P = plan(targets);
  tab = tabF;
  return { a: resultSections(P, targets),
           b: tabsCard([["steps", "Étapes et machines"], ["tree", "Arbres"]], (t) => (t === "steps" ? stepsHtml(P, targets) : treesHtml(targets, P))) };
}
/* Recompute results only, leaving the inputs being typed in untouched. */
function updateResults() {
  hideTip();
  lvlMemo = {}; needMemo = {};
  const a = document.getElementById("res-a"), b = document.getElementById("res-b");
  if (view === "transport") return updateTransport();
  if (!a || !b || view !== "factory") return render();
  const R = factoryResults();
  a.innerHTML = R.a; b.innerHTML = R.b;
}

function sanitizeField(el, val) {
  if (val === el.value) return;
  const removed = el.value.length - val.length;
  const pos = Math.max(0, Math.min((el.selectionStart ?? val.length) - removed, val.length));
  el.value = val;
  try { el.setSelectionRange(pos, pos); } catch (er) {}
}
function sanitizeDec(el) {             // digits and one comma, at most 2 decimals ("." becomes ",")
  let val = el.value.replace(/\./g, ",").replace(/[^\d,]/g, "");
  const f = val.indexOf(",");
  if (f !== -1) val = val.slice(0, f + 1) + val.slice(f + 1).replace(/,/g, "");
  const m2 = val.match(/^(.*?,\d{2})\d+/);
  if (m2) val = m2[1];
  sanitizeField(el, val);
}

function render() {
  hideTip(); closeMenu(false); closeXmenu(false); if (typeof closePicker === "function") closePicker(false);
  lvlMemo = {}; needMemo = {};
  document.getElementById("sheet").innerHTML = view === "factory" ? renderFactory() : view === "transport" ? renderTransport() : view === "building" ? renderBuilding() : renderItem();
  if (view === "building") filterBRecipes();
  flash = "";
}

/* ---------- interactions ---------- */
/* Each screen the user opens (a part's sheet, Mon usine, Transport) adds a history entry, so the browser's Back button
   returns to the previous one (hashchange then shows it). The first screen at load and the #usine that replaces a shared
   link replace the entry instead: no extra step back, and Back never reopens the link.
   Choosing another factory (Mon usine, Transport) or another source in Transport also adds an entry (navStep). Each entry
   keeps the active factory, the Transport source and its rank (i) in its state; Back restores them (popstate). Any other
   change of factory (creation, deletion, import, adding a part) updates the current entry's state (syncNav). */
let navPush = false, navIdx = 0, navHash = "";
function navState() { let src = null; try { src = T.src; } catch (e) {} return { f: FS.cur, src, i: navIdx }; }
function setHash(h) {
  try {
    if (navPush && location.hash !== "#" + h) { navIdx++; history.pushState(navState(), "", "#" + h); }
    else history.replaceState(navState(), "", "#" + h);
  } catch (e) {}
  navHash = location.hash;
}
function syncNav() { try { history.replaceState(navState(), "", location.href); } catch (e) {} }
function navStep() { if (!navPush) return; try { navIdx++; history.pushState(navState(), "", location.href); } catch (e) {} }
/* What an entry shows: the factory only counts in Mon usine and in Transport fed by a factory, the source only in Transport. */
function navKey(h, f, src) {
  if (h === "#usine") return h + "|" + f;
  if (h === "#transport") return h + "|" + src + (src === "factory" ? "|" + f : "");
  return h;
}
window.addEventListener("popstate", (e) => {
  const s = isObj(e.state) ? e.state : {}, back = Number.isInteger(s.i) && s.i < navIdx;
  if (Number.isInteger(s.i)) navIdx = s.i;
  const sameScreen = location.hash === navHash;
  navHash = location.hash;
  const f = FS.list.some((x) => x.id === s.f) ? s.f : FS.cur;   // a deleted factory: keep the active one
  const src = s.src === "free" || s.src === "factory" ? s.src : T.src;
  if (sameScreen && navKey(navHash, f, src) === navKey(navHash, FS.cur, T.src)) {
    // nothing to show (its factory was deleted, or is already active): skip the entry in the same direction;
    // the first entry (i = 0) is never skipped backwards, so Back cannot leave the site by itself
    if (back) { if (navIdx > 0) history.back(); } else history.forward();
    return;
  }
  if (f !== FS.cur) setFactory(f);
  if (src !== T.src) { T.src = src; saveT(); }
  if (sameScreen) render();   // otherwise hashchange shows the new screen
});
function select(c) {
  if (!D.items[c]) return;
  if (c !== sel) othersOpen.main = othersOpen.byp = false;   // another part: its recipe groups start folded (kept when coming back from Mon usine or Transport)
  sel = c; view = sheetKind = "item"; useChoices();
  store.set("sp-sel", c); store.set("sp-view", view);
  setHash(hashOf(c));
  renderCatalogue(); render();
  const on = document.querySelector(".pick.on"); if (on) on.scrollIntoView({ block: "nearest" });
}
function selectBuilding(r) {
  if (!D.buildings[r]) return;
  if (r !== bsel) bRq = "";
  bsel = r; view = sheetKind = "building"; useChoices();
  store.set("sp-bsel", r); store.set("sp-view", view);
  setHash(bHash(r));
  renderCatalogue(); render();
  const on = document.querySelector(".pick.on"); if (on) on.scrollIntoView({ block: "nearest" });
}
function showTransport() {
  view = "transport"; useChoices(); store.set("sp-view", view); setHash("transport");
  renderCatalogue(); render();
}
function showFactory() {
  view = "factory"; useChoices(); store.set("sp-view", view); setHash("usine");
  renderCatalogue(); render();
}
function keepFocus(id, fn) {
  const el = document.getElementById(id);
  const pos = el && el.selectionStart;
  fn();
  const again = document.getElementById(id);
  if (again) { again.focus(); try { if (pos != null) again.setSelectionRange(pos, pos); } catch (e) {} }
}

document.addEventListener("click", (e) => {
  const v = e.target.closest("[data-view]");
  if (v) {
    if (v.dataset.tsrc) { T.src = v.dataset.tsrc; saveT(); }
    v.dataset.view === "factory" ? showFactory() : v.dataset.view === "transport" ? showTransport() : sheetKind === "building" && bsel ? selectBuilding(bsel) : sel && select(sel);
    return;
  }
  const bp = e.target.closest("[data-bpick]");
  if (bp && D.buildings[bp.dataset.bpick]) { selectBuilding(bp.dataset.bpick); window.scrollTo({ top: document.getElementById("sheet").offsetTop - 12, behavior: "smooth" }); return; }
  const p = e.target.closest("[data-pick]");
  if (p && !e.target.closest("select")) { select(p.dataset.pick); window.scrollTo({ top: document.getElementById("sheet").offsetTop - 12, behavior: "smooth" }); return; }
  const rp = e.target.closest("[data-rpick], [data-fpick]");
  if (rp) { rmBtn === rp && !rmenu.hidden ? closeMenu(true) : openMenu(rp); return; }
  const xp0 = e.target.closest("[data-xpick]");
  if (xp0) { xBtn === xp0 && !xmenu.hidden ? closeXmenu(true) : openXmenu(xp0); return; }
  const go = e.target.closest("[data-goto]");
  if (go) {
    const k = go.dataset.goto;
    openRows.add(k);
    if (!document.getElementById("row-" + k) && view === "factory" && tabF !== "steps") { tabF = "steps"; store.set("sp-tab-f", tabF); render(); }
    else updateResults();
    const row = document.getElementById("row-" + k);
    if (row) {
      row.scrollIntoView({ behavior: "smooth", block: "center" });
      row.classList.add("flash"); setTimeout(() => row.classList.remove("flash"), 1600);
      const x = row.querySelector("[data-xp]"); if (x) x.focus({ preventScroll: true });
    }
    return;
  }
  const un = e.target.closest("[data-unchoose]");
  if (un) { delete choice[un.dataset.unchoose]; saveChoice(); render(); return; }
  const cl = e.target.closest("[data-clear-for]");
  if (cl) {
    const inp = document.getElementById(cl.dataset.clearFor);
    if (inp) { inp.value = ""; inp.dispatchEvent(new Event("input", { bubbles: true })); inp.focus(); }
    return;
  }
  const xp = e.target.closest("[data-xp]");
  if (xp) { const k = xp.dataset.xp; openRows.has(k) ? openRows.delete(k) : openRows.add(k); updateResults(); const again = document.querySelector(`[data-xp="${k}"]`); if (again) again.focus(); return; }
  const t = e.target.closest("[data-tab]");
  if (t) {
    tab = t.dataset.tab;
    if (view === "factory") { tabF = tab; store.set("sp-tab-f", tab); } else { tabI = tab; store.set("sp-tab-i", tab); }
    render(); return;
  }
  const qm = e.target.closest("[data-qmode]");
  if (qm) { qMode = qm.dataset.qmode; store.set("sp-qmode", qMode); render(); return; }
  const qa = e.target.closest("[data-quickadd]");
  if (qa) { quickAdd(qa.dataset.quickadd); return; }
  const al = e.target.closest("[data-addline]");
  if (al) { ipBtn === al && !ipick.hidden ? closePicker(true) : openPicker(al); return; }
  if (e.target.closest("[data-reset]")) { for (const k in choice) delete choice[k]; saveChoice(); render(); return; }
  const rm = e.target.closest("[data-remove]");
  if (rm) { factory.splice(+rm.dataset.remove, 1); pruneFactoryChoices(); saveFactory(); render(); return; }
  if (e.target.closest("[data-share]")) { shareFactory(); return; }
  if (e.target.closest("[data-import]")) { importFactory(); return; }
  if (e.target.closest("[data-clear]")) {
    const f = curF(), n = factory.length, k = Object.keys(choiceF).length;
    if (!f) return;
    openModal({
      title: "Vider l'usine ?",
      body: `<p>${n > 1 ? `Les ${n} pièces` : "La pièce"} de ${fLabel(f)}${k ? (k > 1 ? ` et ses ${k} recettes modifiées` : " et sa recette modifiée") : ""} ${n > 1 || k ? "seront retirées" : "sera retirée"}. L'usine reste dans la liste, vide. Cette action ne peut pas être annulée.</p>`,
      inline: true,
      actions: [{ label: "Vider l'usine", kind: "danger", run: () => { f.goals = []; f.choices = {}; f.ext = {}; bindFactory(); saveFS(); render(); } }],
    });
    return;
  }
  const fs = e.target.closest("[data-fsel]");
  if (fs) { if (+fs.dataset.fsel !== FS.cur) { navStep(); setFactory(+fs.dataset.fsel); render(); } const b = document.querySelector(`[data-fsel="${FS.cur}"]`); if (b) b.focus(); return; }
  if (e.target.closest("[data-fnew]")) { newFactoryDialog(); return; }
  if (e.target.closest("[data-frename]")) { renameFactoryDialog(); return; }
  if (e.target.closest("[data-fdup]")) { duplicateFactoryDialog(); return; }
  if (e.target.closest("[data-fdel]")) {
    const f = curF();
    if (!f) return;
    const n = f.goals.length;
    openModal({
      title: "Supprimer l'usine ?",
      body: `<p>${fLabel(f)[0].toUpperCase() + fLabel(f).slice(1)} sera supprimée${n ? `, avec ${n > 1 ? `ses ${n} pièces` : "sa pièce"}, ses recettes et ses réglages d'extraction et de transport` : ""}. Cette action ne peut pas être annulée.</p>`,
      inline: true,
      actions: [{ label: "Supprimer l'usine", kind: "danger", run: () => { const lbl = fLabel(f); deleteFactory(f.id); render(); toast(`${lbl[0].toUpperCase() + lbl.slice(1)} a été supprimée.`); } }],
    });
    return;
  }
});
function refreshUList() {
  const l = document.getElementById("ulist");
  if (l) { hideTip(); l.innerHTML = tab === "uses" ? usesList(sel) : withoutList(sel); }
}
document.addEventListener("change", (e) => {
  if (e.target.id === "ucat") { uF.cat = e.target.value; refreshUList(); return; }
  if (e.target.id === "ualt") { uF.alt = e.target.checked; refreshUList(); return; }
  if (e.target.id === "uev") { uF.ev = e.target.checked; refreshUList(); return; }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "q") { renderCatalogue(); return; }
  if (e.target.id === "uq") { uF.q = e.target.value; refreshUList(); return; }
  if (e.target.id === "brq") { bRq = e.target.value; filterBRecipes(); return; }
  if (e.target.id === "ipq") { document.getElementById("iplist").innerHTML = pickerList(e.target.value); return; }
  if (e.target.dataset.time) { onTimeInput(e.target); return; }
  if (e.target.dataset.trate != null || e.target.id === "tdist") { onTransportNum(e.target); return; }
  if (e.target.id === "tmaxw") {
    const el = e.target; sanitizeField(el, el.value.replace(/\D/g, "").slice(0, 2));
    let v = parseInt(el.value, 10);
    el.classList.toggle("bad", !(v >= 1));
    if (!(v >= 1)) return;
    if (v > 50) { v = 50; el.value = "50"; }
    T.maxW = v; saveT(); updateTransport(); return;
  }
  const isGoal = e.target.dataset.goal != null;
  if (!isGoal) return;
  // keep at most 2 digits after the separator
  // French decimal separator: "." becomes "," while typing, caret kept in place
  // digits and a single comma only, at most 2 decimals
  sanitizeDec(e.target);
  let v = parseNum(e.target.value);
  e.target.classList.toggle("bad", v === null && e.target.value.trim() !== "");
  if (v === null) return;
  if (v > MAX_RATE) { v = MAX_RATE; e.target.value = fmtIn(MAX_RATE); }
  factory[+e.target.dataset.goal].rate = v; saveFactory();
  updateResults();
});
/* Never leave an objective empty: on leaving the field, restore a valid value. */
document.addEventListener("focusout", (e) => {
  const el = e.target;
  if (el.dataset && el.dataset.goal != null) {
    const f = factory[+el.dataset.goal];
    if (f) { el.value = fmtIn(f.rate); el.classList.remove("bad"); }
  }
});
document.addEventListener("toggle", (e) => {
  const d = e.target;
  if (d.classList && d.classList.contains("others")) othersOpen[d.dataset.grp] = d.open;
  if (d.dataset && d.dataset.fold && !(d.dataset.rgrp && bRqWords().length)) foldOpen[d.dataset.fold] = d.open;   // not while filtering recipes
  if (d.dataset && d.dataset.cg && !document.getElementById("q").value.trim()) catOpen[d.dataset.cg] = d.open;   // not while searching (all open)
  if (d.tagName === "DETAILS" && d.dataset.p) treeOpen.set(d.dataset.s + "|" + d.dataset.p, d.open);
  if (d.tagName === "DETAILS" && d.open && d.dataset.k && !d.querySelector(":scope > details, :scope > .leaf")) {
    d.insertAdjacentHTML("beforeend", treeKids(d.dataset.k, +d.dataset.q, +d.dataset.d, d.dataset.p.split(","), d.dataset.s));
  }
}, true);
function fromHash() {
  const h = location.hash.slice(1);
  if (h === "usine" || h === "transport") return h;
  if (h.startsWith(SHARE)) return "share";
  if (h.startsWith("bat-")) { const r = Object.keys(D.buildings).find((k) => bHash(k) === h); return r ? "b:" + r : null; }
  return Object.keys(D.items).find((k) => hashOf(k) === h) || null;
}
window.addEventListener("hashchange", () => {
  if (!isObj(history.state)) navIdx++;   // an address typed by hand: a new entry, without state
  navHash = location.hash;
  const t = fromHash();
  if (t === "share") openShared();
  else if (t === "usine") { if (view !== "factory") showFactory(); }
  else if (t === "transport") { if (view !== "transport") showTransport(); }
  else if (t && t.startsWith("b:")) { if (t.slice(2) !== bsel || view !== "building") selectBuilding(t.slice(2)); }
  else if (t && (t !== sel || view !== "item")) select(t);
});

/* ---------- factory recipe choices ---------- */
const hasKey = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const effRecipe = (set, k) => (hasKey(set, k) ? set[k] || "" : D.std[k] || "");
function usedWith(set, targets) {        // every item the targets need, computed with a given set of recipe choices
  const prev = choice; choice = set; lvlMemo = {}; needMemo = {};
  const P = plan(targets.filter((t) => t.rate > 0));
  choice = prev; lvlMemo = {}; needMemo = {};
  return new Set(Object.keys(P.demand));
}
const factoryUsed = (targets) => usedWith(choiceF, targets);
function prunedChoices(set, targets) {   // keep only choices that the given goals actually use
  const used = targets.length ? usedWith(set, targets) : new Set();
  const out = {};
  for (const k in set) if (used.has(k)) out[k] = set[k];
  return out;
}
function pruneFactoryChoices() {
  const p = prunedChoices(choiceF, factory);
  for (const k in choiceF) delete choiceF[k];
  Object.assign(choiceF, p);
  const used = factory.length ? factoryUsed(factory) : new Set();   // extraction settings of resources no longer needed
  for (const k in extF) if (!used.has(k)) delete extF[k];
  saveExt();
}
function recipeName(k, r) { return recipeLabel(k, r).name + (r && D.recipes[r].alt ? " (alternative)" : r && r === D.std[k] ? " (standard)" : ""); }

/* ---------- sharing a factory by URL ----------
   #usine:ModularFrameHeavy*2,AluminumIngot*60;IronIngot=Alternate_PureIronIngot,Water=
   goals "item*rate" then, after ";", recipe choices "item=recipe" (empty recipe: no machine, brought in),
   then, after a second ";", extraction settings "resource=Extractor.Purity" (either part may be absent).
   Class names lose their "Desc_" / "Recipe_" / "Build_" prefix and "_C" suffix when they have them. */
const SHARE = "usine:";
const shortId = (id, pre) => (id.startsWith(pre) && id.endsWith("_C") ? id.slice(pre.length, -2) : id);
const longId = (s, pre, table) => (hasKey(table, pre + s + "_C") ? pre + s + "_C" : hasKey(table, s) ? s : null);
function shareCode(goals, choices, ext = {}) {
  const g = goals.map((f) => shortId(f.c, "Desc_") + "*" + +(+f.rate).toFixed(2)).join(",");
  const ch = Object.keys(choices).sort().map((k) => shortId(k, "Desc_") + "=" + (choices[k] ? shortId(choices[k], "Recipe_") : "")).join(",");
  const x = Object.keys(ext).sort().map((k) => shortId(k, "Desc_") + "=" + [ext[k].m && shortId(ext[k].m, "Build_"), ext[k].p].filter(Boolean).join(".") +
    (clockOf(ext[k]) !== 100 ? "@" + +clockOf(ext[k]).toFixed(2) : "")).join(",");
  return SHARE + g + (ch || x ? ";" + ch : "") + (x ? ";" + x : "");
}
function parseShare(h) {                 // { goals, choices }, or null when no known part is found
  let s;
  try { s = decodeURIComponent(h.slice(SHARE.length)); } catch (e) { return null; }
  const [g = "", ch = "", xs = ""] = s.split(";");
  const goals = [], choices = {}, ext = {};
  for (const part of g.split(",")) {
    const m = part.match(/^(\w+)\*(\d+(?:\.\d+)?)$/);
    const c = m && longId(m[1], "Desc_", D.items);
    if (c && !goals.some((f) => f.c === c)) goals.push({ c, rate: clampRate(+m[2]) });
  }
  if (!goals.length) return null;
  for (const part of ch.split(",")) {
    const m = part.match(/^(\w+)=(\w*)$/);
    const c = m && longId(m[1], "Desc_", D.items);
    if (!c) continue;
    const r = m[2] ? longId(m[2], "Recipe_", D.recipes) : "";
    const def = D.items[c].raw ? "" : (D.std[c] || "");
    if (r !== null && r !== def && recipeValues(c).includes(r)) choices[c] = r;   // same rule as chooseRecipe
  }
  for (const part of xs.split(",")) {
    const m = part.match(/^(\w+)=([\w.]*?)(?:@(\d+(?:\.\d+)?))?$/);   // "Stone=MinerMk3.Pure@250": extractor, purity, clock
    const c = m && longId(m[1], "Desc_", D.items);
    if (!c) continue;
    const opts = extOptions(c), x = {};
    if (m[3] && opts.length && +m[3] >= 1 && +m[3] <= MAX_CLOCK && +m[3] !== 100) x.k = round2(+m[3]);
    for (const t of m[2].split(".")) {
      const k = longId(t, "Build_", D.extractors || {});
      if (k && opts.includes(k)) x.m = k;
      else if (PURITY.some((q) => q[0] === t) && t !== "Normal" && opts.length && D.extractors[opts[0]].pur) x.p = t;
    }
    if (Object.keys(x).length) ext[c] = x;
  }
  return { goals, choices, ext };
}
function shareFactory() {
  const url = location.href.split("#")[0] + "#" + shareCode(factory, choiceF, extF);
  const manual = () => {
    openModal({ title: "Partager mon usine", inline: true, cancel: "Fermer", actions: [],
      body: `<p>Ce lien ouvre votre usine (pièces, débits, recettes et extraction choisies) dans un autre navigateur :</p><input class="share-url" id="share-url" readonly value="${esc(url)}" aria-label="Lien de partage">` });
    const i = document.getElementById("share-url"); if (i) { i.focus(); i.select(); }
  };
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(url).then(() => toast("Lien de partage copié dans le presse-papiers."), manual);
  else manual();
}
function openShared() { applyShared(parseShare(location.hash.slice(1))); }
/* A shared factory goes into a new factory or replaces one, chosen in the dialog (destHtml): a new one by default,
   the active one when the maximum is reached. Replacing keeps the factory's name and transport choices. */
function applySharedTo(S) {               // into dest (see destHtml)
  const pick = FS.list.find((f) => f.id === dest.sel);
  if (pick && sameFactory(pick, S)) { setFactory(pick.id); render(); toast(`${cap1(fLabel(pick))} est déjà celle de ce lien.`); return; }
  destApply();
  const f = curF(), n = S.goals.length;
  f.goals = S.goals; f.choices = { ...S.choices }; f.ext = { ...(S.ext || {}) };
  bindFactory(); pruneFactoryChoices(); saveFS(); showFactory();
  toast(`Usine partagée ouverte dans ${fLabel(f)} : ${n} pièce${n > 1 ? "s" : ""}.`);
}
const destDefault = () => (FS.list.length >= MAX_FACTORIES ? FS.cur : "new");
function destAction(labelNew) {           // button label and warning for the chosen destination
  const b = modal.querySelector("[data-maction]"), w = document.getElementById("dest-warn");
  const f = FS.list.find((x) => x.id === dest.sel), repl = f && f.goals.length;
  if (b) { b.textContent = !f ? labelNew : repl ? `Remplacer ${fLabelTxt(f)}` : `Ouvrir dans ${fLabelTxt(f)}`; b.classList.toggle("danger", !!repl); b.classList.toggle("primary", !repl); }
  if (w) w.textContent = repl ? `${f.goals.length > 1 ? `Les ${f.goals.length} pièces` : "La pièce"} de ${fLabelTxt(f)}, ses recettes et ses réglages d'extraction seront remplacés. Cette action ne peut pas être annulée.` : "";
}
function applyShared(S) {                // a link opened in the address bar
  const push = navPush; navPush = false;  // replaces the address with #usine: a reload keeps the local factories
  showFactory(); navPush = push;
  if (!S) { toast("Ce lien de partage ne contient aucune pièce reconnue."); return; }
  if (!FS.list.length) { dest.sel = "new"; dest.name = ""; applySharedTo(S); return; }
  const same = FS.list.find((f) => sameFactory(f, S));
  if (same) { setFactory(same.id); render(); toast(`${cap1(fLabel(same))} est déjà celle de ce lien.`); return; }
  const n = S.goals.length;
  openModal({ title: "Ouvrir l'usine partagée ?", inline: true,
    body: `<p>Le lien contient ${n} pièce${n > 1 ? "s" : ""} : ${S.goals.map((f) => esc(name(f.c))).join(", ")}.</p>${destHtml(destDefault())}<p class="note" id="dest-warn"></p><p class="immsg bad" id="dest-msg" aria-live="polite"></p>`,
    actions: [{ label: "Ouvrir", kind: "primary", check: () => { const err = destErr(); modalMsg("dest-msg", err, true); return !err; }, run: () => applySharedTo(S) }] });
  dest.changed = (extra) => { modalMsg("dest-msg", destErr() || extra || "", true); destAction("Ouvrir dans une nouvelle usine"); };
  dest.changed();
}

/* "Importer": paste a share link in a dialog, checked while typing and again on "Importer" */
function shareFromText(t) {             // { S } for a valid link, { err } otherwise
  t = String(t || "").trim();
  if (!t) return { err: "Collez le lien de partage d'une usine." };
  const how = " Copiez le lien avec le bouton « Partager » de Mon usine.";
  const i = t.indexOf("#" + SHARE), code = (i >= 0 ? t.slice(i + 1) : t.startsWith(SHARE) ? t : "").split(/\s/)[0];
  // "…/#usine" (or "#usine:" with nothing after): the page of Mon usine, not a shared factory
  if (!code || !code.slice(SHARE.length).trim()) return { err: (/#usine\b/.test(t) ? "Ce lien ne contient aucune pièce : c'est l'adresse de Mon usine, sans usine partagée." : "Ce lien ne correspond pas à une usine partagée.") + how };
  const S = parseShare(code);
  return S ? { S } : { err: "Aucune pièce de ce lien n'est reconnue : il est peut-être incomplet ou abîmé." + how };
}
function importFactory() {
  const canPaste = !!(navigator.clipboard && navigator.clipboard.readText && window.isSecureContext);
  let S = null;
  const any = FS.list.length > 0;
  openModal({ title: "Importer une usine", inline: true,
    body: `<p>Collez le lien obtenu avec « Partager ». ${any ? "Choisissez ensuite l'usine qui le reçoit : une nouvelle, ou une usine existante qu'il remplace." : "Il crée votre première usine."}</p>
      <div class="imrow"><input class="share-url" id="import-url" type="text" autocomplete="off" spellcheck="false" placeholder="https://…#usine:…" aria-label="Lien de partage" aria-describedby="import-msg">${canPaste ? '<button class="btn" type="button" id="import-paste">Coller</button>' : ""}</div>
      <p class="immsg" id="import-msg" aria-live="polite"></p>${any ? `${destHtml(destDefault())}<p class="note" id="dest-warn"></p>` : ""}`,
    // enabled only for a valid link; run comes after the dialog is closed
    actions: [{ label: "Importer", kind: "primary", disabled: true, check: () => !!(S = checkImport(true)), run: () => { if (!any) { dest.sel = "new"; dest.name = ""; } applySharedTo(S); } }] });
  const inp = document.getElementById("import-url");
  inp.focus();
  inp.addEventListener("input", () => checkImport(false));
  if (any) { dest.changed = (extra) => { checkImport(false, extra); destAction("Importer"); }; destAction("Importer"); }
  const paste = document.getElementById("import-paste");
  if (paste) paste.addEventListener("click", () => navigator.clipboard.readText().then((t) => { inp.value = t.trim(); checkImport(true); inp.focus(); },
    () => { showImportMsg("Le presse-papiers n'est pas accessible : collez le lien avec Ctrl+V.", true); inp.focus(); }));
}
function showImportMsg(txt, bad, ok = false) {   // ok: valid link, "Importer" enabled
  const m = document.getElementById("import-msg"), inp = document.getElementById("import-url");
  if (m) { m.textContent = txt; m.classList.toggle("bad", !!bad); }
  if (inp) { inp.classList.toggle("bad", !!bad); inp.setAttribute("aria-invalid", bad ? "true" : "false"); }
  const b = modal.querySelector("[data-maction]");
  if (b) b.disabled = !ok;
}
function checkImport(strict, extra) {    // the parsed link, or null; strict: on "Importer" or "Coller", an empty field is an error too
  const inp = document.getElementById("import-url");
  if (!inp) return null;
  if (!strict && !inp.value.trim()) { showImportMsg(extra || "", !!extra); inp.classList.remove("bad"); return null; }
  const { S, err } = shareFromText(inp.value);
  if (err) { showImportMsg(err, true); if (strict) inp.focus(); return null; }
  const dErr = destErr();                  // name of the new factory
  if (dErr) {
    showImportMsg(dErr, false); modalMsg("import-msg", dErr, true);
    if (strict) document.getElementById("dest-name").focus();
    return null;
  }
  const n = S.goals.length;
  if (extra) { showImportMsg(extra, false, true); modalMsg("import-msg", extra, true); return S; }   // e.g. the maximum of factories
  showImportMsg(`Lien valide : ${n} pièce${n > 1 ? "s" : ""} (${S.goals.map((f) => name(f.c)).join(", ")}).`, false, true);
  return S;
}

/* ---------- adding parts to the factory ---------- */
function addGoal(c, amount) {             // into the active factory, created first when there is none
  if (!curF()) createFactory();
  const f = factory.find((x) => x.c === c), where = FS.list.length > 1 ? fLabel(curF()) : "votre usine";
  if (f) f.rate = clampRate(f.rate + amount); else factory.push({ c, rate: clampRate(amount) });
  saveFactory();
  return f ? `${esc(name(c))} passe à ${fmt(f.rate)}${unit(c)}/min dans ${where}.` : `Ajouté à ${where} : ${esc(name(c))}, ${fmt(amount)}${unit(c)}/min.`;
}
function flashGoal(c, focus) {
  const row = document.getElementById("goalrow-" + c);
  if (!row) return;
  row.scrollIntoView({ behavior: "smooth", block: "nearest" });
  row.classList.add("flash"); setTimeout(() => row.classList.remove("flash"), 1600);
  if (focus) { const i = document.getElementById("goal-" + c); if (i) { i.focus({ preventScroll: true }); i.select(); } }
}
/* Destination of an addition or an import: one of the factories, or a new one (name field), within the maximum.
   dest.sel = factory id or "new"; dest.name = name of the new factory, read on validation (the dialog is gone when its
   action runs); dest.changed() refreshes the dialog's message and button. Listeners: see the modal dialog. */
const dest = { sel: null, name: "", changed: null };
const cap1 = (s) => s[0].toUpperCase() + s.slice(1);
function destHtml(sel) {
  const full = FS.list.length >= MAX_FACTORIES;
  dest.sel = sel === "new" && full ? FS.cur : sel;
  dest.name = ""; dest.changed = null;
  return `<div class="dest"><div class="lbl" id="dest-lbl">Usine</div><div class="fsel" role="group" aria-labelledby="dest-lbl">` +
    FS.list.map((f) => `<button type="button" class="fbtn" data-dest="${f.id}" aria-pressed="${dest.sel === f.id}"><span class="fname">${esc(f.name)}</span></button>`).join("") +
    `<button type="button" class="fbtn fnew" data-dest="new" aria-pressed="${dest.sel === "new"}" aria-disabled="${full}"${full ? ` data-tip="${FULL_TIP}"` : ""}>+ Nouvelle usine</button></div>
    <label class="afield dest-name"${dest.sel === "new" ? "" : " hidden"}><span>Nom de la nouvelle usine</span><input id="dest-name" class="share-url" type="text" maxlength="${NAME_MAX}" autocomplete="off" value="${esc(defaultFactoryName())}"></label></div>`;
}
function destErr() {                     // error for the chosen destination ("" if fine); keeps the new name in dest.name
  if (dest.sel !== "new") return "";
  const i = document.getElementById("dest-name");
  dest.name = i ? i.value : "";
  return i ? factoryNameErr(i.value) : "";
}
function destApply() {                   // make the chosen destination the active factory
  if (dest.sel === "new") createFactory(dest.name);
  else if (FS.list.some((f) => f.id === dest.sel)) setFactory(dest.sel);
  else if (!curF()) createFactory();
}
function onDestClick(b) {
  if (b.getAttribute("aria-disabled") === "true") { if (dest.changed) dest.changed(FULL_TIP); return; }
  dest.sel = b.dataset.dest === "new" ? "new" : +b.dataset.dest;
  modal.querySelectorAll("[data-dest]").forEach((x) => x.setAttribute("aria-pressed", x === b));
  const nl = modal.querySelector(".dest-name");
  if (nl) nl.hidden = dest.sel !== "new";
  if (dest.sel === "new") { const i = document.getElementById("dest-name"); i.focus(); i.select(); }
  if (dest.changed) dest.changed();
}
function modalMsg(id, txt, bad) {
  const m = document.getElementById(id);
  if (m) { m.textContent = txt; m.classList.toggle("bad", !!bad); }
}

/* "+ Ajouter à mon usine" (part sheet and catalogue): rate and factory. The rate starts at 1/min, or at the output of
   1 machine (standard recipe) when the sheet shows "Pour 1 machine/min". */
/* A part with no standard recipe and several alternates that make it (Turbocarburant): the dialog lists them, as the
   recipe menu of Mon usine does, and the one picked becomes the recipe choice of the destination factory. */
function openAddDialog(c) {
  let r = D.std[c];
  if (!r) return;
  const alts = noStd(c) ? mainAlts(c) : [], pick = alts.length > 1, u = unit(c);
  const machTxt = (x) => `1 ${esc(mName(D.recipes[x].m))} (recette ${D.recipes[x].alt ? "alternative" : "standard"}) produit <span class="num">${fmt(outOf(c, x))}${u}/min</span>`;
  const rate0 = qMode === "machine" ? clampRate(outOf(c, r)) : 1;
  let v = rate0;
  openModal({ title: "Ajouter à mon usine", inline: true,
    body: `<div class="addhead">${icon(c)}<div><b>${esc(name(c))}</b><small id="add-mach">${machTxt(r)}</small></div></div>
      ${pick ? `<div class="add-rec"><div class="lbl" id="add-rec-lbl">Recette</div>
        <p class="note">Aucune recette standard ne fabrique ${D.items[c].fl ? "ce fluide" : "cette pièce"} en machine : choisissez la recette alternative à utiliser dans l'usine. Vous pourrez la changer ensuite dans Mon usine.</p>
        <div class="rlist" role="listbox" aria-labelledby="add-rec-lbl">${alts.map((x, i) => optionHtml(c, x, r, "a" + i, false).replace('tabindex="-1"', 'tabindex="0"')).join("")}</div></div>` : ""}
      <label class="afield"><span>Débit voulu</span><span class="g-rate"><input id="add-rate" type="text" inputmode="decimal" autocomplete="off" value="${fmtIn(rate0)}" aria-describedby="add-msg"> <span class="num">${u.trim()} / min</span></span></label>
      ${FS.list.length ? destHtml(FS.cur) : ""}
      <p class="immsg" id="add-msg" aria-live="polite"></p>`,
    actions: [{ label: "Ajouter", kind: "primary",
      check: () => { const ok = addCheck(c, true); if (ok) v = clampRate(parseNum(document.getElementById("add-rate").value)); return ok; },
      run: () => {
        destApply();
        if (pick) { if (r === D.std[c]) delete choiceF[c]; else choiceF[c] = r; }   // saved with the goal (addGoal)
        afterAdd(c, addGoal(c, v));
      } }] });
  const inp = document.getElementById("add-rate");
  const choose = (o) => {
    const prev = r;
    r = o.dataset.val;
    modal.querySelectorAll(".rlist .ropt").forEach((x) => x.setAttribute("aria-selected", x === o));
    document.getElementById("add-mach").innerHTML = machTxt(r);
    // the rate still shows the output of 1 machine with the previous recipe: follow the new one
    if (qMode === "machine" && parseNum(inp.value) === clampRate(outOf(c, prev))) { inp.value = fmtIn(clampRate(outOf(c, r))); addCheck(c, false); }
  };
  modal.querySelectorAll(".rlist .ropt").forEach((o) => {
    o.addEventListener("click", () => choose(o));
    o.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); choose(o); } });
  });
  dest.changed = (extra) => addCheck(c, false, extra);
  inp.addEventListener("input", () => { sanitizeDec(inp); if (parseNum(inp.value) > MAX_RATE) inp.value = fmtIn(MAX_RATE); addCheck(c, false); });
  inp.addEventListener("blur", () => { if (!(parseNum(inp.value) > 0)) { inp.value = fmtIn(rate0); addCheck(c, false); } });   // never left empty
  addCheck(c, false);
  inp.focus(); inp.select();
}
function addCheck(c, strict, extra) {    // message under the add dialog; strict (on "Ajouter"): focus the faulty field
  const inp = document.getElementById("add-rate");
  if (!inp) return false;
  const v = parseNum(inp.value), u = unit(c), bad = !(v > 0);
  const err = bad ? (strict || inp.value.trim() ? "Indiquez un débit supérieur à 0." : "") : destErr() || extra || "";
  inp.classList.toggle("bad", bad && !!err);
  if (err) {
    modalMsg("add-msg", err, true);
    if (strict) (bad ? inp : document.getElementById("dest-name") || inp).focus();
    return false;
  }
  const f = dest.sel !== "new" && FS.list.find((x) => x.id === dest.sel), g = f && f.goals.find((x) => x.c === c);
  modalMsg("add-msg", g && !bad ? `Déjà ${fmt(g.rate)}${u}/min dans cette usine : le débit passera à ${fmt(clampRate(g.rate + v))}${u}/min.` : "", false);
  return !bad;
}
function afterAdd(c, msg) {
  if (view === "item") { const n = document.querySelector('.mode[data-view="factory"] .count'); if (n) n.textContent = factory.length; }
  else render();
  if (view === "factory") flashGoal(c, false);
  toast(msg + (view === "factory" ? "" : ' <button class="link" data-view="factory">Voir mon usine</button>'));
}
function quickAdd(c) { openAddDialog(c); }

/* Create or rename a factory: a name, unique among the factories */
function nameDialog({ title, value, label, id, run }) {
  let val = value;
  openModal({ title, inline: true,
    body: `<label class="afield"><span>Nom de l'usine</span><input id="fname" class="share-url" type="text" maxlength="${NAME_MAX}" autocomplete="off" value="${esc(value)}" aria-describedby="fname-msg"></label><p class="immsg" id="fname-msg" aria-live="polite"></p>`,
    actions: [{ label, kind: "primary", check: () => {
      const i = document.getElementById("fname"), err = factoryNameErr(i.value, id);
      modalMsg("fname-msg", err, true); i.classList.toggle("bad", !!err);
      if (err) i.focus(); else val = i.value.trim().slice(0, NAME_MAX);
      return !err;
    }, run: () => run(val) }] });
  const i = document.getElementById("fname");
  i.addEventListener("input", () => { const err = i.value.trim() ? factoryNameErr(i.value, id) : ""; modalMsg("fname-msg", err, true); i.classList.toggle("bad", !!err); });
  i.focus(); i.select();
}
function newFactoryDialog() {
  if (FS.list.length >= MAX_FACTORIES) { toast(FULL_TIP); return; }
  nameDialog({ title: "Nouvelle usine", value: defaultFactoryName(), label: "Créer l'usine", id: null,
    run: (nm) => { createFactory(nm); showFactory(); toast(`${cap1(fLabel(curF()))} a été créée.`); } });
}
function duplicateFactoryDialog() {
  const f = curF();
  if (!f) return;
  if (FS.list.length >= MAX_FACTORIES) { toast(FULL_TIP); return; }
  nameDialog({ title: "Dupliquer l'usine", value: copyName(f.name), label: "Créer la copie", id: null,
    run: (nm) => { const lbl = fLabel(f); duplicateFactory(f, nm); showFactory(); toast(`${cap1(fLabel(curF()))} a été créée, copie de ${lbl}.`); } });
}
function renameFactoryDialog() {
  const f = curF();
  if (!f) return;
  nameDialog({ title: "Renommer l'usine", value: f.name, label: "Renommer", id: f.id,
    run: (nm) => { f.name = nm; saveFS(); render(); const b = document.querySelector(`[data-fsel="${f.id}"]`); if (b) b.focus(); } });
}

/* toast */
const toastEl = document.createElement("div");
toastEl.id = "toast"; toastEl.setAttribute("role", "status"); toastEl.hidden = true;
document.body.appendChild(toastEl);
let toastT = 0;
function toast(html) {
  toastEl.innerHTML = html; toastEl.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { toastEl.hidden = true; }, 3500);
}
toastEl.addEventListener("pointerenter", () => clearTimeout(toastT));
toastEl.addEventListener("pointerleave", () => { toastT = setTimeout(() => { toastEl.hidden = true; }, 1500); });
toastEl.addEventListener("click", (e) => { if (e.target.closest("[data-view]")) toastEl.hidden = true; });

/* part picker for "+ Ajouter une pièce" */
const ipick = document.createElement("div");
ipick.id = "ipick"; ipick.hidden = true;
document.body.appendChild(ipick);
let ipBtn = null, ipMode = "f";
function pickerList(q) {
  q = fold(q.trim());
  const groups = {};
  for (const c in D.items) {
    const it = D.items[c];
    if (!D.std[c] && !(ipMode === "t" && it.raw)) continue;
    if (q && !hit(it, q)) continue;
    (groups[it.cat] ||= []).push(c);
  }
  let h = "";
  for (const g of D.cats) {
    if (!groups[g]) continue;
    h += `<div class="ip-cat">${esc(g)}</div>` + groups[g].sort((a, b) => name(a).localeCompare(name(b), "fr")).map((c) => {
      const f = (ipMode === "t" ? T.lines : factory).find((x) => x.c === c);
      return `<button class="ipo" type="button" role="option" data-ipadd="${c}">${icon(c, "sm")}<span>${esc(name(c))}</span>${f ? `<small>déjà ${fmt(f.rate)}${unit(c)}/min</small>` : ""}</button>`;
    }).join("");
  }
  return h || `<p class="empty" style="padding:8px">Aucune pièce ne correspond.</p>`;
}
function openPicker(btn) {
  hideTip(); closeMenu(false);
  ipBtn = btn; ipMode = btn.dataset.addline === "transport" ? "t" : "f"; btn.setAttribute("aria-expanded", "true");
  ipick.innerHTML = `<div class="sfield"><input id="ipq" type="search" placeholder="Chercher une pièce à ajouter" autocomplete="off" aria-label="Chercher une pièce à ajouter"><button class="sclear" type="button" data-clear-for="ipq" aria-label="Effacer la recherche">${CLEAR_X}</button></div><div class="iplist" id="iplist" role="listbox" aria-label="Pièces">${pickerList("")}</div>`;
  ipick.hidden = false;
  if (ipMode === "t") document.getElementById("ipq").placeholder = "Chercher une ressource à transporter";
  placePicker();
  document.getElementById("ipq").focus({ preventScroll: true });
}
function placePicker() {
  const b = ipBtn.getBoundingClientRect();
  const w = Math.min(420, innerWidth - 16);
  const below = innerHeight - b.bottom - 12, above = b.top - 12;
  const h = Math.min(520, Math.max(below, above));
  ipick.style.width = w + "px"; ipick.style.height = h + "px";
  ipick.style.left = Math.max(8, Math.min(b.left, innerWidth - w - 8)) + "px";
  ipick.style.top = (below >= Math.min(320, h) || below >= above ? b.bottom + 6 : b.top - h - 6) + "px";
}
function closePicker(focusBtn) {
  if (ipick.hidden) return;
  ipick.hidden = true; ipick.innerHTML = "";
  if (ipBtn) { ipBtn.setAttribute("aria-expanded", "false"); if (focusBtn && ipBtn.isConnected) ipBtn.focus(); }
  ipBtn = null;
}
ipick.addEventListener("click", (e) => {
  const o = e.target.closest("[data-ipadd]");
  if (!o) return;
  const c = o.dataset.ipadd;
  const mode = ipMode;
  closePicker(false);
  if (mode === "t") { addTransportLine(c); return; }
  const msg = addGoal(c, 1);
  render(); flashGoal(c, true); toast(msg);
});
ipick.addEventListener("keydown", (e) => {
  const opts = [...ipick.querySelectorAll(".ipo")];
  const i = opts.indexOf(document.activeElement);
  const go = (j) => { const o = opts[Math.max(0, Math.min(opts.length - 1, j))]; if (o) { o.focus(); } };
  if (e.key === "ArrowDown") { e.preventDefault(); go(i + 1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); i <= 0 ? document.getElementById("ipq").focus() : go(i - 1); }
  else if (e.key === "Enter" && e.target.id === "ipq") { e.preventDefault(); if (opts[0]) opts[0].click(); }
  else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePicker(true); }
});
document.addEventListener("pointerdown", (e) => {
  if (!ipick.hidden && !ipick.contains(e.target) && !(e.target.closest && e.target.closest("[data-addline]") === ipBtn)) closePicker(false);
}, true);
document.addEventListener("scroll", (e) => { if (!ipick.hidden && !ipick.contains(e.target)) { if (ipBtn && ipBtn.isConnected) placePicker(); else closePicker(false); } }, true);
window.addEventListener("resize", () => closePicker(false));

/* ---------- transport: belts, trains, drones ---------- */
const BELT = [60, 120, 270, 480, 780, 1200], PIPE = 600;
const WAGON_SLOTS = 32, DRONE_SLOTS = 9, LOCO_PER = 8;
const DOCK = 27;                                            // seconds to load or unload a wagon (game files)
/* Fuels a drone port accepts (wiki); their energy and the trip cost come from the game files (data.json). */
const DRONE_FUELS = ["Desc_Battery_C", "Desc_Fuel_C", "Desc_TurboFuel_C", "Desc_PackagedRocketFuel_C", "Desc_PackagedIonizedFuel_C", "Desc_NuclearFuelRod_C", "Desc_PlutoniumFuelRod_C"];
let T = Object.assign({ src: "free", lines: [], via: {}, mixed: false, stops: true, maxW: 8, split: true, trainRT: 240, belt: 6, droneRT: 180, fuel: "Desc_Battery_C", dist: 1 }, store.get("sp-transport", {}));
if (!DRONE_FUELS.includes(T.fuel)) T.fuel = DRONE_FUELS[0];
if (!(T.dist > 0 && T.dist <= 100)) T.dist = 1;                 // 0 km is not a trip: 1 km by default
delete T.batt;                                              // old setting: batteries per round trip, typed by hand
const saveT = () => store.set("sp-transport", T);
const tripMJ = () => D.drone.trip + D.drone.perM * T.dist * 1000;   // energy of one round trip, distance between the ports in km
const fuelTrip = () => tripMJ() / D.items[T.fuel].mj;              // fuel items per round trip, fractions included
const stackOf = (c) => (D.items[c].fl ? D.items[c].st / 1000 : D.items[c].st);
const trainSec = () => T.trainRT + (T.stops ? 2 * DOCK : 0);   // effective round trip, in seconds
const mmss = (sec) => `${Math.floor(sec / 60)} min ${String(sec % 60).padStart(2, "0")} s`;
/* Trains for a group of resources sharing the same trains (one resource, or all of them in a mixed train).
   Beyond the maximum length, either several identical trains share the same stations and platforms
   (they dock one after the other), or one long train gets extra locomotives. */
function groupPlan(list) {
  const res = list.map(({ c, rate }) => {
    const fl = D.items[c].fl, cap = WAGON_SLOTS * stackOf(c);
    const per = cap / (trainSec() / 60), feed = fl ? 2 * PIPE : 2 * BELT[T.belt - 1];
    return { c, rate, fl, cap, per, feed, wCap: Math.max(1, Math.ceil(rate / per - 1e-9)), pFeed: Math.max(1, Math.ceil(rate / feed - 1e-9)) };
  });
  const WCap = res.reduce((a, r) => a + r.wCap, 0);
  const lenFor = (n) => res.reduce((a, r) => a + Math.max(Math.ceil(r.wCap / n), r.pFeed), 0);
  let trains = T.split && WCap > T.maxW ? Math.ceil(WCap / T.maxW) : 1;
  if (T.split) while (lenFor(trains) > T.maxW && trains < WCap && lenFor(trains + 1) < lenFor(trains)) trains++;   // rounding can make a train too long
  for (const r of res) {
    const need = Math.ceil(r.wCap / trains);
    r.k = Math.max(need, r.pFeed);               // wagons of this resource in each train = its platforms on each side
    r.byFeed = r.pFeed > need;
    r.fill = r.rate / (trains * r.k * r.per);
    r.maxSec = trains * r.k * r.cap / r.rate * 60 - (T.stops ? 2 * DOCK : 0);
  }
  const len = res.reduce((a, r) => a + r.k, 0);
  const locos = T.split ? 1 : Math.max(1, Math.ceil(len / T.maxW));
  return { res, trains, len, locos, tooLong: len > T.maxW && T.split };
}
function trainCalc(c, rate) {           // the plan that applies to this resource, alone or inside the mixed train
  const all = T.mixed ? curTrainLines.filter((l) => viaOf(l.c) === "train") : [];
  const G = all.length > 1 && all.some((l) => l.c === c) ? groupPlan(all) : groupPlan([{ c, rate }]);
  const r = G.res.find((x) => x.c === c);
  return { ...r, trains: G.trains, len: G.len, locos: G.locos, wagons: G.trains * r.k, mixed: G.res.length > 1 };
}
let curTrainLines = [];
function droneCalc(c, rate) {
  if (D.items[c].fl) return null;
  const cap = DRONE_SLOTS * stackOf(c), rt = T.droneRT / 60, per = cap / rt;
  const drones = Math.max(1, Math.ceil(rate / per - 1e-9));
  // a port holds one drone but receives any number: 1 port per drone, plus the arrival port when there is a single drone
  return { cap, per, drones, ports: Math.max(drones, 2), fuel: drones * fuelTrip() / rt, fill: rate / (drones * per) };
}
function beltCalc(c, rate) {
  const fl = D.items[c].fl, list = fl ? [PIPE / 2, PIPE] : BELT, names = fl ? ["Mk.1", "Mk.2"] : ["Mk.1", "Mk.2", "Mk.3", "Mk.4", "Mk.5", "Mk.6"];
  const i = list.findIndex((cap) => rate <= cap + EPS);
  if (i !== -1) return { n: 1, tier: names[i], fl };
  return { n: Math.ceil(rate / list[list.length - 1] - EPS), tier: names[names.length - 1], fl };
}
const beltTxt = (b) => `${b.n} ${b.fl ? (b.n > 1 ? "tuyaux" : "tuyau") : "tapis"} ${b.tier}`;
/* Transport choice per resource: in Saisie libre, those of Transport; otherwise those of the active factory. */
const viaMap = () => (view === "transport" && T.src === "free") || !curF() ? T.via : curF().via;
const viaOf = (c) => { const v = viaMap()[c] || "belt"; return v === "drone" && D.items[c].fl ? "belt" : v; };
function viaTxt(c, rate) {
  const v = viaOf(c);
  if (v === "train") { const t = trainCalc(c, rate); return `Train · ${t.trains > 1 ? `${t.trains} trains × ` : ""}${t.k} wagon${t.k > 1 ? "s" : ""}${t.mixed ? " (mixte)" : ""}`; }
  if (v === "drone") { const d = droneCalc(c, rate); return `Drones · ${d.drones} drone${d.drones > 1 ? "s" : ""}`; }
  return beltTxt(beltCalc(c, rate));
}
function logistics(lines) {                // totals for the chosen transport of each line
  curTrainLines = lines.filter((l) => l.rate > 0);
  const belts = {}, trainLines = [];
  let drones = 0, fuel = 0, ports = 0;
  for (const { c, rate } of curTrainLines) {
    const v = viaOf(c);
    if (v === "train") trainLines.push({ c, rate });
    else if (v === "drone") { const d = droneCalc(c, rate); drones += d.drones; fuel += d.fuel; ports += d.ports; }
    else { const b = beltCalc(c, rate); const k = beltTxt({ ...b, n: 1 }).replace(/^1 /, ""); belts[k] = (belts[k] || 0) + b.n; }
  }
  const mixed = T.mixed && trainLines.length > 1;
  const groups = (mixed ? [trainLines] : trainLines.map((l) => [l])).map((g) => ({ ...groupPlan(g), cs: g.map((l) => l.c) }));
  let nTrains = 0, locos = 0, trainW = 0, platforms = 0;
  for (const g of groups) { nTrains += g.trains; locos += g.trains * g.locos; trainW += g.trains * g.len; platforms += 2 * g.len; }
  const stations = groups.length * 2;
  const mw = stations * 50 + platforms * 50 + ports * 100;
  const parts = [];
  for (const k in belts) parts.push(`${belts[k]} ${k}`);
  if (nTrains) parts.push(`${nTrains} train${nTrains > 1 ? "s" : ""}${mixed ? " mixte" + (nTrains > 1 ? "s" : "") : ""} (${trainW} wagon${trainW > 1 ? "s" : ""})`);
  if (drones) parts.push(`${drones} drone${drones > 1 ? "s" : ""}`);
  return { belts, groups, mixed, nTrains, trainW, locos, stations, platforms, drones, ports, fuel, mw, summary: parts.join(", ") };
}
function factoryRaw() {
  const prev = choice; choice = choiceF; lvlMemo = {}; needMemo = {};
  const P = plan(factory.filter((f) => f.rate > 0));
  choice = prev; lvlMemo = {}; needMemo = {};
  return Object.keys(P.raw).sort((a, b) => P.raw[b] - P.raw[a]).map((c) => ({ c, rate: P.raw[c] }));
}
const tLines = () => (T.src === "factory" ? factoryRaw() : T.lines);
function timeField(key, label) {
  const sec = T[key];
  return `<div class="tfield"><span class="tlabel">${label}</span><span class="time">
    <input type="text" inputmode="numeric" autocomplete="off" maxlength="3" id="${key}-m" data-time="${key}" data-part="m" value="${Math.floor(sec / 60)}" aria-label="${label}, minutes"><span>min</span>
    <input type="text" inputmode="numeric" autocomplete="off" maxlength="2" id="${key}-s" data-time="${key}" data-part="s" value="${String(sec % 60).padStart(2, "0")}" aria-label="${label}, secondes"><span>s</span></span></div>`;
}
function renderTransport() {
  const lines = tLines();
  let h = modeBar() + `<div class="card"><section class="head"><div><div class="eyebrow">Tapis, train ou drones</div><h2>Transport</h2></div>
    <div class="seg" role="group" aria-label="Ressources à transporter"><button class="segb" data-tsrc2="free" aria-pressed="${T.src === "free"}">Saisie libre</button><button class="segb" data-tsrc2="factory" aria-pressed="${T.src === "factory"}">Ressources de Mon usine</button></div></section>
    <section>`;
  if (T.src === "factory") {
    const f = curF();
    if (FS.list.length) h += `<div class="fbar tfbar"><span class="tlabel">Usine</span>${factoryTabs(false)}</div>`;
    h += !f ? `<p class="note" style="margin:0">Vous n'avez pas encore d'usine. <button class="link" data-view="factory">Ouvrir Mon usine</button></p>`
      : lines.length ? `<p class="note" style="margin:0 0 10px">Les débits viennent de ${fLabel(f)} et suivent ses changements ; les choix de transport sont gardés pour chaque usine.</p><div class="goals">` +
      lines.map((l) => `<div class="goal tline">${icon(l.c)}<div class="g-name"><button class="link" data-pick="${l.c}">${esc(name(l.c))}</button></div><span class="num">${fmt(l.rate)}${unit(l.c)}/min</span></div>`).join("") + `</div>`
      : `<p class="note" style="margin:0">${FS.list.length > 1 ? cap1(fLabel(f)) : "Votre usine"} n'a aucune ressource à amener. <button class="link" data-view="factory">Ouvrir Mon usine</button></p>`;
  } else {
    h += (lines.length ? `<div class="goals">` + lines.map((l, i) => `<div class="goal tline" id="tline-${l.c}">${icon(l.c)}<div class="g-name"><button class="link" data-pick="${l.c}">${esc(name(l.c))}</button></div>
        <label class="g-rate"><input type="text" inputmode="decimal" autocomplete="off" value="${fmtIn(l.rate)}" data-trate="${i}" id="trate-${l.c}" aria-label="Débit de ${esc(name(l.c))}"> <span class="num">${unit(l.c).trim() || ""} / min</span></label>
        <button class="btn icon" data-tremove="${i}" aria-label="Retirer ${esc(name(l.c))}">Retirer</button></div>`).join("") + `</div>` : `<p class="note" style="margin:0">Ajoutez les ressources à déplacer et leur débit. Vous pouvez aussi reprendre celles de Mon usine.</p>`) +
      `<button class="btn addgoal" data-addline="transport" aria-haspopup="listbox">+ Ajouter une ressource</button>`;
  }
  h += `</section><section><div class="tsettings">
      <div class="tgroup"><h3 class="uh">Train</h3>${timeField("trainRT", "Aller-retour")}
        <label class="ucheck tstops"><input type="checkbox" id="tstops"${T.stops ? " checked" : ""}> Ajouter le chargement et le déchargement (2 × ${DOCK} s)</label>
        <p class="note tsub">${T.stops ? `Saisissez le temps de trajet seul : la page ajoute ${2 * DOCK} s d'arrêt aux quais, soit un aller-retour de ${mmss(trainSec())}.` : "Saisissez l'aller-retour complet, arrêts aux quais compris (par exemple mesuré entre deux départs de la même gare)."}</p>
        <div class="tfield"><span class="tlabel">Tapis vers les quais</span><div class="seg" role="group" aria-label="Niveau des tapis qui servent les quais">${[1, 2, 3, 4, 5, 6].map((k) => `<button class="segb" data-tbelt="${k}" aria-pressed="${T.belt === k}">Mk.${k}</button>`).join("")}</div></div>
        <div class="tfield"><span class="tlabel">Wagons max par train</span><input type="text" inputmode="numeric" autocomplete="off" maxlength="2" id="tmaxw" value="${T.maxW}" aria-label="Nombre maximum de wagons par train"></div>
        <div class="tfield"><span class="tlabel">Au-delà</span><div class="seg" role="group" aria-label="Quand il faut plus de wagons"><button class="segb" data-tsplit="1" aria-pressed="${T.split}">Plusieurs trains</button><button class="segb" data-tsplit="0" aria-pressed="${!T.split}">Locomotives en plus</button></div></div>
        ${lines.length > 1 ? `<div class="tfield"><span class="tlabel">Plusieurs ressources</span><div class="seg" role="group" aria-label="Organisation des trains"><button class="segb" data-tmixed="0" aria-pressed="${!T.mixed}">Un train par ressource</button><button class="segb" data-tmixed="1" aria-pressed="${T.mixed}">Train mixte</button></div></div>` : ""}
      </div>
      <div class="tgroup"><h3 class="uh">Drones</h3>${timeField("droneRT", "Aller-retour")}
        <p class="note tsub">Aller-retour complet, décollage et atterrissage compris (environ 51 s chacun) : utilisez le temps affiché par l'héliport.</p>
        <div class="tfield"><span class="tlabel">Distance entre héliports</span><span class="time"><input type="text" inputmode="decimal" autocomplete="off" id="tdist" value="${fmtIn(T.dist)}" aria-label="Distance entre les héliports, en kilomètres"><span>km</span></span></div>
        <div class="tfield"><span class="tlabel">Carburant</span><button type="button" class="rpick tfuel" id="tfuel" data-fpick="" aria-haspopup="listbox" aria-expanded="false" aria-label="Carburant des drones : ${esc(name(T.fuel))}">${icon(T.fuel, "sm")}<span class="rp-txt">${esc(name(T.fuel))}</span><span class="rp-chev" aria-hidden="true">▾</span></button></div>
        <p class="note tsub" id="tfuelnote">${fuelNote()}</p>
      </div></div>
      <p class="note">Mesurez les allers-retours en jeu.</p>
    </section></div>`;
  return h + `<div id="tres">${transportResults(lines)}</div>`;
}
/* Fuel of one round trip: fixed part + part per metre between the ports (game files). */
const fuelNote = () => `Par aller-retour : ${fmt(D.drone.trip)} MJ + ${fmt(D.drone.perM)} MJ par mètre entre les héliports = ${fmt(tripMJ())} MJ, soit <b class="num">${fmt(fuelTrip())}</b> × ${esc(name(T.fuel))} (${fmt(D.items[T.fuel].mj)} MJ chacun). Distance à vol d'oiseau : le relief peut allonger le trajet.`;
/* One fuel in the listbox: its energy and how many one round trip burns at the distance typed. */
const fuelOptHtml = (c, i) => `<div class="ropt" role="option" id="ro-${i}" data-val="${c}" aria-selected="${c === T.fuel}" tabindex="-1"><div class="ro-name">${icon(c, "sm")}<span class="ro-nm">${esc(name(c))}</span></div><div class="ro-mach"><span><span class="num">${fmt(D.items[c].mj)}</span> MJ · <span class="num">${fmt(tripMJ() / D.items[c].mj)}</span> par aller-retour</span></div></div>`;
const fuelMin = (n) => `${esc(name(T.fuel))} : <span class="num">${fmt(n)}/min</span>`;
const plural = (n, one, many) => `${fmt(n)} ${n > 1 ? many || one + "s" : one}`;
const tierRate = (b) => (b.fl ? (b.tier === "Mk.1" ? PIPE / 2 : PIPE) : BELT[+b.tier.slice(3) - 1]);
/* "Comparaison": one row per resource, one button per transport; the calculation is in the tooltip. */
function compareRow(c, rate) {
  const v = viaOf(c), b = beltCalc(c, rate), t = trainCalc(c, rate), d = droneCalc(c, rate), u = unit(c);
  const cell = (k, label, body, tipTxt) => `<td data-l="${label}"><button class="vcell${v === k ? " on" : ""}" data-via="${k}" data-viac="${c}" aria-pressed="${v === k}"${tipTxt ? ` data-tip="${esc(tipTxt)}"` : ""}>${body}</button></td>`;
  const trainTip = [`1 wagon : ${fmt(t.cap)}${u} ÷ ${mmss(trainSec())} = ${fmt(t.per)}${u}/min`,
    `1 quai (2 ${b.fl ? "pipelines Mk.2" : "tapis Mk." + T.belt}) : ${fmt(t.feed)}${u}/min max`,
    `Rempli à ${fmt(t.fill * 100)} %`,
    t.maxSec >= 1 ? `${T.stops ? "Trajet" : "Aller-retour"} jusqu'à ${mmss(Math.floor(Math.min(t.maxSec, 7200)))} sans wagon de plus` : "Aucune marge : un trajet plus long demande un wagon de plus"].join("\n");
  return `<tr><td class="res"><div class="it">${icon(c, "sm")}<div><button class="link" data-pick="${c}">${esc(name(c))}</button><small class="num">${fmt(rate)}${u}/min</small></div></div></td>` +
    cell("belt", b.fl ? "Tuyaux" : "Tapis", `<b>${beltTxt(b)}</b><small>${fmt(tierRate(b))}${u}/min chacun</small>`) +
    cell("train", "Train", `<b>${t.trains > 1 ? `${t.trains} trains × ${plural(t.k, "wagon")}` : plural(t.k, "wagon")}${t.mixed ? ` <span class="mix">(train mixte)</span>` : ""}</b><small>Rempli à ${fmt(t.fill * 100)} %<span class="info" aria-hidden="true">ⓘ</span></small>${t.byFeed ? `<small class="warn">Limité par les quais</small>` : ""}`, trainTip) +
    (d ? cell("drone", "Drones", `<b>${plural(d.drones, "drone")}</b><small>${fmt(d.fuel)}/min de carburant<span class="info" aria-hidden="true">ⓘ</span></small>`,
        `1 drone : ${fmt(d.cap)} par voyage ÷ ${mmss(T.droneRT)} = ${fmt(d.per)}/min\nRempli à ${fmt(d.fill * 100)} %\n${name(T.fuel)} : ${fmt(fuelTrip())} par aller-retour × ${plural(d.drones, "drone")} ÷ ${mmss(T.droneRT)} = ${fmt(d.fuel)}/min`)
       : `<td data-l="Drones"><span class="vnone" data-tip="Les drones ne transportent pas de fluide sans le conditionner.">Impossible : fluide</span></td>`) + `</tr>`;
}
/* "À construire": what to build for the chosen transport of each resource, with numbered notes. */
function transportResults(lines) {
  lines = lines.filter((l) => l.rate > 0);
  if (!lines.length) return "";
  const L = logistics(lines);
  const notes = {
    mixed: L.mixed && "En train mixte, toutes les ressources partagent le même aller-retour et doivent être disponibles à la même gare de départ.",
    multi: L.groups.some((g) => g.trains > 1 || g.locos > 1) && (T.split
      ? `Au-delà de ${T.maxW} wagons, la charge est répartie sur plusieurs trains identiques qui partagent les mêmes gares et les mêmes quais : ils s'y succèdent.`
      : `Au-delà de ${T.maxW} wagons, une locomotive est ajoutée par tranche de ${T.maxW} wagons.`),
    quai: L.groups.length > 0 && `Un conteneur industriel par quai, de chaque côté, pour absorber les ${DOCK} s de transfert.`,
    port: L.drones > 0 && "Un héliport possède un seul drone, qui fait l'aller-retour vers un héliport de l'autre côté, mais il reçoit sans limite les drones des autres héliports. Un drone basé à l'arrivée rapporte la ressource à son retour : à partir de 2 drones, un héliport par drone suffit, répartis des deux côtés. Le carburant peut être déposé dans un autre héliport que celui d'origine du drone, à l'un des deux bouts de son trajet.",
  };
  const keys = Object.keys(notes).filter((k) => notes[k]), fn = (k) => (keys.includes(k) ? `<sup class="fn">${keys.indexOf(k) + 1}</sup>` : "");
  const head = (c, mode) => `<div class="bhead">${icon(c, "sm")}<button class="link" data-pick="${c}">${esc(name(c))}</button><span class="bmode">${mode}</span></div>`;
  const rateOf = (c) => lines.find((l) => l.c === c).rate;
  const blocks = [], seen = new Set();
  for (const { c, rate } of lines) {
    const v = viaOf(c), u = unit(c);
    if (v === "train") {
      const g = L.groups.find((x) => x.cs.includes(c));
      if (seen.has(g)) continue;
      seen.add(g);
      const mixed = g.res.length > 1, ul = [];
      ul.push(`${g.trains > 1 ? `<b>${g.trains} trains identiques</b>${fn("multi")}, chacun : ` : ""}${plural(g.locos, "locomotive")}${g.locos > 1 ? fn("multi") : ""} + ${plural(g.len, "wagon")}${mixed ? ` (${g.res.map((r) => `${r.k} ${esc(name(r.c))}`).join(", ")})` : ""}`);
      ul.push(`2 gares (départ et arrivée), ${plural(g.len, "quai")}${fn("quai")} à chacune`);
      for (const r of g.res) {
        const pq = r.rate / r.k, ru = unit(r.c), nb = Math.max(1, Math.ceil(pq / (r.feed / 2) - EPS));   // belts of the chosen tier, 2 at most
        const bt = r.fl ? `${nb} tuyau${nb > 1 ? "x" : ""} Mk.2` : `${nb} tapis Mk.${T.belt}`;
        ul.push(mixed ? `${esc(name(r.c))} : ${plural(r.k, "quai")} à <span class="num">${fmt(pq)}${ru}/min</span>, ${bt} chacun`
          : `Chaque quai charge puis décharge <span class="num">${fmt(pq)}${ru}/min</span> : ${bt} par quai`);
      }
      const calc = g.res.map((r) => `${mixed ? esc(name(r.c)) + " : " : ""}1 wagon = ${fmt(r.per)}${unit(r.c)}/min (${fmt(r.cap)}${unit(r.c)} ÷ ${mmss(trainSec())}), rempli à ${fmt(r.fill * 100)} %${r.maxSec >= 1 ? `, ${T.stops ? "trajet" : "aller-retour"} jusqu'à ${mmss(Math.floor(Math.min(r.maxSec, 7200)))} sans wagon de plus` : ", aucune marge"}`);
      const warn = g.tooLong ? `<p class="bwarn">Plus de ${T.maxW} wagons par train : ${g.res.some((r) => r.byFeed) ? "les tapis des quais imposent ces quais ; un tapis plus rapide raccourcit le train" : "un wagon par ressource au minimum dans chaque train ; augmentez le maximum ou passez en « Un train par ressource »"}.</p>`
        : g.res.some((r) => r.byFeed) ? `<p class="bwarn">Wagons ajoutés pour l'alimentation : avec moins de quais, 2 ${g.res.some((r) => r.byFeed && r.fl) ? "tuyaux Mk.2" : "tapis Mk." + T.belt} par quai ne suffiraient pas.</p>` : "";
      blocks.push(`<div class="bgrp">${mixed ? `<div class="bhead"><b>Train mixte${fn("mixed")}</b><span class="bmode">Train</span></div><div class="bres">${g.res.map((r) => `<span>${icon(r.c, "sm")}<button class="link" data-pick="${r.c}">${esc(name(r.c))}</button> <span class="num">${fmt(r.rate)}${unit(r.c)}/min</span></span>`).join("")}</div>`
        : head(c, "Train") + `<div class="brate num">${fmt(rateOf(c))}${u}/min</div>`}<ul>${ul.map((x) => `<li>${x}</li>`).join("")}</ul>${warn}<p class="bcalc">${calc.join("<br>")}</p></div>`);
    } else if (v === "drone") {
      const d = droneCalc(c, rate);
      blocks.push(`<div class="bgrp">${head(c, "Drones")}<div class="brate num">${fmt(rate)}/min</div><ul><li>${plural(d.drones, "drone")}</li><li>${d.drones > 1 ? `${fmt(d.ports)} héliports, 1 drone dans chacun, au départ et à l'arrivée (au moins 1 de chaque côté)` : "2 héliports : celui de départ possède le drone, celui d'arrivée n'en a pas besoin"}${fn("port")}</li><li>${fuelMin(d.fuel)}</li></ul>
        <p class="bcalc">1 drone = ${fmt(d.per)}/min (${fmt(d.cap)} par voyage ÷ ${mmss(T.droneRT)}), rempli à ${fmt(d.fill * 100)} %<br>${fmt(fuelTrip())} × ${esc(name(T.fuel))} par aller-retour et par drone</p></div>`);
    } else {
      const b = beltCalc(c, rate);
      blocks.push(`<div class="bgrp">${head(c, b.fl ? "Tuyaux" : "Tapis")}<div class="brate num">${fmt(rate)}${u}/min</div><ul><li>${beltTxt(b)}</li></ul>
        <p class="bcalc">${b.fl ? "Pipeline" : "Convoyeur"} ${b.tier} : ${fmt(tierRate(b))}${u}/min chacun</p></div>`);
    }
  }
  const tot = [], card = (n, label, sub) => `<div class="tcard"><div class="tc-main"><b class="num">${n}</b><span>${label}</span></div>${sub ? `<small>${sub}</small>` : ""}</div>`;
  if (L.nTrains) {
    tot.push(card(fmt(L.nTrains), L.nTrains > 1 ? "trains" : "train", `${plural(L.locos, "locomotive")} · ${plural(L.trainW, "wagon")}`));
    tot.push(card(fmt(L.stations), "gares", `${plural(L.platforms, "quai")}${fn("quai")} au total`));
  }
  for (const k in L.belts) tot.push(card(fmt(L.belts[k]), L.belts[k] > 1 ? k.replace(/^tuyau /, "tuyaux ") : k));
  if (L.drones) {
    tot.push(card(fmt(L.drones), L.drones > 1 ? "drones" : "drone", fuelMin(L.fuel)));
    tot.push(card(fmt(L.ports), "héliports", (L.ports > L.drones ? `${fmt(L.drones)} avec un drone, ${fmt(L.ports - L.drones)} sans` : "1 drone dans chacun") + fn("port")));
  }
  if (L.mw) tot.push(card(fmt(L.mw), "MW", `Gares, quais, héliports${L.locos ? `, + jusqu'à ${fmt(L.locos * 110)} MW de locomotives` : ""}`));
  return `<div class="card"><section><h3 class="uh">Comparaison</h3><p class="note" style="margin:0 0 10px">Choisissez le transport de chaque ressource ; le choix est repris dans Mon usine. Survolez une case pour le détail du calcul.</p>
    <div class="tbl"><table class="tcmp"><thead><tr><th>Ressource</th><th>Tapis / tuyaux</th><th>Train</th><th>Drones</th></tr></thead><tbody>${lines.map((l) => compareRow(l.c, l.rate)).join("")}</tbody></table></div></section>
    <section><h3 class="uh">À construire</h3><div class="build">${blocks.join("")}</div>
    <h4 class="btitle">Total</h4><div class="btotal">${tot.join("")}</div>
    ${keys.length ? `<footer class="tnotes"><b>Repères</b><ol>${keys.map((k) => `<li>${notes[k]}</li>`).join("")}</ol></footer>` : ""}</section></div>`;
}
function updateTransport() { const el = document.getElementById("tres"); if (el) { hideTip(); el.innerHTML = transportResults(tLines()); } else render(); }
function addTransportLine(c) {
  if (!T.lines.some((l) => l.c === c)) T.lines.push({ c, rate: D.items[c].fl ? 300 : 60 });
  saveT(); render();
  const i = document.getElementById("trate-" + c);
  if (i) { i.focus(); i.select(); i.closest(".goal").classList.add("flash"); }
}
function onTimeInput(el) {
  const val = el.value.replace(/\D/g, "").slice(0, el.dataset.part === "m" ? 3 : 2);
  sanitizeField(el, val);
  const key = el.dataset.time;
  const mEl = document.getElementById(key + "-m"), sEl = document.getElementById(key + "-s");
  let m = parseInt(mEl.value || "0", 10), sec = parseInt(sEl.value || "0", 10);
  if (m > 120) { m = 120; mEl.value = "120"; }
  if (sec > 59) { sec = 59; sEl.value = "59"; }
  if (m === 120 && sec) { sec = 0; sEl.value = "00"; }
  const tot = m * 60 + sec;
  const bad = tot === 0;
  mEl.classList.toggle("bad", bad); sEl.classList.toggle("bad", bad);
  if (bad) return;
  T[key] = tot; saveT(); updateTransport();
  const sub = key === "trainRT" && T.stops ? document.querySelector(".tgroup .tsub") : null;
  if (sub) sub.textContent = `Saisissez le temps de trajet seul : la page ajoute ${2 * DOCK} s d'arrêt aux quais, soit un aller-retour de ${mmss(trainSec())}.`;
}
function onTransportNum(el) {
  sanitizeDec(el);
  let v = parseNum(el.value);
  el.classList.toggle("bad", v === null && el.value.trim() !== "");
  if (v === null) return;
  if (el.id === "tdist") {
    if (v > 100) { v = 100; el.value = fmtIn(v); }
    T.dist = v > 0 ? v : 1;                                 // 0 km → 1 km (the field shows it when left)
    const n = document.getElementById("tfuelnote"); if (n) n.innerHTML = fuelNote();
  }
  else { if (v > MAX_RATE) { v = MAX_RATE; el.value = fmtIn(v); } T.lines[+el.dataset.trate].rate = v; }
  saveT(); updateTransport();
}
document.addEventListener("focusout", (e) => {   // restore valid values when leaving a transport field
  const el = e.target;
  if (el.dataset && el.dataset.time) {
    const k = el.dataset.time, sec = T[k];
    const mEl = document.getElementById(k + "-m"), sEl = document.getElementById(k + "-s");
    if (e.relatedTarget === mEl || e.relatedTarget === sEl) return;
    if (mEl) { mEl.value = Math.floor(sec / 60); mEl.classList.remove("bad"); }
    if (sEl) { sEl.value = String(sec % 60).padStart(2, "0"); sEl.classList.remove("bad"); }
  } else if (el.id === "tdist") { el.value = fmtIn(T.dist); el.classList.remove("bad"); }
  else if (el.id === "tmaxw") { el.value = T.maxW; el.classList.remove("bad"); }
  else if (el.dataset && el.dataset.trate != null) {
    const l = T.lines[+el.dataset.trate];
    if (l) { if (!(l.rate > 0)) { l.rate = D.items[l.c].fl ? 300 : 60; saveT(); updateTransport(); } el.value = fmtIn(l.rate); el.classList.remove("bad"); }
  }
});
document.addEventListener("click", (e) => {
  const t = e.target;
  const s2 = t.closest("[data-tsrc2]");
  if (s2) { if (s2.dataset.tsrc2 !== T.src) { navStep(); T.src = s2.dataset.tsrc2; saveT(); syncNav(); render(); } return; }
  const tb = t.closest("[data-tbelt]");
  if (tb) { T.belt = +tb.dataset.tbelt; saveT(); render(); return; }
  const sp = t.closest("[data-tsplit]");
  if (sp) { T.split = sp.dataset.tsplit === "1"; saveT(); render(); return; }
  if (t.id === "tstops") { T.stops = t.checked; saveT(); render(); return; }
  const tm = t.closest("[data-tmixed]");
  if (tm) { T.mixed = tm.dataset.tmixed === "1"; saveT(); render(); return; }
  const vc = t.closest("[data-via]");
  if (vc) { viaMap()[vc.dataset.viac] = vc.dataset.via; saveT(); saveFS(); updateTransport(); return; }
  const tr = t.closest("[data-tremove]");
  if (tr) { T.lines.splice(+tr.dataset.tremove, 1); saveT(); render(); }
});

/* ---------- modal dialog ---------- */
const modal = document.createElement("div");
modal.id = "modal"; modal.hidden = true;
document.body.appendChild(modal);
let modalBack = null, modalByPointer = false, lastPointer = false;
document.addEventListener("pointerdown", () => { lastPointer = true; }, true);
document.addEventListener("keydown", () => { lastPointer = false; }, true);
function openModal({ title, body, actions, inline, cancel = "Annuler" }) {
  hideTip(); closeMenu(false);
  modalBack = document.activeElement; modalByPointer = lastPointer;
  modal.innerHTML = `<div class="mback" data-mclose="1"></div><div class="mbox" role="dialog" aria-modal="true" aria-labelledby="mtitle">
    <h3 id="mtitle">${esc(title)}</h3><div class="mbody">${body}</div>
    <div class="mactions${inline ? " row" : ""}">${inline ? `<button class="btn mbtn" data-mclose="1">${esc(cancel)}</button>` : ""}${actions.map((a, i) => `<button class="btn mbtn ${a.kind || ""}" data-maction="${i}"${a.disabled ? " disabled" : ""}>${esc(a.label)}${a.hint ? `<small>${esc(a.hint)}</small>` : ""}</button>`).join("")}
    ${inline ? "" : `<button class="btn mbtn" data-mclose="1">${esc(cancel)}</button>`}</div></div>`;
  modal.hidden = false;
  modal._actions = actions;
  const first = modal.querySelector("[data-maction]"); if (first) first.focus();
}
function closeModal() {
  modal.hidden = true; modal.innerHTML = "";
  // a catalogue "+" shows only while its row is hovered or it has the keyboard focus: opened with the mouse, focusing it
  // again would leave it shown (Échap gives it :focus-visible) once the pointer is elsewhere
  if (modalBack && modalBack.isConnected && !(modalByPointer && modalBack.classList.contains("padd"))) modalBack.focus();
}
modal.addEventListener("click", (e) => {
  const a = e.target.closest("[data-maction]");
  if (a) { const act = modal._actions[+a.dataset.maction]; if (act.check && !act.check()) return; closeModal(); act.run(); return; }
  if (e.target.closest("[data-mclose]")) { closeModal(); return; }
  const d = e.target.closest("[data-dest]");
  if (d) onDestClick(d);
});
modal.addEventListener("input", (e) => { if (e.target.id === "dest-name" && dest.changed) dest.changed(); });
modal.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.stopPropagation(); closeModal(); return; }
  if (e.key === "Enter" && e.target.tagName === "INPUT" && !e.target.readOnly) {   // Enter in a field = the dialog's action
    e.preventDefault();
    const b = modal.querySelector("[data-maction]");
    if (b && !b.disabled) b.click();
    return;
  }
  if (e.key === "Tab") {            // keep focus inside the dialog
    const f = [...modal.querySelectorAll('button:not(:disabled), input, [tabindex="0"]')].filter((x) => x.offsetParent !== null);
    const i = f.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  }
});

/* ---------- tooltips ---------- */
const tip = document.getElementById("tip");
let tipEl = null, tipTimer = 0;
function itemTip(c, extra) {
  const it = D.items[c], r = recipeOf(c);
  let h = `<div class="t-head">${icon(c)}<div><b><button class="tlink" data-pick="${c}">${esc(it.fr)}</button></b>${it.en !== it.fr ? `<div class="t-en">${esc(it.en)}</div>` : ""}</div></div>`;
  h += `<div class="t-meta">${esc(it.cat)} · ${r ? `${lvlOf(c) + 1} étape${lvlOf(c) ? "s" : ""}` : it.raw ? "ressource brute" : "entrée externe"}</div>`;
  if (r) {
    const R = D.recipes[r];
    h += `<div class="t-row">${R.alt ? `Alt. ${esc(R.fr.replace(/\s*\(alternative\)\s*$/i, ""))}` : r === D.std[c] ? "Recette standard" : esc(R.fr)}<br>${mIcon(R.m)} ${byM[R.m] ? `<button class="tlink" data-bpick="${byM[R.m]}">${esc(mName(R.m))}</button>` : `<span>${esc(mName(R.m))}</span>`}<span> · </span><span class="num">${fmt(perMin(r, c, "o"))}${unit(c)}/min</span><span> par machine</span></div>`;
    h += `<div class="t-row"><span>Entrées : </span>${R.i.map(([i, a]) => `<span class="num">${fmt(a * 60 / R.t)}${unit(i)}</span> <button class="tlink" data-pick="${i}">${esc(name(i))}</button>`).join(", ")}</div>`;
    const byp = R.o.filter(([o]) => o !== c);
    if (byp.length) h += `<div class="t-row"><span>Sous-produits : </span>${byp.map(([o, a]) => `<span class="num">${fmt(a * 60 / R.t)}${unit(o)}</span> <button class="tlink" data-pick="${o}">${esc(name(o))}</button>`).join(", ")}</div>`;
  }
  if (extra) h += `<div class="t-row">${esc(extra)}</div>`;
  return h;
}
/* Building tooltip: name, group, cost (the part c highlighted), power */
function bTip(r, c) {
  const b = D.buildings[r], pw = powerTxt(b);
  return `<div class="t-head">${bIcon(b).replace("ico sm", "ico")}<div><b><button class="tlink" data-bpick="${r}">${esc(b.fr)}</button></b>${b.en && b.en !== b.fr ? `<div class="t-en">${esc(b.en)}</div>` : ""}</div></div>` +
    `<div class="t-meta">Bâtiment · ${esc(b.g)}</div><div class="t-row">${bcostTip(r, c)}</div>` + (pw ? `<div class="t-row">${pw}</div>` : "");
}
function bcostTip(r, c) {   // building cost, the part c highlighted
  return "Coût : " + D.buildings[r].i.map(([i, a]) => {
    const t = `${fmt(a)}${unit(i)} ${esc(name(i))}`;
    return i === c ? `<span class="t-hl">${t}</span>` : t;
  }).join(" · ");
}
function showTip(el) {
  const ic = el.dataset.pick || el.dataset.tipitem;
  const fT = el.dataset.ftip && FS.list.find((f) => f.id === +el.dataset.ftip);
  const html = fT ? factoryTip(fT)
    : el.dataset.tip ? esc(el.dataset.tip).replace(/\n/g, "<br>")
    : el.dataset.bpick && D.buildings[el.dataset.bpick] ? bTip(el.dataset.bpick, el.dataset.bfor)
    : ic && D && D.items[ic] ? itemTip(ic, el.dataset.tipExtra) : "";
  if (!html) return;
  tip.innerHTML = html; tip.hidden = false; tipEl = el;
  el.setAttribute("aria-describedby", "tip");
  const b = el.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
  const x = Math.max(8, Math.min(b.left + b.width / 2 - tw / 2, innerWidth - tw - 8));
  let y = b.bottom + 8;
  if (y + th > innerHeight - 8) y = Math.max(8, b.top - th - 8);
  tip.style.left = x + "px"; tip.style.top = y + "px";
}
let tipHide = 0;
const hideSoon = () => { clearTimeout(tipHide); tipHide = setTimeout(() => hideTip(true), 250); };
function hideTip(keepPending) {
  if (!keepPending) clearTimeout(tipTimer);
  clearTimeout(tipHide);
  if (tipEl) tipEl.removeAttribute("aria-describedby");
  tipEl = null; tip.hidden = true;
}
const inTip = (n) => n && tip.contains(n);
const tipTarget = (n) => (n && n.closest && !inTip(n) && !rmenu.contains(n) ? n.closest("[data-tip], [data-pick], [data-tipitem], [data-bpick], [data-ftip]") : null);
document.addEventListener("pointerover", (e) => {
  if (e.pointerType !== "mouse") return;
  if (inTip(e.target)) { clearTimeout(tipHide); return; }   // keep it open while hovered
  const t = tipTarget(e.target);
  if (!t) return;
  if (t === tipEl) { clearTimeout(tipHide); return; }
  clearTimeout(tipTimer);
  const quick = !tip.hidden;   // a tooltip is already open: switch faster
  tipTimer = setTimeout(() => { hideTip(true); showTip(t); }, quick ? 120 : 350);
});
document.addEventListener("pointerout", (e) => {
  const to = e.relatedTarget;
  if (inTip(e.target)) { if (!inTip(to) && !(tipEl && tipEl.contains(to))) hideSoon(); return; }
  const t = tipTarget(e.target);
  if (!t) return;
  if (t !== tipEl) { if (!(to && t.contains(to))) clearTimeout(tipTimer); return; }
  if (!(to && (t.contains(to) || inTip(to)))) hideSoon();
});
document.addEventListener("focusin", (e) => { if (inTip(e.target)) return; const t = tipTarget(e.target); if (t && t.matches(":focus-visible")) showTip(t); });
document.addEventListener("focusout", (e) => { if (!inTip(e.relatedTarget)) hideSoon(); });
document.addEventListener("pointerdown", (e) => { if (!inTip(e.target)) hideTip(); });
document.addEventListener("scroll", hideTip, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideTip(); });

fetch("assets/data.json").then((r) => r.json()).then((data) => {
  D = data;
  for (const r in D.buildings) if (D.buildings[r].m) byM[D.buildings[r].m] = r;
  for (const f of FS.list) {               // drop parts and recipes this version of the data does not know
    // unknown parts or recipes, and by-product recipes saved before they left the menu (recipeValues)
    for (const c in f.choices) if (!D.items[c] || (f.choices[c] && !recipeValues(c).includes(f.choices[c]))) delete f.choices[c];
    f.goals = f.goals.filter((g) => D.items[g.c]);
  }
  bindFactory(); saveFS();
  if (isObj(history.state) && Number.isInteger(history.state.i)) navIdx = history.state.i;   // reload: keep the entry's rank
  const saved = store.get("sp-sel", null);
  sel = saved && D.items[saved] ? saved : "Desc_IronPlateReinforced_C";
  const t = fromHash();
  const sv = store.get("sp-view", "item"), sb = store.get("sp-bsel", null);
  if (sb && D.buildings[sb]) bsel = sb;
  if (t === "transport" || (!t && sv === "transport")) showTransport();
  else if (t && t.startsWith("b:")) selectBuilding(t.slice(2));
  else if (!t && sv === "building" && bsel) selectBuilding(bsel);
  else if (t === "share") openShared();
  else if (t === "usine" || (!t && sv === "factory")) showFactory();
  else select(t || sel);
  navPush = true;
}).catch(() => {
  document.getElementById("sheet").innerHTML = `<div class="card"><section><p>Les données n'ont pas pu être chargées. Rechargez la page.</p></section></div>`;
});
})();
