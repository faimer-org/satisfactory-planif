"""Build assets/data.json from the game's own data files (CommunityResources/Docs).

Usage (from the repository root):
    python3 scripts/build_data.py game-docs assets/data.json

<game-docs> must contain en-US.json and fr.json, copied from
<Satisfactory install>/CommunityResources/Docs/ (UTF-16 files).

What it does:
- recipes made in production machines (en + fr names, duration, power, inputs, outputs; fluids in m³)
- alternate flag: recipe shown by the game as "Alternate: …"; mam flag when M.A.M. research unlocks it, not a hard drive
- default ("std") recipe per item and the list of every recipe producing it ("opts")
- items: en/fr names, fluid, raw resource, stack size, sink points, category, FICSMAS flag, energy (solid fuels)
- drone: drone port trip cost (fixed MJ + MJ per metre)
- buildings: build gun recipes (French name, build menu group, cost), for the item sheet
- categories come from scripts/categories.json; unknown new items go to "Autres" (edit the file to place them)
- extractors of raw resources (miners, pumps, resource well extractor + pressurizer): name, power, rate per minute
- icons are NOT extracted from the game: the script only flags whether assets/images/items/<Item>.png exists
"""
import json, os, re, sys
from collections import defaultdict

docs, out = sys.argv[1], sys.argv[2]
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def load(lang):
    d = json.load(open(os.path.join(docs, lang + '.json'), encoding='utf-16'))
    return {g['NativeClass'].split('.')[-1].rstrip("'"): g['Classes'] for g in d}

EN, FR = load('en-US'), load('fr')
fr_name = {c['ClassName']: c.get('mDisplayName', '') for g in FR.values() for c in g}
PAIR = re.compile(r"""ItemClass="[^"]*?\.(\w+?_C)'?",Amount=(\d+)""")

machines = {}
for g in ('FGBuildableManufacturer', 'FGBuildableManufacturerVariablePower'):
    for c in EN[g]:
        machines[c['ClassName']] = dict(en=c['mDisplayName'], fr=fr_name.get(c['ClassName']) or c['mDisplayName'],
                                       mw=float(c.get('mPowerConsumption', 0)), var=g.endswith('VariablePower'))

items_raw, raw = {}, set()
for g, classes in EN.items():
    for c in classes:
        if 'mForm' in c and 'mDisplayName' in c:
            items_raw[c['ClassName']] = c
            if g == 'FGResourceDescriptor':
                raw.add(c['ClassName'])
fluid = lambda cls: items_raw.get(cls, {}).get('mForm') in ('RF_LIQUID', 'RF_GAS')

unlock = defaultdict(set)
for s in EN['FGSchematic']:
    for r in re.findall(r'\.(Recipe_\w+?_C)', json.dumps(s.get('mUnlocks', ''))):
        unlock[r].add(s['mType'])

conv = lambda s: [[k, int(a) / 1000 if fluid(k) else int(a)] for k, a in PAIR.findall(s)]
recipes = {}
for c in EN['FGRecipe']:
    prod_in = re.findall(r'\.(Build_\w+?_C)', c.get('mProducedIn', ''))
    m = next((p for p in prod_in if p in machines), None)
    if not m:
        continue
    t = float(c['mManufactoringDuration'])
    ins, outs = conv(c['mIngredients']), conv(c['mProduct'])
    if not outs:
        continue
    mw = (float(c['mVariablePowerConsumptionConstant']) + float(c['mVariablePowerConsumptionFactor']) / 2) if machines[m]['var'] else machines[m]['mw']
    rid, types = c['ClassName'], unlock.get(c['ClassName'], set())
    # Alternate = what the game shows as such ("Alternate: …"). Not the class name: Recipe_Alternate_Turbofuel_C is the
    # standard Turbofuel recipe, shown as "Turbofuel" and unlocked by the M.A.M. (Sulfur research).
    alt = c['mDisplayName'].startswith('Alternate:')
    recipes[rid] = dict(en=c['mDisplayName'], fr=fr_name.get(rid) or c['mDisplayName'], alt=alt,
                        m=m, t=t, mw=round(mw, 2), i=ins, o=outs)
    # alternate unlocked by M.A.M. research, not by a hard drive (Compacted Coal, Polyester Fabric)
    if alt and 'EST_MAM' in types and 'EST_Alternate' not in types:
        recipes[rid]['mam'] = True

used = set()
for r in recipes.values():
    used |= {x[0] for x in r['i']} | {x[0] for x in r['o']}

def rank(rid, item):
    r, s = recipes[rid], 0
    if r['alt']: s += 100
    if r['o'][0][0] != item: s += 50
    if 'Unpackage' in rid: s += 40
    if r['m'] == 'Build_Converter_C' and item in raw: s += 30
    if r['en'] != items_raw[item]['mDisplayName']: s += 1
    return s

# Defaults the ranking cannot settle: the three Ficsite Ingot recipes are all standard in the game.
# Aluminium needs the least S.A.M. per ingot (8 ore vs 12 caterium, 16 iron) and is what
# satisfactory-calculator.com picks, so plans match theirs.
STD_PICK = {'Desc_FicsiteIngot_C': 'Recipe_FicsiteIngot_AL_C'}

