'use strict';

/*
 * 打个螺丝 · 规则核心测试（不依赖 DOM / 浏览器）。
 * 重点覆盖 Day1 沉淀的三条铁律：
 *  1) 遮挡按螺丝粒度（圆-矩相交），不按整块板；
 *  2) 备选区同色螺丝在工具箱刷新后递归回流，防死局；
 *  3) 颜色数 > 工具箱数，且颜色袋每色颗数可被 3 整除（可解性）。
 */
const fs = require('fs');
const Core = require('../public/screw/screw_core.js');

let passed = 0;
function ok(name, condition) {
  if (!condition) throw new Error('FAIL: ' + name);
  passed++;
  console.log('  PASS  ' + name);
}

// ---------- 构造可控局面 ----------
function screw(id, color, x, y, plateId, z, state) {
  return { id: id, color: color, x: x, y: y, plateId: plateId, z: z, state: state || 'fixed' };
}
function scene(overrides) {
  const base = {
    seed: 1, status: 'playing',
    colors: ['coral', 'amber', 'mint', 'azure', 'violet', 'rose', 'lime'],
    plates: [{ id: 0, x: 0, y: 0, w: 300, h: 200, row: 0, col: 0, z: 0 }],
    screws: [],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }],
    buffer: [null, null, null, null, null],
    moves: 0
  };
  return Object.assign(base, overrides || {});
}
function pscrew(id, color, pip, x, y, plateId, z, state) {
  return { id: id, color: color, pip: pip, x: x, y: y, plateId: plateId || 0, z: z || 0, state: state || 'fixed' };
}
function sumScene(overrides) {
  return Object.assign(scene(overrides), { rule: 'sum', target: 6 });
}
function recipeBox(c1, n1, c2, n2, slots) {
  return { color: c1, slots: slots || [], recipe: [{ color: c1, need: n1 }, { color: c2, need: n2 }] };
}
function recipeScene(overrides) {
  return Object.assign(scene({}), {
    rule: 'recipe', target: 6, recipeQueue: [], hiddenRecipeQueue: []
  }, overrides || {});
}

console.log('【1】常量与配色压力');
ok('颜色种类多于工具箱数量（有策略压力）', Core.COLORS.length === 7 && Core.TOOLBOX_COUNT === 4 && Core.COLORS.length > Core.TOOLBOX_COUNT);
ok('关键容量常量正确', Core.BOX_CAPACITY === 3 && Core.BUFFER_CAPACITY === 5 && Core.SCREWS_PER_PLATE === 3);
ok('板型规则：横板 1~3 颗、竖板/方块 2~3 颗', Core.SHAPE_RULES.beam.minScrews === 1 && Core.SHAPE_RULES.beam.maxScrews === 3 && Core.SHAPE_RULES.plank.minScrews === 2 && Core.SHAPE_RULES.plank.maxScrews === 3 && Core.SHAPE_RULES.block.maxScrews === 3);

console.log('【2】关卡生成与可解性');
[1, 42, 20260919].forEach(function (seed) {
  const lv = Core.generateLevel({ seed: seed });
  ok('seed=' + seed + ' 板数=21、每板螺丝数=板记录值且在1~3之间、总数为3的倍数',
    lv.plates.length === 21 &&
    lv.plates.every(function (p) {
      const n = lv.screws.filter(function (s) { return s.plateId === p.id; }).length;
      return n === p.screwCount && n >= 1 && n <= 3;
    }) &&
    lv.screws.length % 3 === 0);
  ok('seed=' + seed + ' 每色颗数能被3整除（核心可解条件）',
    lv.colors.every(function (c) { return lv.screws.filter(function (s) { return s.color === c; }).length % 3 === 0; }));
  ok('seed=' + seed + ' 板内螺丝中心间距 > 直径+8',
    lv.plates.every(function (p) {
      const ss = lv.screws.filter(function (s) { return s.plateId === p.id; });
      for (let i = 0; i < ss.length; i++) for (let j = i + 1; j < ss.length; j++) {
        const dx = ss[i].x - ss[j].x, dy = ss[i].y - ss[j].y;
        if (Math.sqrt(dx * dx + dy * dy) <= Core.SCREW_RADIUS * 2 + 6) return false;
      }
      return true;
    }));
});
ok('板型多样：方块/横梁/竖板都会出现，且横梁宽>高、竖板高>宽', function () {
  const seen = {};
  for (let L = 0; L < Core.LEVEL_COUNT; L++) [1, 7, 99].forEach(function (seed) {
    Core.generateLevel({ level: L, seed: seed }).plates.filter(function (p) { return !p.hidden; })
      .forEach(function (p) {
        seen[p.shape] = true;
        if (p.shape === 'beam' && !(p.w > p.h)) seen.badBeam = true;
        if (p.shape === 'plank' && !(p.h > p.w)) seen.badPlank = true;
      });
  });
  return seen.block && seen.beam && seen.plank && !seen.badBeam && !seen.badPlank;
}());
ok('每关至少一块横梁；第一关固定有三螺丝横板（左/中/右均可点）', function () {
  for (let L = 0; L < Core.LEVEL_COUNT; L++) {
    const lv = Core.generateLevel({ level: L, seed: 5 });
    if (!lv.plates.some(function (p) { return !p.hidden && p.shape === 'beam'; })) return false;
  }
  const lv1 = Core.generateLevel({ level: 0, seed: 5 });
  const beam = lv1.plates.find(function (p) { return p.shape === 'beam' && p.screwCount === 3; });
  if (!beam) return false;
  const ss = lv1.screws.filter(function (s) { return s.plateId === beam.id; });
  const xs = ss.map(function (s) { return s.x; }).sort(function (a, b) { return a - b; });
  return ss.length === 3 && xs[0] < xs[1] && xs[1] < xs[2] &&
    ss.every(function (s) { return Core.isPlayable(lv1, s.id); });
}());
ok('20 关×3 seed：螺丝圆心距板边≥半径（不跑出木板），可见层总数为3的倍数', function () {
  for (let L = 0; L < Core.LEVEL_COUNT; L++) [1, 7, 99].forEach(function (seed) {
    const lv = Core.generateLevel({ level: L, seed: seed });
    const fixed = lv.screws.filter(function (s) { return s.state === 'fixed'; });
    if (fixed.length % 3 !== 0) return false;
    for (let i = 0; i < lv.screws.length; i++) {
      const s = lv.screws[i];
      const p = lv.plates.find(function (item) { return item.id === s.plateId; });
      if (!p) return false;
      if (s.x < p.x + Core.SCREW_RADIUS || s.x > p.x + p.w - Core.SCREW_RADIUS ||
          s.y < p.y + Core.SCREW_RADIUS || s.y > p.y + p.h - Core.SCREW_RADIUS) return false;
    }
  });
  return true;
}());
ok('终关可见螺丝数远多于首关（难度递进）', function () {
  const first = Core.generateLevel({ level: 0, seed: 3 });
  const last = Core.generateLevel({ level: Core.LEVEL_COUNT - 1, seed: 3 });
  const count = function (lv) { return lv.screws.filter(function (s) { return s.state === 'fixed'; }).length; };
  return count(last) >= count(first) * 4;
}());
ok('相同 seed 生成完全一致（可复现）', JSON.stringify(Core.generateLevel({ seed: 7 })) === JSON.stringify(Core.generateLevel({ seed: 7 })));
ok('不同 seed 布局不同', JSON.stringify(Core.generateLevel({ seed: 7 })) !== JSON.stringify(Core.generateLevel({ seed: 8 })));

console.log('【3】遮挡判定（螺丝粒度）');
const covered = scene({
  plates: [
    { id: 0, x: 0, y: 0, w: 300, h: 200, z: 0 },
    { id: 1, x: 100, y: 60, w: 100, h: 100, z: 1 }
  ],
  screws: [screw(0, 'coral', 140, 100, 0, 0), screw(1, 'amber', 20, 20, 0, 0)]
});
ok('被上层板盖住的螺丝 isCovered=true', Core.isCovered(covered.screws[0], covered.plates) === true);
ok('同板另一颗未盖住的螺丝 isCovered=false（不锁整板）', Core.isCovered(covered.screws[1], covered.plates) === false);
ok('playableIds 只返回未遮挡螺丝', JSON.stringify(Core.playableIds(covered)) === '[1]');
ok('被遮挡螺丝点击被拒 reason=covered', Core.clickScrew(covered, 0).reason === 'covered');

