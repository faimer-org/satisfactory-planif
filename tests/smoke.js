// Smoke test: serves the repository, loads the page in Chromium and checks known results.
// Usage (from the repository root): node tests/smoke.js
// Needs Node and the "playwright" package (npm i -D playwright && npx playwright install chromium).
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..");
const PORT = 8765;
const URL = `http://127.0.0.1:${PORT}/`;

// Mon usine: goals (+ recipe choices), then the raw resources expected in "Ressources à amener" (per minute).
// Every expected value is checked by hand from data.json (see .claude/docs/projet/tests.md).
const FACTORY_CASES = [
  { name: "Cadre modulaire lourd 2/min (recettes standard)", factory: [{ c: "Desc_ModularFrameHeavy_C", rate: 2 }],
    expect: { "Minerai de fer": 480, "Charbon": 180, "Calcaire": 180 } },
  // 300 iron ingots/min with Pure Iron Ingot (7 ore + 4 water → 13 ingots): 300 × 7/13 = 161,54 ore and 300 × 4/13 = 92,31 m³ water,
  // plus 180 ore for the steel (standard Steel Ingot: 3 ore + 3 coal → 3 steel).
  { name: "Cadre modulaire lourd 2/min, lingot de fer pur", factory: [{ c: "Desc_ModularFrameHeavy_C", rate: 2 }],
    choice: { Desc_IronIngot_C: "Recipe_Alternate_PureIronIngot_C" },
    expect: { "Minerai de fer": 341.54, "Eau": 92.31, "Charbon": 180 } },
  { name: "Lingot d'aluminium 60/min : eau nette après recyclage", factory: [{ c: "Desc_AluminumIngot_C", rate: 60 }],
    expect: { "Eau": 60 } },
  // Default Ficsite Ingot = aluminium recipe (2 reanimated S.A.M. + 4 aluminium ingots → 1). 2 sculptors/min need 40 Ficsite
  // Trigons → 13,33 ingots → 26,67 reanimated S.A.M. (× 4 = 106,67 S.A.M.) and 53,33 aluminium ingots → 53,33 bauxite,
  // 26,67 raw quartz. Same raw totals as satisfactory-calculator.com for this target.
  { name: "Sculptrice biochimique 2/min : lingot de ficsite à l'aluminium par défaut", factory: [{ c: "Desc_SpaceElevatorPart_10_C", rate: 2 }],
    expect: { "Minerai de fer": 262.5, "É.M.E.": 106.67, "Bauxite": 53.33, "Quartz brut": 26.67, "Charbon": 139.17, "Eau": 63.33 } },
  // Rocket Fuel 100 m³/min: 1 Blender (6 turbofuel + 1 nitric acid → 10 rocket fuel + 1 compacted coal per 6 s) needs 60 m³
  // turbofuel, 10 m³ nitric acid and gives 10 compacted coal. Turbofuel: standard Turbocarburant (6 fuel + 4 compacted
  // coal → 5 per 16 s): 60/18,75 = 3,2 refineries → 72 m³ fuel, 48 compacted coal, minus the 10 recovered = 38 → Alt. Charbon
  // compacté: 38 coal + 38 sulfur. Fuel (6 oil → 4 fuel + 3 resin per 6 s): 108 m³ oil. Nitric acid (12 nitrogen + 3 water
  // + 1 iron plate → 3 per 6 s): 40 m³ nitrogen, 10 m³ water, 3,33 plates → 5 iron ingots → 5 ore.
  { name: "Carburant de fusée 100 m³/min : charbon compacté en recette alternative par défaut",
    factory: [{ c: "Desc_RocketFuel_C", rate: 100 }],
    expect: { "Pétrole brut": 108, "Azote": 40, "Charbon": 38, "Soufre": 38, "Eau": 10, "Minerai de fer": 5 } },
];

// Extraction (Mon usine): default extractor = the smallest that covers the need alone on the node (normal by default:
// Mk.1 60, Mk.2 120, Mk.3 240 /min). Real MW: whole extractors at 100 %, the last at the clock it needs, drawing
// power × clock^1,321929 (the game's mPowerConsumptionExponent); "à 100 %" = every extractor at full power.
// Sculptrice 2/min (extractors needed, real MW): oil 252/120 = 2,1 → 2 × 40 + 40 × 0,1^1,321929 = 81,91 (120 at 100 %) ;
// water 63,33/120 = 0,5278 → 20 × 0,5278^1,321929 = 8,59 (20) ; copper 267/240 → 47,51 (90) ; iron 262,5/240 → 46,97 (90) ;
// coal 139,17/240 → 21,89 (45) ; S.A.M. 106,67/120 → 12,84 (15) ; limestone 90/120 = 0,75 → 15 × 0,75^1,321929 = 10,25 (15) ;
// caterium 62,4/120 → 6,32 (15) ; bauxite 53,33/60 → 4,28 (5) ; quartz 26,67/60 → 1,71 (5) → 242,27 MW, 14 extractors.
const EXTRACTION_CASES = [
  { name: "Sculptrice biochimique 2/min · extraction par défaut", ext: {},
    statsHas: ["116 machines au total dont 14 extracteurs", "dont 242,27 MW d'extraction"],
    cards: { "Calcaire": "1 Foreuse Mk.2 10,25 MW (15 à 100 %) · gisement normal", "Minerai de fer": "2 Foreuses Mk.3 46,97 MW (90 à 100 %) · gisement normal",
             "Pétrole brut": "3 Puits de pétrole 81,91 MW (120 à 100 %) · gisement normal", "Eau": "1 Pompe à eau 8,59 MW (20 à 100 %)" } },
  // pure node: Mk.1 gives 120/min ≥ 90 → 1 Mk.1 at 75 %: 5 × 0,75^1,321929 = 3,42 MW
  { name: "Sculptrice biochimique 2/min · calcaire en gisement pur", ext: { Desc_Stone_C: { p: "Pure" } },
    cards: { "Calcaire": "1 Foreuse Mk.1 3,42 MW (5 à 100 %) · gisement pur" } },
];

// Transport: one line carried by train, expected wagon count.
// Iron ore stacks to 100: 1 wagon = 32 × 100 = 3 200 per trip; round trip 240 s + 2 × 27 s = 4,9 min
// → 653,06/min per wagon → 1 400/min needs 3 wagons (Mk.6 belts feed 2 400/min per platform, not limiting).
const TRAIN_CASES = [
  { name: "Train : 1 400 minerai de fer/min, aller-retour 4 min avec arrêts", c: "Desc_OreIron_C", rate: 1400,
    T: { trainRT: 240, stops: true, belt: 6, maxW: 8, split: true }, wagons: 3 },
  // Same flow with Mk.3 belts to the platforms: 2 × 270 = 540/min per platform → ceil(1 400 / 540) = 3 platforms (= 3 wagons);
  // each platform handles 1 400 / 3 = 466,67/min, more than one Mk.3 belt (270) → 2 Mk.3 belts per platform.
  { name: "Train : 1 400 minerai de fer/min, tapis Mk.3 vers les quais", c: "Desc_OreIron_C", rate: 1400,
    T: { trainRT: 240, stops: true, belt: 3, maxW: 8, split: true }, wagons: 3,
    perQuai: "Chaque quai charge puis décharge 466,67/min : 2 tapis Mk.3 par quai" },
];

// Drones: 1 drone = 9 × 100 ore ÷ 3 min = 300/min → 2 drones for 400/min. One round trip, 2 km between the ports:
// 24 000 + 6 × 2 000 = 36 000 MJ → 6 batteries (6 000 MJ) or 5 packaged rocket fuel (7 200 MJ); per minute: 2 × 6 ÷ 3 = 4, 2 × 5 ÷ 3 = 3,33.
const DRONE_CASES = [
  { fuel: "Desc_Battery_C", li: "Batterie : 4/min" },
  { fuel: "Desc_PackagedRocketFuel_C", li: "Carburant de fusée conditionné : 3,33/min" },
];

const num = (s) => parseFloat(s.replace(/\s/g, "").replace(",", "."));
let failed = 0;
const check = (ok, msg) => { if (!ok) failed++; console.log(`${ok ? "OK  " : "FAIL"} ${msg}`); };