std, opts = {}, {}
for item in sorted(used):
    cands = sorted((rid for rid, r in recipes.items() if any(o[0] == item for o in r['o'])),
                   key=lambda rid: (rank(rid, item), recipes[rid]['en']))
    opts[item] = cands
    if item in raw:
        continue
    if item in STD_PICK:
        std[item] = STD_PICK[item]
        continue
    # A by-product is never a default: it would make the part depend on another part's chain (Compacted Coal from
    # Ionized Fuel needed Power Shards). Without a standard recipe whose main output is the part, the default is its
    # first alternate recipe with that main output, or nothing (Dissolved Silica: by-product of an alternate only).
    main = [rid for rid in cands if recipes[rid]['o'][0][0] == item and 'Unpackage' not in rid]
    ok = [rid for rid in main if not recipes[rid]['alt']] or main
    if ok:
        std[item] = ok[0]

# Standard recipes made by hand at the Equipment Workshop, kept only for parts with no standard machine recipe
# (Portable Miner: 2 Iron Plate + 4 Iron Rod). The sheet mentions them; they are never planned.
workshop = {}
for c in EN['FGRecipe']:
    if 'BP_WorkshopComponent' not in c.get('mProducedIn', '') or c['ClassName'] in recipes or '_Alternate_' in c['ClassName']:
        continue
    outs = conv(c['mProduct'])
    if len(outs) == 1 and outs[0][0] in std and recipes[std[outs[0][0]]]['alt']:
        workshop[outs[0][0]] = conv(c['mIngredients'])

# Extractors of raw resources (Mon usine counts them). Rate = per minute at 100 % on a normal node (fluids in m³).
# Miners take every solid resource; pumps and well extractors list their resources (mAllowedResources).
# The well extractor is kept only for what no other extractor gives (nitrogen); it needs a pressurizer.
def allowed(c):
    return re.findall(r"\.(\w+?_C)'", c.get('mAllowedResources', '') or '')
ext_cls = {c['ClassName']: c for g in ('FGBuildableResourceExtractor', 'FGBuildableWaterPump', 'FGBuildableFrackingExtractor', 'FGBuildableFrackingActivator')
           for c in EN.get(g, [])}
extractors = {}
for k in ('Build_MinerMk1_C', 'Build_MinerMk2_C', 'Build_MinerMk3_C', 'Build_OilPump_C', 'Build_WaterPump_C', 'Build_FrackingExtractor_C'):
    c = ext_cls[k]
    solid = '(RF_SOLID)' in c.get('mAllowedResourceForms', '')
    rate = float(c['mItemsPerCycle']) / float(c['mExtractCycleTime']) * 60 / (1 if solid else 1000)
    e = dict(fr=fr_name.get(k) or c['mDisplayName'], mw=float(c['mPowerConsumption']), rate=round(rate, 4),
             pur=k != 'Build_WaterPump_C',          # the water pump sits on water, not on a node
             res='solid' if solid else allowed(c))
    extractors[k] = e
others = {r for k, e in extractors.items() if k != 'Build_FrackingExtractor_C' and e['res'] != 'solid' for r in e['res']}
fx = extractors['Build_FrackingExtractor_C']
fx['res'] = [r for r in fx['res'] if r not in others]
press = ext_cls['Build_FrackingSmasher_C']
fx['press'] = dict(fr=fr_name.get(press['ClassName']) or press['mDisplayName'], mw=float(press['mPowerConsumption']))

# Drone port: fuel cost of one round trip = fixed part + part per metre between the two ports.
port = next(c for c in EN['FGBuildableDroneStation'] if c['ClassName'] == 'Build_DroneStation_C')
drone = dict(trip=float(port['mTripPowerCost']), perM=float(port['mTripPowerPerMeterCost']))

# Buildings made with the build gun and their cost, for the "used in buildings" list of the item sheet.
# Group = build menu sub-category, gathered under a French heading (the menu headings are not in the Docs files).
# Kept only when a schematic unlocks them (112 leftovers are unlocked by nothing: old conveyor walls, a pipeline junction…).
# Architecture variants with the same French name and cost are merged (Fondation (1 m) exists in several looks).
BGROUP = {'Production': 'Workstations Smelters Manufacturers Miners OilProduction',
          'Énergie': 'Generators PowerPoles',
          'Logistique': 'ConveyorBelts ConveyLift ConveyorAttachments ConverPole ConveyorConnections Monitoring Pipes PipeSupport',
          'Organisation': 'Storage Lights Signs Towers Utility BlueprintDesigners',
          'Transport': 'Vehicles Trains HyperTubes JumpPads Elevators Portal',
          'Spécial': 'Progression AWESOME',
          'FICSMAS (événement)': 'Event'}