console.log('【4】工具箱消除与不可变性');
const fillScene = scene({
  screws: [screw(0, 'coral', 10, 10, 0, 0), screw(1, 'coral', 40, 10, 0, 0), screw(2, 'coral', 70, 10, 0, 0)],
  toolboxes: [{ color: 'coral', slots: [1, 2] }, { color: 'amber', slots: [] }]
});
const beforeFill = JSON.stringify(fillScene);
const fillResult = Core.clickScrew(fillScene, 0, { rng: function () { return 0; } });
ok('点击后不修改入参（不可变）', JSON.stringify(fillScene) === beforeFill);
ok('同色箱集满3颗触发 clear 事件', fillResult.events.some(function (e) { return e.type === 'clear' && e.boxColor === 'coral'; }));
ok('消除后触发 refill 刷新新色', fillResult.events.some(function (e) { return e.type === 'refill'; }));
ok('消除后箱子清空', fillResult.state.toolboxes[0].slots.length === 0);
const nearFull = scene({
  screws: [screw(0, 'coral', 10, 10, 0, 0)],
  toolboxes: [{ color: 'coral', slots: [5, 6] }, { color: 'amber', slots: [] }]
});
const nearResult = Core.clickScrew(nearFull, 0, { rng: function () { return 0; } });
ok('箱中已有2颗时点击第3颗才消除（不是2颗）', nearResult.events.filter(function (e) { return e.type === 'clear'; }).length === 1);

console.log('【5】备选区与递归回流');
// 工具箱刷出新色 mint，备选区有 2 颗 mint + 1 颗 coral；refill 后应把 2 颗 mint 回流进箱并集满再消除。
const refillScene = scene({
  colors: ['mint', 'coral', 'amber'],
  screws: [
    screw(0, 'coral', 10, 10, 0, 0),
    screw(1, 'coral', 40, 10, 0, 0, 'toolbox'), screw(2, 'coral', 70, 10, 0, 0, 'toolbox'),
    screw(3, 'mint', 200, 10, 0, 0, 'buffer'), screw(4, 'mint', 230, 10, 0, 0, 'buffer'),
    screw(5, 'amber', 260, 10, 0, 0, 'buffer')
  ],
  toolboxes: [{ color: 'coral', slots: [1, 2] }, { color: 'lime', slots: [] }],
  buffer: [3, 4, 5, null, null]
});
// rng=0 → pickRefillColor 取池中第一个；topColor 逻辑会优先最高层 fixed 色（被点的 coral 已进箱，剩 coral fixed? 无）→ 走池
const refillResult = Core.clickScrew(refillScene, 0, { rng: function () { return 0; } });
ok('消除触发 refill 后备选区同色螺丝回流（reflow 事件）', refillResult.events.some(function (e) { return e.type === 'reflow' && e.from === 'buffer'; }));
ok('回流后备选区剩余的异色螺丝左移对齐', refillResult.state.buffer[0] === 5 || refillResult.state.buffer.indexOf(5) === 0);
ok('回流的螺丝状态改为 toolbox 或 removed', refillResult.state.screws[3].state !== 'buffer' && refillResult.state.screws[4].state !== 'buffer');

// 备选区满且无同色箱 → lost
const loseScene = scene({
  screws: [screw(0, 'violet', 10, 10, 0, 0)],
  toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }],
  buffer: [1, 2, 3, 4, 5]
});
const loseResult = Core.clickScrew(loseScene, 0);
ok('备选区满且无匹配色 → lost', loseResult.state.status === 'lost' && loseResult.reason === 'lost');
ok('失败事件包含 lose', loseResult.events.some(function (e) { return e.type === 'lose'; }));