async function open(browser, storage, hash, viewport, prep) {   // prep(page): before loading (routes)
  const page = await browser.newPage(viewport ? { viewport } : {});
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("response", (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  page.on("requestfailed", (r) => errors.push(`échec réseau ${r.url()}`));
  // Mesure d'audience : le script se charge, mais ses envois sont simulés (refusés par CORS depuis
  // localhost, et ils compteraient des visites de test dans les statistiques).
  await page.route("https://cloudflareinsights.com/**", (route) =>
    route.fulfill({ status: 204, headers: {
      "Access-Control-Allow-Origin": route.request().headers().origin ?? "*",
      "Access-Control-Allow-Credentials": "true",
    } }));
  await page.addInitScript((s) => {
    localStorage.clear();
    for (const k in s) localStorage.setItem(k, JSON.stringify(s[k]));
  }, storage);
  if (prep) await prep(page);
  await page.goto(URL + hash);
  return { page, errors };
}

// Every icon the page can show exists on disk (lazy-loaded images are not all requested during the test).
function checkImages() {
  const D = JSON.parse(fs.readFileSync(path.join(ROOT, "assets", "data.json"), "utf8"));
  const img = (dir, c) => fs.existsSync(path.join(ROOT, "assets", "images", dir, c + ".png"));
  const items = Object.keys(D.items).filter((c) => D.items[c].ico && !img("items", c));
  const machines = Object.keys(D.machines).filter((m) => !img("machines", m));
  check(!items.length, `Icônes d'objets (ico: true) présentes : ${items.length ? "manquantes " + items.join(", ") : "toutes"}`);
  check(!machines.length, `Icônes de machines présentes : ${machines.length ? "manquantes " + machines.join(", ") : "toutes"}`);
  const blds = Object.values(D.buildings).filter((b) => b.ico && !img("buildings", b.ico)).map((b) => b.ico);
  check(!blds.length, `Icônes de bâtiments (ico) présentes : ${blds.length ? "manquantes " + blds.join(", ") : "toutes"}`);
}

(async () => {
  checkImages();
  const server = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  try {
    for (const t of FACTORY_CASES) {
      const { page, errors } = await open(browser, { "sp-factory": t.factory, "sp-choice-f": t.choice || {}, "sp-view": "factory" }, "#usine");
      await page.waitForSelector(".raws .raw", { timeout: 10000 });
      const raws = await page.$$eval(".raws .raw", (els) => els.map((e) => ({
        name: e.querySelector("button.link")?.textContent.trim(), value: e.querySelector("b")?.textContent.trim() })));
      for (const [k, v] of Object.entries(t.expect)) {
        const r = raws.find((x) => x.name === k);
        const got = r ? num(r.value) : NaN;
        check(Math.abs(got - v) < 0.01, `${t.name} · ${k} : attendu ${v}, obtenu ${r ? r.value : "absent"}`);
      }
      if (errors.length) check(false, `${t.name} · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    const extText = (page) => page.$$eval(".raws .raw", (els) => Object.fromEntries(els.map((e) =>
      [e.querySelector("button.link")?.textContent.trim(), e.querySelector(".ext")?.innerText.replace(/\s+/g, " ").trim()])));
    {
      // Real MW, Plaque de fer 30/min: 1,5 constructors (20/min each) → 4 + 4 × 0,5^1,321929 = 4 + 1,6 = 5,6 MW (8 at 100 %);
      // 45 ingots/min = 1,5 smelters (30/min) → 5,6 MW (8); 45 ore/min = 0,75 Mk.1 (60/min) → 5 × 0,75^1,321929 = 3,42 MW (5).
      // Total 14,62 MW, 21 MW at 100 % (linear before: 6 + 6 + 3,75 = 15,75).
      const { page, errors } = await open(browser, { "sp-factory": [{ c: "Desc_IronPlate_C", rate: 30 }], "sp-view": "factory" }, "#usine");
      await page.waitForSelector(".raws .raw .ext", { timeout: 10000 });
      const tile = await page.$$eval(".stat", (els) => els[1].innerText.replace(/\s+/g, " ").trim());
      const rows = await page.$$eval("tbody tr[id^=row-]", (rs) => rs.map((r) => r.id.slice(4) + " " + r.cells[3].innerText.replace(/\s+/g, " ").trim()).join(" | "));
      check(tile === "14,62 MW consommés 21 MW si tout tourne à 100 % dont 3,42 MW d'extraction"
        && rows === "Desc_IronPlate_C 5,6 | Desc_IronIngot_C 5,6",
        `MW réels · Plaque de fer 30/min : tuile « ${tile} », étapes « ${rows} »`);
      if (errors.length) check(false, `MW réels · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    for (const t of EXTRACTION_CASES) {
      const { page, errors } = await open(browser, { "sp-factory": [{ c: "Desc_SpaceElevatorPart_10_C", rate: 2 }], "sp-extract": t.ext, "sp-view": "factory" }, "#usine");
      await page.waitForSelector(".raws .raw .ext", { timeout: 10000 });
      if (t.statsHas) {
        const st = (await page.$$eval(".stat", (els) => els.slice(0, 2).map((e) => e.innerText.replace(/\s+/g, " ").trim()))).join(" | ");
        check(t.statsHas.every((x) => st.includes(x)), `${t.name} · tuiles : attendu ${JSON.stringify(t.statsHas)}, obtenu « ${st} »`);
      }
      const ex = await extText(page);
      for (const [k, v] of Object.entries(t.cards)) check(ex[k] === v, `${t.name} · ${k} : attendu « ${v} », obtenu « ${ex[k]} »`);
      if (!Object.keys(t.ext).length) {
        // choosing Mk.1 for limestone (normal node): 90/60 = 1,5 → 2 Mk.1, 5 + 5 × 0,5^1,321929 (= 0,4) = 7 MW, 10 at 100 %;
        // the choice is saved, then reset
        await page.click("#xb-Desc_Stone_C");
        await page.click('#xmenu [data-xm="Build_MinerMk1_C"]');
        const after = (await extText(page))["Calcaire"];
        const savedExt = () => page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("sp-factories")).list[0].ext));
        const saved = await savedExt();
        check(after === "2 Foreuses Mk.1 7 MW (10 à 100 %) · gisement normal" && saved === '{"Desc_Stone_C":{"m":"Build_MinerMk1_C"}}',
          `${t.name} · choix Mk.1 pour le Calcaire : obtenu « ${after} », enregistré ${saved}`);
        await page.click("#xmenu [data-xreset]");
        const back = (await extText(page))["Calcaire"];
        check(back === t.cards["Calcaire"] && await savedExt() === "{}",
          `${t.name} · retour au réglage par défaut : obtenu « ${back} »`);
        await page.keyboard.press("Escape");
        check(await page.$eval("#xmenu", (e) => e.hidden), `${t.name} · Échap ferme le choix d'extraction`);
      }
      if (errors.length) check(false, `${t.name} · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // Clock of extractors (power shards). Plaque de fer 300/min → 450 iron ore/min, normal node.
      // 250 %: Mk.1 150, Mk.2 300, Mk.3 600/min → 1 Mk.3 at 450/600 × 250 = 187,5 % → 2 shards (1 per started 50 % above 100);
      //   45 × 1,875^1,321929 = 103,3 MW real, 45 × 2,5^1,321929 = 151,1 MW at 250 %.
      // 120 %: Mk.3 = 288/min < 450 → 2 Mk.3 (n = 1,5625): 1 at 120 % (1 shard) + 1 at 67,5 % (none) → 1 shard;
      //   45 × 1,2^1,321929 + 45 × 0,675^1,321929 = 84,03 MW, 2 × 57,27 = 114,53 MW at 120 %.
      const st = { "sp-factories": { cur: 1, list: [{ id: 1, name: "1", goals: [{ c: "Desc_IronPlate_C", rate: 300 }], choices: {}, ext: {}, via: {} }] } };
      const { page, errors } = await open(browser, st, "#usine");
      await page.waitForSelector("#xb-Desc_OreIron_C", { timeout: 10000 });
      const savedExt = () => page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("sp-factories")).list[0].ext));
      const sh = () => page.$eval("#xmenu .xk-sh", (e) => e.textContent.replace(/\s+/g, " ").trim()).catch(() => "");
      await page.click("#xb-Desc_OreIron_C");
      await page.click('#xmenu [data-xk="250"]');
      const l250 = (await extText(page))["Minerai de fer"], s250 = await sh(), x250 = await savedExt();
      const note = await page.$eval(".raws + .note", (e) => e.textContent.trim()).catch(() => "");
      check(l250 === "1 Foreuse Mk.3 103,3 MW (151,1 à 250 %) · gisement normal · cadence 250 % · 2 éclats de charge"
        && s250 === "1 extracteur à 187,5 % : 2 éclats de charge" && x250 === '{"Desc_OreIron_C":{"k":250}}' && note === "Cadences réglées : 2 éclats de charge à poser dans les extracteurs.",
        `Cadence 250 % · « ${l250} », « ${s250} », enregistré ${x250}, « ${note} »`);
      await page.fill("#xk-in", "120");
      await page.press("#xk-in", "Enter");
      const l120 = (await extText(page))["Minerai de fer"], s120 = await sh();
      const focus = await page.evaluate(() => document.activeElement && document.activeElement.id);
      check(l120 === "2 Foreuses Mk.3 84,03 MW (114,53 à 120 %) · gisement normal · cadence 120 % · 1 éclat de charge"
        && s120 === "1 éclat de charge par extracteur, le dernier à 67,5 % : aucun éclat de charge · 1 éclat de charge au total" && focus === "xk-in",
        `Cadence saisie 120 % · « ${l120} », « ${s120} », focus ${focus}`);
      await page.fill("#xk-in", "300");
      await page.press("#xk-in", "Enter");
      const clamped = await page.$eval("#xk-in", (i) => i.value);
      await page.keyboard.press("Escape");
      await page.click("[data-share]");
      await page.waitForTimeout(300);
      const code = await page.evaluate(async () => { const i = document.getElementById("share-url"); const u = i ? i.value : await navigator.clipboard.readText(); return u.slice(u.indexOf("#")); });
      await page.keyboard.press("Escape");
      await page.click("#xb-Desc_OreIron_C");
      await page.click('#xmenu [data-xk="100"]');
      const x100 = await savedExt();
      check(clamped === "250" && code === "#usine:IronPlate*300;;OreIron=@250" && x100 === "{}",
        `Cadence 300 % ramenée à ${clamped}, lien ${code}, 100 % non enregistré ${x100}`);
      if (errors.length) check(false, `Cadence des extracteurs · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // clock in a shared link: Mk.3 on a pure node at 250 % = 1 200/min → 450/1 200 × 250 = 93,75 %, no shard;
      // 45 × 0,9375^1,321929 = 41,32 MW real, 151,1 at 250 %; an older link without "@" still opens (cases above)
      const { page, errors } = await open(browser, {}, "#usine:IronPlate*300;;OreIron=MinerMk3.Pure@250");
      await page.waitForSelector(".raws .raw .ext", { timeout: 10000 });
      const l = (await extText(page))["Minerai de fer"];
      check(l === "1 Foreuse Mk.3 41,32 MW (151,1 à 250 %) · gisement pur · cadence 250 %", `Lien avec cadence · « ${l} »`);
      if (errors.length) check(false, `Lien avec cadence · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // extraction settings travel in the share link (third part), and "Partager" writes them back
      const sharedX = "#usine:ModularFrameHeavy*2;;Stone=MinerMk3.Pure";
      const { page, errors } = await open(browser, {}, sharedX);
      await page.waitForSelector(".raws .raw .ext", { timeout: 10000 });
      const lime = (await extText(page))["Calcaire"];   // 180/min on a pure node with a Mk.3: 180/480 = 0,375 → 45 × 0,375^1,321929 = 12,31 MW
      check(lime === "1 Foreuse Mk.3 12,31 MW (45 à 100 %) · gisement pur", `Lien partagé avec extraction · Calcaire : obtenu « ${lime} »`);
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.click("[data-share]");
      await page.waitForTimeout(300);
      const code = await page.evaluate(async () => {
        const i = document.getElementById("share-url");
        const u = i ? i.value : await navigator.clipboard.readText();
        return u.slice(u.indexOf("#"));
      });
      check(code === sharedX, `Bouton Partager avec extraction · attendu ${sharedX}, obtenu ${code}`);
      if (errors.length) check(false, `Lien partagé avec extraction · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    for (const t of TRAIN_CASES) {
      const T = { src: "free", lines: [{ c: t.c, rate: t.rate }], via: { [t.c]: "train" }, mixed: false, ...t.T };
      const { page, errors } = await open(browser, { "sp-transport": T, "sp-view": "transport" }, "#transport");
      await page.waitForSelector('.vcell[data-via="train"] b', { timeout: 10000 });
      const txt = await page.$eval('.vcell[data-via="train"] b', (e) => e.textContent.trim());
      check(parseInt(txt, 10) === t.wagons && !/trains ×/.test(txt), `${t.name} : attendu ${t.wagons} wagons, obtenu « ${txt} »`);
      if (t.perQuai) {
        const li = await page.$$eval(".bgrp li", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
        check(li.includes(t.perQuai), `${t.name} · À construire : attendu « ${t.perQuai} », obtenu ${JSON.stringify(li)}`);
        const notes = await page.$$eval(".tnotes li", (els) => els.map((e) => e.textContent));
        check(notes.length === 1 && /conteneur industriel/.test(notes[0]), `${t.name} · Repères : seule la note des quais attendue, obtenu ${JSON.stringify(notes)}`);
      }
      if (errors.length) check(false, `${t.name} · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    for (const t of DRONE_CASES) {
      const c = "Desc_OreIron_C", T = { src: "free", lines: [{ c, rate: 400 }], via: { [c]: "drone" }, droneRT: 180, dist: 2, fuel: t.fuel };
      const { page, errors } = await open(browser, { "sp-transport": T, "sp-view": "transport" }, "#transport");
      await page.waitForSelector('.vcell[data-via="drone"] b', { timeout: 10000 });
      const txt = await page.$eval('.vcell[data-via="drone"] b', (e) => e.textContent.trim());
      const li = await page.$$eval(".bgrp li", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
      check(txt === "2 drones" && li.includes(t.li), `Drones (${t.fuel}) : attendu « 2 drones » et « ${t.li} », obtenu « ${txt} » ${JSON.stringify(li)}`);
      if (t.fuel === "Desc_Battery_C") {
        // ports: a port holds one drone and receives any number, so 2 drones need 2 ports (one on each side), 200 MW
        const cards = await page.$$eval(".btotal .tcard", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
        check(li.includes("2 héliports, 1 drone dans chacun, au départ et à l'arrivée (au moins 1 de chaque côté)1")
          && cards.includes("2dronesBatterie : 4/min") && cards.includes("2héliports1 drone dans chacun1") && cards.some((c) => c.startsWith("200MW")),
          `Drones · héliports : attendu 2 héliports pour 2 drones (carte séparée, 200 MW), obtenu ${JSON.stringify(li)} · ${JSON.stringify(cards)}`);
        // fuel listbox: 7 fuels with their icon; keyboard down + Enter picks the next one (Carburant conditionné, 750 MJ:
        // 36 000 ÷ 750 = 48 per round trip, 2 × 48 ÷ 3 = 32/min)
        await page.click("#tfuel");
        const opts = await page.$$eval("#rmenu .ropt", (els) => els.map((e) => !!e.querySelector("img.ico") + ":" + e.querySelector(".ro-nm").textContent));
        check(opts.length === 7 && opts.every((o) => o.startsWith("true:")) && opts[0] === "true:Batterie",
          `Drones · liste des carburants : attendu 7 options avec icône, obtenu ${JSON.stringify(opts)}`);
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("Enter");
        const li2 = await page.$$eval(".bgrp li", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
        const lbl = await page.$eval("#tfuel", (b) => b.getAttribute("aria-label") + (document.activeElement === b ? " (focus)" : ""));
        check(li2.includes("Carburant conditionné : 32/min") && lbl === "Carburant des drones : Carburant conditionné (focus)",
          `Drones · choix au clavier : attendu « Carburant conditionné : 32/min », obtenu ${JSON.stringify(li2)} · ${lbl}`);
        // 0 km is not accepted: it counts as 1 km (30 000 MJ = 40 packaged fuel, 2 × 40 ÷ 3 = 26,67/min), shown when the field is left
        await page.fill("#tdist", "0");
        await page.click("h2");
        const li3 = await page.$$eval(".bgrp li", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
        const dist = await page.$eval("#tdist", (i) => i.value);
        check(li3.includes("Carburant conditionné : 26,67/min") && dist === "1", `Drones · 0 km : attendu 1 km et « Carburant conditionné : 26,67/min », obtenu « ${dist} » ${JSON.stringify(li3)}`);
      }
      if (errors.length) check(false, `Drones (${t.fuel}) · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    // Sharing by URL: a link opens the factory with its recipe choices, the address goes back to #usine.
    const shared = "#usine:ModularFrameHeavy*2;IronIngot=Alternate_PureIronIngot";
    {
      const { page, errors } = await open(browser, {}, shared);
      await page.waitForSelector(".raws .raw", { timeout: 10000 });
      const ore = await page.$$eval(".raws .raw", (els) => els.find((e) => e.querySelector("button.link")?.textContent.trim() === "Minerai de fer")?.querySelector("b").textContent);
      check(ore && Math.abs(num(ore) - 341.54) < 0.01, `Lien partagé (lingot de fer pur) · minerai de fer : attendu 341,54, obtenu ${ore}`);
      check(await page.evaluate(() => location.hash) === "#usine", "Lien partagé · l'adresse redevient #usine");
      check(await page.evaluate(() => history.length) === 2, "Lien partagé · #usine remplace le lien dans l'historique (Précédent ne le rouvre pas)");
      // the "Partager" button rebuilds the same code (clipboard, or the fallback dialog)
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.click("[data-share]");
      await page.waitForTimeout(300);
      const code = await page.evaluate(async () => {
        const i = document.getElementById("share-url");
        const u = i ? i.value : await navigator.clipboard.readText();
        return u.slice(u.indexOf("#"));
      });
      check(code === shared, `Bouton Partager · attendu ${shared}, obtenu ${code}`);
      if (errors.length) check(false, `Lien partagé · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    for (const replace of [false, true]) {
      // with a factory already there, the dialog asks where: a new factory by default, or replacing one (explicit button)
      const { page, errors } = await open(browser, { "sp-factory": [{ c: "Desc_IronPlate_C", rate: 30 }] }, "#usine:AluminumIngot*60");
      await page.waitForSelector("#modal:not([hidden]) [data-maction]", { timeout: 10000 });
      const before = await page.$$eval(".goal .g-name", (els) => els.map((e) => e.textContent.trim()).join());
      if (replace) await page.click('#modal [data-dest="1"]');
      const label = await page.$eval("#modal [data-maction]", (b) => b.textContent);
      await page.click("#modal [data-maction]");
      const after = await page.$$eval(".goal .g-name", (els) => els.map((e) => e.textContent.trim()).join());
      const fs = await page.evaluate(() => JSON.parse(localStorage.getItem("sp-factories")).list.map((f) => f.name + ":" + f.goals.map((g) => g.c).join("+")).join(" "));
      const want = replace ? ["Remplacer l'usine 1", "1:Desc_AluminumIngot_C"] : ["Ouvrir dans une nouvelle usine", "1:Desc_IronPlate_C 2:Desc_AluminumIngot_C"];
      check(before === "Plaque de fer" && label === want[0] && after === "Lingot d'aluminium" && fs === want[1],
        `Lien partagé sur une usine existante (${replace ? "remplacement" : "nouvelle usine"}) · « ${label} » : ${before} → ${after}, usines ${fs}`);
      if (errors.length) check(false, `Lien partagé (${replace ? "remplacement" : "nouvelle usine"}) · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    // "Importer": the link is checked in the field and again on "Importer", then the same flow as a link opened in the address bar.
    {
      const { page, errors } = await open(browser, { "sp-factory": [{ c: "Desc_IronPlate_C", rate: 30 }] }, "#usine");
      await page.waitForSelector("[data-import]", { timeout: 10000 });
      await page.click("[data-import]");
      // message and state of the "Importer" button after each entry: disabled until the link is valid
      const state = () => page.evaluate(() => {
        const m = document.getElementById("import-msg"), b = document.querySelector("#modal [data-maction]");
        return `${b.disabled ? "désactivé" : "actif"} · ${m.classList.contains("bad") ? "erreur : " : ""}${m.textContent}`;
      });
      const steps = [["", /^désactivé · $/],
        ["https://faimer-org.github.io/satisfactory-planif/#usine", /^désactivé · erreur : Ce lien ne contient aucune pièce : c'est l'adresse de Mon usine/],
        ["https://exemple.fr/#accueil", /^désactivé · erreur : Ce lien ne correspond pas à une usine partagée/],
        ["#usine:Inconnu*3", /^désactivé · erreur : Aucune pièce de ce lien n'est reconnue/],
        ["  https://faimer-org.github.io/satisfactory-planif/#usine:ModularFrameHeavy*2;IronIngot=Alternate_PureIronIngot  ", /^actif · Lien valide : 1 pièce \(Cadre modulaire lourd\)\.$/]];
      for (const [v, want] of steps) {
        if (v) await page.fill("#import-url", v);
        const got = await state();
        check(want.test(got), `Importer · « ${v.trim() || "(vide)"} » → ${got}`);
      }
      // the factory is replaced only on the explicit "Remplacer l'usine 1" button
      await page.click('#modal [data-dest="1"]');
      const label = await page.$eval("#modal [data-maction]", (b) => b.textContent);
      const warn = await page.$eval("#dest-warn", (e) => e.textContent);
      await page.click("#modal [data-maction]");
      await page.waitForSelector(".raws .raw", { timeout: 10000 });
      const goals = await page.$$eval(".goal .g-name", (els) => els.map((e) => e.textContent.trim()).join());
      const ore = await page.$$eval(".raws .raw", (els) => els.find((e) => e.querySelector("button.link")?.textContent.trim() === "Minerai de fer")?.querySelector("b").textContent);
      const nf = await page.evaluate(() => JSON.parse(localStorage.getItem("sp-factories")).list.length);
      check(label === "Remplacer l'usine 1" && /seront remplacés/.test(warn) && goals === "Cadre modulaire lourd" && nf === 1 && ore && Math.abs(num(ore) - 341.54) < 0.01,
        `Importer · remplacement de l'usine 1 : « ${label} », ${goals}, ${nf} usine, minerai de fer ${ore}`);
      if (errors.length) check(false, `Importer · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    // Trees: only the first level below is unfolded by default, and a click changes only the clicked node,
    // even when another step's detail is unfolded afterwards (the results are re-rendered then).
    {
      const hmf = { "sp-factory": [{ c: "Desc_ModularFrameHeavy_C", rate: 2 }] };
      const st = (page, sel) => page.$$eval(sel, (ds) => ds.map((d) => d.dataset.p.replace(/Desc_|_C/g, "") + "=" + (d.open ? 1 : 0)).join(" "));
      let { page, errors } = await open(browser, { ...hmf, "sp-tab-f": "tree" }, "#usine");
      await page.waitForSelector(".tree details", { timeout: 10000 });
      const before = await st(page, ".tree details");
      check(before === "ModularFrameHeavy=1 ModularFrameHeavy,ModularFrame=0 ModularFrameHeavy,SteelPipe=0 ModularFrameHeavy,SteelPlateReinforced=0 ModularFrameHeavy,IronScrew=0",
        `Arbres · seul le premier niveau est déplié : ${before}`);
      await page.click('.tree details[data-p="Desc_ModularFrameHeavy_C,Desc_IronScrew_C"] > summary', { position: { x: 3, y: 5 } });
      await page.waitForTimeout(150);
      const after = await st(page, ".tree details");
      check(after === "ModularFrameHeavy=1 ModularFrameHeavy,ModularFrame=0 ModularFrameHeavy,SteelPipe=0 ModularFrameHeavy,SteelPlateReinforced=0 ModularFrameHeavy,IronScrew=1 ModularFrameHeavy,IronScrew,IronRod=0",
        `Arbres · un clic sur Vis ne déplie que Vis : ${after}`);
      if (errors.length) check(false, `Arbres · erreurs JS : ${errors.join(" | ")}`);
      await page.close();

      ({ page, errors } = await open(browser, { ...hmf, "sp-tab-f": "steps" }, "#usine"));
      await page.waitForSelector("[data-xp]", { timeout: 10000 });
      await page.click('[data-xp="Desc_ModularFrame_C"]');
      const mf = "#row-Desc_ModularFrame_C + tr.xrow details";
      const d0 = await st(page, mf);
      check(d0 === "ModularFrame,IronPlateReinforced=0 ModularFrame,IronRod=0", `Étapes · détail du Cadre modulaire replié par défaut : ${d0}`);
      await page.click(`${mf}[data-p$="IronRod_C"] > summary`, { position: { x: 3, y: 5 } });
      await page.click('[data-xp="Desc_SteelPipe_C"]');
      await page.waitForTimeout(150);
      const d1 = await st(page, mf);
      check(d1 === "ModularFrame,IronPlateReinforced=0 ModularFrame,IronRod=1 ModularFrame,IronRod,IronIngot=0",
        `Étapes · Barre de fer reste seule dépliée après le dépliage d'une autre étape : ${d1}`);
      if (errors.length) check(false, `Étapes (arbre) · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    // By-products reused in the chain: shown under the step that makes them, no longer on the consuming step's row.
    // 150 aluminium ingots/min (90 scrap + 75 silica → 60 ingots): 225 scrap and 187,5 silica; 225 scrap (240 alumina → 360 scrap)
    // needs 150 alumina, whose refinery (120 alumina + 50 silica) gives 150 × 50/120 = 62,5 silica, all reused → 125 silica to make.
    {
      const { page, errors } = await open(browser, { "sp-factory": [{ c: "Desc_AluminumIngot_C", rate: 150 }], "sp-tab-f": "steps" }, "#usine");
      await page.waitForSelector("[data-xp]", { timeout: 10000 });
      await page.click('[data-xp="Desc_AluminaSolution_C"]');
      // the 62,5 silica all go to the aluminium ingots, the only consumer of silica
      const reu = await page.$$eval("#row-Desc_AluminaSolution_C + tr.xrow .reu", (els) => els.map((e) =>
        [e.querySelector(".chip"), ...e.querySelectorAll(".fromg > *")].map((x) => x.textContent.replace(/\s+/g, " ").trim()).join(" ")));
      const want = ["Silice +62,5/min pour Lingot d'aluminium"];
      check(JSON.stringify(reu) === JSON.stringify(want), `Étapes · Solution d'alumine, surplus réutilisé : attendu ${JSON.stringify(want)}, obtenu ${JSON.stringify(reu)}`);
      // Destination reads "quantity pour consumer": the 150 m³ of alumina all feed the aluminium scrap
      const dest = await page.$$eval("#row-Desc_AluminaSolution_C + tr.xrow .xcol:last-child > .eyebrow:first-child + .chips .chip", (els) =>
        els.map((c) => [...c.childNodes].map((x) => x.textContent.trim()).filter(Boolean).join(" ")));
      check(JSON.stringify(dest) === JSON.stringify(["150 m³/min pour Rebuts d'aluminium"]), `Étapes · Solution d'alumine, destination : attendu ["150 m³/min pour Rebuts d'aluminium"], obtenu ${JSON.stringify(dest)}`);
      const silica = await page.$eval("#row-Desc_Silica_C td.r", (e) => e.textContent.replace(/\s+/g, " ").trim());
      check(silica === "125/min", `Étapes · ligne Silice sans « récupérés » : attendu « 125/min », obtenu « ${silica} »`);
      if (errors.length) check(false, `Étapes (surplus réutilisé) · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    // Item sheet of Water: recipes giving water as a by-product sit in their own group, and their raw totals no longer
    // loop. Rebuts d'aluminium (240 alumina + 120 coal → 360 scrap + 120 water), per 1 m³ of water: 2 alumina + 1 coal,
    // and the 2 alumina (120 bauxite + 180 water → 120 alumina) need 2 bauxite + 3 water, in standard recipes.
    {
      const { page, errors } = await open(browser, { "sp-qmode": "unit" }, "#desc-water-c");
      await page.waitForSelector("details.others > summary", { timeout: 10000 });
      // both groups folded by default, no Alt. tag on their title (it stays on each alternative recipe card)
      const groups = await page.$$eval("details.others", (ds) => ds.map((d) => d.querySelector("summary").textContent.replace(/\s+/g, " ").trim() + (d.open ? " (ouvert)" : "")));
      check(JSON.stringify(groups) === JSON.stringify(["Autres recettes · 1", "Obtenu en sous-produit · 7"]), `Fiche Eau · groupes de recettes, fermés, sans Alt. : ${JSON.stringify(groups)}`);
      const alts = await page.$$eval('details.others[data-grp="byp"] .rcard .rc-head .tag.alt', (els) => els.length);
      check(alts === 4, `Fiche Eau · étiquette Alt. sur les 4 recettes alternatives : ${alts}`);
      const raws = await page.$$eval('details.others[data-grp="byp"] .rcard', (cards) => {
        const c = cards.find((x) => x.querySelector("b").textContent === "Rebuts d'aluminium");
        return c ? [...c.querySelectorAll(".rc-raw .chip")].map((x) => x.querySelector(".num").textContent.trim() + " " + x.textContent.replace(x.querySelector(".num").textContent, "").trim()) : null;
      });
      const want = ["3 m³ Eau", "2 Bauxite", "1 Charbon"];
      check(JSON.stringify(raws) === JSON.stringify(want), `Fiche Eau · Rebuts d'aluminium, ressources brutes pour 1 m³ : attendu ${JSON.stringify(want)}, obtenu ${JSON.stringify(raws)}`);
      // an unfolded group stays open through Mon usine and back, and folds again on another part's sheet
      const bypOpen = () => page.$eval('details.others[data-grp="byp"]', (d) => d.open);
      await page.click('details.others[data-grp="byp"] > summary');
      await page.click('.modes [data-view="factory"]');
      await page.click('.modes [data-view="item"]');
      await page.waitForSelector('details.others[data-grp="byp"]', { timeout: 10000 });
      const kept = await bypOpen();
      await page.evaluate(() => { location.hash = "#desc-aluminumscrap-c"; });
      await page.waitForFunction(() => /Rebuts/.test(document.querySelector(".sheet h2")?.textContent || ""), null, { timeout: 10000 });
      await page.evaluate(() => { location.hash = "#desc-water-c"; });
      await page.waitForFunction(() => document.querySelector(".sheet h2")?.textContent === "Eau", null, { timeout: 10000 });
      const again = await bypOpen();
      check(kept === true && again === false, `Fiche Eau · section dépliée gardée après Mon usine (${kept}), refermée après une autre fiche (${again})`);
      if (errors.length) check(false, `Fiche Eau · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    // Browser history: each part sheet, Mon usine and Transport add an entry, so Back returns to the previous screen;
    // the first screen at load replaces its entry (no extra step back).
    {
      const { page, errors } = await open(browser, {}, "#desc-ironplate-c");
      await page.waitForFunction(() => document.querySelector(".sheet h2")?.textContent === "Plaque de fer", null, { timeout: 10000 });
      const len0 = await page.evaluate(() => history.length);
      await page.click('.pick[data-pick="Desc_IronRod_C"]');
      await page.click('.modes [data-view="factory"]');
      await page.click('.modes [data-view="transport"]');
      const len1 = await page.evaluate(() => history.length);
      const seen = [];
      for (let i = 0; i < 3; i++) {
        await page.goBack({ waitUntil: "commit" });
        await page.waitForTimeout(150);
        seen.push(await page.evaluate(() => location.hash + " " + document.querySelector('.mode[aria-selected="true"]').textContent.trim()));
      }
      const want = ["#usine Mon usine 0", "#desc-ironrod-c Fiche pièce · Barre de fer", "#desc-ironplate-c Fiche pièce · Plaque de fer"];
      check(len1 - len0 === 3 && JSON.stringify(seen) === JSON.stringify(want),
        `Historique · 3 entrées ajoutées (${len1 - len0}), Précédent : attendu ${JSON.stringify(want)}, obtenu ${JSON.stringify(seen)}`);
      if (errors.length) check(false, `Historique · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    // History of factory buttons and of the Transport source: each choice adds an entry, Back restores it;
    // an entry whose factory was deleted (or is already active) is skipped.
    {
      const three = { "sp-factories": { cur: 1, list: [1, 2, 3].map((id) => ({ id, name: String(id), goals: [{ c: "Desc_IronPlate_C", rate: id * 10 }], choices: {}, ext: {}, via: {} })) },
        "sp-transport": { src: "free" } };
      const { page, errors } = await open(browser, three, "#usine");
      await page.waitForSelector('.fbtn[data-fsel="1"][aria-pressed="true"]', { timeout: 10000 });
      const state = () => page.evaluate(() => location.hash + " " + (document.querySelector('.fbtn[aria-pressed="true"]')?.dataset.fsel || "-") +
        " " + (document.querySelector('[data-tsrc2][aria-pressed="true"]')?.dataset.tsrc2 || ""));
      const back = async () => { await page.goBack({ waitUntil: "commit" }); await page.waitForTimeout(150); return state(); };
      const fwd = async () => { await page.goForward({ waitUntil: "commit" }); await page.waitForTimeout(150); return state(); };
      const len0 = await page.evaluate(() => history.length);
      await page.click('.fbtn[data-fsel="2"]');
      await page.click('.fbtn[data-fsel="3"]');
      await page.click('.modes [data-view="transport"]');
      await page.click('[data-tsrc2="factory"]');
      await page.click('.fbtn[data-fsel="1"]');
      const len1 = await page.evaluate(() => history.length);
      const seen = [await back(), await back(), await back(), await back(), await back()];
      const want = ["#transport 3 factory", "#transport - free", "#usine 3 ", "#usine 2 ", "#usine 1 "];
      check(len1 - len0 === 5 && JSON.stringify(seen) === JSON.stringify(want),
        `Historique des usines · 5 entrées (${len1 - len0}), Précédent : attendu ${JSON.stringify(want)}, obtenu ${JSON.stringify(seen)}`);
      const f2 = [await fwd(), await fwd()];
      check(JSON.stringify(f2) === JSON.stringify(["#usine 2 ", "#usine 3 "]), `Historique des usines · Suivant : ${JSON.stringify(f2)}`);
      // Mon usine on factory 3, delete it (factory 2 becomes active): Back skips the entries of factories 3 and 2 and shows factory 1.
      await page.click("[data-fdel]");
      await page.waitForSelector("#modal:not([hidden]) [data-maction]", { timeout: 10000 });
      await page.click("#modal [data-maction]");
      const afterDel = await state();
      const b1 = await back();
      check(afterDel === "#usine 2 " && b1 === "#usine 1 ", `Historique des usines · usine 3 supprimée : ${afterDel}, Précédent saute l'usine supprimée → ${b1}`);
      // First entry (factory 1): open factory 2, delete it (factory 1 active again); Back reaches the first entry, which
      // shows nothing new but is not skipped (skipping it would leave the site).
      await page.click('.fbtn[data-fsel="2"]');
      await page.click("[data-fdel]");
      await page.waitForSelector("#modal:not([hidden]) [data-maction]", { timeout: 10000 });
      await page.click("#modal [data-maction]");
      const b2 = await back();
      const onSite = await page.evaluate(() => location.href.startsWith("http://127.0.0.1"));
      check(b2 === "#usine 1 " && onSite, `Historique des usines · la première entrée n'est pas sautée (${b2}, sur le site : ${onSite})`);
      if (errors.length) check(false, `Historique des usines · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    // Trees at 390 px: a long line wraps without leaving the fold marker alone on its line,
    // and the machine icon stays on the same line as its count.
    {
      const { page, errors } = await open(browser, { "sp-factory": [{ c: "Desc_AluminumIngot_C", rate: 150 }], "sp-tab-f": "tree" }, "#usine", { width: 390, height: 800 });
      await page.waitForSelector(".tree details", { timeout: 10000 });
      await page.click('.tree details[data-p="Desc_AluminumIngot_C,Desc_AluminumScrap_C"] > summary', { position: { x: 3, y: 8 } });
      await page.waitForSelector('.tree details[data-p$="Desc_AluminaSolution_C"]', { timeout: 10000 });
      const bad = await page.$$eval(".tree summary", (ss) => ss.flatMap((s) => {
        const out = [], k = s.parentElement.dataset.k, row = s.querySelector(".row").getBoundingClientRect();
        if (row.top - s.getBoundingClientRect().top > 6) out.push(`${k} : marqueur seul sur sa ligne`);
        const ic = s.querySelector(".mico").getBoundingClientRect(), tx = s.querySelector(".mico + .num").getBoundingClientRect();
        if (Math.abs((ic.top + ic.bottom) / 2 - (tx.top + tx.bottom) / 2) > 8) out.push(`${k} : icône de machine séparée du texte`);
        return out;
      }));
      check(!bad.length, `Arbres à 390 px · retours à la ligne : ${bad.length ? bad.join(", ") : "corrects"}`);
      // inputs of one recipe line up, whether they unfold (Solution d'alumine) or not (Charbon)
      const xs = await page.$$eval('.tree details[data-k="Desc_AluminumScrap_C"] > :is(details, .leaf)', (els) =>
        els.map((e) => Math.round((e.querySelector("summary") || e).querySelector(".nh .ico").getBoundingClientRect().left)));
      check(xs.length === 2 && xs[0] === xs[1], `Arbres · entrées des Rebuts d'aluminium alignées : abscisses des icônes ${xs.join(", ")}`);
      if (errors.length) check(false, `Arbres à 390 px · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    // Recipe menu: each non-standard recipe shows its output per machine compared with the standard one, like the
    // item sheet; the trees show neither this tag nor Alt. Iron ingot, standard 1 / 2 s = 30/min per Smelter: basic 50/min (×1,67),
    // alloy 75/min (×2,5), leached 100/min (×3,33), pure 13 / 12 s = 65/min (×2,17).
    {
      const { page, errors } = await open(browser, { "sp-factory": [{ c: "Desc_IronIngot_C", rate: 65 }, { c: "Desc_IronPlate_C", rate: 20 }],
        "sp-choice-f": { Desc_IronIngot_C: "Recipe_Alternate_PureIronIngot_C" }, "sp-tab-f": "tree" }, "#usine");
      await page.waitForSelector(".tree details", { timeout: 10000 });
      const inTree = await page.$$eval(".tree .tag", (ts) => ts.filter((t) => /machine|standard|^Alt\./.test(t.textContent)).length);
      check(inTree === 0, `Arbres · ni gain par machine ni Alt. sur le Lingot de fer pur (${inTree} pastille)`);
      await page.click("#goal-r-Desc_IronIngot_C");
      await page.waitForSelector("#rmenu .ropt", { timeout: 10000 });
      const menu = await page.$$eval("#rmenu .ropt", (os) => os.map((o) => {
        const t = [...o.querySelectorAll(".ro-name > .tag")].find((x) => /machine|standard/.test(x.textContent));
        return t ? t.textContent : "-";
      }).join(" | "));
      check(menu === "- | ×1,67 par machine | ×2,5 par machine | ×3,33 par machine | ×2,17 par machine | -", `Menu des recettes · gain par machine : ${menu}`);
      if (errors.length) check(false, `Menu des recettes · gain · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    // The recipe menu offers only recipes whose main output is the part: no Ionized Fuel or Rocket Fuel for Compacted
    // Coal. A by-product recipe saved before is dropped on load: 25/min with Alt. Charbon compacté (5 coal + 5 sulfur → 5)
    // = 25 coal + 25 sulfur.
    {
      const { page, errors } = await open(browser, { "sp-factory": [{ c: "Desc_CompactedCoal_C", rate: 25 }],
        "sp-choice-f": { Desc_CompactedCoal_C: "Recipe_IonizedFuel_C" } }, "#usine");
      await page.waitForSelector(".raws .raw", { timeout: 10000 });
      const raws = await page.$$eval(".raws .raw", (els) => els.map((e) => e.querySelector("button.link")?.textContent.trim() + " " + e.querySelector("b")?.textContent.trim()).join(", "));
      const saved = await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("sp-factories")).list[0].choices));
      await page.click("#goal-r-Desc_CompactedCoal_C");
      await page.waitForSelector("#rmenu .ropt", { timeout: 10000 });
      const menu = await page.$$eval("#rmenu .ropt .ro-nm", (os) => os.map((o) => o.textContent).join(" | "));
      check(raws === "Charbon 25 / min, Soufre 25 / min" && saved === "{}" && menu === "Charbon compacté | Fourni de l'extérieur",
        `Menu des recettes · Charbon compacté sans recette de sous-produit : ressources ${raws}, choix enregistrés ${saved}, menu ${menu}`);
      // a menu that fits on screen has nothing to scroll (its border once left 2 px of overflow, so a scrollbar showed)
      const ov = await page.$eval("#rmenu", (m) => ({ over: m.scrollHeight - m.clientHeight, h: m.offsetHeight, room: Math.round(innerHeight * 0.7) }));
      check(ov.h < ov.room && ov.over === 0, `Menu des recettes · liste courte sans défilement : ${ov.over} px de débordement, hauteur ${ov.h} px (place ${ov.room} px)`);
      if (errors.length) check(false, `Menu des recettes · sous-produit · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    // Several factories (sp-factories). Iron plate, standard recipe: 2 plates every 6 s in a Constructor = 20/min per machine.
    const FSK = () => JSON.parse(localStorage.getItem("sp-factories"));
    const fsSummary = (page) => page.evaluate(() => { const s = JSON.parse(localStorage.getItem("sp-factories")); return s.list.map((f) => `${f.id === s.cur ? "*" : ""}${f.name}:` + f.goals.map((g) => g.c.replace(/Desc_|_C/g, "") + "*" + g.rate).join("+")).join(" "); });
    const mkF = (list, cur = 1) => ({ "sp-factories": { cur, list: list.map(([name, goals], i) => ({ id: i + 1, name, goals, choices: {}, ext: {}, via: {} })) } });
    {
      // old single factory → factory "1", with its recipes, extraction and transport choices
      const { page, errors } = await open(browser, { "sp-factory": [{ c: "Desc_IronPlate_C", rate: 30 }], "sp-choice-f": { Desc_IronIngot_C: "Recipe_Alternate_PureIronIngot_C" },
        "sp-extract": { Desc_OreIron_C: { p: "Pure" } }, "sp-transport": { via: { Desc_OreIron_C: "train" } } }, "#usine");
      await page.waitForSelector(".fsel [data-fsel]", { timeout: 10000 });
      const s = await page.evaluate(FSK);
      const f = s.list[0];
      check(s.list.length === 1 && f.name === "1" && f.goals[0].rate === 30 && f.choices.Desc_IronIngot_C === "Recipe_Alternate_PureIronIngot_C" && f.ext.Desc_OreIron_C.p === "Pure" && f.via.Desc_OreIron_C === "train",
        `Usines · reprise de l'ancienne usine : ${JSON.stringify(s)}`);
      if (errors.length) check(false, `Usines (reprise) · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // Compacted Coal: no standard recipe makes it as main output (by-product of Rocket Fuel and Ionized Fuel, or
      // Alt. Charbon compacté: 5 coal + 5 sulfur → 5 per 12 s = 25/min in an Assembler). Badge and message instead of
      // "Fabriqué dans"; adding it uses the alternate, without a recipe list.
      const { page, errors } = await open(browser, { "sp-qmode": "machine" }, "#desc-compactedcoal-c");
      await page.waitForSelector(".head [data-quickadd]", { timeout: 10000 });
      const badge = await page.$eval(".head h2 .tag", (e) => e.textContent.trim()).catch(() => "absent");
      const note = await page.$eval(".head + section .note", (e) => e.textContent.trim());
      const groups = await page.$$eval("details.others summary", (els) => els.map((e) => e.textContent.trim()));
      const wantNote = "Aucune recette standard ne fabrique cette pièce en produit principal. Elle sort en sous-produit de 2 recettes standard, ou se fabrique directement avec une recette alternative. « Ajouter à mon usine » utilise cette recette alternative.";
      check(badge === "Sous-produit" && note === wantNote && JSON.stringify(groups) === JSON.stringify(["Autres recettes · 1", "Obtenu en sous-produit · 4"]),
        `Fiche Charbon compacté · badge « ${badge} », message « ${note} », groupes ${JSON.stringify(groups)}`);
      await page.click(".head [data-quickadd]");
      const list = await page.$$eval("#modal .rlist .ropt", (els) => els.length);
      const mach = await page.$eval("#add-mach", (e) => e.textContent.trim());
      const pre = await page.$eval("#add-rate", (i) => i.value);
      await page.click("#modal [data-maction]");
      const saved = await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("sp-factories")).list[0].choices));
      check(list === 0 && mach === "1 Assembleuse (recette alternative) produit 25/min" && pre === "25" && saved === "{}",
        `Ajouter Charbon compacté · liste de recettes ${list}, « ${mach} », pré-rempli ${pre}, choix enregistrés ${saved}`);
      if (errors.length) check(false, `Fiche Charbon compacté · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // Turbofuel: its recipe Recipe_Alternate_Turbofuel_C is standard in the game ("Turbofuel", M.A.M. Sulfur research):
      // a normal sheet, 5 / 16 s = 18,75 m³/min per Refinery. Alt. Charbon compacté is unlocked by the M.A.M., not a hard drive.
      const { page, errors } = await open(browser, { "sp-qmode": "unit" }, "#desc-liquidturbofuel-c");
      await page.waitForSelector(".head + section .made", { timeout: 10000 });
      const made = await page.$eval(".head + section .made", (e) => e.innerText.replace(/\s+/g, " ").trim());
      const badge = await page.$$eval(".head h2 .tag", (t) => t.length);
      check(made === "Raffinerie Recette standard · 1 machine produit 18,75 m³/min" && badge === 0,
        `Fiche Turbocarburant · recette standard : « ${made} », étiquettes ${badge}`);
      await page.goto(URL + "#desc-compactedcoal-c");
      await page.waitForSelector("details.others .rcard .tag.alt", { state: "attached", timeout: 10000 });
      const tipC = await page.$eval("details.others .rcard .tag.alt", (t) => t.dataset.tip);
      await page.goto(URL + "#desc-ironingot-c");
      await page.waitForSelector("details.others .rcard .tag.alt", { state: "attached", timeout: 10000 });
      const tipI = await page.$eval("details.others .rcard .tag.alt", (t) => t.dataset.tip);
      check(tipC === "Recette alternative, débloquée par une recherche du M.A.M." && tipI === "Recette alternative, débloquée avec un disque dur",
        `Infobulle Alt. · Charbon compacté « ${tipC} », Lingot de fer « ${tipI} »`);
      if (errors.length) check(false, `Fiche Turbocarburant · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // Blue Power Slug: everything that depends on it goes through the Power Shard; Compacted Coal no longer does
      const { page, errors } = await open(browser, {}, "#desc-crystal-c");
      await page.waitForSelector("#ulist .chip", { timeout: 10000 });
      const deps = await page.$$eval("#ulist .chip[data-pick]", (els) => [...new Set(els.map((e) => e.textContent.trim()))].sort());
      const want = ["Carburant ionisé", "Carburant ionisé conditionné", "Matrice de charge extraterrestre", "Éclat de charge"].sort();
      check(JSON.stringify(deps) === JSON.stringify(want), `Électrolimace bleue · utilisé dans : attendu ${JSON.stringify(want)}, obtenu ${JSON.stringify(deps)}`);
      if (errors.length) check(false, `Électrolimace bleue · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // Iron Plate, "Utilisé pour construire": build gun costs from the game files. Établi = 3 plates + 3 rods,
      // Atelier d'équipement = 6 plates + 4 rods, Foreuse Mk.1 = 1 portable miner + 10 plates + 10 concrete.
      // 55 buildings (19 of them architecture, folded); the FICSMAS ones only with the box ticked.
      // Chip: building icon and name only. Tooltip: name, full cost (the part of the sheet in orange, .t-hl), power.
      // The three sections do not fold; a folded building group stays folded when the list is re-rendered (filter)
      // and on another part's sheet.
      const { page, errors } = await open(browser, {}, "#desc-ironplate-c");
      await page.waitForSelector("#ulist .bldg", { timeout: 10000 });
      const head = () => page.$eval('#ulist [data-sec="u-build"] > h3', (h) => h.textContent.trim());
      const prod = await page.$eval('#ulist [data-fold="b-Production"]', (g) => [g.querySelector("summary").textContent,
        ...[...g.querySelectorAll(".chip")].map((c) => c.textContent.trim() + "|" + c.querySelectorAll(".ico").length)]);
      await page.hover('#ulist [data-fold="b-Production"] .chip:nth-child(2)');
      await page.waitForSelector("#tip:not([hidden]) .t-hl");
      const tip = await page.$eval("#tip", (t) => [t.querySelector(".t-hl").closest(".t-row").textContent.trim(), t.querySelector(".t-hl").textContent, getComputedStyle(t.querySelector(".t-hl")).color]);
      await page.mouse.move(0, 0);   // the tooltip can cover the group heading clicked below
      await page.waitForSelector("#tip", { state: "hidden" });
      const arch = await page.$eval('#ulist [data-fold="b-Architecture"]', (d) => [d.open, d.querySelector("summary").textContent]);
      const h1 = await head();
      check(h1 === "Utilisé pour construire · 55 bâtiments" && JSON.stringify(prod) === JSON.stringify(["Production · 3",
        "Atelier d'équipement|1", "Établi|1", "Foreuse Mk.1|1"])
        && tip[0] === "Coût : 3 Plaque de fer · 3 Barre de fer" && tip[1] === "3 Plaque de fer" && tip[2] === "rgb(232, 135, 90)"
        && !arch[0] && arch[1] === "Architecture · 19",
        `Plaque de fer · bâtiments : ${h1} ; ${JSON.stringify(prod)} ; infobulle ${JSON.stringify(tip)} ; architecture ${JSON.stringify(arch)}`);
      const fixed = await page.$$eval('#ulist .usec', (s) => s.map((x) => x.dataset.sec + (x.closest("details") ? "+repliable" : "")).join(","));
      check(fixed === "u-direct,u-dep,u-build", `Utilisé dans · sections non repliables : ${fixed}`);
      await page.click('#ulist [data-fold="b-Production"] > summary');
      await page.waitForTimeout(100);   // the toggle event (which records the state) fires after the click, before typing
      await page.fill("#uq", "foreuse");
      await page.waitForFunction(() => document.querySelector('#ulist [data-sec="u-build"] > h3').textContent.includes("· 1 bâtiment"));
      const depOpen = await page.$eval('#ulist [data-fold="b-Production"]', (d) => d.open);
      await page.click('.pick[data-pick="Desc_IronRod_C"]');
      await page.waitForFunction(() => location.hash === "#desc-ironrod-c");
      await page.fill("#uq", "");
      await page.waitForSelector('#ulist [data-fold="b-Production"]');
      const depOpen2 = await page.$eval('#ulist [data-fold="b-Production"]', (d) => d.open);
      check(!depOpen && !depOpen2, `Utilisé pour construire · groupe Production replié : après filtre ${!depOpen}, sur la fiche Barre de fer ${!depOpen2}`);
      if (errors.length) check(false, `Plaque de fer · bâtiments · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // Buildings: catalogue section, tooltip, sheet. Constructeur: 2 reinforced plates + 8 cables = 24 iron ore + 8 copper ore
      // (1 reinforced plate = 6 iron plates (9 ingots) + 12 screws (3 rods, 3 ingots) = 12 ore; 1 cable = 2 wires = 1 copper ingot), 4 MW,
      // 48 recipes (37 standard, 11 alternate); Barre de fer: 1 ingot per 4 s → 15/min in, 15/min out.
      const { page, errors } = await open(browser, {}, "#desc-ironplate-c");
      await page.waitForSelector("#catlist .cat-sep", { timeout: 10000 });
      const sep = await page.$eval("#catlist .cat-sep", (e) => e.textContent.trim());
      const archOpen = await page.$eval('#catlist [data-cg="b-Architecture"]', (d) => d.open);
      await page.hover('#catlist [data-bpick="Recipe_ConstructorMk1_C"]');
      await page.waitForSelector("#tip:not([hidden]) .t-meta");
      const ctip = await page.$eval("#tip", (t) => [...t.querySelectorAll(".t-row")].map((r) => r.textContent.trim()).join(" | "));
      await page.click('#catlist [data-bpick="Recipe_ConstructorMk1_C"]');
      await page.waitForFunction(() => location.hash === "#bat-constructormk1");
      const sheet = await page.evaluate(() => ({
        mode: document.querySelector('.mode[data-view="item"]').textContent.trim(),
        raw: [...document.querySelectorAll(".rc-raw .chip")].map((c) => c.textContent.trim()).join(","),
        mw: document.querySelector(".bstats .stat").textContent.trim(),
        groups: [...document.querySelectorAll("details.bldg > summary")].map((x) => x.textContent.trim()).join(","),
        rod: [...document.querySelectorAll('[data-rgrp="r-std"] .rbtn')].map((c) => c.innerText.replace(/\s+/g, " ").trim()).find((t) => t.startsWith("Barre de fer")),
        alt: [...document.querySelectorAll('[data-rgrp="r-alt"] .rbtn')].map((c) => c.innerText.replace(/\s+/g, " ").trim() + (c.classList.contains("alt") ? " [jaune]" : "")).find((t) => t.startsWith("Tige")),
        fic: document.querySelector('[data-rgrp="r-fic"]').open,
        on: document.querySelector(".pick.on").dataset.bpick }));
      check(sep === "Bâtiments 272" && !archOpen && ctip === "Coût : 2 Plaque de fer renforcée · 8 Câble | Consommation : 4 MW à 100 %"
        && sheet.mode === "Fiche bâtiment · Constructeur" && sheet.raw === "24Minerai de fer,8Minerai de cuivre" && sheet.mw === "4MW consommés à 100 %"
        && sheet.groups === "Standard · 32,Alternatives · 11,FICSMAS (événement) · 5" && sheet.rod === "Barre de fer 15/min"
        && sheet.alt === "Tige d'acier ALT. 48/min [jaune]" && !sheet.fic && sheet.on === "Recipe_ConstructorMk1_C",
        `Fiche Constructeur · ${sep}, architecture repliée ${!archOpen}, infobulle « ${ctip} », ${JSON.stringify(sheet)}`);
      // Recipe filter: "acier" → 2 standard (Poutre, Tuyau en acier), 5 alternatives (Tige d'acier, Bidon en acier, Poutre en aluminium,
      // Tuyau en fer, Vis en acier), no FICSMAS; "neige" opens FICSMAS (Vraie neige, Boule de neige); the clear button restores the groups.
      const rstate = () => page.evaluate(() => [...document.querySelectorAll("details[data-rgrp]")].map((d) => (d.hidden ? "-" : d.open ? "o" : "f") + d.querySelector(".rcnt").textContent).join(" "));
      await page.fill("#brq", "acier");
      const fAcier = await rstate();
      await page.fill("#brq", "NEIGE");
      const fNeige = await rstate();
      await page.fill("#brq", "zzz");
      const fNone = await page.$eval(".rempty", (e) => (e.hidden ? "" : e.textContent));
      await page.click('[data-clear-for="brq"]');
      const fClear = await rstate();
      check(fAcier === "o2 / 32 o5 / 11 -0 / 5" && fNeige === "-0 / 32 -0 / 11 o2 / 5" && fNone === "Aucune recette ne correspond à « zzz »." && fClear === "o32 o11 f5",
        `Fiche Constructeur · filtre des recettes : acier « ${fAcier} », neige « ${fNeige} », vide « ${fNone} », effacé « ${fClear} »`);
      await page.click('[data-rgrp="r-alt"] .rbtn[data-pick="Desc_IronScrew_C"]');
      await page.waitForFunction(() => location.hash === "#desc-ironscrew-c");
      await page.goBack();
      await page.waitForFunction(() => location.hash === "#bat-constructormk1");
      // Refinery: Plastique gives 20/min + 10 m³/min heavy oil residue (6 s cycle: 2 plastic, 1 m³ residue)
      await page.evaluate(() => { location.hash = "#bat-oilrefinery"; });
      await page.waitForFunction(() => document.querySelector("h2").textContent === "Raffinerie");
      const plast = await page.$$eval('[data-rgrp="r-std"] .rbtn', (bs) => bs.map((c) => c.innerText.replace(/\s+/g, " ").trim()).find((t) => t.startsWith("Plastique +")));
      check(plast === "Plastique + 10 m³/min Résidus de pétrole lourd 20/min", `Fiche Raffinerie · sous-produit : ${plast}`);
      // Nuclear: 2 500 MW, uranium rod 750 000 MJ → 2 500 × 60 / 750 000 = 0,2/min, 50 waste per rod → 10/min; water 2 500 × 1,6 × 60 / 1 000 = 240 m³/min
      await page.evaluate(() => { location.hash = "#bat-generatornuclear"; });
      await page.waitForSelector(".fuel");
      const nuc = await page.$$eval(".fuel", (fs) => fs.map((f) => f.innerText.replace(/\s+/g, " ").trim()));
      check(nuc[0] === "Barre d'uranium Énergie 750 000 MJ Consommation 0,2/min Eau 240 m³/min Déchets 10/min Déchets d'uranium" && nuc.length === 3,
        `Fiche Centrale nucléaire · ${JSON.stringify(nuc)}`);
      // Coal: 75 MW, coal 300 MJ → 15/min, water 75 × 10 × 60 / 1 000 = 45 m³/min; fuel generator: fuel 750 MJ/m³ → 20 m³/min
      await page.evaluate(() => { location.hash = "#bat-generatorcoal"; });
      await page.waitForFunction(() => document.querySelector("h2").textContent === "Générateur à charbon");
      const coal = await page.$eval(".fuel", (f) => f.innerText.replace(/\s+/g, " ").trim());
      check(coal === "Charbon Énergie 300 MJ Consommation 15/min Eau 45 m³/min Déchets Aucun", `Fiche Générateur à charbon · ${coal}`);
      // Miner Mk.3: 240/min on a normal node → 120 impure, 480 pure
      await page.evaluate(() => { location.hash = "#bat-minermk3"; });
      await page.waitForFunction(() => document.querySelector("h2").textContent === "Foreuse Mk.3");
      const mk3 = await page.$$eval(".tbl tbody tr", (rs) => rs.map((r) => r.innerText.replace(/\s+/g, " ").trim()).join(" | "));
      check(mk3 === "Gisement impur 120/min | Gisement normal 240/min | Gisement pur 480/min", `Fiche Foreuse Mk.3 · ${mk3}`);
      // Back four times: Foreuse Mk.3 → Générateur à charbon → Centrale nucléaire → Raffinerie → Constructeur
      await page.goBack(); await page.goBack(); await page.goBack(); await page.goBack();
      await page.waitForFunction(() => location.hash === "#bat-constructormk1");
      // "Utilisé pour construire" chip opens the building sheet; a machine of Mon usine too
      await page.evaluate(() => { location.hash = "#desc-ironplate-c"; });
      await page.waitForSelector('#ulist [data-bpick="Recipe_WorkBench_C"]');
      await page.click('#ulist [data-bpick="Recipe_WorkBench_C"]');
      await page.waitForFunction(() => location.hash === "#bat-workbench");
      const hand = await page.$eval("#sheet", (e) => /Fabrication à la main/.test(e.textContent));
      check(hand, `Fiche Établi depuis « Utilisé pour construire » · note fabrication à la main ${hand}`);
      if (errors.length) check(false, `Fiches bâtiment · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      const st = { "sp-factories": { cur: 1, list: [{ id: 1, name: "1", goals: [{ c: "Desc_ModularFrameHeavy_C", rate: 2 }], choices: {}, ext: {}, via: {} }] } };
      const { page, errors } = await open(browser, st, "#usine");
      await page.waitForSelector("table .blink", { timeout: 10000 });
      const first = await page.$eval("table .blink", (b) => b.textContent);
      await page.click("table .blink");
      await page.waitForFunction(() => location.hash === "#bat-manufacturermk1");
      await page.goBack();
      await page.waitForFunction(() => location.hash === "#usine");
      await page.waitForSelector("table .blink");
      check(first === "Façonneuse", `Mon usine · machine ${first} → fiche bâtiment, puis Précédent revient à Mon usine`);
      if (errors.length) check(false, `Mon usine → fiche bâtiment · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // A part with no standard recipe and several alternates: no such part in 1.2, so the data is changed for the test:
      // Turbocarburant (standard, Recipe_Alternate_Turbofuel_C) marked alternate. 3 alternates then (per machine:
      // Turbocarburant 5 / 16 s = 18,75 m³/min, mélangé 45 m³/min, lourd 30 m³/min). The dialog asks which one; the choice
      // goes to the factory, the rate follows it.
      const asAlt = (page) => page.route("**/assets/data.json", async (route) => {
        const d = await (await route.fetch()).json();
        d.recipes.Recipe_Alternate_Turbofuel_C.alt = true;
        route.fulfill({ json: d });
      });
      const { page, errors } = await open(browser, { "sp-qmode": "machine" }, "#desc-liquidturbofuel-c", null, asAlt);
      await page.waitForSelector(".head [data-quickadd]", { timeout: 10000 });
      await page.click(".head [data-quickadd]");
      const opts = await page.$$eval("#modal .rlist .ropt", (els) => els.map((e) => e.querySelector(".ro-nm").textContent + (e.getAttribute("aria-selected") === "true" ? "*" : "")).join(","));
      const pre = await page.$eval("#add-rate", (i) => i.value);
      await page.click('#modal .ropt[data-val="Recipe_Alternate_TurboBlendFuel_C"]');
      const pre2 = await page.$eval("#add-rate", (i) => i.value);
      const mach = await page.$eval("#add-mach", (e) => e.textContent.trim());
      await page.click("#modal [data-maction]");
      const f = await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem("sp-factories")).list[0]));
      const wantF = '{"id":1,"name":"1","goals":[{"c":"Desc_LiquidTurboFuel_C","rate":45}],"choices":{"Desc_LiquidTurboFuel_C":"Recipe_Alternate_TurboBlendFuel_C"},"ext":{},"via":{}}';
      check(opts === "Turbocarburant*,Turbocarburant mélangé,Turbocarburant lourd" && pre === "18,75" && pre2 === "45"
        && mach === "1 Mélangeur (recette alternative) produit 45 m³/min" && f === wantF,
        `Ajouter Turbocarburant · recettes ${opts}, pré-rempli ${pre} puis ${pre2}, « ${mach} », usine ${f}`);
      if (errors.length) check(false, `Ajouter Turbocarburant · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // no factory: the popup has no factory choice, a factory "1" is created; the rate follows "Pour 1 pièce / Pour 1 machine/min"
      const { page, errors } = await open(browser, { "sp-qmode": "machine" }, "#desc-ironplate-c");
      await page.waitForSelector(".head [data-quickadd]", { timeout: 10000 });
      const seg = await page.$eval('[data-qmode="machine"]', (b) => b.textContent);
      await page.click(".head [data-quickadd]");
      const pre = await page.$eval("#add-rate", (i) => i.value);
      const destShown = await page.$$eval("#modal [data-dest]", (b) => b.length);
      await page.click("#modal [data-maction]");
      const s1 = await fsSummary(page);
      check(seg === "Pour 1 machine/min" && pre === "20" && destShown === 0 && s1 === "*1:IronPlate*20",
        `Ajouter (aucune usine, pour 1 machine/min) · libellé « ${seg} », pré-rempli ${pre}, choix d'usine ${destShown}, usines ${s1}`);
      // "Pour 1 pièce": 1; the same part again adds to its rate in the chosen factory, and says so
      await page.click('[data-qmode="unit"]');
      await page.click(".head [data-quickadd]");
      const pre2 = await page.$eval("#add-rate", (i) => i.value);
      const hint = await page.$eval("#add-msg", (m) => m.textContent);
      const dests = await page.$$eval("#modal [data-dest]", (bs) => bs.map((b) => b.textContent.trim() + (b.getAttribute("aria-pressed") === "true" ? "*" : "")).join(","));
      await page.keyboard.press("Enter");
      const s2 = await fsSummary(page);
      check(pre2 === "1" && dests === "1*,+ Nouvelle usine" && hint === "Déjà 20/min dans cette usine : le débit passera à 21/min." && s2 === "*1:IronPlate*21",
        `Ajouter (pour 1 pièce, usine existante) · pré-rempli ${pre2}, usines proposées ${dests}, « ${hint} », usines ${s2}`);
      // new factory from the popup, with its name; a name already used is refused
      await page.click(".head [data-quickadd]");
      await page.click('#modal [data-dest="new"]');
      const defName = await page.$eval("#dest-name", (i) => i.value);
      await page.fill("#dest-name", " 1 ");
      await page.click("#modal [data-maction]");
      const err = await page.$eval("#add-msg", (m) => m.textContent);
      await page.fill("#dest-name", "Nord");
      await page.fill("#add-rate", "12,5");
      await page.click("#modal [data-maction]");
      const s3 = await fsSummary(page);
      const count = await page.$eval('.mode[data-view="factory"] .count', (e) => e.textContent);
      check(defName === "2" && err === "Une autre usine porte déjà ce nom." && s3 === "1:IronPlate*21 *Nord:IronPlate*12.5" && count === "1",
        `Ajouter dans une nouvelle usine · nom proposé ${defName}, doublon « ${err} », usines ${s3}, compteur ${count}`);
      // the catalogue "+" opens the same popup
      await page.click('.pickrow:has([data-pick="Desc_IronPlate_C"]) [data-quickadd]', { force: true });
      const fromCat = await page.$eval("#mtitle", (e) => e.textContent);
      await page.keyboard.press("Escape");
      check(fromCat === "Ajouter à mon usine", `Catalogue · le « + » ouvre la popup : ${fromCat}`);
      if (errors.length) check(false, `Ajouter à mon usine · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // selector of Mon usine: switch, rename, empty (the factory stays), delete (after confirmation)
      const { page, errors } = await open(browser, mkF([["1", [{ c: "Desc_IronPlate_C", rate: 30 }]], ["2", [{ c: "Desc_AluminumIngot_C", rate: 60 }]]]), "#usine");
      await page.waitForSelector('[data-fsel="2"]', { timeout: 10000 });
      await page.click('[data-fsel="2"]');
      const g2 = await page.$$eval(".goal .g-name", (els) => els.map((e) => e.textContent.trim()).join());
      await page.click("[data-frename]");
      await page.fill("#fname", "1");
      await page.click("#modal [data-maction]");
      const dup = await page.$eval("#fname-msg", (m) => m.textContent);
      await page.fill("#fname", "Aluminium");
      await page.keyboard.press("Enter");
      const names = await page.$$eval(".fsel [data-fsel] .fname", (els) => els.map((e) => e.textContent).join(","));
      check(g2 === "Lingot d'aluminium" && dup === "Une autre usine porte déjà ce nom." && names === "1,Aluminium",
        `Mon usine · changer d'usine (${g2}), renommer (doublon « ${dup} ») : ${names}`);
      await page.click("[data-clear]");
      await page.click("#modal [data-maction]");
      const afterClear = await fsSummary(page);
      await page.click("[data-fdel]");
      const delTitle = await page.$eval("#mtitle", (e) => e.textContent);
      await page.click("#modal [data-maction]");
      const afterDel = await fsSummary(page);
      check(afterClear === "1:IronPlate*30 *Aluminium:" && delTitle === "Supprimer l'usine ?" && afterDel === "*1:IronPlate*30",
        `Mon usine · vider garde l'usine (${afterClear}), supprimer après confirmation (${afterDel})`);
      if (errors.length) check(false, `Mon usine (sélecteur) · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // at most 5 factories: the "+" is greyed out with an explanation, "Nouvelle usine" too in the popup
      const five = mkF([1, 2, 3, 4, 5].map((n) => [String(n), [{ c: "Desc_IronPlate_C", rate: n }]]));
      const { page, errors } = await open(browser, five, "#usine", { width: 390, height: 800 });
      await page.waitForSelector("[data-fnew]", { timeout: 10000 });
      const plus = await page.$eval("[data-fnew]", (b) => b.getAttribute("aria-disabled") + " · " + b.dataset.tip);
      const dupB = await page.$eval("[data-fdup]", (b) => b.getAttribute("aria-disabled") + " · " + b.dataset.tip);
      await page.click("[data-fdup]", { force: true });
      const dupNoDialog = await page.$eval("#modal", (m) => m.hidden) && /Maximum de 5 usines/.test(await page.$eval("#toast", (t) => t.textContent));
      check(dupB === "true · Maximum de 5 usines atteint : supprimez-en une pour en créer une autre." && dupNoDialog, `5 usines · « Dupliquer » grisé (${dupB}), pas de fenêtre (${dupNoDialog})`);
      await page.click("[data-fnew]", { force: true });   // greyed out with aria-disabled (keeps its tooltip): a click explains instead
      const noDialog = await page.$eval("#modal", (m) => m.hidden) && /Maximum de 5 usines/.test(await page.$eval("#toast", (t) => t.textContent));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      await page.evaluate(() => { location.hash = "#desc-ironplate-c"; });
      await page.waitForSelector(".head [data-quickadd]", { timeout: 10000 });
      await page.click(".head [data-quickadd]");
      const nw = await page.$eval('#modal [data-dest="new"]', (b) => b.getAttribute("aria-disabled"));
      check(plus === "true · Maximum de 5 usines atteint : supprimez-en une pour en créer une autre." && noDialog && nw === "true" && over <= 0,
        `5 usines · « + » grisé (${plus}), pas de fenêtre (${noDialog}), « Nouvelle usine » grisé (${nw}), débordement à 390 px ${over} px`);
      if (errors.length) check(false, `5 usines · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // "Dupliquer": a copy of the active factory (parts, recipes, extraction with its clock, transport) under a unique name, made active;
      // tooltip of a factory button: its parts, their rate, the alternate recipe of a part
      const st = mkF([["Nord", [{ c: "Desc_IronIngot_C", rate: 65 }, { c: "Desc_IronPlate_C", rate: 20 }]], ["Nord (copie)", [{ c: "Desc_IronPlate_C", rate: 5 }]], ["Vide", []]]);
      Object.assign(st["sp-factories"].list[0], { choices: { Desc_IronIngot_C: "Recipe_Alternate_PureIronIngot_C" }, ext: { Desc_OreIron_C: { p: "Pure", k: 250 } }, via: { Desc_OreIron_C: "train" } });
      const { page, errors } = await open(browser, st, "#usine");
      await page.waitForSelector("[data-fdup]", { timeout: 10000 });
      const order = await page.$$eval(".fact .btn", (bs) => bs.map((b) => b.textContent).join(","));
      await page.click("[data-fdup]");
      const title = await page.$eval("#mtitle", (e) => e.textContent), def = await page.$eval("#fname", (i) => i.value);
      await page.keyboard.press("Enter");
      const s = await page.evaluate(FSK), a = s.list[0], b = s.list[3];
      const same = b && JSON.stringify([a.goals, a.choices, a.ext, a.via]) === JSON.stringify([b.goals, b.choices, b.ext, b.via]);
      const toastTxt = await page.$eval("#toast", (t) => t.textContent);
      const oreLine = (await extText(page))["Minerai de fer"] || "";   // the copy keeps the clock (power shards) of its extraction
      check(order === "Renommer,Dupliquer,Vider l'usine,Supprimer l'usine" && title === "Dupliquer l'usine" && def === "Nord (copie 2)"
        && s.list.length === 4 && s.cur === b.id && b.name === "Nord (copie 2)" && same && b.ext.Desc_OreIron_C.k === 250 && oreLine.includes("cadence 250 %") && toastTxt === "L'usine « Nord (copie 2) » a été créée, copie de l'usine « Nord ».",
        `Dupliquer · boutons ${order}, nom proposé ${def}, ${s.list.length} usines, copie identique ${same} (minerai de fer : « ${oreLine} »), « ${toastTxt} »`);
      const tipOf = async (sel) => { await page.mouse.move(0, 0); await page.waitForSelector("#tip[hidden]", { state: "attached", timeout: 3000 }); await page.hover(sel); await page.waitForSelector("#tip:not([hidden])", { timeout: 3000 }); return page.$eval("#tip", (t) => t.innerText.replace(/\s+/g, " ").trim()); };
      const t1 = await tipOf('.fsel [data-fsel="1"]');
      const t3 = await tipOf('.fsel [data-fsel="3"]');
      check(t1 === "USINE NORD · 2 PIÈCES Lingot de fer 65/min ALT. Lingot de fer pur Plaque de fer 20/min" && t3 === "USINE VIDE · VIDE Aucune pièce demandée.",
        `Infobulle d'usine · « ${t1} » · « ${t3} »`);
      if (errors.length) check(false, `Dupliquer · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
    {
      // Transport, Ressources de Mon usine: factory chooser; transport choices kept per factory
      const st = mkF([["1", [{ c: "Desc_IronPlate_C", rate: 20 }]], ["2", [{ c: "Desc_AluminumIngot_C", rate: 60 }]]]);
      st["sp-transport"] = { src: "factory", via: {} };
      const { page, errors } = await open(browser, st, "#transport");
      await page.waitForSelector(".tfbar [data-fsel]", { timeout: 10000 });
      const res = () => page.$$eval(".tline .g-name", (els) => els.map((e) => e.textContent.trim()).join());
      const r1 = await res();
      await page.click('.vcell[data-via="train"][data-viac="Desc_OreIron_C"]');
      await page.click('.tfbar [data-fsel="2"]');
      const r2 = await res();
      const s = await page.evaluate(FSK);
      check(r1 === "Minerai de fer" && r2 === "Bauxite,Eau,Charbon,Quartz brut" && s.cur === 2 && s.list[0].via.Desc_OreIron_C === "train" && !Object.keys(s.list[1].via).length,
        `Transport · usine 1 (${r1}) puis 2 (${r2}), choix du train gardé pour l'usine 1 : ${JSON.stringify(s.list.map((f) => f.via))}`);
      if (errors.length) check(false, `Transport (usines) · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    {
      // catalogue "+": shown only while its row is hovered; its hover colours do not linger once the pointer has left,
      // and after its dialog (opened with the mouse) closes, it does not stay shown through the focus given back
      const { page, errors } = await open(browser, {}, "#desc-ironplate-c", { width: 1400, height: 900 });
      const sel = '.pickrow [data-quickadd="Desc_IronRod_C"]';
      await page.waitForSelector(sel, { timeout: 10000 });
      const mid = async (s) => { const b = await (await page.$(s)).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
      const btn = await mid(sel), row = await mid('.pick[data-pick="Desc_IronRod_C"]'), other = await mid('.pick[data-pick="Desc_IronScrew_C"]');
      const look = () => page.$eval(sel, (b) => { const c = getComputedStyle(b); return `${(+c.opacity).toFixed(1)} ${c.backgroundColor}`; });
      await page.mouse.move(...btn); await page.mouse.move(...other); await page.mouse.move(...row);
      await page.waitForTimeout(40);
      const back = await look();   // still fading in, but no longer in hover colours
      await page.mouse.move(...btn); await page.mouse.click(...btn);
      await page.click("#modal .mbtn[data-mclose]");
      await page.mouse.move(...other); await page.waitForTimeout(300);
      const closed = await look();
      check(back.endsWith("rgb(27, 33, 36)") && closed.startsWith("0.0"), `Catalogue · « + » : couleurs au retour sur la ligne « ${back} », après la fenêtre, pointeur ailleurs « ${closed} »`);
      if (errors.length) check(false, `Catalogue « + » · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    {
      // catalogue search ignores accents and case, both ways: « boitier » finds « Boîtiers en aluminium », « PETROLE BRUT »
      // and « pétrole brut » find « Pétrole brut »
      const { page, errors } = await open(browser, {}, "");
      await page.waitForSelector("#catlist .pick", { timeout: 10000 });
      const found = async (q) => { await page.fill("#q", q); return page.$$eval("#catlist .pick", (els) => els.map((e) => e.dataset.pick)); };
      const b = await found("boitier"), p = await found("PETROLE BRUT"), a = await found("pétrole brut");
      check(b.includes("Desc_AluminumCasing_C") && JSON.stringify(p) === '["Desc_LiquidOil_C"]' && JSON.stringify(a) === '["Desc_LiquidOil_C"]',
        `Catalogue · recherche sans accents : boitier → ${b.join(",")} ; PETROLE BRUT → ${p.join(",")} ; pétrole brut → ${a.join(",")}`);
      if (errors.length) check(false, `Catalogue (recherche) · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }

    // No horizontal scroll at 390 px on any view (CLAUDE.md), with a factory large enough to fill the steps table.
    const big = { "sp-factory": [{ c: "Desc_ModularFrameHeavy_C", rate: 2 }, { c: "Desc_AluminumIngot_C", rate: 60 }] };
    for (const [label, hash] of [["Fiche pièce", "#desc-modularframeheavy-c"], ["Mon usine", "#usine"], ["Transport", "#transport"]]) {
      const { page, errors } = await open(browser, big, hash, { width: 390, height: 800 });
      await page.waitForSelector(".sheet .card", { timeout: 10000 });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check(over <= 0, `${label} à 390 px · débordement horizontal : ${over} px`);
      if (errors.length) check(false, `${label} · erreurs JS : ${errors.join(" | ")}`);
      await page.close();
    }
  } finally {
    await browser.close();
    server.kill();
  }
  process.exit(failed ? 1 : 0);
})();
