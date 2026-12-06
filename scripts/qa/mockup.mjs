#!/usr/bin/env node
/**
 * Mockup Generator contract.
 *
 * A mockup is only worth selling when the product behaves like a solid object: the
 * artwork has to sit *on* a face, inside the sheet, at the same composition whatever
 * resolution it is exported at, and shaded so the near side of a box reads differently
 * from the side turned away. Every one of those is a property of `planScene`, which is
 * why the whole catalogue is swept here in Node rather than eyeballed in the preview:
 * ten scenes x their materials x their rooms x their aspects x seeds is thousands of
 * photographs, and a scene that hides its art behind a shell panel is a scene a seller
 * would only discover after paying for an export.
 */
import { build } from 'esbuild';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(root, 'vector-audit');
const bundle = path.join(outDir, '.mockup.mjs');

const failures = [];
const pass = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `: ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

await mkdir(outDir, { recursive: true });
await build({
  entryPoints: [path.join(root, 'scripts/qa/mockup-entry.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  outfile: bundle,
  logLevel: 'error',
});

const {
  MOCKUP_ASPECTS, MOCKUP_EXPORTS, MOCKUP_MATERIALS, MOCKUP_ROOMS, MOCKUP_SCENES, MOCKUP_SIZES,
  aspectsFor, aspectForRatio, cameraFor, faceReach, materialsFor, planScene, renderMockup, rgbHex, roomsFor, sceneById, sheetFor, mulberry32,
} = await import(pathToFileURL(bundle).href);

const boxOf = (points) => points.reduce((box, [x, y]) => ({
  x0: Math.min(box.x0, x), y0: Math.min(box.y0, y), x1: Math.max(box.x1, x), y1: Math.max(box.y1, y),
}), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
const area = (points) => Math.abs(points.reduce((sum, [x, y], index) => {
  const [nx, ny] = points[(index + 1) % points.length];
  return sum + x * ny - nx * y;
}, 0) / 2);
const convex = (points) => {
  let sign = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [ax, ay] = points[index];
    const [bx, by] = points[(index + 1) % points.length];
    const [cx, cy] = points[(index + 2) % points.length];
    const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(cross) < 1e-9) continue;
    const each = Math.sign(cross);
    if (!sign) sign = each;
    else if (each !== sign) return false;
  }
  return true;
};
// The design's shape measured along the face's own edges: a bounding box inflates as
// soon as a plane tilts, and would report foreshortening as distortion.
const edgeRatio = (points) => {
  const edge = (index) => {
    const [ax, ay] = points[index];
    const [bx, by] = points[(index + 1) % points.length];
    return Math.hypot(bx - ax, by - ay);
  };
  const width = (edge(0) + edge(2)) / 2;
  const height = (edge(3) + edge(1)) / 2;
  return height > 0 ? width / height : 0;
};
const bright = (rgb) => rgb[0] + rgb[1] + rgb[2];

/* --------------------------------------------------------------- catalogue */
{
  pass('every scene is offered once', new Set(MOCKUP_SCENES.map((scene) => scene.id)).size === MOCKUP_SCENES.length);
  pass('the catalogue covers walls, screens and objects', ['wall', 'screen', 'ceramic', 'fabric', 'paper']
    .every((surface) => MOCKUP_SCENES.some((scene) => scene.surface === surface)));

  let combos = 0;
  for (const scene of MOCKUP_SCENES) {
    const materials = materialsFor(scene);
    const rooms = roomsFor(scene);
    const aspects = aspectsFor(scene);
    // A scene that lists an option the filter then drops silently shrinks the page.
    pass(`${scene.id} offers every material it lists`, materials.length === scene.materials.length,
      `${materials.length} of ${scene.materials.length}: ${scene.materials.filter((id) => !materials.some((m) => m.id === id)).join(', ')}`);
    pass(`${scene.id} offers every room it lists`, rooms.length === scene.rooms.length,
      `${rooms.length} of ${scene.rooms.length}`);
    pass(`${scene.id} offers every aspect it lists`, aspects.length === scene.aspects.length);
    pass(`${scene.id} has enough to compose a variation ladder`, materials.length >= 3 && rooms.length >= 3 && aspects.length >= 2,
      `${materials.length}m/${rooms.length}r/${aspects.length}a`);
    pass(`${scene.id} names a sheet the aspect table knows`, MOCKUP_ASPECTS.some((entry) => entry.id === scene.sheet));
    pass(`${scene.id} locks an aspect the page can offer`, scene.lockedAspect === null || scene.aspects.includes(scene.lockedAspect), String(scene.lockedAspect));
    pass(`${scene.id} keeps its camera inside a sane lean`, scene.sway.every((value) => Math.abs(value) < 1) && scene.tilt.every((value) => Math.abs(value) < 1));
    combos += materials.length * rooms.length * aspects.length * MOCKUP_SIZES.length;
  }

  for (const room of MOCKUP_ROOMS) {
    pass(`${room.id} shades darker than it lights`, bright(room.shade) < bright(room.wall), `${rgbHex(room.wall)} vs ${rgbHex(room.shade)}`);
    pass(`${room.id} lights from a stated direction`, Number.isFinite(room.light) && room.grain >= 0 && room.grain <= 1);
  }
  for (const material of MOCKUP_MATERIALS) {
    pass(`${material.id} is a colour`, material.rgb.every((channel) => channel >= 0 && channel <= 255));
    pass(`${material.id} has a finish`, material.rough > 0 && material.rough <= 1);
    pass(`${material.id} suits something`, material.surfaces.length > 0);
  }
  pass('the size ladder climbs', MOCKUP_SIZES.every((size, index) => index === 0 || size.edge > MOCKUP_SIZES[index - 1].edge));
  pass('the largest rung stays inside a canvas', MOCKUP_SIZES.at(-1).edge ** 2 <= 30_000_000, `${MOCKUP_SIZES.at(-1).edge}px`);
  pass('exports are formats the page can write', MOCKUP_EXPORTS.length === 2 && MOCKUP_EXPORTS.includes('png'));
  pass('the catalogue is wide enough to sell from', combos >= 1500, `${combos} scene/finish/room/aspect/size combinations`);
}

/* ---------------------------------------------------- every combination fits */
const SWEEP = [];
for (const scene of MOCKUP_SCENES) {
  for (const material of materialsFor(scene)) {
    for (const room of roomsFor(scene)) {
      for (const aspect of aspectsFor(scene)) SWEEP.push({ scene, material, room, aspect });
    }
  }
}
console.log(`  · sweeping ${SWEEP.length} option combinations`);

{
  const broken = [];
  const hidden = [];
  const outside = [];
  const degenerate = [];
  const colours = [];
  const shares = [];
  for (const combo of SWEEP) {
    for (const seed of [3, 91]) {
      const camera = cameraFor(combo.scene, mulberry32(seed));
      const sheet = sheetFor(combo.scene, 'web');
      let plan;
      try {
        plan = planScene({ scene: combo.scene.id, aspect: combo.aspect.id, room: combo.room.id, material: combo.material.id, camera, ...sheet });
      } catch (error) {
        broken.push(`${combo.scene.id}/${combo.material.id}/${combo.room.id}/${combo.aspect.id}: ${error.message}`);
        continue;
      }
      const tag = `${combo.scene.id}/${combo.material.id}/${combo.aspect.id}@${seed}`;
      const finite = plan.items.every((item) => item.points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)));
      if (!finite) { degenerate.push(`${tag} has unprojectable points`); continue; }
      const holders = plan.items.filter((item) => item.kind === 'plane' && item.holdsArt);
      if (holders.length !== 1) hidden.push(`${tag} has ${holders.length} artwork faces`);
      const artBox = boxOf(plan.art.points);
      const artArea = area(plan.art.points);
      if (artArea <= 0 || !convex(plan.art.points)) degenerate.push(`${tag} artwork face is not a convex quad`);
      if (artBox.x0 < -1 || artBox.y0 < -1 || artBox.x1 > plan.sheet.width + 1 || artBox.y1 > plan.sheet.height + 1) {
        outside.push(`${tag} art leaves the sheet at ${JSON.stringify(Object.values(artBox).map((n) => Math.round(n)))}`);
      }
      const share = artArea / (plan.sheet.width * plan.sheet.height);
      shares.push(share);
      if (share < 0.04 || share > 0.95) hidden.push(`${tag} artwork covers ${(share * 100).toFixed(1)}% of the sheet`);
      const wanted = combo.aspect.ratio;
      const drawn = edgeRatio(plan.art.points);
      if (Math.abs(drawn / wanted - 1) > 0.3) degenerate.push(`${tag} draws ${combo.aspect.id} at ${drawn.toFixed(2)} instead of ${wanted.toFixed(2)}`);
      for (const item of plan.items) {
        if (item.kind !== 'plane') continue;
        if (!item.fill.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 255)) colours.push(`${tag} ${item.role} fill ${item.fill}`);
        if (item.hole && area(item.hole) >= artArea * 4) colours.push(`${tag} ${item.role} hole dwarfs its face`);
      }
      // The artwork must survive the painter order: after the shell that would bury
      // it, before anything explicitly drawn over it.
      const artIndex = plan.items.indexOf(plan.art);
      const buried = plan.items.findIndex((item, index) => index > artIndex && item.kind === 'plane' && item.layer < 3);
      if (buried >= 0) hidden.push(`${tag} art is covered by ${plan.items[buried].role}`);
    }
  }
  pass('no combination throws', broken.length === 0, broken.slice(0, 3).join(' · '));
  pass('every combination gives the design exactly one face', hidden.length === 0, hidden.slice(0, 3).join(' · '));
  pass('every artwork face stays on the sheet', outside.length === 0, outside.slice(0, 3).join(' · '));
  pass('every artwork face is a usable quadrilateral', degenerate.length === 0, degenerate.slice(0, 3).join(' · '));
  pass('every face colour is paintable', colours.length === 0, colours.slice(0, 3).join(' · '));
  const sorted = shares.slice().sort((a, b) => a - b);
  console.log(`  · artwork covers ${Math.round(sorted[0] * 100)}% to ${Math.round(sorted.at(-1) * 100)}% of the sheet (median ${Math.round(sorted[Math.floor(sorted.length / 2)] * 100)}%)`);
}

/* ------------------------------------------- one photograph, many resolutions */
{
  const drift = [];
  for (const scene of MOCKUP_SCENES) {
    const material = materialsFor(scene)[0];
    const room = roomsFor(scene)[0];
    const aspect = aspectsFor(scene)[0];
    const camera = cameraFor(scene, mulberry32(17));
    const small = sheetFor(scene, 'web');
    const large = sheetFor(scene, 'max');
    const a = planScene({ scene: scene.id, aspect: aspect.id, room: room.id, material: material.id, camera, ...small });
    const b = planScene({ scene: scene.id, aspect: aspect.id, room: room.id, material: material.id, camera, ...large });
    const scale = large.width / small.width;
    let worst = 0;
    for (let index = 0; index < a.items.length; index += 1) {
      const left = a.items[index].points;
      const right = b.items[index].points;
      if (!left || !right || left.length !== right.length) { worst = Infinity; break; }
      for (let point = 0; point < left.length; point += 1) {
        worst = Math.max(worst, Math.abs(left[point][0] * scale - right[point][0]), Math.abs(left[point][1] * scale - right[point][1]));
      }
    }
    if (a.items.length !== b.items.length) drift.push(`${scene.id} draws ${a.items.length} parts at web and ${b.items.length} at maximum`);
    else if (worst > 2) drift.push(`${scene.id} moves ${worst.toFixed(1)}px between web and maximum`);
    pass(`${scene.id} composes the same picture at every size`, !drift.some((line) => line.startsWith(`${scene.id} `)), drift.find((line) => line.startsWith(`${scene.id} `)) || '');
  }
}

/* ------------------------------------------------------- determinism, variety */
{
  const scene = MOCKUP_SCENES[0];
  const sheet = sheetFor(scene, 'social');
  const still = (seed) => planScene({
    scene: scene.id, aspect: '1:1', room: 'studio', material: 'walnut',
    camera: cameraFor(scene, mulberry32(seed)), ...sheet,
  });
  pass('the same seed photographs the same way', JSON.stringify(still(5)) === JSON.stringify(still(5)));
  const views = new Set();
  let yawSpread = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const plan = still(seed * 13);
    views.add(JSON.stringify(plan.items.map((item) => item.points.flat())));
    yawSpread = Math.max(yawSpread, Math.abs(plan.camera.yaw));
  }
  pass('forty seeds give forty different photographs', views.size === 40, `${views.size} unique`);
  pass('the seeded camera actually turns the product', yawSpread > 0.12, `${yawSpread.toFixed(3)} rad worst yaw`);
  const pitches = new Set(Array.from({ length: 40 }, (unused, index) => still((index + 1) * 13).camera.pitch.toFixed(6)));
  pass('and tilts it', pitches.size > 30, `${pitches.size} distinct pitches`);
}

/* ------------------------------------------------ the lighting gives volume */
{
  // A box lit from one side must read as two tones. If the shading is ever dropped
  // back onto screen position, or the normals stop being turned by the camera, this
  // goes flat and every product starts looking like a paste-up.
  const turned = cameraFor(sceneById('frame'), mulberry32(4));
  turned.yaw = 0.42;
  const plan = planScene({ scene: 'frame', aspect: '1:1', room: 'plaster', material: 'walnut', camera: turned, ...sheetFor(sceneById('frame'), 'web') });
  const front = plan.items.find((item) => item.role === 'front');
  const side = plan.items.find((item) => item.role === 'left' || item.role === 'right');
  const gap = front && side ? Math.abs(bright(front.fill) - bright(side.fill)) : 0;
  pass('a turned box separates its front from its side', gap >= 12, `${gap.toFixed(0)} of 765 brightness`);
  const sheet = sheetFor(sceneById('frame'), 'web');
  const frameAt = (yaw) => planScene({
    scene: 'frame', aspect: '1:1', room: 'plaster', material: 'walnut',
    camera: { ...turned, yaw }, ...sheet,
  });
  pass('square to the camera, the side faces are edge-on and dropped',
    !frameAt(0).items.some((item) => item.role === 'left' || item.role === 'right'));
  pass('turned, one side face shows and the other hides',
    Boolean(frameAt(0.42).items.find((item) => item.role === 'left')) && !frameAt(0.42).items.some((item) => item.role === 'right'));
  const colours = (plan) => plan.items.filter((item) => item.kind === 'plane').map((item) => item.fill.join()).join('|');
  const moved = planScene({
    scene: 'frame', aspect: '1:1', room: 'plaster', material: 'walnut',
    camera: { ...turned, centre: [0.27, 0.73] }, ...sheet,
  });
  const still = planScene({ scene: 'frame', aspect: '1:1', room: 'plaster', material: 'walnut', camera: turned, ...sheet });
  const large = planScene({ scene: 'frame', aspect: '1:1', room: 'plaster', material: 'walnut', camera: turned, ...sheetFor(sceneById('frame'), 'max') });
  pass('shading belongs to the object, not to where it lands on the sheet', colours(moved) === colours(still),
    `${colours(moved).slice(0, 40)} vs ${colours(still).slice(0, 40)}`);
  pass('the same photograph at any export size keeps its tones', colours(large) === colours(still), 'tones moved with the sheet');
  const dark = planScene({ scene: 'frame', aspect: '1:1', room: 'charcoal', material: 'walnut', camera: turned, ...sheetFor(sceneById('frame'), 'web') });
  const light = planScene({ scene: 'frame', aspect: '1:1', room: 'studio', material: 'walnut', camera: turned, ...sheetFor(sceneById('frame'), 'web') });
  pass('the room changes the product, not just the wall', bright(dark.items.find((item) => item.holdsArt).fill) !== bright(light.items.find((item) => item.holdsArt).fill)
    || bright(dark.items.find((item) => item.role === 'moulding').fill) !== bright(light.items.find((item) => item.role === 'moulding').fill),
    `${rgbHex(light.items.find((item) => item.role === 'moulding').fill)} vs ${rgbHex(dark.items.find((item) => item.role === 'moulding').fill)}`);
  const wrap = planScene({ scene: 'mug', aspect: '1:1', room: 'studio', material: 'cream', camera: cameraFor(sceneById('mug'), mulberry32(9)), ...sheetFor(sceneById('mug'), 'web') });
  const mugArt = wrap.items.find((item) => item.holdsArt);
  pass('a mug wraps its artwork around the cylinder', mugArt.curve > 0.5 && mugArt.strength > 0.5, `curve ${mugArt.curve}, strength ${mugArt.strength}`);
  pass('a flat print does not wrap', planScene({ scene: 'poster', aspect: 'A4', room: 'studio', material: 'white', camera: cameraFor(sceneById('poster'), mulberry32(9)), ...sheetFor(sceneById('poster'), 'web') }).art.curve === 0);
}

/* ------------------------------------------------------ what the seller gets */
{
  const plan = planScene({ scene: 'canvas', aspect: '4:5', room: 'studio', material: 'board', camera: cameraFor(sceneById('canvas'), mulberry32(21)), ...sheetFor(sceneById('canvas'), 'print') });
  const reach = faceReach(plan, 300);
  pass('a print-rung canvas face prints at a usable size', reach.width >= 4, `${reach.width}in at 300ppi`);
  pass('the reach is reported as a share of the picture', reach.share > 4 && reach.share < 95, `${reach.share}%`);
  const bigger = planScene({ scene: 'canvas', aspect: '4:5', room: 'studio', material: 'board', camera: plan.camera, ...sheetFor(sceneById('canvas'), 'max') });
  const biggerReach = faceReach(bigger, 300);
  pass('a bigger export prints a bigger object', biggerReach.width > reach.width * 1.5, `${reach.width}in -> ${biggerReach.width}in`);
  const sharePlan = faceReach(bigger, 300);
  pass('composition keeps its share across the ladder', Math.abs(sharePlan.share - reach.share) <= 2, `${reach.share}% vs ${sharePlan.share}%`);
  pass('every scene exposes its artwork face for warping', MOCKUP_SCENES.every((scene) => {
    const entry = planScene({
      scene: scene.id, aspect: aspectsFor(scene)[0].id, room: roomsFor(scene)[0].id, material: materialsFor(scene)[0].id,
      camera: cameraFor(scene, mulberry32(2)), ...sheetFor(scene, 'web'),
    });
    return entry.art.points.length === 4 && entry.art.points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  }));
}

/* --------------------------------------------------- the shape of the artwork */
{
  const wrong = [];
  for (const scene of MOCKUP_SCENES) {
    for (const entry of aspectsFor(scene)) {
      const picked = aspectForRatio(scene, entry.ratio);
      if (picked.id !== entry.id) wrong.push(`${scene.id} ${entry.id} -> ${picked.id}`);
    }
  }
  // A design that already matches a listed shape has to get that shape back, on every
  // product: this is what stops the page putting a square print on a portrait frame.
  pass('a design at a listed shape gets that shape on every product', wrong.length === 0, wrong.slice(0, 4).join(' · '));

  const frame = sceneById('frame');
  pass('a portrait and a landscape are equally near square',
    aspectForRatio(frame, 4 / 3).id === '4:3' && aspectForRatio(frame, 3 / 4).id === '3:4',
    `${aspectForRatio(frame, 4 / 3).id} / ${aspectForRatio(frame, 3 / 4).id}`);
  // 9:16 is not on offer for a frame, so the nearest rung there is 2:3, not 4:3.
  pass('a shape off the ladder takes the nearest rung, not the first',
    aspectForRatio(frame, 9 / 16).id === '2:3' && aspectForRatio(sceneById('mug'), 16 / 9).id === '4:3',
    `${aspectForRatio(frame, 9 / 16).id} / ${aspectForRatio(sceneById('mug'), 16 / 9).id}`);

  const stretched = [];
  for (const scene of MOCKUP_SCENES) {
    const aspect = aspectForRatio(scene, 1);
    const plan = planScene({
      scene: scene.id, aspect: aspect.id, room: roomsFor(scene)[0].id, material: materialsFor(scene)[0].id,
      camera: cameraFor(scene, mulberry32(11)), ...sheetFor(scene, 'web'),
    });
    const edge = (index) => {
      const [ax, ay] = plan.art.points[index];
      const [bx, by] = plan.art.points[(index + 1) % 4];
      return Math.hypot(bx - ax, by - ay);
    };
    const got = (edge(0) + edge(2)) / 2 / ((edge(3) + edge(1)) / 2);
    // A face turned away from the window shortens its far edge, so the projected shape
    // is allowed to differ from the design by less than one rung step (a 3:4 mistake is
    // 0.29 in log space, and the fold of a card costs 0.17).
    if (Math.abs(Math.log(got / aspect.ratio)) > 0.22) stretched.push(`${scene.id} ${aspect.id}: ${got.toFixed(3)} vs ${aspect.ratio.toFixed(3)}`);
  }
  pass('the face the design lands on is the design’s own shape', stretched.length === 0, stretched.slice(0, 4).join(' · '));
}

/* --------------------------------------------------------- the painter */
{
  const events = [];
  const gradient = { addColorStop: () => {} };
  // The painter only proves anything if the canvas keeps pixels: the fills are skipped
  // (they are gradients), but the artwork goes through getImageData and back, so a real
  // buffer is what turns `placed` from a number the engine reported into one we can see.
  const store = { data: null, width: 0, height: 0 };
  const hold = (width, height) => {
    if (store.width !== width || store.height !== height || !store.data) {
      store.width = width;
      store.height = height;
      store.data = new Uint8ClampedArray(width * height * 4);
    }
    return store.data;
  };
  const surface = {
    globalAlpha: 1, globalCompositeOperation: 'source-over', filter: 'none',
    fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
    beginPath() { events.push({ op: 'begin' }); },
    moveTo(x, y) { events.push({ op: 'move', x, y }); },
    lineTo(x, y) { events.push({ op: 'line', x, y }); },
    quadraticCurveTo() { events.push({ op: 'curve' }); },
    closePath() { events.push({ op: 'close' }); },
    fill(rule) { events.push({ op: 'fill', rule, alpha: surface.globalAlpha }); },
    stroke() { events.push({ op: 'stroke' }); },
    clip() { events.push({ op: 'clip' }); },
    save() {}, restore() {},
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    fillRect() {}, drawImage() {},
    clearRect() { hold(canvas.width, canvas.height).fill(0); },
    putImageData: (image) => { if (image.data.length === store.data.length) store.data.set(image.data); },
    getImageData: (_x, _y, width, height) => ({ data: hold(width, height), width, height }),
    createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
  };
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => surface }) };
  globalThis.ImageData = class {
    constructor(width, height) {
      this.data = new Uint8ClampedArray(width * height * 4);
      this.width = width;
      this.height = height;
    }
  };
  const canvas = { width: 0, height: 0, getContext: () => surface };
  // A design whose red channel is its own x and whose green channel is its own y: the
  // pixels that come back out of the painter say where they were placed.
  const DW = 96;
  const DH = 96;
  const ramp = new Uint8ClampedArray(DW * DH * 4);
  for (let y = 0; y < DH; y += 1) {
    for (let x = 0; x < DW; x += 1) {
      const at = (y * DW + x) * 4;
      ramp[at] = Math.round((x / (DW - 1)) * 255);
      ramp[at + 1] = Math.round((y / (DH - 1)) * 255);
      ramp[at + 2] = 140;
      ramp[at + 3] = 255;
    }
  }
  const design = { buffer: { data: ramp, width: DW, height: DH } };
  const inside = (points, [x, y]) => {
    let hit = false;
    for (let index = 0; index < points.length; index += 1) {
      const [ax, ay] = points[index];
      const [bx, by] = points[(index + 1) % points.length];
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
    }
    return hit;
  };

  const solid = [];
  const blind = [];
  const buried = [];
  const spilling = [];
  const undersized = [];
  const strays = [];
  const patchy = [];
  const twisted = [];
  const areaOf = (points) => {
    let sum = 0;
    for (let index = 0; index < points.length; index += 1) {
      const [ax, ay] = points[index];
      const [bx, by] = points[(index + 1) % points.length];
      sum += ax * by - bx * ay;
    }
    return Math.abs(sum) / 2;
  };
  let rings = 0;
  const hullOf = (points) => {
    const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const walk = (list) => {
      const out = [];
      for (const point of list) {
        while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], point) <= 0) out.pop();
        out.push(point);
      }
      return out;
    };
    const lower = walk(sorted);
    const upper = walk(sorted.slice().reverse());
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  };
  // A canvas print is the whole front of its box, so its corners sit exactly on the
  // silhouette; the guard is about spilling past it, not about landing on it.
  const inflate = (points, by) => {
    const cx = points.reduce((sum, point) => sum + point[0], 0) / points.length;
    const cy = points.reduce((sum, point) => sum + point[1], 0) / points.length;
    return points.map(([x, y]) => {
      const len = Math.hypot(x - cx, y - cy) || 1;
      return [x + ((x - cx) / len) * by, y + ((y - cy) / len) * by];
    });
  };
  for (const scene of MOCKUP_SCENES) {
    for (let view = 1; view <= 12; view += 1) {
      const plan = planScene({
        scene: scene.id, aspect: aspectsFor(scene)[view % aspectsFor(scene).length].id,
        room: roomsFor(scene)[0].id, material: materialsFor(scene)[0].id,
        camera: cameraFor(scene, mulberry32(view * 7919)), ...sheetFor(scene, 'web'),
      });
      const at = plan.items.indexOf(plan.art);
      if (at < 0) { blind.push(`${scene.id} seed ${view}`); continue; }
      const centre = plan.art.points.reduce((sum, [x, y]) => [sum[0] + x / 4, sum[1] + y / 4], [0, 0]);
      for (const item of plan.items.slice(at + 1)) {
        if (item.kind !== 'plane' || item.alpha < 1) continue;
        if (!inside(item.points, centre)) continue;
        if (item.hole && inside(item.hole, centre)) continue;
        buried.push(`${scene.id} @ seed ${view * 7919}: ${item.role}`);
      }
      const shell = plan.items.filter((item) => item.kind === 'plane' && item !== plan.art && item.role !== 'floor');
      const silhouette = hullOf(shell.flatMap((item) => item.points));
      const bounds = boxOf(silhouette);
      const padded = inflate(silhouette, Math.max(bounds.x1 - bounds.x0, bounds.y1 - bounds.y0) * 0.012);
      const outside = plan.art.points.filter((corner) => !inside(padded, corner)).length;
      if (outside) spilling.push(`${scene.id} @ seed ${view * 7919}: ${outside} corners off the product`);
    }
    const plan = planScene({
      scene: scene.id, aspect: aspectsFor(scene)[0].id, room: roomsFor(scene)[0].id, material: materialsFor(scene)[0].id,
      camera: cameraFor(scene, mulberry32(3)), ...sheetFor(scene, 'web'),
    });
    events.length = 0;
    const { placed } = renderMockup(canvas, plan, design, { seed: 3, backdrop: true });
    if (!placed) blind.push(`${scene.id} placed nothing`);

    const quad = plan.art.points;
    const face = areaOf(quad);
    const box = boxOf(quad);
    const mid = quad.reduce((sum, [x, y]) => [sum[0] + x / 4, sum[1] + y / 4], [0, 0]);
    const margin = inflate(quad, 2);
    let touched = 0;
    let off = 0;
    for (let y = Math.max(0, Math.floor(box.y0) - 2); y <= Math.min(store.height - 1, Math.ceil(box.y1) + 2); y += 1) {
      for (let x = Math.max(0, Math.floor(box.x0) - 2); x <= Math.min(store.width - 1, Math.ceil(box.x1) + 2); x += 1) {
        if (!store.data[(y * store.width + x) * 4 + 3]) continue;
        touched += 1;
        if (!inside(margin, [x, y])) off += 1;
      }
    }
    if (Math.abs(touched - placed) > placed * 0.05) undersized.push(`${scene.id}: ${placed} reported, ${touched} on the sheet`);
    if (placed < face * 0.7 || placed > face * 1.3) undersized.push(`${scene.id}: ${((placed / face) * 100).toFixed(0)}% of the projected face`);
    if (off) strays.push(`${scene.id}: ${off} design pixels outside its face`);
    // A third of the way from each corner toward the middle is still inside a convex
    // projected face, so all four corners have to carry the artwork at full opacity.
    const corners = quad.map(([x, y]) => {
      const px = Math.round(x + (mid[0] - x) * 0.3);
      const py = Math.round(y + (mid[1] - y) * 0.3);
      if (px < 0 || py < 0 || px >= store.width || py >= store.height) return null;
      const pix = (py * store.width + px) * 4;
      return { red: store.data[pix], green: store.data[pix + 1], alpha: store.data[pix + 3] };
    });
    if (corners.some((corner) => !corner || corner.alpha < 200)) {
      patchy.push(`${scene.id}: ${corners.map((corner) => (corner ? Math.round(corner.alpha) : 'x')).join('/')}`);
    } else {
      const [c0, c1, c2, c3] = corners;
      const upright = c0.red < c1.red && c3.red < c2.red && c0.green < c3.green && c1.green < c2.green;
      if (!upright) twisted.push(`${scene.id}: ${corners.map((c) => `${c.red},${c.green}`).join(' ')}`);
    }
    let since = -1;
    events.forEach((event, index) => {
      if (event.op === 'begin') since = index;
      if (event.op === 'fill' && event.rule === 'evenodd') {
        rings += 1;
        const moves = events.slice(since + 1, index).filter((each) => each.op === 'move').length;
        if (moves < 2) solid.push(`${scene.id} filled a cut-out as one shape`);
      }
    });
  }
  pass('a cut-out panel is cut, not filled', solid.length === 0, solid.slice(0, 3).join(' · '));
  pass('the painter reaches the artwork in every scene', blind.length === 0, blind.slice(0, 3).join(' · '));
  pass('nothing opaque lands on the design at any angle', buried.length === 0, buried.slice(0, 3).join(' · '));
  pass('the design stays inside the product at any angle', spilling.length === 0, spilling.slice(0, 4).join(' · '));
  pass('the artwork covers the face it was planned for', undersized.length === 0, undersized.slice(0, 4).join(' · '));
  pass('the artwork stays inside its own face', strays.length === 0, strays.slice(0, 4).join(' · '));
  pass('the design reaches every corner of its face', patchy.length === 0, patchy.slice(0, 4).join(' · '));
  pass('the design is not turned inside out', twisted.length === 0, twisted.slice(0, 3).join(' · '));
  /* A locked screen keeps the device's own shape, so a design that does not fill it is
     letterboxed. Whatever paints that band is what a buyer sees on the product. The
     probe sits between the midpoints of matching edges: a projected rectangle is a
     trapezoid, so a corner-to-corner midpoint can fall outside it. */
  {
    const glassy = [];
    let bands = 0;
    for (const scene of MOCKUP_SCENES.filter((entry) => entry.lockedAspect)) {
      for (const entry of aspectsFor(scene)) {
        const plan = planScene({
          scene: scene.id, aspect: entry.id, room: roomsFor(scene)[0].id, material: materialsFor(scene)[0].id,
          camera: cameraFor(scene, mulberry32(3)), ...sheetFor(scene, 'web'),
        });
        const at = plan.items.indexOf(plan.art);
        const opening = plan.items.find((item) => item.role === 'device-body' || item.role === 'lid');
        if (at < 0 || !opening?.hole) continue;
        for (let edge = 0; edge < 4; edge += 1) {
          const next = (edge + 1) % 4;
          const vx = opening.hole[next][0] - opening.hole[edge][0];
          const vy = opening.hole[next][1] - opening.hole[edge][1];
          const len = Math.hypot(vx, vy) || 1;
          const art = [(plan.art.points[edge][0] + plan.art.points[next][0]) / 2, (plan.art.points[edge][1] + plan.art.points[next][1]) / 2];
          const hole = [(opening.hole[edge][0] + opening.hole[next][0]) / 2, (opening.hole[edge][1] + opening.hole[next][1]) / 2];
          // Perpendicular, not point-to-point: perspective offsets two coincident edges by
          // a couple of pixels, and that is not a band.
          const gap = Math.abs(((art[0] - opening.hole[edge][0]) * vy - (art[1] - opening.hole[edge][1]) * vx) / len);
          if (gap < 3) continue;
          const band = [(art[0] + hole[0]) / 2, (art[1] + hole[1]) / 2];
          if (!inside(opening.hole, band) || inside(plan.art.points, band)) continue;
          bands += 1;
          let cover = null;
          for (let index = at - 1; index >= 0; index -= 1) {
            const item = plan.items[index];
            if (item.kind !== 'plane' || item.alpha < 1) continue;
            if (!inside(item.points, band)) continue;
            if (item.hole && inside(item.hole, band)) continue;
            cover = item;
            break;
          }
          if (!cover) glassy.push(`${scene.id} ${entry.id}: the room shows through the band`);
          else if (bright(cover.fill) > 120) glassy.push(`${scene.id} ${entry.id}: band is ${cover.role} ${rgbHex(cover.fill)}`);
        }
      }
    }
    pass('a letterboxed design sits on a dark screen, not on the body', bands >= 4 && glassy.length === 0, glassy.length ? glassy.slice(0, 4).join(' · ') : `only ${bands} bands measured`);
  }
  pass('the sweep really did cut rings', rings >= 6, `${rings} cut-out fills`);
}

/* ------------------------------------------------------- the page wiring */
{
  const PAGE = 'src/pages/tools/MockupGenerator.tsx';
  const [page, appSource, toolsSource, jobsSource, pkgSource] = await Promise.all([
    readFile(path.join(root, PAGE), 'utf8').catch(() => ''),
    readFile(path.join(root, 'src/App.tsx'), 'utf8'),
    readFile(path.join(root, 'src/lib/tools.ts'), 'utf8'),
    readFile(path.join(root, 'src/state/jobs.ts'), 'utf8'),
    readFile(path.join(root, 'package.json'), 'utf8'),
  ]);
  pass('the page exists', page.length > 0, `${PAGE} has not been written`);
  pass('the page drives its controls from the shared tables', ['MOCKUP_SCENES', 'MOCKUP_SIZES', 'materialsFor', 'roomsFor', 'aspectsFor', 'sheetFor', 'cameraFor', 'planScene', 'faceReach'].every((name) => page.includes(name)));
  pass('the page paints through the renderer rather than its own canvas code', page.includes('renderMockup(') && !page.includes('warpInto('));
  pass('the page exports every format the table lists', MOCKUP_EXPORTS.every((format) => page.includes(`saveOne('${format}')`)), MOCKUP_EXPORTS.join(', '));
  pass('the page offers the whole angle strip', page.includes('SHOTS') && page.includes('saveAngles') && page.includes('cameraFor('));
  pass('the page measures the design instead of the sheet', page.includes('faceReach(') && page.includes('.share') && page.includes('placed'));
  pass('the page fits the face to the artwork it decoded', page.includes('aspectForRatio(') && /buffer\.width \/ buffer\.height/.test(page));
  pass('the page clamps its export to the plan', page.includes('planLimits') && page.includes('limits.image'));
  pass('the page keeps the gate and charges a shot once', page.includes('PlanGate') && page.includes('checkGate') && page.includes('consume(TOOL)'));
  pass('the page writes to the chosen folder first', page.includes('currentOutputFolder') && page.includes('saveBlobToFolder') && page.includes('saveBlob('));
  pass('the page is a two-pane tool without a second performance card', page.includes('className="tool-columns') && !page.includes('PerformanceControls'));
  pass('the page releases what it makes', page.includes('releaseCanvas(') && page.includes('revokeObjectURL'));
  pass('the page carries no long muted sentences', (page.match(/className="(?:tiny|small) muted"[^>]*>[A-Za-z][^<{]{45,}/g) ?? []).length === 0);
  pass('the page is routed', appSource.includes('<Route key="mockup-generator" path="mockup-generator"'), 'no route in App.tsx');
  pass('the tool is registered with a plain English line', /id: 'mockup-generator'/.test(toolsSource) && /summary: '[^']{28,}/.test(toolsSource));
  pass('a run that finishes elsewhere says so', jobsSource.includes("'mockup-generator'"));
  pass('the suite runs this file', pkgSource.includes('node scripts/qa/mockup.mjs'));
}

console.log(`\n${failures.length ? '✗' : '✓'} mockup checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
if (failures.length) console.log('Failed checks:', failures.join(' | '));
if (failures.length) process.exitCode = 1;