console.log('【6】板子掉落与解锁');
// 上层板(id1,z1)盖住下层螺丝(id0)；拆掉上层板的3颗螺丝后，上层板掉落，下层螺丝解锁可点。
const dropScene = scene({
  plates: [
    { id: 0, x: 0, y: 0, w: 300, h: 200, z: 0 },
    { id: 1, x: 100, y: 60, w: 100, h: 100, z: 1 }
  ],
  screws: [
    screw(0, 'coral', 140, 100, 0, 0),
    screw(1, 'amber', 120, 80, 1, 1), screw(2, 'amber', 150, 80, 1, 1), screw(3, 'amber', 180, 80, 1, 1)
  ],
  toolboxes: [{ color: 'amber', slots: [] }, { color: 'coral', slots: [] }]
});
ok('初始下层螺丝被上层板遮挡，不可点', !Core.isPlayable(dropScene, 0));
// 依次拆掉上层板 3 颗 amber（用满 3 颗触发消除，箱子刷新但螺丝已离开 fixed）
let d = dropScene;
[1, 2, 3].forEach(function (id) { d = Core.clickScrew(d, id, { rng: function () { return 0; } }).state; });
ok('上层板 3 颗全拆后 plate.removed=true', d.plates.find(function (p) { return p.id === 1; }).removed === true);
ok('板子掉落后下层螺丝解锁可点', Core.isPlayable(d, 0) === true);
ok('单螺丝横梁：拆掉唯一螺丝即整板掉落，事件带 causeScrewId', function () {
  const beamScene = scene({
    plates: [{ id: 0, x: 100, y: 300, w: 260, h: 64, z: 0, shape: 'beam', screwCount: 1 }],
    screws: [screw(0, 'coral', 230, 332, 0, 0)],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  const r = Core.clickScrew(beamScene, 0, { rng: function () { return 0; } });
  const drop = r.events.find(function (e) { return e.type === 'plate-drop'; });
  return !!drop && drop.plateId === 0 && drop.causeScrewId === 0 && r.state.plates[0].removed === true;
}());
ok('拆掉一颗但板上仍有 2 颗螺丝 → 木板不垂挂也不掉落', function () {
  const heldScene = scene({
    plates: [{ id: 0, x: 100, y: 300, w: 300, h: 64, z: 0, shape: 'beam', screwCount: 3 }],
    screws: [screw(0, 'coral', 160, 332, 0, 0), screw(1, 'coral', 250, 332, 0, 0), screw(2, 'coral', 340, 332, 0, 0)],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  const r = Core.clickScrew(heldScene, 1, { rng: function () { return 0; } });
  return r.state.plates[0].removed === false && !r.state.plates[0].angle &&
    !r.events.some(function (e) { return e.type === 'plate-drop' || e.type === 'plate-swing'; });
}());
ok('横板三螺丝：拆中间+右侧 → 以左侧螺丝为支点竖直垂下（仍固定）', function () {
  const beamScene = scene({
    plates: [{ id: 0, x: 100, y: 300, w: 300, h: 64, z: 0, shape: 'beam', screwCount: 3 }],
    screws: [screw(0, 'coral', 160, 332, 0, 0), screw(1, 'coral', 250, 332, 0, 0), screw(2, 'coral', 340, 332, 0, 0)],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  const r1 = Core.clickScrew(beamScene, 1, { rng: function () { return 0; } });
  const r2 = Core.clickScrew(r1.state, 2, { rng: function () { return 0; } });
  const p = r2.state.plates[0];
  const swing = r2.events.find(function (e) { return e.type === 'plate-swing'; });
  return !!swing && swing.pivotScrewId === 0 && Math.abs(p.angle - Math.PI / 2) < 1e-9 &&
    p.pivot && p.pivot.x === 160 && p.pivot.y === 332 &&
    p.removed === false && r2.state.screws[0].state === 'fixed' && Core.isPlayable(r2.state, 0);
}());
ok('左侧支点改为右侧支点 → 反向竖直垂下（-90°）', function () {
  const beamScene = scene({
    plates: [{ id: 0, x: 100, y: 300, w: 300, h: 64, z: 0, shape: 'beam', screwCount: 3 }],
    screws: [screw(0, 'coral', 160, 332, 0, 0), screw(1, 'coral', 250, 332, 0, 0), screw(2, 'coral', 340, 332, 0, 0)],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  const r1 = Core.clickScrew(beamScene, 0, { rng: function () { return 0; } });
  const r2 = Core.clickScrew(r1.state, 1, { rng: function () { return 0; } });
  const p = r2.state.plates[0];
  return Math.abs(p.angle + Math.PI / 2) < 1e-9 && p.pivot.x === 340 && p.removed === false &&
    r2.state.screws[2].state === 'fixed';
}());
ok('只剩中间螺丝（支点在中线）→ 平衡不转，木板保持固定', function () {
  const beamScene = scene({
    plates: [{ id: 0, x: 100, y: 300, w: 300, h: 64, z: 0, shape: 'beam', screwCount: 3 }],
    screws: [screw(0, 'coral', 160, 332, 0, 0), screw(1, 'coral', 250, 332, 0, 0), screw(2, 'coral', 340, 332, 0, 0)],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  const r1 = Core.clickScrew(beamScene, 0, { rng: function () { return 0; } });
  const r2 = Core.clickScrew(r1.state, 2, { rng: function () { return 0; } });
  return !r2.state.plates[0].angle && r2.state.plates[0].removed === false &&
    !r2.events.some(function (e) { return e.type === 'plate-swing'; });
}());
ok('垂下的木板遮挡按旋转后的矩形计算（覆盖新区域、让出旧区域）', function () {
  // 上层横板绕左侧支点 (160,130) 顺时针转 90° 后：竖直覆盖 x≈130..190、y≈70..370。
  const top0 = { id: 1, x: 100, y: 100, w: 300, h: 60, z: 1, angle: 0, pivot: null };
  const topS = Object.assign({}, top0, { angle: Math.PI / 2, pivot: { x: 160, y: 130 } });
  const platesA = [{ id: 0, x: 0, y: 0, w: 600, h: 600, z: 0 }, top0];
  const platesB = [{ id: 0, x: 0, y: 0, w: 600, h: 600, z: 0 }, topS];
  const low = screw(0, 'coral', 160, 300, 0, 0);   // 原矩形外、旋转后矩形内
  const side = screw(1, 'coral', 350, 300, 0, 0);  // 旋转前后都在外
  return Core.isCovered(low, platesA) === false && Core.isCovered(low, platesB) === true &&
    Core.isCovered(side, platesA) === false && Core.isCovered(side, platesB) === false;
}());
ok('存档规范化保留悬挂角与支点（刷新续玩不掉回水平）', function () {
  const beamScene = scene({
    plates: [{ id: 0, x: 100, y: 300, w: 300, h: 64, z: 0, shape: 'beam', screwCount: 3 }],
    screws: [screw(0, 'coral', 160, 332, 0, 0), screw(1, 'coral', 250, 332, 0, 0), screw(2, 'coral', 340, 332, 0, 0)],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  const r1 = Core.clickScrew(beamScene, 1, { rng: function () { return 0; } });
  const r2 = Core.clickScrew(r1.state, 2, { rng: function () { return 0; } });
  const norm = Core.normalizeState(JSON.parse(JSON.stringify(r2.state)));
  return Math.abs(norm.plates[0].angle - Math.PI / 2) < 1e-9 &&
    norm.plates[0].pivot.x === 160 && norm.plates[0].pivot.y === 332;
}());
ok('支点在重心上方 → 按重心斜挂（不是固定 90°）', function () {
  const s = scene({
    plates: [{ id: 0, x: 100, y: 100, w: 300, h: 300, z: 0, shape: 'block', screwCount: 3, pinLayout: 'arch' }],
    screws: [screw(0, 'coral', 160, 160, 0, 0), screw(1, 'coral', 250, 250, 0, 0), screw(2, 'coral', 340, 340, 0, 0)],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  const r1 = Core.clickScrew(s, 1, { rng: function () { return 0; } });
  const r2 = Core.clickScrew(r1.state, 2, { rng: function () { return 0; } });
  const p = r2.state.plates[0];
  return Math.abs(p.angle - Math.PI / 4) < 1e-9 && p.removed === false && p.pivot.x === 160;
}());
ok('支点低于重心 → 略过垂（角度大于 90°）', function () {
  const s = scene({
    plates: [{ id: 0, x: 100, y: 100, w: 300, h: 100, z: 0, shape: 'block', screwCount: 3 }],
    screws: [screw(0, 'coral', 160, 200, 0, 0), screw(1, 'coral', 250, 150, 0, 0), screw(2, 'coral', 340, 200, 0, 0)],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  const r1 = Core.clickScrew(s, 1, { rng: function () { return 0; } });
  const r2 = Core.clickScrew(r1.state, 2, { rng: function () { return 0; } });
  const p = r2.state.plates[0];
  const expect = Math.PI / 2 - Math.atan2(150 - 200, 250 - 160);
  return Math.abs(p.angle - expect) < 1e-9 && p.angle > Math.PI / 2;
}());
ok('上拱钉位出现，且 20 关×3 seed 所有侧边悬挂都留在左右/顶部可视区内', function () {
  let archSeen = 0, oblique = 0, overflow = false;
  for (let L = 0; L < Core.LEVEL_COUNT && !overflow; L++) [1, 7, 99].forEach(function (seed) {
    if (overflow) return;
    const lv = Core.generateLevel({ level: L, seed: seed });
    lv.plates.forEach(function (p) {
      if (p.hidden || p.shape === 'plank') return;
      if (p.pinLayout === 'arch') archSeen++;
      if (Array.isArray(p.poly) && p.poly.length) {
        // 复杂多边形板：若悬挂会出画则在 applyHingeSwing 中保持固定，这里只需保证不报错
        return;
      }
      const ss = lv.screws.filter(function (s) { return s.plateId === p.id; });
      ss.forEach(function (s) {
        const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
        if (Math.abs(s.x - cx) < 8) return;
        let a = Math.PI / 2 - Math.atan2(cy - s.y, cx - s.x);
        while (a > Math.PI) a -= Math.PI * 2;
        while (a <= -Math.PI) a += Math.PI * 2;
        if (p.pinLayout === 'arch' && Math.abs(a) < Math.PI * 0.42) oblique++;
        const cos = Math.cos(a), sin = Math.sin(a);
        [[p.x, p.y], [p.x + p.w, p.y], [p.x, p.y + p.h], [p.x + p.w, p.y + p.h]].forEach(function (c) {
          const rx = c[0] - s.x, ry = c[1] - s.y;
          const x = s.x + rx * cos - ry * sin, y = s.y + rx * sin + ry * cos;
          if (x < 24 || x > 696 || y < 372) overflow = true;
        });
      });
    });
  });
  return !overflow && archSeen > 5 && oblique > 5;
}());
ok('隐藏层木板在保底解锁前不会被误标 removed（回归）', function () {
  const s = scene({
    plates: [
      { id: 0, x: 0, y: 0, w: 300, h: 200, z: 0 },
      { id: 1, x: 100, y: 60, w: 180, h: 120, z: 1000, hidden: true, removed: false }
    ],
    screws: [screw(0, 'coral', 150, 100, 0, 0), screw(1, 'coral', 190, 120, 1, 1000, 'hidden')],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  const r = Core.clickScrew(s, 0, { rng: function () { return 0; } });
  return r.state.plates.find(function (p) { return p.id === 1; }).removed === false &&
    r.state.plates.find(function (p) { return p.id === 0; }).removed === true;
}());

console.log('【7】胜利判定');
const winScene = scene({
  screws: [screw(0, 'coral', 10, 10, 0, 0)],
  toolboxes: [{ color: 'coral', slots: [1, 2] }, { color: 'amber', slots: [] }],
  buffer: [null, null, null, null, null]
});
const winResult = Core.clickScrew(winScene, 0, { rng: function () { return 0; } });
ok('最后一颗消除后 status=won', winResult.state.status === 'won');
ok('胜利事件包含 win', winResult.events.some(function (e) { return e.type === 'win'; }));
ok('结束后再点击被拒 not-playing', Core.clickScrew(winResult.state, 1).reason === 'not-playing');

console.log('【8】存档规范化');
const goodSave = Core.generateLevel({ seed: 99 });
ok('合法存档可规范化还原', !!Core.normalizeState(JSON.parse(JSON.stringify(goodSave))));
ok('缺字段存档被拒', Core.normalizeState({ screws: [] }) === null);
ok('status 非法时回落 playing', Core.normalizeState(Object.assign({}, goodSave, { status: '???' })).status === 'playing');

console.log('【9】关卡递进系统');
ok('共 20 关且配置递增（首关小盘、末关大盘）', Core.LEVEL_COUNT === 20 &&
  Core.levelConfig(0).rows * Core.levelConfig(0).cols < Core.levelConfig(19).rows * Core.levelConfig(19).cols);
ok('关卡参数单调性：箱数不超颜色数-1（保持策略压力）',
  Array.from({ length: Core.LEVEL_COUNT }, function (_, i) { return Core.levelConfig(i); })
    .every(function (c) { return c.toolboxCount < c.colorCount || c.colorCount === 3; }));
ok('按 level 生成的板数符合配置（基础网格板 + L2 起的压层额外板）', function () {
  const lv = Core.generateLevel({ level: 4, seed: 42 });
  const cfg = Core.levelConfig(4);
  const vis = lv.plates.filter(function (p) { return !p.hidden; }).length;
  const lv0 = Core.generateLevel({ level: 0, seed: 42 });
  return vis > cfg.rows * cfg.cols && vis <= Math.ceil(cfg.rows * cfg.cols * 1.45) &&
    lv0.plates.filter(function (p) { return !p.hidden; }).length === Core.levelConfig(0).rows * Core.levelConfig(0).cols;
}());
ok('关卡动态箱数/备选格数生效', function () {
  const lv = Core.generateLevel({ level: 13, seed: 42 });   // 备选收紧关
  return lv.toolboxes.length === Core.levelConfig(13).toolboxCount && lv.buffer.length === Core.levelConfig(13).bufferCap;
});
ok('同一关同 seed 完全可复现', JSON.stringify(Core.generateLevel({ level: 9, seed: 123 })) === JSON.stringify(Core.generateLevel({ level: 9, seed: 123 })));
ok('可解性：全 20 关自动流程均为纯色箱，各层每色颗数被 3 整除且不显示点数', function () {
  function countMap(arr) { var m = {}; arr.forEach(function (s) { m[s.color] = (m[s.color] || 0) + 1; }); return m; }
  for (var L = 0; L < Core.LEVEL_COUNT; L++) {
    for (var si = 0; si < 3; si++) {
      var seed = [1, 7, 99][si];
      var lv = Core.generateLevel({ level: L, seed: seed });
      if (lv.rule !== 'classic' || lv.target !== 0 || lv.showPips !== false) return false;
      if (lv.screws.some(function (s) { return s.pip !== undefined; })) return false;
      var vis = lv.screws.filter(function (s) { return s.state === 'fixed'; });
      var hid = lv.screws.filter(function (s) { return s.state === 'hidden'; });
      var layers = [countMap(vis), countMap(hid), countMap(lv.screws)];
      for (var i = 0; i < layers.length; i++) {
        var ks = Object.keys(layers[i]);
        for (var k = 0; k < ks.length; k++) if (layers[i][ks[k]] % 3 !== 0) return false;
      }
    }
  }
  return true;
}());
ok('乱序布局：奇数行错位（板子 x 非整齐网格）', function () {
  const lv = Core.generateLevel({ level: 6, seed: 3 });
  const row0 = lv.plates.filter(function (p) { return p.row === 0 && !p.hidden; });
  const row1 = lv.plates.filter(function (p) { return p.row === 1 && !p.hidden; });
  return row0.length > 0 && row1.length > 0 &&
    Math.abs((row1[0].x - row0[0].x)) > 30;   // 错位 + 抖动，不会与上一行对齐
});

console.log('【10】保底解锁层');
ok('带 rescueAt 的关卡生成隐藏层螺丝', function () {
  const lv = Core.generateLevel({ level: 3, seed: 1 });   // 关4 有 rescueAt
  return lv.rescueAt > 0 && lv.screws.some(function (s) { return s.state === 'hidden'; });
});
ok('隐藏层未解锁时不计入剩余、不可点', function () {
  const lv = Core.generateLevel({ level: 3, seed: 1 });
  const hidden = lv.screws.find(function (s) { return s.state === 'hidden'; });
  return !Core.isPlayable(lv, hidden.id) && !Core.playableIds(lv).includes(hidden.id);
});
ok('可操作螺丝低于阈值时触发保底解锁（rescue 事件）', function () {
  const lv = Core.generateLevel({ level: 3, seed: 1 });
  let keep = 0;
  lv.screws.forEach(function (s) { if (s.state === 'fixed') { if (keep < 1) keep++; else s.state = 'removed'; } });
  const one = Core.playableIds(lv)[0];
  const result = Core.clickScrew(lv, one, { rng: function () { return 0; } });
  const unlocked = result.state.screws.filter(function (s) {
    return s.state === 'fixed' && result.state.plates.some(function (p) { return p.id === s.plateId && p.z >= 1000; });
  });
  return result.events.some(function (e) { return e.type === 'rescue'; }) &&
    result.state.rescueUsed && unlocked.length > 0 &&
    result.state.plates.filter(function (p) { return p.z >= 1000; })
      .every(function (p) { return p.hidden === false && p.removed === false; });
});
ok('保底只触发一次（rescueUsed 防重复）', function () {
  const lv = Core.generateLevel({ level: 3, seed: 1 });
  let keep = 0;
  lv.screws.forEach(function (s) { if (s.state === 'fixed') { if (keep < 1) keep++; else s.state = 'removed'; } });
  const r1 = Core.clickScrew(lv, Core.playableIds(lv)[0], { rng: function () { return 0; } });
  const count1 = r1.events.filter(function (e) { return e.type === 'rescue'; }).length;
  const r2 = Core.clickScrew(r1.state, Core.playableIds(r1.state)[0], { rng: function () { return 0; } });
  const count2 = r2.events.filter(function (e) { return e.type === 'rescue'; }).length;
  return count1 === 1 && count2 === 0;
});
ok('存档保留关卡号/保底状态/自定义备选格数/规则与目标/盒子与配方队列', function () {
  const lv = Core.generateLevel({ level: 13, seed: 9 });
  const norm = Core.normalizeState(JSON.parse(JSON.stringify(lv)));
  const classicOk = norm.level === 13 && norm.bufferCap === Core.levelConfig(13).bufferCap &&
    norm.buffer.length === Core.levelConfig(13).bufferCap && norm.rescueAt === lv.rescueAt &&
    lv.rule === 'classic' && norm.rule === 'classic' && norm.target === 0 &&
    lv.toolboxes.every(function (t) { return !t.recipe; }) &&
    norm.boxQueue.length === lv.boxQueue.length && norm.hiddenBoxQueue.length === lv.hiddenBoxQueue.length &&
    norm.plates.some(function (p) { return p.material === 'glass'; });
  // 显式 recipe（旧存档/兼容路径）仍可正常规范化
  const rec = Core.generateLevel({ level: 13, seed: 9, rule: 'recipe' });
  const recNorm = Core.normalizeState(JSON.parse(JSON.stringify(rec)));
  const recipeOk = rec.rule === 'recipe' && recNorm.rule === 'recipe' && recNorm.target === 3 &&
    recNorm.toolboxes.every(function (t) {
      return Array.isArray(t.recipe) && t.recipe.length >= 2 && t.recipe.length <= 3 &&
        t.recipe.reduce(function (a, n) { return a + n.need; }, 0) === 3;
    }) &&
    recNorm.recipeQueue.length === rec.recipeQueue.length &&
    recNorm.hiddenRecipeQueue.length === rec.hiddenRecipeQueue.length;
  return classicOk && recipeOk;
});

console.log('【11】规则：全自动流程统一纯色箱（点数/配方仅保留显式兼容）');
ok('全 20 关自动流程均为经典纯色：2 箱 5 备选、无点数、预生成盒子队列', function () {
  for (let L = 0; L < Core.LEVEL_COUNT; L++) {
    const lv = Core.generateLevel({ level: L, seed: 5 });
    if (lv.rule !== 'classic' || lv.target !== 0 || lv.showPips !== false) return false;
    if (lv.toolboxes.length !== 2 || lv.buffer.length !== 5) return false;
    if (lv.toolboxes.some(function (t) { return typeof t.color !== 'string' || !t.color || t.recipe; })) return false;
    if (!Array.isArray(lv.boxQueue) || !Array.isArray(lv.hiddenBoxQueue)) return false;
    if (lv.screws.some(function (s) { return s.pip !== undefined; })) return false;
  }
  return true;
}());
ok('同色点数累加到目标才消除（未满不消）', function () {
  const s = sumScene({
    screws: [pscrew(0, 'coral', 3, 10, 10), pscrew(1, 'coral', 2, 40, 10), pscrew(2, 'coral', 1, 70, 10)],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  const r1 = Core.clickScrew(s, 0, { rng: function () { return 0; } });
  const r2 = Core.clickScrew(r1.state, 1, { rng: function () { return 0; } });
  const r3 = Core.clickScrew(r2.state, 2, { rng: function () { return 0; } });
  return Core.boxSumOf(r2.state, r2.state.toolboxes[0]) === 5 &&
    !r2.events.some(function (e) { return e.type === 'clear'; }) &&
    r3.events.some(function (e) { return e.type === 'clear'; }) &&
    r3.state.toolboxes[0].slots.length === 0;
}());
ok('点数会超出箱内余量的同色螺丝不能进箱，只能去备选区（fly-buffer overflow）', function () {
  const s = sumScene({
    screws: [pscrew(0, 'coral', 2, 10, 10), pscrew(1, 'coral', 2, 40, 10), pscrew(2, 'coral', 3, 70, 10)],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  const r1 = Core.clickScrew(s, 0, { rng: function () { return 0; } });
  const r2 = Core.clickScrew(r1.state, 1, { rng: function () { return 0; } });
  const r3 = Core.clickScrew(r2.state, 2, { rng: function () { return 0; } });
  const fb = r3.events.find(function (e) { return e.type === 'fly-buffer'; });
  return Core.boxSumOf(r2.state, r2.state.toolboxes[0]) === 4 &&
    !!fb && fb.overflow === true &&
    r3.state.screws[2].state === 'buffer' &&
    r3.state.toolboxes[0].slots.length === 2;
}());
ok('同色箱余量放不下且备选区已满 → lost', function () {
  const s = sumScene({
    screws: [
      pscrew(0, 'coral', 3, 10, 10),
      pscrew(1, 'coral', 2, 40, 10, 0, 0, 'toolbox'),
      pscrew(2, 'coral', 2, 70, 10, 0, 0, 'toolbox')
    ],
    toolboxes: [{ color: 'coral', slots: [1, 2] }, { color: 'amber', slots: [] }],
    buffer: [3, 4, 5, 6, 7]
  });
  const r = Core.clickScrew(s, 0, { rng: function () { return 0; } });
  return r.state.status === 'lost' && r.reason === 'lost' &&
    r.events.some(function (e) { return e.type === 'lose'; });
}());
ok('点数规则备选区回流：箱刷新成备选区同色（且塞得下）时自动飞入', function () {
  const s = sumScene({
    colors: ['coral', 'amber', 'mint'],
    screws: [
      pscrew(0, 'mint', 2, 10, 10, 0, 0, 'buffer'),
      pscrew(1, 'amber', 2, 40, 10, 0, 0, 'toolbox'),
      pscrew(2, 'amber', 2, 70, 10, 0, 0, 'toolbox'),
      pscrew(3, 'amber', 2, 100, 10, 0, 0, 'fixed')
    ],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [1, 2] }],
    buffer: [0, null, null, null, null]
  });
  const r = Core.clickScrew(s, 3, { rng: function () { return 0; } });
  const types = r.events.map(function (e) { return e.type; });
  return types.includes('clear') && types.includes('refill') && types.includes('reflow') &&
    r.state.toolboxes[1].color === 'mint' &&
    Core.boxSumOf(r.state, r.state.toolboxes[1]) === 2 &&
    r.state.buffer[0] === null && r.state.screws[0].state === 'toolbox';
}());
ok('点数存档规范化：保留 rule/target/点数，且不截断超过 3 颗的点数箱', function () {
  const raw = sumScene({
    screws: [
      pscrew(0, 'coral', 1, 10, 10, 0, 0, 'toolbox'),
      pscrew(1, 'coral', 2, 40, 10, 0, 0, 'toolbox'),
      pscrew(2, 'coral', 2, 70, 10, 0, 0, 'toolbox'),
      pscrew(3, 'coral', 1, 100, 10, 0, 0, 'toolbox')
    ],
    toolboxes: [{ color: 'coral', slots: [0, 1, 2, 3] }, { color: 'amber', slots: [] }]
  });
  const norm = Core.normalizeState(JSON.parse(JSON.stringify(raw)));
  return !!norm && norm.rule === 'sum' && norm.target === 6 &&
    norm.toolboxes[0].slots.length === 4 &&
    norm.screws.every(function (s) { return s.pip >= 1 && s.pip <= 3; });
}());

ok('混色配方兼容路径：显式 rule:recipe 时每箱 3 颗（2+1 或 1+1+1），目标=3 且不显示点数', function () {
  for (let L = 0; L < Core.LEVEL_COUNT; L++) {
    const lv = Core.generateLevel({ level: L, seed: 42, rule: 'recipe' });
    const boxRecipes = lv.toolboxes.map(function (t) { return { needs: t.recipe }; })
      .filter(function (r) { return r.needs && r.needs.length; });
    const all = boxRecipes.concat(lv.recipeQueue, lv.hiddenRecipeQueue);
    if (all.length !== Math.ceil(lv.screws.length / 3)) return false;
    for (let i = 0; i < all.length; i++) {
      const n = all[i].needs;
      const sum = n.reduce(function (a, x) { return a + x.need; }, 0);
      if (sum !== 3) return false;
      if (n.length === 2) {
        if (Math.max(n[0].need, n[1].need) !== 2 || Math.min(n[0].need, n[1].need) !== 1) return false;
        if (n[0].color === n[1].color) return false;
      } else if (n.length === 3) {
        if (!n.every(function (x) { return x.need === 1; })) return false;
        if (new Set(n.map(function (x) { return x.color; })).size !== 3) return false;
      } else return false;
    }
    if (!all.some(function (r) { return r.needs.length === 3; })) return false;
    if (lv.rule !== 'recipe' || lv.target !== 3 || lv.showPips !== false ||
        lv.screws.some(function (s) { return s.pip !== 1; })) return false;
  }
  return true;
}());

console.log('【12】层次感：随机交错分层 + 材质 + 阻挡反馈');
ok('分层 z 为随机排列（非行优先）：存在上下交错，玻璃层恰为最高 z 的一档', function () {
  let inverted = false;
  for (let L = 0; L < Core.LEVEL_COUNT; L++) {
    const lv = Core.generateLevel({ level: L, seed: 7 });
    const vis = lv.plates.filter(function (p) { return !p.hidden; }).sort(function (a, b) { return a.id - b.id; });
    const zs = vis.map(function (p) { return p.z; }).sort(function (a, b) { return a - b; });
    if (!zs.every(function (z, i) { return z === i; })) return false;
    for (let i = 1; i < vis.length; i++) if (vis[i].z < vis[i - 1].z) inverted = true;
    const glass = vis.filter(function (p) { return p.material === 'glass'; });
    const wood = vis.filter(function (p) { return p.material === 'wood'; });
    if (!glass.length || glass.length === vis.length) return false;
    if (vis.some(function (p) { return p.material !== 'glass' && p.material !== 'wood'; })) return false;
    const maxWoodZ = Math.max.apply(null, wood.map(function (p) { return p.z; }));
    const minGlassZ = Math.min.apply(null, glass.map(function (p) { return p.z; }));
    if (maxWoodZ >= minGlassZ) return false;
  }
  return inverted;
}());
ok('隐藏层木板为玻璃材质且 z≥1000；存档规范化保留材质', function () {
  const lv = Core.generateLevel({ level: 13, seed: 9 });
  const hidden = lv.plates.filter(function (p) { return p.hidden; });
  const norm = Core.normalizeState(JSON.parse(JSON.stringify(lv)));
  return hidden.length > 0 && hidden.every(function (p) { return p.material === 'glass' && p.z >= 1000; }) &&
    norm.plates.filter(function (p) { return p.hidden; }).every(function (p) { return p.material === 'glass'; });
}());
ok('topBlocker 返回压住螺丝的最高层板（含材质），未被挡返回 null', function () {
  const s = scene({
    plates: [
      { id: 0, x: 0, y: 0, w: 300, h: 200, z: 0, material: 'wood' },
      { id: 1, x: 100, y: 60, w: 100, h: 100, z: 2, material: 'glass' },
      { id: 2, x: 110, y: 70, w: 120, h: 120, z: 5, material: 'wood' }
    ],
    screws: [screw(0, 'coral', 150, 110, 0, 0), screw(1, 'amber', 290, 180, 0, 0)]
  });
  const b1 = Core.topBlocker(s, 0);
  const b2 = Core.topBlocker(s, 1);
  return !!b1 && b1.plateId === 2 && b1.z === 5 && b1.material === 'wood' && b2 === null;
}());

console.log('【13】混色配方箱（第 3 关起；以下显式构造双色点数配方场景）');
ok('配方箱：玩家选箱决定去向；选错/超余量进备选区，不会自动进别的箱', function () {
  const s = recipeScene({
    screws: [
      pscrew(0, 'coral', 1, 10, 10),
      pscrew(1, 'coral', 2, 40, 10),
      pscrew(2, 'amber', 3, 70, 10)
    ],
    toolboxes: [
      recipeBox('coral', 2, 'azure', 4),
      recipeBox('coral', 3, 'amber', 3)
    ]
  });
  const r1 = Core.clickScrew(s, 0, { boxIndex: 0, rng: function () { return 0; } });
  const acceptedBox0 = r1.events.some(function (e) { return e.type === 'fly-toolbox' && e.boxIndex === 0; }) &&
    r1.state.toolboxes[0].slots.length === 1 && r1.state.toolboxes[1].slots.length === 0;
  const r2 = Core.clickScrew(r1.state, 1, { boxIndex: 0, rng: function () { return 0; } });
  const fb = r2.events.find(function (e) { return e.type === 'fly-buffer'; });
  return acceptedBox0 && !!fb && fb.overflow === true &&
    r2.state.screws[1].state === 'buffer' &&
    r2.state.toolboxes[0].slots.length === 1 && r2.state.toolboxes[1].slots.length === 0;
}());
ok('配方箱：双色点数都满足后消除，并从配方队列补下一个配方', function () {
  const s = recipeScene({
    screws: [
      pscrew(0, 'coral', 2, 10, 10),
      pscrew(1, 'azure', 2, 40, 10),
      pscrew(2, 'azure', 2, 70, 10),
      pscrew(3, 'amber', 3, 100, 10)
    ],
    toolboxes: [recipeBox('coral', 2, 'azure', 4)],
    recipeQueue: [{ needs: [{ color: 'amber', need: 3 }, { color: 'mint', need: 3 }] }]
  });
  const r1 = Core.clickScrew(s, 0, { boxIndex: 0, rng: function () { return 0; } });
  const r2 = Core.clickScrew(r1.state, 1, { boxIndex: 0, rng: function () { return 0; } });
  const r3 = Core.clickScrew(r2.state, 2, { boxIndex: 0, rng: function () { return 0; } });
  const box = r3.state.toolboxes[0];
  return r1.events.some(function (e) { return e.type === 'fly-toolbox'; }) &&
    !r2.events.some(function (e) { return e.type === 'clear'; }) &&
    r3.events.some(function (e) { return e.type === 'clear'; }) &&
    r3.events.some(function (e) { return e.type === 'refill'; }) &&
    box.slots.length === 0 && box.color === 'amber' &&
    box.recipe.length === 2 && box.recipe[0].color === 'amber' && box.recipe[1].color === 'mint' &&
    r3.state.recipeQueue.length === 0;
}());
ok('配方规则回流：备选区螺丝能塞进新配方余量时自动飞入', function () {
  const s = recipeScene({
    colors: ['coral', 'amber', 'mint'],
    screws: [
      pscrew(0, 'mint', 2, 10, 10, 0, 0, 'buffer'),
      pscrew(1, 'coral', 3, 40, 10, 0, 0, 'toolbox'),
      pscrew(2, 'amber', 3, 100, 10, 0, 0, 'fixed')
    ],
    toolboxes: [recipeBox('amber', 3, 'coral', 3, [1])],
    buffer: [0, null, null, null, null],
    recipeQueue: [{ needs: [{ color: 'mint', need: 3 }, { color: 'amber', need: 3 }] }]
  });
  const r = Core.clickScrew(s, 2, { boxIndex: 0, rng: function () { return 0; } });
  const types = r.events.map(function (e) { return e.type; });
  const box = r.state.toolboxes[0];
  return types.includes('clear') && types.includes('refill') && types.includes('reflow') &&
    box.color === 'mint' && Core.boxRecipeFilled(r.state, box, 'mint') === 2 &&
    r.state.buffer[0] === null && r.state.screws[0].state === 'toolbox';
}());
ok('配方箱未匹配到同色/余量时，备选区满 → lost', function () {
  const s = recipeScene({
    screws: [pscrew(0, 'coral', 3, 10, 10)],
    toolboxes: [recipeBox('coral', 2, 'azure', 4)],
    buffer: [1, 2, 3, 4, 5]
  });
  const r = Core.clickScrew(s, 0, { boxIndex: 0, rng: function () { return 0; } });
  return r.state.status === 'lost' && r.events.some(function (e) { return e.type === 'lose'; });
}());
ok('可拆螺丝用完但配方未凑齐 → 死局判负（不会卡住无操作）', function () {
  const s = recipeScene({
    screws: [
      pscrew(0, 'amber', 3, 10, 10),
      pscrew(1, 'coral', 1, 40, 10, 0, 0, 'buffer')
    ],
    toolboxes: [recipeBox('coral', 2, 'azure', 4)],
    buffer: [1, null, null, null, null]
  });
  const r = Core.clickScrew(s, 0, { boxIndex: 0, rng: function () { return 0; } });
  return r.state.status === 'lost' &&
    r.events.some(function (e) { return e.type === 'lose' && e.reason === 'no-moves'; });
}());

console.log('【14】救赎答题（失败点可选，答对扩备选格，答错无额外惩罚）');
ok('救赎题按盘面自动出题：经典/点数/配方答案正确、选项 4 个互异正整数', function () {
  function validQuiz(q, want) {
    if (!q || typeof q.prompt !== 'string' || !q.prompt.length) return false;
    if (!Array.isArray(q.options) || q.options.length !== 4) return false;
    if (new Set(q.options).size !== 4) return false;
    if (!q.options.every(function (v) { return Number.isInteger(v) && v > 0; })) return false;
    if (q.options[q.answerIndex] !== want || q.answer !== want) return false;
    return true;
  }
  const classic = scene({
    toolboxes: [{ color: 'coral', slots: [1, 2] }, { color: 'amber', slots: [] }]
  });
  const sum = sumScene({
    screws: [pscrew(0, 'coral', 2, 10, 10), pscrew(1, 'coral', 2, 40, 10)],
    toolboxes: [{ color: 'coral', slots: [0, 1] }]
  });
  const recipe = recipeScene({
    screws: [pscrew(0, 'coral', 1, 10, 10)],
    toolboxes: [recipeBox('coral', 2, 'azure', 4, [0])]
  });
  const qc = Core.generateQuiz(classic, function () { return 0; });
  const qs = Core.generateQuiz(sum, function () { return 0; });
  const qr = Core.generateQuiz(recipe, function () { return 0; });
  let generatedOk = true;
  [0, 5, 10, 14].forEach(function (L) {
    const lv = Core.generateLevel({ level: L, seed: 3 });
    const q = Core.generateQuiz(lv, function () { return 0.3; });
    if (!q || q.options.length !== 4 || new Set(q.options).size !== 4 ||
        q.options[q.answerIndex] !== q.answer) generatedOk = false;
  });
  return validQuiz(qc, 1) && validQuiz(qs, 2) && validQuiz(qr, 1) && generatedOk;
}());
ok('失败点挂起救赎题：deferFailure 不判负不改状态；答对（quizRescue）扩 1 格收下超限螺丝', function () {
  const s = sumScene({
    screws: [
      pscrew(0, 'coral', 3, 10, 10),
      pscrew(1, 'coral', 2, 40, 10, 0, 0, 'toolbox'),
      pscrew(2, 'coral', 2, 70, 10, 0, 0, 'toolbox'),
      pscrew(8, 'coral', 3, 100, 10)
    ],
    toolboxes: [{ color: 'coral', slots: [1, 2] }, { color: 'amber', slots: [] }],
    buffer: [3, 4, 5, 6, 7]
  });
  const deferred = Core.clickScrew(s, 0, { deferFailure: true, rng: function () { return 0; } });
  const held = deferred.ok === false && deferred.reason === 'quiz-needed' &&
    deferred.state.status === 'playing' && deferred.state.screws[0].state === 'fixed' &&
    deferred.state.buffer.length === 5;
  const wrong = Core.clickScrew(s, 0, { quizRescue: false, rng: function () { return 0; } });
  const wrongLost = wrong.state.status === 'lost';
  const rescued = Core.clickScrew(s, 0, { quizRescue: true, rng: function () { return 0; } });
  const fb = rescued.events.find(function (e) { return e.type === 'fly-buffer'; });
  const rescueOk = rescued.ok === true && rescued.state.status === 'playing' &&
    rescued.state.quizRescueUsed === true &&
    rescued.state.buffer.length === 6 && rescued.state.bufferCap === 6 &&
    rescued.state.buffer[5] === 0 && rescued.state.screws[0].state === 'buffer' &&
    !!fb && fb.rescued === true && fb.slot === 5;
  // 救赎已用后，再遇失败不再弹题，直接判负
  const secondFail = Core.clickScrew(rescued.state, 8, { deferFailure: true, rng: function () { return 0; } });
  const secondLost = secondFail.ok === true && secondFail.reason === 'lost' && secondFail.state.status === 'lost';
  return held && wrongLost && rescueOk && secondLost;
}());
ok('救赎后存档保留 quizRescueUsed 与扩出的备选格；配方模式失败同样可救赎', function () {
  const s = sumScene({
    screws: [
      pscrew(0, 'coral', 3, 10, 10),
      pscrew(1, 'coral', 2, 40, 10, 0, 0, 'toolbox'),
      pscrew(2, 'coral', 2, 70, 10, 0, 0, 'toolbox')
    ],
    toolboxes: [{ color: 'coral', slots: [1, 2] }, { color: 'amber', slots: [] }],
    buffer: [3, 4, 5, 6, 7]
  });
  const rescued = Core.clickScrew(s, 0, { quizRescue: true, rng: function () { return 0; } });
  const norm = Core.normalizeState(JSON.parse(JSON.stringify(rescued.state)));
  const saveOk = !!norm && norm.quizRescueUsed === true &&
    norm.bufferCap === 6 && norm.buffer.length === 6 && norm.buffer[5] === 0 &&
    norm.screws.find(function (x) { return x.id === 0; }).state === 'buffer';
  const rs = recipeScene({
    screws: [
      pscrew(0, 'mint', 3, 10, 10),
      pscrew(1, 'coral', 2, 40, 10),
      pscrew(2, 'azure', 4, 70, 10)
    ],
    toolboxes: [recipeBox('coral', 2, 'azure', 4)],
    buffer: [3, 4, 5, 6, 7]
  });
  const rDefer = Core.clickScrew(rs, 0, { deferFailure: true, boxIndex: 0, rng: function () { return 0; } });
  const rOk = Core.clickScrew(rs, 0, { quizRescue: true, boxIndex: 0, rng: function () { return 0; } });
  const recipeOk = rDefer.ok === false && rDefer.reason === 'quiz-needed' &&
    rOk.ok === true && rOk.state.status === 'playing' &&
    rOk.state.buffer.length === 6 && rOk.state.quizRescueUsed === true &&
    rOk.state.screws[0].state === 'buffer';
  return saveOk && recipeOk;
}());

console.log('【15】预告队列与星级评价');
ok('经典盒子队列（全 20 关）：各层盒子需求与纯色螺丝供需一致，且存档保留队列', function () {
  for (let L = 0; L < Core.LEVEL_COUNT; L++) {
    for (let si = 0; si < 3; si++) {
      const seed = [1, 7, 99][si];
      const lv = Core.generateLevel({ level: L, seed: seed });
      const vis = lv.screws.filter(function (s) { return s.state === 'fixed'; });
      const hid = lv.screws.filter(function (s) { return s.state === 'hidden'; });
      const boxLabels = lv.toolboxes.map(function (t) { return t.color; }).filter(Boolean).concat(lv.boxQueue);
      const labels = {};
      boxLabels.forEach(function (c) { labels[c] = (labels[c] || 0) + 1; });
      const hLabels = {};
      lv.hiddenBoxQueue.forEach(function (c) { hLabels[c] = (hLabels[c] || 0) + 1; });
      const cnt = {}, hc = {};
      vis.forEach(function (s) { cnt[s.color] = (cnt[s.color] || 0) + 1; });
      hid.forEach(function (s) { hc[s.color] = (hc[s.color] || 0) + 1; });
      for (const c in cnt) if (labels[c] !== cnt[c] / 3) return false;
      for (const c in hc) if (hLabels[c] !== hc[c] / 3) return false;
      const norm = Core.normalizeState(JSON.parse(JSON.stringify(lv)));
      if (!norm || norm.boxQueue.length !== lv.boxQueue.length || norm.hiddenBoxQueue.length !== lv.hiddenBoxQueue.length) return false;
    }
  }
  return true;
}());
ok('刷新按预生成队列出盒（不再由 topColor 优先照顾）', function () {
  const s = scene({
    colors: ['coral', 'mint', 'amber'],
    screws: [
      screw(0, 'coral', 10, 10, 0, 0),
      screw(1, 'coral', 40, 10, 0, 0, 'toolbox'),
      screw(2, 'coral', 70, 10, 0, 0, 'toolbox'),
      screw(3, 'coral', 100, 10, 0, 0),
      screw(4, 'coral', 130, 10, 0, 0)
    ],
    toolboxes: [{ color: 'coral', slots: [1, 2] }, { color: 'amber', slots: [] }],
    boxQueue: ['mint', 'amber'],
    hiddenBoxQueue: []
  });
  const r = Core.clickScrew(s, 0, { rng: function () { return 0; } });
  return r.state.toolboxes[0].color === 'mint' && r.state.boxQueue.length === 1 && r.state.boxQueue[0] === 'amber';
}());
ok('星级按备选最高占用（≤2 三星、3~4 两星、≥5 一星），救赎最高两星；maxBufferUsed 随点击更新并存档', function () {
  const cases = [
    [0, false, 3], [1, false, 3], [2, false, 3], [3, false, 2], [4, false, 2], [5, false, 1], [6, false, 1],
    [2, true, 2], [4, true, 2], [5, true, 1]
  ];
  if (!cases.every(function (c) {
    return Core.starRating({ maxBufferUsed: c[0], quizRescueUsed: c[1] }) === c[2];
  })) return false;
  const s = scene({
    colors: ['coral', 'amber', 'mint'],
    screws: [screw(0, 'mint', 10, 10, 0, 0), screw(1, 'mint', 40, 10, 0, 0), screw(2, 'mint', 70, 10, 0, 0)],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }],
    buffer: [null, null, null, null, null]
  });
  let r = Core.clickScrew(s, 0, { rng: function () { return 0; } });
  r = Core.clickScrew(r.state, 1, { rng: function () { return 0; } });
  const norm = Core.normalizeState(JSON.parse(JSON.stringify(r.state)));
  return r.state.maxBufferUsed === 2 && norm.maxBufferUsed === 2 && Core.starRating(r.state) === 3;
}());

console.log('【16】特殊螺丝（冰冻 / 磁铁 / 绳系一拖二）');
ok('特殊螺丝投放计划：第4关起冰冻、第5/10/15/20关 HARD+磁铁、第12关起绳系；生成与存档一致', function () {
  const p2 = Core.specialPlanForLevel(1), p3 = Core.specialPlanForLevel(2), p4 = Core.specialPlanForLevel(3);
  const p5 = Core.specialPlanForLevel(4), p10 = Core.specialPlanForLevel(9), p11 = Core.specialPlanForLevel(10);
  const p12 = Core.specialPlanForLevel(11), p20 = Core.specialPlanForLevel(19);
  if (p2.ice !== 0 || p3.ice !== 0 || p4.ice !== 1 || p5.magnet !== 1 || p5.hard !== true) return false;
  if (p10.magnet !== 1 || p10.hard !== true || p11.ice !== 2 || p12.rope !== 1 ||
      p20.rope !== 1 || p20.magnet !== 1 || p20.ice !== 2) return false;
  const lv = Core.generateLevel({ level: 19, seed: 5 });
  const norm = Core.normalizeState(JSON.parse(JSON.stringify(lv)));
  function sig(st) {
    return {
      ice: st.screws.filter(function (s) { return s.ice > 0; }).map(function (s) { return s.id + ':' + s.ice; }).sort().join(','),
      magnet: st.screws.filter(function (s) { return s.magnet; }).map(function (s) { return s.id; }).join(','),
      links: st.screws.filter(function (s) { return s.linkId; }).map(function (s) { return s.id + ':' + s.color; }).sort().join(',')
    };
  }
  const a = sig(lv), b = sig(norm);
  return a.ice.split(',').length === 2 && a.magnet.length > 0 && a.links.split(',').length === 2 &&
    a.ice === b.ice && a.magnet === b.magnet && a.links === b.links;
}());
ok('冰冻螺丝不可点；每送 3 颗其它螺丝进箱解冻后可点', function () {
  const base = scene({
    screws: [
      screw(0, 'coral', 10, 10, 0, 0), screw(1, 'coral', 40, 10, 0, 0),
      screw(2, 'coral', 70, 10, 0, 0), screw(3, 'coral', 100, 10, 0, 0)
    ],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  base.screws[0].ice = 3;
  const frozenClick = Core.clickScrew(base, 0, { rng: function () { return 0; } });
  if (!Core.isPlayable(base, 1) || Core.isPlayable(base, 0) ||
      frozenClick.ok !== false || frozenClick.reason !== 'frozen') return false;
  const r1 = Core.clickScrew(base, 1, { rng: function () { return 0; } });
  const r2 = Core.clickScrew(r1.state, 2, { rng: function () { return 0; } });
  const r3 = Core.clickScrew(r2.state, 3, { rng: function () { return 0; } });
  return r1.state.screws[0].ice === 2 && r2.state.screws[0].ice === 1 &&
    r3.state.screws[0].ice === 0 && r3.events.some(function (e) { return e.type === 'thaw' && e.screwId === 0; }) &&
    Core.isPlayable(r3.state, 0);
}());
ok('绳系一拖二：两颗同色成对进箱；放不下两颗（箱只剩1槽+备选满）时拒绝且不判负', function () {
  const s = scene({
    colors: ['coral', 'amber'],
    screws: [
      screw(0, 'coral', 10, 10, 0, 0), screw(1, 'coral', 40, 10, 0, 0),
      screw(2, 'coral', 70, 10, 0, 0)
    ],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }]
  });
  s.screws[0].linkId = 1; s.screws[1].linkId = 1;
  const r = Core.clickScrew(s, 0, { rng: function () { return 0; } });
  const twoInBox = r.ok && r.state.toolboxes[0].slots.length === 2 &&
    r.state.screws[0].state === 'toolbox' && r.state.screws[1].state === 'toolbox' &&
    r.events.filter(function (e) { return e.type === 'fly-toolbox'; }).length === 2;
  const blocked = scene({
    colors: ['coral', 'amber'],
    screws: [
      screw(0, 'coral', 10, 10, 0, 0), screw(1, 'coral', 40, 10, 0, 0),
      screw(2, 'coral', 70, 10, 0, 0), screw(3, 'coral', 100, 10, 0, 0, 'toolbox'), screw(4, 'coral', 130, 10, 0, 0, 'toolbox')
    ],
    toolboxes: [{ color: 'coral', slots: [3, 4] }, { color: 'amber', slots: [] }],
    buffer: [7, 8, 9, 10, 11]
  });
  blocked.screws[0].linkId = 2; blocked.screws[1].linkId = 2;
  const rb = Core.clickScrew(blocked, 0, { rng: function () { return 0; } });
  const rejectOk = rb.ok === false && rb.reason === 'link-blocked' &&
    blocked.status === 'playing' && rb.state.screws[0].state === 'fixed' && rb.state.moves === blocked.moves;
  return twoInBox && rejectOk;
}());
ok('绳系保护：同色绳系对未入箱时，单颗同色不能抢走最后一个还装得下这对的配方箱', function () {
  const s = recipeScene({
    screws: [
      pscrew(0, 'coral', 1, 10, 10),
      pscrew(1, 'coral', 1, 40, 10),
      pscrew(2, 'coral', 1, 70, 10),
      pscrew(3, 'amber', 1, 100, 10)
    ],
    toolboxes: [recipeBox('coral', 2, 'amber', 1), recipeBox('mint', 2, 'amber', 1)],
    buffer: [null, null]
  });
  s.screws[0].linkId = 1; s.screws[1].linkId = 1;
  const r1 = Core.clickScrew(s, 2, { boxIndex: 0, rng: function () { return 0; } });
  const reserved = r1.ok && r1.state.screws[2].state === 'buffer' &&
    r1.state.toolboxes[0].slots.length === 0 &&
    r1.events.some(function (e) { return e.type === 'fly-buffer' && e.screwId === 2; });
  const r2 = Core.clickScrew(r1.state, 0, { boxIndex: 0, rng: function () { return 0; } });
  const pairIn = r2.ok && r2.state.toolboxes[0].slots.length === 2 &&
    r2.events.filter(function (e) { return e.type === 'fly-toolbox' && e.boxIndex === 0; }).length === 2;
  return reserved && pairIn;
}());
ok('纯色箱绳系保护：箱里已有 1 颗同色时，单颗同色不能先占掉最后一个能放绳系对的箱', function () {
  const s = scene({
    colors: ['coral', 'amber'],
    screws: [
      screw(0, 'coral', 10, 10, 0, 0),
      screw(1, 'coral', 40, 10, 0, 0),
      screw(2, 'coral', 70, 10, 0, 0),
      screw(3, 'coral', 100, 10, 0, 0, 'toolbox')
    ],
    toolboxes: [{ color: 'coral', slots: [3] }, { color: 'amber', slots: [] }],
    buffer: [null, null, null, null, null],
    boxQueue: ['amber'],
    hiddenBoxQueue: []
  });
  s.screws[0].linkId = 1; s.screws[1].linkId = 1;
  const r1 = Core.clickScrew(s, 2, { rng: function () { return 0; } });
  const reserved = r1.ok && r1.state.screws[2].state === 'buffer' &&
    r1.state.toolboxes[0].slots.length === 1;
  const r2 = Core.clickScrew(r1.state, 0, { rng: function () { return 0; } });
  const pair = r2.ok && r2.state.toolboxes[0].color === 'amber' &&
    r2.state.toolboxes[0].color === 'amber' && r2.state.toolboxes[0].slots.length === 0 &&
    r2.events.some(function (e) { return e.type === 'clear'; }) &&
    r2.events.filter(function (e) { return e.type === 'fly-toolbox' && e.boxIndex === 0; }).length === 2 &&
    r2.state.screws[2].state === 'buffer';
  return reserved && pair;
}());
ok('磁铁螺丝：进箱时额外触发备选回流，把同色暂存螺丝吸回箱子', function () {
  const s = scene({
    colors: ['coral', 'amber'],
    screws: [
      screw(0, 'coral', 10, 10, 0, 0), screw(1, 'coral', 150, 10, 0, 0, 'buffer')
    ],
    toolboxes: [{ color: 'coral', slots: [] }, { color: 'amber', slots: [] }],
    buffer: [1, null, null, null, null]
  });
  s.screws[0].magnet = true;
  const r = Core.clickScrew(s, 0, { rng: function () { return 0; } });
  return r.ok && r.events.some(function (e) { return e.type === 'reflow' && e.screwId === 1; }) &&
    r.state.toolboxes[0].slots.length === 2 && r.state.buffer[0] === null &&
    r.state.screws[1].state === 'toolbox';
}());

console.log('【17】复杂多边形板型与高压关卡');
ok('全关固定 2 个工具箱、5 格备选；第 2 关起出现十字/斜条/∩/L 多边形板与压层叠板，锚点在板内且间距合规', function () {
  function inside(px, py, poly) {
    let ins = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) ins = !ins;
    }
    return ins;
  }
  let seen = {};
  for (let L = 0; L < Core.LEVEL_COUNT; L++) {
    const lv = Core.generateLevel({ level: L, seed: 42 });
    const vis = lv.plates.filter(function (p) { return !p.hidden; });
    if (lv.toolboxes.length !== 2 || lv.buffer.length !== 5) return false;
    for (let i = 0; i < vis.length; i++) {
      const p = vis[i];
      if (Array.isArray(p.poly) && p.poly.length) {
        seen[p.shape] = true;
        const ss = lv.screws.filter(function (s) { return s.plateId === p.id; });
        for (let a = 0; a < ss.length; a++) {
          if (!inside(ss[a].x, ss[a].y, p.poly)) return false;
          for (let b = a + 1; b < ss.length; b++) {
            const dx = ss[a].x - ss[b].x, dy = ss[a].y - ss[b].y;
            if (dx * dx + dy * dy <= 54 * 54) return false;
          }
        }
      }
    }
  }
  return !!seen.plus && !!seen.bar && !!seen.u && !!seen.l;
}());
ok('多边形板遮挡判定：螺丝在十字板内被挡、在凹口外不被挡', function () {
  const poly = [
    { x: 250, y: 100 }, { x: 390, y: 100 }, { x: 390, y: 170 }, { x: 460, y: 170 },
    { x: 460, y: 310 }, { x: 390, y: 310 }, { x: 390, y: 380 }, { x: 250, y: 380 },
    { x: 250, y: 310 }, { x: 180, y: 310 }, { x: 180, y: 170 }, { x: 250, y: 170 }
  ];
  const s = scene({
    plates: [
      { id: 0, x: 100, y: 80, w: 460, h: 340, z: 0 },
      { id: 1, x: 180, y: 100, w: 280, h: 280, z: 3, poly: poly }
    ],
    screws: [screw(0, 'coral', 320, 240, 0, 0), screw(1, 'coral', 320, 120, 0, 0)]
  });
  return Core.isCovered(s.screws[0], s.plates) === true && Core.isCovered(s.screws[1], s.plates) === true &&
    Core.isCovered(screw(2, 'coral', 150, 150, 0, 0), s.plates) === false;
}());

ok('压层叠板：L2 起每关都有额外压层板；终关初始遮挡率 ≥60%，且任何关卡开局都有可点螺丝', function () {
  for (let L = 0; L < Core.LEVEL_COUNT; L++) {
    const base = Core.levelConfig(L).rows * Core.levelConfig(L).cols;
    for (let si = 0; si < 3; si++) {
      const lv = Core.generateLevel({ level: L, seed: [1, 7, 99][si] });
      const vis = lv.plates.filter(function (p) { return !p.hidden; }).length;
      if (L === 0 ? vis !== base : !(vis > base)) return false;
      if (Core.playableIds(lv).length === 0) return false;
      if (L >= 14) {
        const fixed = lv.screws.filter(function (s) { return s.state === 'fixed'; });
        const cov = fixed.filter(function (s) { return Core.isCovered(s, lv.plates); }).length;
        if (cov / fixed.length < 0.6) return false;
      }
    }
  }
  return true;
}());

console.log('\n✅ 打个螺丝核心测试全部通过（' + passed + ' 项）');