BGROUP = {s: g for g, ss in BGROUP.items() for s in ss.split()}
bdesc = {c['ClassName']: c for c in EN['FGBuildingDescriptor']}
vehicles = {c['ClassName'] for c in EN['FGVehicleDescriptor']}
buildings, seen, no_icon = {}, set(), []
for c in sorted(EN['FGRecipe'], key=lambda c: c['ClassName']):
    if 'BP_BuildGun' not in c.get('mProducedIn', '') or not unlock.get(c['ClassName']):
        continue
    ins, outs = conv(c['mIngredients']), conv(c['mProduct'])
    if not ins or not outs:
        continue
    o = outs[0][0]
    sub = re.search(r'SC_(\w+?)_C', bdesc.get(o, {}).get('mSubCategories', ''))
    g = 'Transport' if o in vehicles else BGROUP.get(sub.group(1), 'Architecture') if sub else 'Autres'
    fr = (fr_name.get(c['ClassName']) or c['mDisplayName']).replace(' ', ' ')
    if g == 'Architecture':
        sig = (fr, json.dumps(ins))
        if sig in seen:
            continue
        seen.add(sig)
    # Somersloop and Mercer Sphere are in no production recipe, so they have no sheet: left out of the cost
    ins = [x for x in ins if x[0] in used]
    if not ins:
        continue
    b = dict(fr=fr, g=g, i=ins)
    if os.path.exists(os.path.join(root, 'assets', 'images', 'buildings', o + '.png')):
        b['ico'] = o
    else:
        no_icon.append(o)
    buildings[c['ClassName']] = b
bcats = ['Production', 'Énergie', 'Logistique', 'Organisation', 'Transport', 'Spécial', 'Architecture', 'Autres', 'FICSMAS (événement)']

catf = json.load(open(os.path.join(root, 'scripts', 'categories.json'), encoding='utf-8'))
EVENT = re.compile(r'Xmas|CandyCane|Fireworks|Gift|Snow')
items, new_items = {}, []
for c in sorted(used):
    it = items_raw[c]
    cat = catf['items'].get(c)
    if cat is None:
        cat = 'FICSMAS (événement)' if EVENT.search(c) else 'Autres'
        new_items.append(c)
    rec = dict(en=it['mDisplayName'], fr=fr_name.get(c) or it['mDisplayName'], fl=fluid(c), raw=c in raw,
               ico=os.path.exists(os.path.join(root, 'assets', 'images', 'items', c + '.png')),
               sink=int(it.get('mResourceSinkPoints', '0') or 0), cat=cat, st=int(it.get('mCachedStackSize', '0') or 0))
    if cat.startswith('FICSMAS'):
        rec['ev'] = True
    if c in workshop:
        rec['ws'] = workshop[c]
    mj = float(it.get('mEnergyValue', '0') or 0)
    if mj and not rec['fl']:
        rec['mj'] = mj
    items[c] = rec

data = dict(
    meta=dict(title='Satisfactory – données de production',
              source='Fichiers du jeu CommunityResources/Docs (en-US.json, fr.json)',
              icons='Icônes 64 px issues du projet SatisfactoryTools et, pour 26 bâtiments, du wiki satisfactory.wiki.gg (ressources du jeu, © Coffee Stain Studios)',
              format={'items': 'classe -> {en, fr, fl (fluide), raw (ressource brute), ico, sink, cat, st (taille de pile ; fluides en litres), ev (FICSMAS), mj (énergie en MJ, objets solides combustibles), ws (recette standard de l\'atelier, sans recette standard en machine)}',
                      'recipes': 'classe -> {en, fr, alt, mam (alternative du M.A.M.), m (machine), t (s par cycle), mw (MW moyens à 100 %), i/o: [[objet, quantité par cycle]] ; fluides en m³}',
                      'std': 'objet -> recette par défaut', 'opts': 'objet -> toutes les recettes qui le produisent',
                      'machines': 'classe -> nom français', 'cats': 'ordre des catégories du catalogue',
                      'extractors': 'classe -> {fr, mw, rate (/min à 100 % sur gisement normal), pur (pureté applicable), res ("solid" ou [ressources]), press (pressuriseur)}',
                      'drone': 'port de drones : {trip (MJ fixes par aller-retour), perM (MJ par mètre entre les ports)}',
                      'buildings': 'recette de construction -> {fr, g (groupe du menu), i: [[objet, quantité]], ico (descripteur du bâtiment, si assets/images/buildings/<ico>.png existe)}',
                      'bcats': 'ordre des groupes de bâtiments'}),
    version='1.2 – fichiers du jeu (CommunityResources/Docs)',
    items=items, recipes=recipes, std=std, opts=opts,
    machines={k: v['fr'] for k, v in machines.items()}, cats=catf['order'], extractors=extractors, drone=drone,
    buildings=buildings, bcats=bcats)
json.dump(data, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(f"items {len(items)} · recipes {len(recipes)} (alt {sum(r['alt'] for r in recipes.values())}) · default recipes {len(std)}")
if new_items:
    print('New items placed by default, add them to scripts/categories.json:', ', '.join(new_items))
if no_icon:
    print('Buildings without icon (assets/images/buildings/<Desc>.png missing):', ', '.join(no_icon))
missing = [c for c, i in items.items() if not i['ico']]
if missing:
    print('Items without icon (assets/images/items/<Item>.png missing):', ', '.join(missing))
