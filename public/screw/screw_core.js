'use strict';

/*
 * 打个螺丝 · 规则核心（纯逻辑，无 DOM、无引擎依赖）
 *
 * 设计要点（来自 Day1 复刻踩坑）：
 *  - 遮挡按「螺丝粒度」用圆-矩形相交判定，只锁被压住的那颗，不锁整块板。
 *  - 备选区（buffer）在工具箱刷出新颜色后必须「递归回流」，否则中后期必死局。
 *  - 颜色种类 > 工具箱数量，才会产生「先把某色停进备选区等待」的策略压力。
 *
 * 双引用：Node 端 module.exports；浏览器端 window.ScrewCore。
 * 不可变状态机：clickScrew / 各操作方法不修改入参，返回全新 state + events 供动画消费。
 * 关卡可复现：seed 决定板子/螺丝布局；工具箱刷新颜色用可注入 rng，测试可传固定序列。
 */
(function exposeScrewCore(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ScrewCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createScrewCore() {
  const COLORS = ['coral', 'amber', 'mint', 'azure', 'violet', 'rose', 'lime'];
  const COLOR_CN = { coral: '红', amber: '橙', mint: '黄', azure: '青', violet: '蓝', rose: '紫', lime: '粉' };
  function colorNameForQuiz(color) { return COLOR_CN[color] || '该色'; }
  const DEFAULT_COLOR_COUNT = 7;   // 颜色种类
  const TOOLBOX_COUNT = 4;         // 工具箱数量
  const BOX_CAPACITY = 3;          // 每箱集满 3 颗消除
  const BUFFER_CAPACITY = 5;       // 备选区 5 格
  const SCREWS_PER_PLATE = 3;      // 每板最多 3 颗（横梁可为 1~2 颗）
  // 板型规则：block 方块板 / beam 横板（常见左中右 3 颗，剩侧边一颗时绕它垂挂）/ plank 竖板
  const SHAPE_RULES = {
    block: { minScrews: 2, maxScrews: 3 },
    beam: { minScrews: 1, maxScrews: 3 },
    plank: { minScrews: 2, maxScrews: 3 },
    // 参考现成高难关的复杂板型（多边形）：十字、斜长条、∩ 形、L 形
    plus: { minScrews: 5, maxScrews: 8 },
    bar: { minScrews: 3, maxScrews: 4 },
    u: { minScrews: 4, maxScrews: 5 },
    l: { minScrews: 4, maxScrews: 5 }
  };
  const COMPLEX_SHAPES = ['plus', 'bar', 'u', 'l'];
  // 与渲染层 / IcedSoul 一致：逻辑坐标 720×1280 空间下螺丝半径 24。
  const SCREW_RADIUS = 24;
  // 布局区（照 IcedSoul levelData.js）：顶部工具箱 0~240、备选区 240~380、主游戏区 400~1240。
  const PLAY_LEFT = 50, PLAY_RIGHT = 670, PLAY_TOP = 410, PLAY_BOTTOM = 1252;
  const DEFAULT_ROWS = 7;
  const DEFAULT_COLS = 3;

  /*
   * 关卡递进曲线（来自《打个螺丝》团队复盘：第1关秒过给正反馈，随后难度断崖，
   * 之后靠「乱中有序」布局 + 参数收紧 + 保底解锁制造拉扯感）。
   * 每关参数：rows/cols=板规模, colorCount=颜色数, toolboxCount=箱数, bufferCap=备选格,
   *           rescueAt=可操作螺丝低于该阈值时解锁隐藏层（保底，避免"看似无解"）。
   * 约束：colorCount > toolboxCount（策略压力）；颜色袋每色可被3整除（可解）。
   */
  const LEVELS = [
    { rows: 2, cols: 3, colorCount: 3, toolboxCount: 2, bufferCap: 5, rescueAt: 0 },   // 1 经典入门（6 板）
    { rows: 3, cols: 3, colorCount: 4, toolboxCount: 2, bufferCap: 5, rescueAt: 0 },   // 2 断崖 + 大板型
    { rows: 3, cols: 3, colorCount: 5, toolboxCount: 2, bufferCap: 5, rescueAt: 0 },   // 3 点数入门
    { rows: 3, cols: 4, colorCount: 5, toolboxCount: 2, bufferCap: 5, rescueAt: 4 },   // 4 冰冻
    { rows: 4, cols: 3, colorCount: 6, toolboxCount: 2, bufferCap: 5, rescueAt: 4 },   // 5 HARD + 磁铁
    { rows: 4, cols: 3, colorCount: 6, toolboxCount: 2, bufferCap: 5, rescueAt: 4 },   // 6 点数 7
    { rows: 4, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 5 },   // 7
    { rows: 4, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 5 },   // 8 双色配方入门
    { rows: 4, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 5 },   // 9
    { rows: 4, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 5 },   // 10 HARD + 磁铁
    { rows: 5, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 6 },   // 11 冰冻×2
    { rows: 5, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 6 },   // 12 绳系一拖二
    { rows: 5, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 6 },   // 13
    { rows: 5, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 6 },   // 14
    { rows: 5, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 6 },   // 15 HARD + 磁铁
    { rows: 5, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 7 },   // 16
    { rows: 5, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 7 },   // 17
    { rows: 5, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 7 },   // 18
    { rows: 5, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 7 },   // 19
    { rows: 5, cols: 4, colorCount: 7, toolboxCount: 2, bufferCap: 5, rescueAt: 8 }    // 20 HARD + 磁铁
  ];
  const LEVEL_COUNT = LEVELS.length;

  /*
   * 数学规则（第 6 关起渐入）：点数凑数箱
   *  - 前 5 关（索引 0~4）保持经典规则：同色 3 颗消除。
   *  - 第 6 关起（索引 5+）：每颗螺丝带点数 1~3，同色工具箱要「刚好凑满目标点数」才消除；
   *    放进去会超出的螺丝不能进箱，只能去备选区（备选满则失败）。
   *  - 目标点数随关卡：第 6~9 关凑 6，第 10~14 关凑 7，第 15~20 关凑 8。
   *  - 可解性：生成时按「颜色 + 目标点数」整组构造每颗螺丝的点数，按层（可见/隐藏）各自成组；
   *    每个颜色每层的总点数都是目标点数的整数倍，且可按组恰好凑完。
   */
  const SUM_FROM_LEVEL = 2;
  const RECIPE_FROM_LEVEL = 2;   // 仅保留常量供旧存档/显式 rule:'recipe' 兼容；自动流程统一纯色箱
  function sumTargetForLevel(levelIndex) {
    return 0;   // 自动流程只走纯色箱（同色 3 颗消除），不再自动切点数/混色配方
  }

  /**
   * 特殊螺丝投放计划（晚关渐入、每 5 关一类节奏）：
   * - 冰冻螺丝：第 7 关起每关 1 颗（第 15 关起 2 颗）；需送出 3 颗其它螺丝解冻；
   * - 磁铁彩蛋：第 10 / 15 / 20 关各 1 颗；放入箱子后会触发一次备选回流；
   * - 绳系一拖二：第 16 关起每关 1 对（同色两颗必须一起装箱或成对暂存）。
   */
  function specialPlanForLevel(levelIndex) {
    const lv = Number.isFinite(levelIndex) ? Math.max(0, Math.floor(levelIndex)) : 0;
    const hard = lv === 4 || lv === 9 || lv === 14 || lv === 19;
    return {
      ice: lv >= 3 ? (lv >= 10 ? 2 : 1) : 0,
      rope: lv >= 11 ? 1 : 0,
      magnet: hard ? 1 : 0,
      hard: hard
    };
  }

  function clamp(value, lo, hi) { return Math.max(lo, Math.min(hi, value)); }
  function levelConfig(index) {
    const i = clamp(Number.isFinite(index) ? Math.floor(index) : 0, 0, LEVEL_COUNT - 1);
    return LEVELS[i];
  }

  // mulberry32：轻量确定性 PRNG，seed 相同则序列相同。
  function makeRng(seed) {
    let a = (Number(seed) >>> 0) || 1;
    return function next() {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffled(list, rng) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  /** 重叠密度系数（0.3→1）：越往后板子越大、砖缝错位越夸张、上下叠压越深，遮挡变化更难一眼看清。 */
  function overlapDensity(levelIndex) {
    if (levelIndex < 0) return 0.55;
    return clamp(0.30 + levelIndex * 0.05, 0.30, 1);
  }

  /** 按关卡阶段挑板型：前期多横梁少竖板（先教会「拆螺丝→整条落下」），后期三型混搭。 */
  function pickShape(level, rng) {
    const lv = Number.isFinite(level) ? level : 6;
    if (lv >= 1) {
      const r = rng();
      if (lv <= 1) {
        if (r < 0.10) return 'plus';
        if (r < 0.34) return 'bar';
        if (r < 0.42) return 'u';
        if (r < 0.50) return 'l';
        if (r < 0.62) return 'beam';
        if (r < 0.78) return 'plank';
        return 'block';
      }
      if (lv <= 4) {
        if (r < 0.10) return 'plus';
        if (r < 0.34) return 'bar';
        if (r < 0.44) return 'u';
        if (r < 0.54) return 'l';
        if (r < 0.66) return 'beam';
        if (r < 0.82) return 'plank';
        return 'block';
      }
      if (lv <= 8) {
        if (r < 0.18) return 'plus';
        if (r < 0.44) return 'bar';
        if (r < 0.56) return 'u';
        if (r < 0.68) return 'l';
        if (r < 0.78) return 'beam';
        if (r < 0.86) return 'plank';
        return 'block';
      }
      if (r < 0.24) return 'plus';
      if (r < 0.50) return 'bar';
      if (r < 0.64) return 'u';
      if (r < 0.78) return 'l';
      if (r < 0.86) return 'beam';
      if (r < 0.92) return 'plank';
      return 'block';
    }
    const beamChance = lv <= 0 ? 0.42 : 0.26;
    const plankChance = lv <= 0 ? 0 : 0.2;
    const r = rng();
    if (r < beamChance) return 'beam';
    if (r < beamChance + plankChance) return 'plank';
    return 'block';
  }

  function pickScrewCount(shape, rng) {
    if (shape === 'beam') {
      const r = rng();
      return r < 0.22 ? 1 : (r < 0.55 ? 2 : 3);
    }
    if (shape === 'plank') return rng() < 0.45 ? 2 : 3;
    if (shape === 'plus') return 5 + Math.floor(rng() * 4);   // 5~8
    if (shape === 'bar') return 3 + Math.floor(rng() * 2);     // 3~4
    if (shape === 'u' || shape === 'l') return 4 + Math.floor(rng() * 2); // 4~5
    return rng() < 0.16 ? 2 : 3;
  }

  function isComplexShape(shape) {
    return COMPLEX_SHAPES.indexOf(shape) >= 0;
  }

  /** 旋转局部点 (x,y) 并按需平移。 */
  function rotateLocal(x, y, angle) {
    const c = Math.cos(angle), s = Math.sin(angle);
    return { x: x * c - y * s, y: x * s + y * c };
  }

  /**
   * 生成参考高难关的复杂多边形板（相对板心的多边形与螺丝锚点）。
   * 锚点均满足：在本板多边形内、离边留 ≥24（螺丝半径）、相互间距 >56。
   */
  function buildComplexPlate(shape, count, gridW, gridH, rng, density) {
    const d = Number.isFinite(density) ? density : 0.6;
    if (shape === 'plus') {
      const S = clamp(gridW * (1.50 + 0.52 * d + rng() * 0.20), 295, 386);
      const a = S * 0.17, b = S / 2;
      const poly = [
        [-a, -b], [a, -b], [a, -a], [b, -a], [b, a], [a, a],
        [a, b], [-a, b], [-a, a], [-b, a], [-b, -a], [-a, -a]
      ].map(function (p) { return { x: p[0], y: p[1] }; });
      const reach = b - 30, mid = reach * 0.5;
      const slots = [
        { x: 0, y: 0 }, { x: reach, y: 0 }, { x: -reach, y: 0 }, { x: 0, y: reach }, { x: 0, y: -reach },
        { x: mid, y: 0 }, { x: -mid, y: 0 }, { x: 0, y: mid }, { x: 0, y: -mid }
      ];
      return { w: S, h: S, poly: poly, anchors: slots.slice(0, clamp(count, 5, 8)) };
    }
    if (shape === 'bar') {
      const L = clamp(gridW * (1.42 + 0.52 * d + rng() * 0.24), 285, 388);
      const T = clamp(62 + rng() * 8, 60, 70);
      const ang = (rng() < 0.5 ? 1 : -1) * Math.PI * (0.20 + rng() * 0.15);
      const hw = Math.abs(Math.cos(ang)) * L / 2 + Math.abs(Math.sin(ang)) * T / 2;
      const hh = Math.abs(Math.sin(ang)) * L / 2 + Math.abs(Math.cos(ang)) * T / 2;
      const corners = [[-L / 2, -T / 2], [L / 2, -T / 2], [L / 2, T / 2], [-L / 2, T / 2]]
        .map(function (p) { return rotateLocal(p[0], p[1], ang); });
      const frac = count >= 4 ? [-0.32, -0.107, 0.107, 0.32] : [-0.3, 0, 0.3];
      const anchors = frac.slice(0, count).map(function (f) { return rotateLocal(f * L, 0, ang); });
      return { w: hw * 2, h: hh * 2, poly: corners, anchors: anchors };
    }
    if (shape === 'u') {
      const W = clamp(gridW * (1.20 + 0.36 * d), 235, 334);
      const H = clamp(W * 0.82, 190, 262);
      const T = clamp(W * 0.24, 54, 64);
      const hw = W / 2, hh = H / 2;
      const poly = [
        [-hw, -hh], [hw, -hh], [hw, hh], [hw - T, hh], [hw - T, -hh + T],
        [-hw + T, -hh + T], [-hw + T, hh], [-hw, hh]
      ].map(function (p) { return { x: p[0], y: p[1] }; });
      const anchors = count >= 5
        ? [{ x: 0, y: -hh + T / 2 }, { x: -hw + T / 2, y: -hh + T / 2 }, { x: hw - T / 2, y: -hh + T / 2 }, { x: -hw + T / 2, y: hh - 30 }, { x: hw - T / 2, y: hh - 30 }]
        : [{ x: -hw + T / 2, y: -hh + T / 2 }, { x: hw - T / 2, y: -hh + T / 2 }, { x: -hw + T / 2, y: hh - 30 }, { x: hw - T / 2, y: hh - 30 }];
      return { w: W, h: H, poly: poly, anchors: anchors };
    }
    // L 形
    const W = clamp(gridW * (1.14 + 0.34 * d), 232, 326);
    const H = clamp(W, 225, 320);
    const T = clamp(W * 0.24, 54, 64);
    const hw = W / 2, hh = H / 2;
    const poly = [
      [-hw, -hh], [-hw + T, -hh], [-hw + T, hh - T], [hw, hh - T], [hw, hh], [-hw, hh]
    ].map(function (p) { return { x: p[0], y: p[1] }; });
    const anchors = count >= 5
      ? [{ x: -hw + T / 2, y: -hh + 30 }, { x: -hw + T / 2, y: 0 }, { x: -hw + T / 2, y: hh - T / 2 }, { x: 0, y: hh - T / 2 }, { x: hw - 32, y: hh - T / 2 }]
      : [{ x: -hw + T / 2, y: -hh + 30 }, { x: -hw + T / 2, y: hh - T / 2 }, { x: 0, y: hh - T / 2 }, { x: hw - 32, y: hh - T / 2 }];
    return { w: W, h: H, poly: poly, anchors: anchors.slice(0, count) };
  }

  /**
   * 调整各板螺丝数，使可见层总螺丝数可被 3 整除。
   * 颜色袋按 3 颗一组分配，可见层/隐藏层总数都必须是 3 的倍数，否则必剩零头无法通关。
   */
  function adjustCountsForTriples(plans, rng) {
    let total = plans.reduce(function (sum, p) { return sum + p.count; }, 0);
    let guard = 0;
    while (total % 3 !== 0 && guard++ < 200) {
      const need = total % 3;   // 1：优先减一颗；2：优先加一颗
      let dir = need === 2 ? 1 : -1;
      let candidates = [];
      plans.forEach(function (p, i) {
        if (p.locked) return;
        const rule = SHAPE_RULES[p.shape];
        if (dir > 0 ? p.count < rule.maxScrews : p.count > rule.minScrews) candidates.push(i);
      });
      if (!candidates.length) {
        dir = -dir;
        plans.forEach(function (p, i) {
          if (p.locked) return;
          const rule = SHAPE_RULES[p.shape];
          if (dir > 0 ? p.count < rule.maxScrews : p.count > rule.minScrews) candidates.push(i);
        });
      }
      if (!candidates.length) {
        // 极端情况：只剩锁定的板，也允许调它一次
        plans.forEach(function (p, i) {
          const rule = SHAPE_RULES[p.shape];
          if (dir > 0 ? p.count < rule.maxScrews : p.count > rule.minScrews) candidates.push(i);
        });
        if (!candidates.length) break;
      }
      const pick = candidates[Math.floor(rng() * candidates.length) % candidates.length];
      plans[pick].count += dir;
      total += dir;
    }
    return total;
  }

  /** 把 target 拆成 len 个 1~3 的点数（len 需满足 ceil(target/3) ≤ len ≤ target）。 */
  function randomParts(target, len, rng) {
    const parts = new Array(len).fill(1);
    let extra = target - len;
    let guard = 0;
    while (extra > 0 && guard++ < 500) {
      const i = Math.floor(rng() * len) % len;
      if (parts[i] < 3) { parts[i] += 1; extra -= 1; }
    }
    return shuffled(parts, rng);
  }

  /**
   * 点数模式下生成 count 颗螺丝的 {color, pip} 列表：
   * 按「完整 target 组」构造（每组同色、点数和 = target），组数尽量均匀分给各颜色；
   * 因此任一颜色在这批里的总点数都是 target 的整数倍，且可被完整凑完（数学可解）。
   */
  function buildSumPieces(colors, count, target, rng) {
    if (!count) return [];
    const minLen = Math.ceil(target / 3);
    const maxLen = Math.min(target, 5);
    const lengths = [];
    let left = count;
    let guard = 0;
    while (left > 0 && guard++ < 500) {
      const opts = [];
      for (let L = minLen; L <= Math.min(maxLen, left); L++) {
        const rest = left - L;
        if (rest === 0 || rest >= minLen) opts.push(L);
      }
      if (!opts.length) break;
      const L = opts[Math.floor(rng() * opts.length) % opts.length];
      lengths.push(L);
      left -= L;
    }
    const order = shuffled(colors, rng);
    const pieces = [];
    lengths.forEach(function (L, i) {
      const color = order[i % order.length];
      const parts = randomParts(target, L, rng);
      parts.forEach(function (pip) { pieces.push({ color: color, pip: pip }); });
    });
    return shuffled(pieces, rng);
  }

  /**
   * 跨色配方生成：把 count 颗螺丝拆成若干「双色配方」箱子。
   * 每个配方总点数 = target，包含 2 种颜色（两色需求点数相加 = target）。
   * 返回：
   *  - pieces：[{color, pip}] 全部螺丝（贴到棋盘用）；
   *  - recipes：[{ needs: [{color, need}, {color, need}] }] 每个箱子的配方需求。
   * 配方与螺丝来自同一批数据，因此整体供需平衡、按配方分配一定可凑完。
   */
  function buildRecipePieces(colors, count, target, rng) {
    if (!count) return { pieces: [], recipes: [] };
    const palette = colors.length >= 2 ? colors : COLORS;
    const minLen = Math.ceil(target / 3);
    const maxLen = Math.min(target, 5);
    const lengths = [];
    let left = count;
    let guard = 0;
    while (left > 0 && guard++ < 500) {
      const opts = [];
      for (let L = minLen; L <= Math.min(maxLen, left); L++) {
        const rest = left - L;
        if (rest === 0 || rest >= minLen) opts.push(L);
      }
      if (!opts.length) break;
      const L = opts[Math.floor(rng() * opts.length) % opts.length];
      lengths.push(L);
      left -= L;
    }
    const order = shuffled(palette, rng);
    const pieces = [];
    const recipes = [];
    lengths.forEach(function (L, i) {
      const c1 = order[i % order.length];
      const off = 1 + (Math.floor(rng() * (order.length - 1)) % Math.max(1, order.length - 1));
      const c2 = order[(i + off) % order.length];
      const pips = randomParts(target, L, rng);
      const marks = [];
      for (let j = 0; j < L; j++) marks.push(j === 0 ? 0 : (rng() < 0.5 ? 0 : 1));
      if (marks.every(function (m) { return m === 0; })) marks[Math.floor(rng() * L) % L] = 1;
      if (marks.every(function (m) { return m === 1; })) marks[Math.floor(rng() * L) % L] = 0;
      let need1 = 0, need2 = 0;
      for (let j = 0; j < L; j++) {
        if (marks[j] === 0) need1 += pips[j]; else need2 += pips[j];
        pieces.push({ color: marks[j] === 0 ? c1 : c2, pip: pips[j] });
      }
      recipes.push({ needs: [{ color: c1, need: need1 }, { color: c2, need: need2 }] });
    });
    return { pieces: shuffled(pieces, rng), recipes: shuffled(recipes, rng) };
  }

  /** 混色配方（无点数）：每箱 3 颗螺丝，配方是颜色搭配（2+1 或 1+1+1），所有螺丝 pip 固定为 1。 */
  function buildColorRecipePieces(colors, count, rng) {
    if (!count) return { pieces: [], recipes: [] };
    const recipes = [];
    const pieces = [];
    let remain = count;
    while (remain > 0) {
      const size = Math.min(3, remain);
      remain -= size;
      const order = shuffled(colors, rng);
      let needs;
      if (size === 3) {
        if (rng() < 0.62 || order.length < 3) needs = [{ color: order[0], need: 2 }, { color: order[1], need: 1 }];
        else needs = [{ color: order[0], need: 1 }, { color: order[1], need: 1 }, { color: order[2], need: 1 }];
      } else if (size === 2) {
        needs = [{ color: order[0], need: 1 }, { color: order[1], need: 1 }];
      } else {
        needs = [{ color: order[0], need: 1 }];
      }
      needs.forEach(function (n) {
        for (let k = 0; k < n.need; k++) pieces.push({ color: n.color, pip: 1 });
      });
      recipes.push({ needs: needs.map(function (n) { return { color: n.color, need: n.need }; }) });
    }
    return { pieces: shuffled(pieces, rng), recipes: shuffled(recipes, rng) };
  }

  function cloneRecipe(recipe) {
    if (!recipe || !Array.isArray(recipe.needs) || !recipe.needs.length) return null;
    return { needs: recipe.needs.map(function (n) { return { color: n.color, need: n.need }; }) };
  }

  function setBoxRecipe(box, recipe) {
    const cloned = cloneRecipe(recipe);
    box.slots = [];
    if (cloned) {
      box.recipe = cloned.needs;
      box.color = cloned.needs[0].color;
    } else {
      box.recipe = [];
      box.color = null;
    }
  }

  function makeRecipeBox(recipe) {
    const box = { color: null, slots: [], recipe: [] };
    setBoxRecipe(box, recipe);
    return box;
  }

  /** 经典规则：每个「同色 3 颗」组对应一个盒子颜色标签；贪心打散且相邻两盒不撞色（两个箱子同时在场颜色不重复）。 */
  function classicBoxLabels(colorBag, start, count, rng) {
    const pool = [];
    for (let i = start; i < start + count; i += 3) pool.push(colorBag[i]);
    const labels = [];
    let guard = 0;
    while (pool.length && guard++ < 500) {
      let idx = -1;
      for (let t = 0; t < 24; t++) {
        const k = Math.floor(rng() * pool.length) % pool.length;
        if (pool[k] !== labels[labels.length - 1] || pool.length === 1) { idx = k; break; }
      }
      if (idx < 0) idx = pool.findIndex(function (c) { return c !== labels[labels.length - 1]; });
      if (idx < 0) idx = 0;
      labels.push(pool.splice(idx, 1)[0]);
    }
    return labels;
  }

  /** 点数规则：某颜色本层总点数 / 目标点数 = 该颜色的盒子数量，生成可预告的盒子颜色队列。 */
  function pipsBoxLabels(colors, pieces, start, count, target, rng) {
    const totals = {};
    for (let i = start; i < start + count; i++) {
      const p = pieces[i];
      totals[p.color] = (totals[p.color] || 0) + p.pip;
    }
    const labels = [];
    colors.forEach(function (c) {
      const n = Math.round((totals[c] || 0) / target);
      for (let k = 0; k < n; k++) labels.push(c);
    });
    return shuffled(labels, rng);
  }

  /** 各板型的宽高（720×1280 逻辑空间）；按重叠密度放大板面：板宽/板高普遍超过格宽/格高，形成上下左右叠压。 */
  function plateSize(shape, count, gridW, gridH, rng, density) {
    const d = Number.isFinite(density) ? density : 0.6;
    if (shape === 'beam') {
      return {
        w: clamp(gridW * (1.40 + 0.48 * d + rng() * 0.22), 220, gridW * 2.3),
        h: clamp(gridH * (0.50 + rng() * 0.10), 58, 88)
      };
    }
    if (shape === 'plank') {
      const h = count >= 3
        ? clamp(gridH * (1.40 + 0.60 * d + rng() * 0.24), 210, gridH * 2.2)
        : clamp(gridH * (1.10 + 0.48 * d + rng() * 0.18), 165, gridH * 1.8);
      return { w: clamp(gridW * (0.55 + 0.20 * d), 112, gridW * 0.95), h: h };
    }
    return {
      w: clamp(gridW * (1.00 + 0.52 * d + rng() * 0.20), 200, gridW * 1.85),
      h: clamp(gridH * (1.05 + 0.50 * d + rng() * 0.22), 130, gridH * 1.9)
    };
  }

  /** 按板型/螺丝数摆放螺丝位：横板横向一排（1~3 颗）、竖板纵向、方块近中排布或上拱排。 */
  function screwSpotsFor(shape, count, plate, layout, rng) {
    const spots = [];
    function at(fx, fy) { spots.push({ x: plate.x + plate.w * fx, y: plate.y + plate.h * fy }); }
    if (shape === 'beam') {
      if (count <= 1) at(0.5, 0.5);
      else if (count === 2) { at(0.28, 0.5); at(0.72, 0.5); }
      else { at(0.2, 0.5); at(0.5, 0.5); at(0.8, 0.5); }   // 左 / 中 / 右
      return spots;
    }
    if (shape === 'plank') {
      if (count <= 2) { at(0.5, 0.28); at(0.5, 0.72); }
      else { at(0.5, 0.22); at(0.5, 0.5); at(0.5, 0.78); }
      return spots;
    }
    // 上拱排：两侧钉高于中线（中间钉在中线），只剩侧边一颗时会斜挂（约 55°~75°），
    // 与水平排的 90° 竖直垂下形成姿态变化。
    if (layout === 'arch') {
      function sideMid() { return clamp(0.31 + (rng() - 0.5) * 0.04, 0.28, 0.36); }
      if (count <= 2) {
        at(0.3, sideMid()); at(0.7, sideMid());
      } else {
        at(0.2, sideMid()); at(0.5, 0.5); at(0.8, sideMid());
      }
      return spots;
    }
    // block 水平排：近水平一排（带轻微上下抖动），配合单侧螺丝悬挂的物理直觉
    function yMid() { return clamp(0.5 + (rng() - 0.5) * 0.08, 0.42, 0.58); }
    if (count <= 2) {
      at(0.3, yMid()); at(0.7, yMid());
    } else {
      at(0.2, yMid()); at(0.5, yMid()); at(0.8, yMid());
    }
    return spots;
  }

  function deepClone(state) {
    return {
      seed: state.seed,
      level: state.level || 0,
      status: state.status,
      colors: state.colors.slice(),
      plates: state.plates.map(function (p) {
        const copy = Object.assign({}, p, { removed: !!p.removed, hidden: !!p.hidden });
        if (p.pivot) copy.pivot = { x: p.pivot.x, y: p.pivot.y };
        return copy;
      }),
      screws: state.screws.map(function (s) { return Object.assign({}, s); }),
      toolboxes: state.toolboxes.map(function (t) {
        const copy = Object.assign({}, t, { slots: t.slots.slice() });
        if (Array.isArray(t.recipe)) copy.recipe = t.recipe.map(function (n) { return { color: n.color, need: n.need }; });
        return copy;
      }),
      buffer: state.buffer.slice(),
      bufferCap: state.bufferCap || state.buffer.length,
      rescueAt: state.rescueAt || 0,
      rescueUsed: !!state.rescueUsed,
      rule: state.rule === 'sum' ? 'sum' : (state.rule === 'recipe' ? 'recipe' : 'classic'),
      target: Number.isFinite(state.target) ? state.target : 0,
      recipeQueue: Array.isArray(state.recipeQueue) ? state.recipeQueue.map(cloneRecipe).filter(Boolean) : [],
      hiddenRecipeQueue: Array.isArray(state.hiddenRecipeQueue) ? state.hiddenRecipeQueue.map(cloneRecipe).filter(Boolean) : [],
      boxQueue: Array.isArray(state.boxQueue) ? state.boxQueue.slice() : undefined,
      hiddenBoxQueue: Array.isArray(state.hiddenBoxQueue) ? state.hiddenBoxQueue.slice() : undefined,
      quizRescueUsed: !!state.quizRescueUsed,
      showPips: state.showPips === true,
      maxBufferUsed: Number.isFinite(state.maxBufferUsed) ? state.maxBufferUsed : 0,
      moves: state.moves
    };
  }

  // 渲染层棋盘可视区左右/顶部边界（底部允许垂出画布底边，视为自然垂到画外）。
  const SWING_CLIP = { left: 24, top: 372, right: 696 };

  /**
   * 单支点悬挂的目标角：重力把板中心（质心）拉到支点正下方。
   * 支点在左水平 → +90°；右上 → 负斜角；左上 → 正斜角（<90°）；偏下 → 略过垂（>90°）。
   */
  function hingeAngleFor(plate, pivot) {
    const cx = plate.x + plate.w / 2, cy = plate.y + plate.h / 2;
    const dx = cx - pivot.x, dy = cy - pivot.y;
    let angle = Math.PI / 2 - Math.atan2(dy, dx);
    while (angle > Math.PI) angle -= Math.PI * 2;
    while (angle <= -Math.PI) angle += Math.PI * 2;
    return angle;
  }

  /**
   * 以 pivot 为支点悬挂后，木板是否仍在左右与顶部可视范围内。
   * 底部不设限：垂到画布底边以下会被画布自然裁掉（只露固定螺丝一侧），符合“垂下来”的观感。
   */
  function hingeInsideClip(plate, pivot) {
    const cx = plate.x + plate.w / 2;
    if (Math.abs(pivot.x - cx) < 8) return true;       // 平衡不转
    const angle = hingeAngleFor(plate, pivot);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const pts = Array.isArray(plate.poly) && plate.poly.length ? plate.poly : [
      { x: plate.x, y: plate.y }, { x: plate.x + plate.w, y: plate.y },
      { x: plate.x, y: plate.y + plate.h }, { x: plate.x + plate.w, y: plate.y + plate.h }
    ];
    for (let i = 0; i < pts.length; i++) {
      const rx = pts[i].x - pivot.x, ry = pts[i].y - pivot.y;
      const x = pivot.x + rx * cos - ry * sin;
      const y = pivot.y + rx * sin + ry * cos;
      if (x < SWING_CLIP.left || x > SWING_CLIP.right || y < SWING_CLIP.top) return false;
    }
    return true;
  }

  /**
   * 生成一关。逻辑坐标固定 720×1280（与渲染层 / IcedSoul 一致）。
   * 布局：rows×cols 网格，每格一块板；板型分方块/横梁/竖板，每板 1~3 颗螺丝，
   * 尺寸随机 + 砖砌错位 + 抖动；每关至少一块横梁（单螺丝横梁拆掉唯一螺丝即整条落下）。
   * 可见层总螺丝数调整为 3 的倍数；颜色袋按「3 颗一组」轮转分配并整组打乱，保证可解。
   */
  function generateLevel(options) {
    const opts = options || {};
    const seed = Number.isFinite(opts.seed) ? opts.seed >>> 0 : 1;
    const rng = makeRng(seed);

    // 关卡参数：显式 options 优先，否则按 level 索引取配置，否则用默认（兼容旧调用）。
    const hasLevel = Number.isFinite(opts.level);
    const cfg = hasLevel ? levelConfig(opts.level) : null;
    const levelIndex = hasLevel ? clamp(Math.floor(opts.level), 0, LEVEL_COUNT - 1) : -1;
    const colorCount = clamp(opts.colorCount || (cfg && cfg.colorCount) || DEFAULT_COLOR_COUNT, 3, COLORS.length);
    const rows = clamp(opts.rows || (cfg && cfg.rows) || DEFAULT_ROWS, 1, 12);
    const cols = clamp(opts.cols || (cfg && cfg.cols) || DEFAULT_COLS, 1, 8);
    const toolboxCount = clamp(opts.toolboxCount || (cfg && cfg.toolboxCount) || TOOLBOX_COUNT, 2, COLORS.length - 1);
    const bufferCap = clamp(opts.bufferCap || (cfg && cfg.bufferCap) || BUFFER_CAPACITY, 2, 8);
    const rescueAt = hasLevel ? (cfg ? cfg.rescueAt : 0) : 0;
    const plateCount = rows * cols;
    // 规则模式：自动流程统一经典纯色箱（同色 3 颗消除 + 刷新下一色）；recipe/sum 仅保留给显式 opts.rule 兼容。
    const autoRule = 'classic';
    const rule = (opts.rule === 'classic' || opts.rule === 'sum' || opts.rule === 'recipe') ? opts.rule : autoRule;
    const target = rule === 'classic' ? 0
      : (rule === 'recipe' ? 3 : clamp(Math.floor(Number.isFinite(opts.target) ? opts.target : 6), 4, 9));
    // 隐藏层螺丝数（保底用）：3 的倍数，配色时一并计入，保证整盘每色可被 3 整除。
    const hiddenCount = rescueAt > 0 ? Math.max(3, Math.min(6, Math.ceil(plateCount * 0.15 / 3) * 3)) : 0;

    const colors = shuffled(COLORS, rng).slice(0, colorCount);

    // ── 板型规划 ──
    const plans = [];
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const shape = pickShape(levelIndex >= 0 ? levelIndex : 0, rng);
        plans.push({
          row: row, col: col, shape: shape,
          layout: shape === 'block' && rng() < 0.42 ? 'arch' : 'row',
          count: 0, locked: false
        });
      }
    }
    // 单板极端调用：只用方块板（横梁最多 2 颗，单板凑不出 3 的倍数）。
    if (plans.length === 1) plans[0].shape = 'block';
    // 每关至少一块横梁，保证「卸掉螺丝→整条木板落下」的体验。
    if (plans.length > 1 && !plans.some(function (p) { return p.shape === 'beam'; })) {
      plans[plans.length - 1].shape = 'beam';
      plans[plans.length - 1].layout = 'row';
    }
    // 第一关：最上层（最后一块）固定为三螺丝横板（左/中/右），开局即可体验
    // 「拆掉中间+右侧，以左侧螺丝为支点竖直垂下」。
    if (levelIndex === 0 && plans.length >= 4) {
      const intro = plans[plans.length - 1];
      intro.shape = 'beam';
      intro.layout = 'row';
      intro.count = 3;
      intro.locked = true;
      intro.intro = true;
    }
    plans.forEach(function (p) {
      if (!p.locked) p.count = pickScrewCount(p.shape, rng);
    });
    // 压层板：在格缝/格间额外叠一层（越往后越多），让下层螺丝成片被上层板压住，
    // 拆一颗掉一块不再「变化一眼看穿」。额外板的 z 与基础板一起打乱，形成多层交叠。
    const extraCount = levelIndex >= 1 ? Math.round(plans.length * 0.42 * overlapDensity(levelIndex)) : 0;
    for (let ei = 0; ei < extraCount; ei++) {
      const exShape = pickShape(levelIndex, rng);
      plans.push({
        row: Math.floor(rng() * rows), col: Math.floor(rng() * cols),
        shape: exShape,
        layout: exShape === 'block' && rng() < 0.42 ? 'arch' : 'row',
        count: pickScrewCount(exShape, rng),
        locked: false, extra: true,
        dx: (rng() < 0.5 ? -1 : 1) * (0.30 + rng() * 0.32),
        dy: (rng() < 0.5 ? -1 : 1) * (0.30 + rng() * 0.32)
      });
    }
    const visibleScrews = adjustCountsForTriples(plans, rng);
    const totalScrews = visibleScrews + hiddenCount;

    // 发牌：
    // - classic：颜色袋按「3 颗一组」轮转分配并整组打乱，可见层/隐藏层各自每色颗数整除 3。
    // - sum：每颗螺丝带点数 1~3，按「颜色 + 点数和 = target」的完整组构造（可见层/隐藏层各自成组）。
    let colorBag = null;
    let pieceBag = null;
    let visibleRecipes = null;
    let hiddenRecipes = [];
    if (rule === 'sum') {
      pieceBag = buildSumPieces(colors, visibleScrews, target, rng)
        .concat(buildSumPieces(colors, hiddenCount, target, rng));
    } else if (rule === 'recipe') {
      const vis = buildColorRecipePieces(colors, visibleScrews, rng);
      const hid = hiddenCount > 0 ? buildColorRecipePieces(colors, hiddenCount, rng) : { pieces: [], recipes: [] };
      pieceBag = vis.pieces.concat(hid.pieces);
      visibleRecipes = vis.recipes;
      hiddenRecipes = hid.recipes;
    } else {
      const groupCount = totalScrews / 3;
      const groups = [];
      for (let g = 0; g < groupCount; g++) groups.push(colors[g % colorCount]);
      const shuffledGroups = shuffled(groups, rng);
      colorBag = [];
      shuffledGroups.forEach(function (color) { colorBag.push(color, color, color); });
    }

    const plates = [];
    const screws = [];
    const gridW = (PLAY_RIGHT - PLAY_LEFT) / cols;
    const gridH = (PLAY_BOTTOM - PLAY_TOP) / rows;
    const density = overlapDensity(levelIndex);
    let screwId = 0;

    // 分层：打乱 z 顺序，避免「右下永远在上、左上永远在下」的平铺拼布感；
    // 让上层板交错分布在全盘，遮挡关系更像真实层叠。
    const zOrder = shuffled(plans.map(function (_, i) { return i; }), rng);
    plans.forEach(function (p, i) { p.z = zOrder[i]; });
    if (levelIndex === 0 && plans.length) {
      // 第一关教学横板置顶，保证左/中/右三颗螺丝开局都能点
      const intro = plans.find(function (p) { return p.intro; });
      const top = plans.reduce(function (best, p) { return p.z > best.z ? p : best; }, plans[0]);
      if (intro && top !== intro) { const tmp = intro.z; intro.z = top.z; top.z = tmp; }
    }

    plans.forEach(function (plan) {
      const plateId = plates.length;
      let plate, spots;
      if (isComplexShape(plan.shape)) {
        const built = buildComplexPlate(plan.shape, plan.count, gridW, gridH, rng, density);
        const bw = built.w, bh = built.h;
        // 复杂板尺寸已超过格宽：再按行错位 + 大抖动，让相邻板两层/三层互相压住。
        const stagger = (plan.row % 2) * gridW * (0.26 + 0.12 * density);
        const jx = (rng() - 0.5) * gridW * (0.26 + 0.22 * density);
        const jy = (rng() - 0.5) * gridH * (0.24 + 0.20 * density);
        const cx = clamp(PLAY_LEFT + plan.col * gridW + gridW / 2 + (plan.extra ? plan.dx * gridW : stagger + jx), 44 + bw / 2, 676 - bw / 2);
        const cy = clamp(PLAY_TOP + plan.row * gridH + gridH / 2 + (plan.extra ? plan.dy * gridH : jy), PLAY_TOP + bh / 2, PLAY_BOTTOM - bh / 2);
        plate = {
          id: plateId,
          x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh, cx: cx, cy: cy,
          row: plan.row, col: plan.col, z: plan.z,
          shape: plan.shape, screwCount: plan.count,
          pinLayout: 'row', material: 'wood',
          poly: built.poly.map(function (p) { return { x: cx + p.x, y: cy + p.y }; }),
          angle: 0, pivot: null
        };
        spots = built.anchors.map(function (a) { return { x: cx + a.x, y: cy + a.y }; });
      } else {
        const size = plateSize(plan.shape, plan.count, gridW, gridH, rng, density);
        const w = size.w;
        let h = size.h;
        // 乱中有序：奇数行砖砌错位 + 每板随机抖动（越往后错位越大，叠压越深）。
        const stagger = (plan.row % 2) * gridW * (0.24 + 0.14 * density);
        const jitterX = (rng() - 0.5) * gridW * (0.16 + 0.18 * density);
        const jitterY = (rng() - 0.5) * gridH * (0.16 + 0.18 * density);
        let cx = PLAY_LEFT + plan.col * gridW + gridW / 2 + (plan.extra ? plan.dx * gridW : stagger + jitterX);
        let cy = PLAY_TOP + plan.row * gridH + gridH / 2 + (plan.extra ? plan.dy * gridH : jitterY);
        // 夹紧到画布内，保证整块板（含边框）可见。
        cx = clamp(cx, 44 + w / 2, 676 - w / 2);
        const y0 = cy;
        let layout = plan.layout;
        let nudge = 0;
        for (let attempt = 0; attempt < 120; attempt++) {
          cy = clamp(y0 + nudge, PLAY_TOP + h / 2, PLAY_BOTTOM - h / 2);
          plate = {
            id: plateId,
            x: cx - w / 2, y: cy - h / 2, w: w, h: h, cx: cx, cy: cy,
            row: plan.row, col: plan.col, z: plan.z,
            shape: plan.shape, screwCount: plan.count,
            pinLayout: layout,                         // row | arch
            material: 'wood',                          // wood | glass（见下方材质分层）
            poly: null,
            angle: 0, pivot: null                      // 单螺丝悬挂后的旋转角（弧度）与支点
          };
          spots = screwSpotsFor(plan.shape, plan.count, plate, layout, rng);
          // 上拱钉位若悬挂后会越出左右/顶部可视区，退回水平排。
          if (layout === 'arch' && !spots.every(function (sp) { return hingeInsideClip(plate, sp); })) {
            layout = 'row';
            continue;
          }
          const canSwingSide = plan.shape !== 'plank' && plan.count !== 1;
          if (!canSwingSide || spots.every(function (sp) { return hingeInsideClip(plate, sp); })) break;
          // 侧挂越界：优先把板往下挪（大板在顶行时转上去会探出上边界），挪到底仍不行再收矮。
          if (nudge < gridH * 0.8) {
            nudge += Math.max(10, gridH * 0.15);
            continue;
          }
          if (h <= 100) break;
          h = Math.max(100, Math.floor(h * 0.8));
          nudge = 0;
        }
      }
      plates.push(plate);

      spots.forEach(function (spot) {
        const piece = rule === 'classic'
          ? { color: colorBag[screwId], pip: undefined }
          : pieceBag[screwId];
        const item = {
          id: screwId,
          color: piece.color,
          x: spot.x, y: spot.y,
          plateId: plateId,
          z: plate.z,
          state: 'fixed'      // fixed | flying | toolbox | buffer | removed
        };
        if (rule !== 'classic') item.pip = piece.pip;
        screws.push(item);
        screwId++;
      });
    });

    // 材质分层：最上层约 28% 的可见板用半透明磨砂亚克力（透出下层），其余为木质板。
    const glassCount = plans.length >= 3 ? Math.max(1, Math.round(plans.length * 0.28)) : 0;
    const glassThreshold = plans.length - glassCount;
    plates.forEach(function (p) {
      p.material = p.z >= glassThreshold ? 'glass' : 'wood';
    });

    // 工具箱：
    // - classic/sum：按颜色占位；
    // - recipe：每个箱子带双色配方（needs），其余配方进入队列，箱子清空后按序补位。
    let toolboxes;
    let recipeQueue = [];
    let hiddenRecipeQueue = [];
    let boxQueue = [];
    let hiddenBoxQueue = [];
    if (rule === 'recipe') {
      const boxCount = Math.min(toolboxCount, colors.length);
      toolboxes = [];
      for (let bi = 0; bi < boxCount; bi++) {
        toolboxes.push(makeRecipeBox(visibleRecipes[bi] || null));
      }
      recipeQueue = visibleRecipes.slice(boxCount).map(cloneRecipe).filter(Boolean);
      hiddenRecipeQueue = hiddenRecipes.map(cloneRecipe).filter(Boolean);
    } else {
      // 预生成可预告的盒子颜色队列：可见层 / 隐藏层分别按「组数」构造（不再靠刷色时的 topColor 照顾）。
      const visLabels = rule === 'sum'
        ? pipsBoxLabels(colors, pieceBag, 0, visibleScrews, target, rng)
        : classicBoxLabels(colorBag, 0, visibleScrews, rng);
      const hidLabels = hiddenCount > 0
        ? (rule === 'sum'
          ? pipsBoxLabels(colors, pieceBag, visibleScrews, hiddenCount, target, rng)
          : classicBoxLabels(colorBag, visibleScrews, hiddenCount, rng))
        : [];
      const boxCount = Math.min(toolboxCount, colors.length);
      const initial = visLabels.slice(0, boxCount);
      while (initial.length < boxCount) initial.push(null);
      toolboxes = initial.map(function (color) { return { color: color, slots: [] }; });
      boxQueue = visLabels.slice(boxCount);
      hiddenBoxQueue = hidLabels;
    }

    // 保底隐藏层：预留一批螺丝（默认隐藏）。当可操作螺丝少于阈值时解锁，制造"还有希望"。
    // 隐藏层板子 z 最高，解开后能压住现有板，增加操作空间与张力。
    const hiddenScrews = [];
    if (hiddenCount > 0) {
      for (let k = 0; k < hiddenCount; k++) {
        const hw = 180, hh = 120;
        const hx = clamp(380 + (rng() - 0.5) * 260, 44, 676 - hw);
        const hy = clamp(640 + (rng() - 0.5) * 260, PLAY_TOP, PLAY_BOTTOM - hh);
        const hp = {
          id: plates.length, x: hx, y: hy, w: hw, h: hh,
          row: -1, col: -1, z: 1000 + k, hidden: true, removed: false,
          shape: 'block', screwCount: 1, pinLayout: 'row', material: 'glass',
          angle: 0, pivot: null
        };
        plates.push(hp);
        const hpPiece = rule === 'classic'
          ? { color: colorBag[visibleScrews + k], pip: undefined }
          : pieceBag[visibleScrews + k];
        const hiddenItem = {
          id: screwId, color: hpPiece.color,
          x: hx + hw * 0.5, y: hy + hh * 0.5,
          plateId: hp.id, z: hp.z, state: 'hidden'
        };
        if (rule !== 'classic') hiddenItem.pip = hpPiece.pip;
        hiddenScrews.push(hiddenItem);
        screwId++;
      }
      screws.push.apply(screws, hiddenScrews);
    }

    // 特殊螺丝投放：冰冻 / 磁铁彩蛋 / 绳系一拖二（只在有足够空间时生成，且冰冻优先选被遮住的螺丝，避免开局无解）
    const specials = specialPlanForLevel(levelIndex);
    const visFixed = screws.filter(function (s) { return s.state === 'fixed'; });
    if (specials.magnet && visFixed.length) {
      const pool = shuffled(visFixed, rng);
      if (pool.length) pool[0].magnet = true;
    }
    if (specials.ice && visFixed.length) {
      const coveredList = shuffled(visFixed.filter(function (s) { return isCovered(s, plates); }), rng);
      const rest = shuffled(visFixed.filter(function (s) { return !isCovered(s, plates); }), rng);
      let placedIce = 0;
      coveredList.concat(rest).forEach(function (s) {
        if (placedIce < specials.ice && !s.magnet) { s.ice = 3; placedIce++; }
      });
    }
    if (specials.rope) {
      const pool = shuffled(visFixed.filter(function (s) { return !s.ice && !s.magnet; }), rng);
      const isRecipe = Array.isArray(visibleRecipes);
      let linked = false;
      for (let a = 0; a < pool.length && !linked; a++) {
        for (let b = a + 1; b < pool.length; b++) {
          const s1 = pool[a], s2 = pool[b];
          if (s1.color !== s2.color) continue;
          if (isRecipe) {
            // 配方模式：该颜色在某可见配方里至少要有 2 颗余量（两颗 pip=1 需成对入箱）
            const pipSum = screwPip(s1) + screwPip(s2);
            const fitsSomeRecipe = visibleRecipes.some(function (r) {
              return r.needs && r.needs.some(function (nd) { return nd.color === s1.color && nd.need >= pipSum; });
            });
            if (!fitsSomeRecipe) continue;
          }
          s1.linkId = 1;
          s2.linkId = 1;
          linked = true;
          break;
        }
      }
    }

    return {
      seed: seed,
      level: levelIndex >= 0 ? levelIndex : 0,
      status: 'playing',          // playing | won | lost
      colors: colors,
      plates: plates,
      screws: screws,
      toolboxes: toolboxes,
      buffer: new Array(bufferCap).fill(null),  // 存 screw.id
      bufferCap: bufferCap,
      rescueAt: rescueAt,
      rescueUsed: false,
      rule: rule,
      target: target,
      recipeQueue: recipeQueue,
      hiddenRecipeQueue: hiddenRecipeQueue,
      boxQueue: boxQueue,
      hiddenBoxQueue: hiddenBoxQueue,
      quizRescueUsed: false,
      maxBufferUsed: 0,
      showPips: rule === 'sum',
      moves: 0
    };
  }

  /** 板子绕支点旋转 angle 后的世界中心（无旋转时即原中心）。 */
  function plateCenterAt(plate, angle) {
    const cx = plate.x + plate.w / 2, cy = plate.y + plate.h / 2;
    const a = angle || 0;
    if (!a || !plate.pivot) return { x: cx, y: cy };
    const px = plate.pivot.x, py = plate.pivot.y;
    const dx = cx - px, dy = cy - py;
    const cos = Math.cos(a), sin = Math.sin(a);
    return { x: px + dx * cos - dy * sin, y: py + dx * sin + dy * cos };
  }

  /** 圆与多边形相交（用于十字/斜条/U/L 等复杂板型遮挡判定）。 */
  function circleHitsPoly(px, py, r, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
    }
    if (inside) return true;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const ax = poly[j].x, ay = poly[j].y, bx = poly[i].x, by = poly[i].y;
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy || 1;
      const t = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
      const ex = px - (ax + dx * t), ey = py - (ay + dy * t);
      if (ex * ex + ey * ey < r * r) return true;
    }
    return false;
  }

  /** 圆-矩形（支持旋转与多边形）相交：把圆心逆旋转回板子局部坐标后判定。 */
  function coversPoint(screw, plate) {
    const ang = plate.angle || 0;
    if (Array.isArray(plate.poly) && plate.poly.length) {
      let px = screw.x, py = screw.y;
      if (ang && plate.pivot) {
        const dx = px - plate.pivot.x, dy = py - plate.pivot.y;
        const cos = Math.cos(-ang), sin = Math.sin(-ang);
        px = plate.pivot.x + dx * cos - dy * sin;
        py = plate.pivot.y + dx * sin + dy * cos;
      }
      return circleHitsPoly(px, py, SCREW_RADIUS, plate.poly);
    }
    const c = plateCenterAt(plate, ang);
    const qx = screw.x - c.x, qy = screw.y - c.y;
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const lx = qx * cos + qy * sin;
    const ly = -qx * sin + qy * cos;
    const nx = clamp(lx, -plate.w / 2, plate.w / 2);
    const ny = clamp(ly, -plate.h / 2, plate.h / 2);
    const dx = lx - nx, dy = ly - ny;
    return dx * dx + dy * dy < SCREW_RADIUS * SCREW_RADIUS;
  }

  /** 圆-矩形相交：已掉落（removed）/未解锁（hidden）的板子不遮挡；悬挂木板按旋转后的矩形判定。 */
  function isCovered(screw, plates) {
    if (!screw || screw.state !== 'fixed') return false;
    for (let i = 0; i < plates.length; i++) {
      const plate = plates[i];
      if (plate.removed || plate.hidden || plate.id === screw.plateId || plate.z <= screw.z) continue;
      if (coversPoint(screw, plate)) return true;
    }
    return false;
  }

  /** 找出压住某颗螺丝的最高层板（点击被挡时让上层板晃动/高亮提示「谁压着它」）。 */
  function topBlocker(state, screwId) {
    const screw = state.screws.find(function (s) { return s.id === screwId; });
    if (!screw) return null;
    let best = null;
    state.plates.forEach(function (plate) {
      if (plate.removed || plate.hidden || plate.id === screw.plateId || plate.z <= screw.z) return;
      if (!coversPoint(screw, plate)) return;
      if (!best || plate.z > best.z) best = plate;
    });
    if (!best) return null;
    return { plateId: best.id, z: best.z, material: best.material === 'glass' ? 'glass' : 'wood' };
  }

  /** 一颗螺丝当前是否可点击：fixed、未被冰冻、且未被任何上层板覆盖。 */
  function isPlayable(state, screwId) {
    const screw = state.screws.find(function (s) { return s.id === screwId; });
    if (!screw || screw.state !== 'fixed' || screw.ice > 0) return false;
    return !isCovered(screw, state.plates);
  }

  /** 可点击的螺丝 id 列表（渲染层用于暗色显示不可点螺丝）。 */
  function playableIds(state) {
    return state.screws.filter(function (s) { return isPlayable(state, s.id); }).map(function (s) { return s.id; });
  }

  function totalRemaining(state) {
    // hidden 层未解锁时不计入剩余，否则保底关会永远差几颗无法胜利。
    return state.screws.filter(function (s) {
      return s.state === 'fixed' || s.state === 'buffer';
    }).length;
  }

  /** 记录备选区的“最高占用格数”（用于星级评价；即使后来清空也不会抹掉历史最高）。 */
  function noteBufferHighWater(state) {
    let used = 0;
    for (let i = 0; i < state.buffer.length; i++) {
      if (state.buffer[i] !== null && state.buffer[i] !== undefined) used++;
    }
    if (!Number.isFinite(state.maxBufferUsed) || used > state.maxBufferUsed) state.maxBufferUsed = used;
  }

  /**
   * 星级评价（备选基础 5 格）：
   * - 3 星：备选最高占用 ≤2 格；
   * - 2 星：最高占用 3~4 格（含救赎扩格后用到 5~6 格）；
   * - 1 星：最高占用 ≥5 格；
   * - 用过救赎题最高 2 星。
   */
  function starRating(state) {
    const used = Number.isFinite(state.maxBufferUsed) ? state.maxBufferUsed : 0;
    let stars = used <= 2 ? 3 : (used <= 4 ? 2 : 1);
    if (state.quizRescueUsed) stars = Math.min(stars, 2);
    return stars;
  }

  function boxByColor(state, color) {
    return state.toolboxes.find(function (t) { return t.color === color; });
  }

  function hasEmptyBoxSlot(state, color) {
    const box = boxByColor(state, color);
    return !!box && box.slots.length < BOX_CAPACITY;
  }

  /** 螺丝点数：经典规则下无点数按 1 计；点数规则必为 1~3。 */
  function screwPip(screw) {
    return screw && Number.isFinite(screw.pip) ? screw.pip : 1;
  }

  /** 工具箱当前已集点数（点数规则用；经典规则只看槽位数）。 */
  function boxSumOf(state, box) {
    let sum = 0;
    if (!box || !Array.isArray(box.slots)) return 0;
    box.slots.forEach(function (id) {
      const s = state.screws.find(function (item) { return item.id === id; });
      if (s) sum += screwPip(s);
    });
    return sum;
  }

  /** 该箱内某颜色已放入的点数。 */
  function boxRecipeFilled(state, box, color) {
    let sum = 0;
    if (!box || !Array.isArray(box.slots)) return 0;
    box.slots.forEach(function (id) {
      const s = state.screws.find(function (item) { return item.id === id; });
      if (s && s.color === color) sum += screwPip(s);
    });
    return sum;
  }

  /** 配方箱里某颜色还差多少点（不包含该颜色返回 0）。 */
  function boxRecipeRemainingFor(state, box, color) {
    if (!box || !Array.isArray(box.recipe)) return 0;
    const entry = box.recipe.find(function (r) { return r.color === color; });
    if (!entry) return 0;
    return Math.max(0, entry.need - boxRecipeFilled(state, box, color));
  }

  /**
   * 绳系配对保护：同色绳系一对还没入箱时，最后一个还能同时放下两颗的配方箱要留给这一对；
   * 单颗普通螺丝不能先占掉它，否则绳系对会被拆散导致死局。
   */
  function pendingLinkPairFor(state, color) {
    const links = {};
    state.screws.forEach(function (s) {
      if (!s.linkId || s.color !== color) return;
      if (s.state === 'toolbox' || s.state === 'removed') return;
      links[s.linkId] = (links[s.linkId] || 0) + 1;
    });
    return Object.keys(links).some(function (k) { return links[k] >= 2; });
  }

  function boxReservedForLink(state, box, color) {
    if (!pendingLinkPairFor(state, color)) return false;
    if (state.rule === 'recipe') {
      if (boxRecipeRemainingFor(state, box, color) < 2) return false;
      const candidates = state.toolboxes.filter(function (b) {
        return boxRecipeRemainingFor(state, b, color) >= 2;
      });
      return candidates.length <= 1;
    }
    if (state.rule === 'classic') {
      if (!box || box.color !== color) return false;
      // 纯色箱：空箱（0 颗）放进 1 颗后仍可再放绳系对；已有 1 颗时再放单颗就只剩 1 格，绳系对放不下。
      if (box.slots.length !== 1) return false;
      const candidates = state.toolboxes.filter(function (b) {
        return b.color === color && b.slots.length <= 1;
      });
      return candidates.length <= 1;
    }
    return false;
  }

  function boxAcceptsScrew(state, box, screw) {
    if (!box || !Array.isArray(box.recipe) || !box.recipe.length) return false;
    if (!screw.linkId && boxReservedForLink(state, box, screw.color)) return false;
    return boxRecipeRemainingFor(state, box, screw.color) >= screwPip(screw);
  }

  function boxRecipeDone(state, box) {
    if (!box || !Array.isArray(box.recipe) || !box.recipe.length) return false;
    return box.recipe.every(function (r) { return boxRecipeFilled(state, box, r.color) >= r.need; });
  }

  /** 取下一个配方：先发可见层配方，隐藏层解锁后（rescueUsed）再发隐藏层配方。 */
  function takeNextRecipe(state) {
    if (Array.isArray(state.recipeQueue) && state.recipeQueue.length) return state.recipeQueue.shift();
    if (state.rescueUsed && Array.isArray(state.hiddenRecipeQueue) && state.hiddenRecipeQueue.length) {
      return state.hiddenRecipeQueue.shift();
    }
    return null;
  }

  function refillRecipeBox(state, boxIndex, events) {
    const box = state.toolboxes[boxIndex];
    const next = takeNextRecipe(state);
    setBoxRecipe(box, next);
    events.push({ type: 'refill', boxColor: box.color, boxIndex: boxIndex });
    return box;
  }

  /** 这颗螺丝能进哪个工具箱（找不到返回 -1）：classic 看同色空槽；sum 看同色不大于目标；recipe 看配方余量。 */
  function fittingBoxIndex(state, screw) {
    if (state.rule === 'sum') {
      let best = -1, bestSum = -1;
      state.toolboxes.forEach(function (box, i) {
        if (box.color !== screw.color) return;
        const sum = boxSumOf(state, box);
        if (sum + screwPip(screw) <= state.target && sum > bestSum) { best = i; bestSum = sum; }
      });
      return best;
    }
    if (state.rule === 'recipe') {
      return state.toolboxes.findIndex(function (box) { return boxAcceptsScrew(state, box, screw); });
    }
    return state.toolboxes.findIndex(function (box) {
      if (box.color !== screw.color || box.slots.length >= BOX_CAPACITY) return false;
      if (!screw.linkId && boxReservedForLink(state, box, screw.color)) return false;
      return true;
    });
  }

  /**
   * 工具箱清空后刷新新颜色。
   * - classic：优先最高层固定螺丝的颜色，否则从不在其他箱上的颜色里随机。
   * - sum：从「还有剩余螺丝、且未被其他箱占用」的颜色里选（优先最高层颜色），
   *   避免两个同色箱各装一半导致无法凑整；若还有剩余的颜色都已被占用，则补一个已清空的颜色占位。
   */
  /**
   * 取下一个盒子颜色 / 配方：
   * - 新生成的关卡用预生成队列（可见层队列用完且已解锁隐藏层时取隐藏层队列）；队列空了 → null（空箱占位）。
   * - 旧自定义场景/旧存档没有队列字段时回退到旧刷色（兼容测试与老存档）。
   */
  function takeNextBoxColor(state, boxIndex, rng) {
    if (Array.isArray(state.boxQueue)) {
      if (state.boxQueue.length) return state.boxQueue.shift();
      if (state.rescueUsed && Array.isArray(state.hiddenBoxQueue) && state.hiddenBoxQueue.length) {
        return state.hiddenBoxQueue.shift();
      }
      return null;
    }
    return pickRefillColorLegacy(state, boxIndex, rng);
  }

  /** 旧刷色逻辑（仅在没有预生成队列的兼容场景使用）：优先最高层固定螺丝颜色。 */
  function pickRefillColorLegacy(state, boxIndex, rng) {
    if (state.rule === 'sum') {
      const remaining = {};
      state.screws.forEach(function (s) {
        if (s.state === 'fixed' || s.state === 'buffer') {
          remaining[s.color] = (remaining[s.color] || 0) + screwPip(s);
        }
      });
      const onOthers = state.toolboxes.filter(function (t, i) { return i !== boxIndex; })
        .map(function (t) { return t.color; });
      let pool = state.colors.filter(function (c) { return (remaining[c] || 0) > 0 && onOthers.indexOf(c) < 0; });
      if (!pool.length) {
        pool = state.colors.filter(function (c) { return (remaining[c] || 0) === 0 && onOthers.indexOf(c) < 0; });
      }
      if (!pool.length) pool = state.colors.filter(function (c) { return (remaining[c] || 0) > 0; });
      if (!pool.length) pool = state.colors.slice();
      const topScrew = state.screws
        .filter(function (s) { return s.state === 'fixed'; })
        .reduce(function (best, s) { return (!best || s.z > best.z) ? s : best; }, null);
      if (topScrew && pool.indexOf(topScrew.color) >= 0) return topScrew.color;
      const r = rng ? rng() : 0.5;
      return pool[Math.floor(r * pool.length) % pool.length];
    }
    const topColor = state.screws
      .filter(function (s) { return s.state === 'fixed'; })
      .reduce(function (best, s) { return (!best || s.z > best.z) ? s : best; }, null);
    if (topColor && state.colors.indexOf(topColor.color) >= 0) return topColor.color;
    const pool = state.colors.filter(function (c) {
      return !state.toolboxes.some(function (t, i) { return i !== boxIndex && t.color === c; });
    });
    const source = pool.length ? pool : state.colors;
    const r = rng ? rng() : 0.5;
    return source[Math.floor(r * source.length) % source.length];
  }

  /**
   * 备选区回流（递归）：工具箱刷出新色后，反复扫描备选区，
   * 把同色螺丝送入有空位的同色箱；每送一次都可能让箱子重新集满 → 再刷新 → 再回流。
   * classic 与 sum 规则分别实现，链式扫描逻辑一致。
   */
  function flushBuffer(state, events, rng) {
    if (state.rule === 'sum') { flushBufferSum(state, events, rng); return; }
    if (state.rule === 'recipe') { flushBufferRecipe(state, events, rng); return; }
    let guard = 0;
    while (guard++ < 1000) {
      let moved = false;
      for (let slot = 0; slot < state.buffer.length; slot++) {
        const screwId = state.buffer[slot];
        if (screwId === null || screwId === undefined) continue;
        const screw = state.screws.find(function (s) { return s.id === screwId; });
        if (!screw || screw.state !== 'buffer') { state.buffer[slot] = null; continue; }
        const boxIndex = fittingBoxIndex(state, screw);
        if (boxIndex >= 0) {
          const box = state.toolboxes[boxIndex];
          state.buffer[slot] = null;
          screw.state = 'toolbox';
          box.slots.push(screw.id);
          tickIce(state, events, screw);
          events.push({ type: 'reflow', screwId: screw.id, from: 'buffer', to: 'toolbox', boxColor: box.color, boxIndex: boxIndex });
          moved = true;
          if (box.slots.length === BOX_CAPACITY) {
            events.push({ type: 'clear', boxColor: box.color, boxIndex: boxIndex, screwIds: box.slots.slice() });
            const newColor = takeNextBoxColor(state, boxIndex, rng);
            box.color = newColor;
            box.slots = [];
            events.push({ type: 'refill', boxColor: newColor, boxIndex: boxIndex });
          }
          break; // 重新从 0 号槽扫描，形成链式回流
        }
      }
      if (!moved) break;
    }
  }

  /** 点数规则回流：备选区螺丝若同色箱还能塞下（加点后不超过目标）就飞入；凑满消除刷新后继续链式扫描。 */
  function flushBufferSum(state, events, rng) {
    let guard = 0;
    while (guard++ < 1000) {
      let moved = false;
      for (let slot = 0; slot < state.buffer.length; slot++) {
        const screwId = state.buffer[slot];
        if (screwId === null || screwId === undefined) continue;
        const screw = state.screws.find(function (s) { return s.id === screwId; });
        if (!screw || screw.state !== 'buffer') { state.buffer[slot] = null; continue; }
        const boxIndex = fittingBoxIndex(state, screw);
        if (boxIndex >= 0) {
          const box = state.toolboxes[boxIndex];
          state.buffer[slot] = null;
          screw.state = 'toolbox';
          box.slots.push(screw.id);
          tickIce(state, events, screw);
          events.push({ type: 'reflow', screwId: screw.id, from: 'buffer', to: 'toolbox', boxColor: box.color, boxIndex: boxIndex });
          moved = true;
          if (boxSumOf(state, box) === state.target) {
            events.push({ type: 'clear', boxColor: box.color, boxIndex: boxIndex, screwIds: box.slots.slice() });
            const newColor = takeNextBoxColor(state, boxIndex, rng);
            box.color = newColor;
            box.slots = [];
            events.push({ type: 'refill', boxColor: newColor, boxIndex: boxIndex });
          }
          break;
        }
      }
      if (!moved) break;
    }
  }

  /** 配方规则回流：备选区螺丝能塞进任一配方箱的余量（同色且不超需）就飞入；凑满后刷新配方并继续扫描。 */
  function flushBufferRecipe(state, events, rng) {
    let guard = 0;
    while (guard++ < 1000) {
      let moved = false;
      for (let slot = 0; slot < state.buffer.length; slot++) {
        const screwId = state.buffer[slot];
        if (screwId === null || screwId === undefined) continue;
        const screw = state.screws.find(function (s) { return s.id === screwId; });
        if (!screw || screw.state !== 'buffer') { state.buffer[slot] = null; continue; }
        const boxIndex = state.toolboxes.findIndex(function (box) { return boxAcceptsScrew(state, box, screw); });
        if (boxIndex >= 0) {
          const box = state.toolboxes[boxIndex];
          state.buffer[slot] = null;
          screw.state = 'toolbox';
          box.slots.push(screw.id);
          tickIce(state, events, screw);
          events.push({ type: 'reflow', screwId: screw.id, from: 'buffer', to: 'toolbox', boxColor: box.color, boxIndex: boxIndex });
          moved = true;
          if (boxRecipeDone(state, box)) {
            events.push({ type: 'clear', boxColor: box.color, boxIndex: boxIndex, screwIds: box.slots.slice() });
            refillRecipeBox(state, boxIndex, events);
          }
          break;
        }
      }
      if (!moved) break;
    }
  }

  /**
   * 单螺丝悬挂（支点垂下）：一块板拆到只剩 1 颗螺丝，且支点偏在中线一侧时，
   * 木板绕这颗螺丝受重力转到竖直下垂（左侧支点 +90° / 右侧支点 -90°），
   * 但依然被这颗螺丝固定（plate.removed=false、螺丝仍 fixed）。
   * 支点落在中线上的单螺丝板（如居中单螺丝横板、竖板）保持平衡不转。
   */
  function applyHingeSwing(state, events) {
    state.plates.forEach(function (plate) {
      if (plate.removed || plate.hidden) return;
      if (plate.angle) return;                       // 已垂下过，保持当前姿态
      const fixed = state.screws.filter(function (s) { return s.plateId === plate.id && s.state === 'fixed'; });
      if (fixed.length !== 1) return;
      const s = fixed[0];
      const cx = plate.x + plate.w / 2;
      if (Math.abs(s.x - cx) < 8) return;            // 支点在中线附近：平衡不转
      // 复杂多边形若垂下会出画，则保持固定（不裁切木板）
      if (Array.isArray(plate.poly) && plate.poly.length && !hingeInsideClip(plate, s)) return;
      const angle = hingeAngleFor(plate, s);         // 重力把质心拉到支点正下方
      plate.angle = angle;
      plate.pivot = { x: s.x, y: s.y };
      events.push({ type: 'plate-swing', plateId: plate.id, angle: angle, pivotScrewId: s.id });
    });
  }

  /**
   * 板子掉落：板上所有螺丝都已离开 fixed 状态时，标记 removed 并发出 plate-drop 事件。
   * 隐藏层木板在保底解锁前不参与掉落（它的螺丝是 hidden 而非 fixed，不能算「已拆空」）。
   * causeScrewId 记录导致掉落的最后一颗螺丝，渲染层据此决定倾倒方向与旋转。
   */
  function dropEmptyPlates(state, events, causeScrewId) {
    state.plates.forEach(function (plate) {
      if (plate.removed || plate.hidden) return;
      const stillOn = state.screws.some(function (s) { return s.plateId === plate.id && s.state === 'fixed'; });
      if (!stillOn) {
        plate.removed = true;
        events.push({ type: 'plate-drop', plateId: plate.id, causeScrewId: causeScrewId });
      }
    });
  }

  /** 收起缓冲区间隙：左移对齐（长度用当前 state.buffer 容量，支持关卡自定义备选格数）。 */
  function compactBuffer(state) {
    const cap = state.buffer.length;
    const filled = state.buffer.filter(function (id) { return id !== null && id !== undefined; });
    while (filled.length < cap) filled.push(null);
    state.buffer = filled.slice(0, cap);
  }

  /** 保底解锁：可操作螺丝低于阈值且未用过时，激活隐藏层螺丝，制造"还有希望"的拐点。 */
  function maybeRescue(state, events, rng) {
    if (!state.rescueAt || state.rescueUsed) return;
    const playable = state.screws.filter(function (s) { return s.state === 'fixed' && !(s.ice > 0) && !isCovered(s, state.plates); }).length;
    if (playable >= state.rescueAt) return;
    const hidden = state.screws.filter(function (s) { return s.state === 'hidden'; });
    if (!hidden.length) return;
    state.rescueUsed = true;
    hidden.forEach(function (s) {
      s.state = 'fixed';
      const plate = state.plates.find(function (p) { return p.id === s.plateId; });
      if (plate) plate.hidden = false;
      events.push({ type: 'rescue', screwId: s.id });
    });
    if (state.rule === 'recipe') {
      let assigned = false;
      state.toolboxes.forEach(function (box) {
        if (!box.recipe || !box.recipe.length) {
          const nextRecipe = takeNextRecipe(state);
          if (nextRecipe) { setBoxRecipe(box, nextRecipe); assigned = true; }
        }
      });
      if (assigned) flushBuffer(state, events, rng || null);
    } else if (Array.isArray(state.boxQueue)) {
      // 经典/点数：救赎解锁隐藏层后，把空闲的箱子用隐藏层盒子队列补上
      let assigned = false;
      state.toolboxes.forEach(function (box, bi) {
        if (!box.color) {
          const c = takeNextBoxColor(state, bi, rng);
          if (c) { box.color = c; box.slots = []; assigned = true; }
        }
      });
      if (assigned) flushBuffer(state, events, rng || null);
    }
  }

  /** 每有一颗螺丝被送进工具箱：所有冰冻螺丝减一层（3 层解冻）；到 0 发 thaw。 */
  function tickIce(state, events, placedScrew) {
    if (!placedScrew || placedScrew.ice > 0) return;
    state.screws.forEach(function (s) {
      if (s.ice > 0 && s.id !== placedScrew.id) {
        s.ice -= 1;
        events.push({ type: 'ice-tick', screwId: s.id, ice: s.ice });
        if (s.ice <= 0) {
          s.ice = 0;
          events.push({ type: 'thaw', screwId: s.id });
        }
      }
    });
  }

  function linkedFitsRecipe(state, box, a, b) {
    if (!box || !Array.isArray(box.recipe) || !box.recipe.length) return false;
    if (a.color !== b.color) return false;
    return boxRecipeRemainingFor(state, box, a.color) >= screwPip(a) + screwPip(b);
  }

  function clearBoxAndRefill(state, box, boxIndex, events, rng) {
    events.push({ type: 'clear', boxColor: box.color, boxIndex: boxIndex, screwIds: box.slots.slice() });
    if (state.rule === 'recipe') {
      refillRecipeBox(state, boxIndex, events);
    } else {
      const newColor = takeNextBoxColor(state, boxIndex, rng);
      box.color = newColor;
      box.slots = [];
      events.push({ type: 'refill', boxColor: newColor, boxIndex: boxIndex });
    }
  }

  /**
   * 绳系一拖二：同色两颗必须一起入箱（或成对进备选）。
   * 箱子/备选同时放不下两颗时直接拒绝（ok:false reason:'link-blocked'），不消耗步数、不判负。
   */
  function clickLinkedScrew(next, screw, opts, rng) {
    const events = [{ type: 'pick', screwId: screw.id }];
    const partner = next.screws.find(function (s) {
      return s.linkId === screw.linkId && s.id !== screw.id && s.state === 'fixed';
    });
    if (!partner || partner.ice > 0 || partner.color !== screw.color) {
      return { state: next, events: [], ok: false, reason: 'link-blocked' };
    }
    const pair = [screw, partner];
    const totalPip = screwPip(screw) + screwPip(partner);
    let boxIndex = -1;
    if (next.rule === 'recipe') {
      if (Number.isInteger(opts.boxIndex) && opts.boxIndex >= 0 && opts.boxIndex < next.toolboxes.length) {
        if (linkedFitsRecipe(next, next.toolboxes[opts.boxIndex], screw, partner)) boxIndex = opts.boxIndex;
      } else {
        boxIndex = next.toolboxes.findIndex(function (box) { return linkedFitsRecipe(next, box, screw, partner); });
      }
    } else if (next.rule === 'sum') {
      let bestSum = -1;
      next.toolboxes.forEach(function (box, i) {
        if (box.color !== screw.color) return;
        const sum = boxSumOf(next, box);
        if (sum + totalPip <= next.target && sum > bestSum) { boxIndex = i; bestSum = sum; }
      });
    } else {
      boxIndex = next.toolboxes.findIndex(function (box) {
        return box.color === screw.color && box.slots.length + 2 <= BOX_CAPACITY;
      });
    }

    if (boxIndex >= 0) {
      const box = next.toolboxes[boxIndex];
      pair.forEach(function (s) {
        s.state = 'toolbox';
        box.slots.push(s.id);
        events.push({ type: 'fly-toolbox', screwId: s.id, boxColor: box.color, boxIndex: boxIndex });
        tickIce(next, events, s);
      });
      const cleared = next.rule === 'classic' ? box.slots.length === BOX_CAPACITY
        : (next.rule === 'sum' ? boxSumOf(next, box) === next.target : boxRecipeDone(next, box));
      if (cleared) {
        clearBoxAndRefill(next, box, boxIndex, events, rng);
        flushBuffer(next, events, rng);
      } else if (screw.magnet || partner.magnet) {
        flushBuffer(next, events, rng);
      }
    } else {
      const empties = [];
      next.buffer.forEach(function (id, i) {
        if ((id === null || id === undefined) && empties.length < 2) empties.push(i);
      });
      if (empties.length < 2) return { state: next, events: [], ok: false, reason: 'link-blocked' };
      let overflow = false;
      if (next.rule === 'recipe') {
        overflow = next.toolboxes.some(function (b) {
          return b.recipe && b.recipe.some(function (n) { return n.color === screw.color; });
        });
      } else {
        overflow = next.toolboxes.some(function (t) { return t.color === screw.color; });
      }
      pair.forEach(function (s, i) {
        s.state = 'buffer';
        next.buffer[empties[i]] = s.id;
        events.push({ type: 'fly-buffer', screwId: s.id, slot: empties[i], overflow: overflow });
      });
    }

    compactBuffer(next);
    noteBufferHighWater(next);
    applyHingeSwing(next, events);
    dropEmptyPlates(next, events, screw.id);
    maybeRescue(next, events, rng);
    next.moves += 1;
    if (totalRemaining(next) === 0) {
      next.status = 'won';
      events.push({ type: 'win' });
    } else if (!next.screws.some(function (s) {
      return s.state === 'hidden' || (s.state === 'fixed' && !(s.ice > 0));
    })) {
      next.status = 'lost';
      events.push({ type: 'lose', reason: 'no-moves' });
    }
    return { state: next, events: events, ok: true, reason: 'ok' };
  }

  /**
   * 点击一颗螺丝。不修改入参，返回 { state, events, ok, reason }。
   * events 供渲染层播放动画：pick / fly-toolbox / fly-buffer / clear / refill / reflow / win / lose。
   * 失败语义：备选区满且无同色箱 → lost。
   */
  function clickScrew(state, screwId, options) {
    const opts = options || {};
    const rng = opts.rng || null;
    const next = deepClone(state);
    if (next.status !== 'playing') return { state: next, events: [], ok: false, reason: 'not-playing' };
    const screw = next.screws.find(function (s) { return s.id === screwId; });
    if (!screw || screw.state !== 'fixed') return { state: next, events: [], ok: false, reason: 'not-fixed' };
    if (isCovered(screw, next.plates)) return { state: next, events: [], ok: false, reason: 'covered' };
    if (screw.ice > 0) return { state: next, events: [], ok: false, reason: 'frozen' };
    if (screw.linkId) return clickLinkedScrew(next, screw, opts, rng);

    const events = [{ type: 'pick', screwId: screw.id }];
    const emptySlot = next.buffer.findIndex(function (id) { return id === null || id === undefined; });
    let boxIndex = -1;
    let selectedRejected = false;
    if (next.rule === 'recipe') {
      if (Number.isInteger(opts.boxIndex) && opts.boxIndex >= 0 && opts.boxIndex < next.toolboxes.length) {
        const chosen = next.toolboxes[opts.boxIndex];
        if (boxAcceptsScrew(next, chosen, screw)) boxIndex = opts.boxIndex;
        else selectedRejected = !!chosen && Array.isArray(chosen.recipe) && chosen.recipe.length > 0;
      } else {
        boxIndex = next.toolboxes.findIndex(function (box) { return boxAcceptsScrew(next, box, screw); });
      }
    } else {
      boxIndex = fittingBoxIndex(next, screw);
    }

    if (boxIndex >= 0) {
      const box = next.toolboxes[boxIndex];
      screw.state = 'toolbox';
      box.slots.push(screw.id);
      events.push({ type: 'fly-toolbox', screwId: screw.id, boxColor: box.color, boxIndex: boxIndex });
      tickIce(next, events, screw);
      const cleared = next.rule === 'classic' ? box.slots.length === BOX_CAPACITY
        : (next.rule === 'sum' ? boxSumOf(next, box) === next.target : boxRecipeDone(next, box));
      if (cleared) {
        events.push({ type: 'clear', boxColor: box.color, boxIndex: boxIndex, screwIds: box.slots.slice() });
        if (next.rule === 'recipe') {
          refillRecipeBox(next, boxIndex, events);
        } else {
          const newColor = takeNextBoxColor(next, boxIndex, rng);
          box.color = newColor;
          box.slots = [];
          events.push({ type: 'refill', boxColor: newColor, boxIndex: boxIndex });
        }
        flushBuffer(next, events, rng);
      } else if (screw.magnet) {
        // 磁铁彩蛋：未凑满时也额外触发一次回流，把备选区能塞下的螺丝吸回来
        flushBuffer(next, events, rng);
      }
    } else {
      // 备选区满且无箱可收/超余量：本应失败；可先挂起弹“救赎题”，或由 quizRescue 扩格收下这一颗
      const wantRescue = opts.quizRescue === true && !next.quizRescueUsed;
      if (emptySlot < 0 && !wantRescue) {
        if (opts.deferFailure && !next.quizRescueUsed) {
          return { state: next, events: events, ok: false, reason: 'quiz-needed' };
        }
        next.status = 'lost';
        events.push({ type: 'lose', screwId: screw.id });
        next.moves += 1;
        return { state: next, events: events, ok: true, reason: 'lost' };
      }
      // 点数/配方规则：箱存在但塞不下、或没选对箱 → 先放备选区并提示
      let overflow = false;
      if (next.rule === 'sum') overflow = next.toolboxes.some(function (t) { return t.color === screw.color; });
      else if (next.rule === 'recipe') {
        overflow = selectedRejected || next.toolboxes.some(function (box) { return boxAcceptsScrew(next, box, screw); });
      }
      let slotIndex = emptySlot;
      const rescued = emptySlot < 0;
      if (rescued) {
        // 救赎：本关备选格 +1，把这一颗超限螺丝收进去
        next.buffer.push(null);
        next.bufferCap = next.buffer.length;
        next.quizRescueUsed = true;
        slotIndex = next.buffer.length - 1;
      }
      screw.state = 'buffer';
      next.buffer[slotIndex] = screw.id;
      events.push({ type: 'fly-buffer', screwId: screw.id, slot: slotIndex, overflow: overflow, rescued: rescued });
    }

    compactBuffer(next);
    noteBufferHighWater(next);
    // 单螺丝悬挂：只剩一颗且支点在一侧 → 木板以该螺丝为轴垂下（仍固定，不消失）。
    applyHingeSwing(next, events);
    // 板子掉落：一块板上所有螺丝都离开（进箱/备选/消除）后，板子移除，解锁其下方螺丝。
    dropEmptyPlates(next, events, screw.id);
    maybeRescue(next, events, rng);
    next.moves += 1;
    if (totalRemaining(next) === 0) {
      next.status = 'won';
      events.push({ type: 'win' });
    } else if (!next.screws.some(function (s) {
      return s.state === 'hidden' || (s.state === 'fixed' && !(s.ice > 0));
    })) {
      // 没有可拆/待解锁的螺丝，但仍有残留（半满箱/备选螺丝）→ 死局判负，避免卡住无操作
      next.status = 'lost';
      events.push({ type: 'lose', reason: 'no-moves' });
    }
    return { state: next, events: events, ok: true, reason: 'ok' };
  }

  function makeNumberQuiz(prompt, answer, rng) {
    const rand = rng || Math.random;
    const opts = [answer];
    [answer + 1, answer - 1, answer + 2, answer - 2, answer + 3, answer + 4].forEach(function (v) {
      if (opts.length < 4 && Number.isInteger(v) && v > 0 && opts.indexOf(v) < 0) opts.push(v);
    });
    let bump = 9;
    while (opts.length < 4) {
      if (opts.indexOf(bump) < 0) opts.push(bump);
      bump++;
    }
    const shuffledOpts = shuffled(opts, rand);
    return { prompt: prompt, options: shuffledOpts, answer: answer, answerIndex: shuffledOpts.indexOf(answer) };
  }

  /**
   * 生成一道“救赎题”：按当前盘面自动出题（经典 / 单色点数 / 双色配方），
   * 只考简单加减与盘点，返回 { prompt, options, answer, answerIndex }。
   * 答对可用 clickScrew 的 quizRescue 获得本关一次“备选 +1 格”的塞满豁免。
   */
  function generateQuiz(state, rng) {
    const rand = rng || Math.random;
    const boxes = state.toolboxes || [];
    if (state.rule === 'recipe') {
      const live = boxes.filter(function (b) { return Array.isArray(b.recipe) && b.recipe.length; });
      const entries = [];
      live.forEach(function (box) {
        box.recipe.forEach(function (n) {
          const filled = Math.min(n.need, boxRecipeFilled(state, box, n.color));
          if (filled > 0 && filled < n.need) {
            entries.push({ color: n.color, filled: filled, need: n.need, rem: n.need - filled });
          }
        });
      });
      if (entries.length) {
        const e = entries[Math.floor(rand() * entries.length) % entries.length];
        return makeNumberQuiz('配方箱里「' + colorNameForQuiz(e.color) + '」已放 ' + e.filled + ' 颗，凑满它需要的 ' + e.need + ' 颗还差几颗？', e.rem, rand);
      }
      if (live.length) {
        const box = live[Math.floor(rand() * live.length) % live.length];
        const total = box.recipe.reduce(function (a, n) { return a + n.need; }, 0);
        const parts = box.recipe.map(function (n) { return colorNameForQuiz(n.color) + ' ' + n.need; }).join(' + ');
        return makeNumberQuiz('这个混色配方箱一共要放几颗螺丝？（' + parts + '）', total, rand);
      }
      return makeNumberQuiz('简单算一算：3 + 4 等于多少？', 7, rand);
    }
    if (state.rule === 'sum') {
      const live = boxes.filter(function (b) { return !!b.color; });
      const partial = live.filter(function (b) {
        const sum = boxSumOf(state, b);
        return sum > 0 && sum < state.target;
      });
      if (partial.length) {
        const box = partial[Math.floor(rand() * partial.length) % partial.length];
        const sum = boxSumOf(state, box);
        return makeNumberQuiz('「' + colorNameForQuiz(box.color) + '」箱已有 ' + sum + ' 点，凑满 ' + state.target + ' 点还差几点？', state.target - sum, rand);
      }
      const target = state.target || 6;
      const a = 2, b = Math.max(1, Math.min(3, target - 4));
      const answer = target - a - b;
      return makeNumberQuiz('点数凑满题：' + a + ' + ' + b + ' + ? = ' + target + '，? 是多少？', answer, rand);
    }
    const partial = boxes.filter(function (b) { return b.slots && b.slots.length > 0 && b.slots.length < BOX_CAPACITY; });
    if (partial.length) {
      const box = partial[Math.floor(rand() * partial.length) % partial.length];
      const n = Math.min(BOX_CAPACITY - 1, box.slots.length);
      return makeNumberQuiz('同色箱集满 3 颗消除，箱里已有 ' + n + ' 颗，还差几颗？', BOX_CAPACITY - n, rand);
    }
    const a = 1 + Math.floor(rand() * 3);
    const b = 1 + Math.floor(rand() * 3);
    return makeNumberQuiz('简单算一算：' + a + ' + ' + b + ' 等于多少？', a + b, rand);
  }

  /**
   * 校验/规范化外部存档，返回干净 state 或 null。用于 localStorage 续玩。
   */
  function normalizeState(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (!Array.isArray(raw.screws) || !Array.isArray(raw.plates) || !Array.isArray(raw.toolboxes)) return null;
    if (!Array.isArray(raw.colors) || !Array.isArray(raw.buffer)) return null;
    const colors = raw.colors.filter(function (c) { return typeof c === 'string'; });
    const rule = raw.rule === 'sum' ? 'sum' : (raw.rule === 'recipe' ? 'recipe' : 'classic');
    const target = rule === 'classic'
      ? 0
      : (rule === 'recipe' ? 3 : clamp(Number.isFinite(raw.target) ? Math.floor(raw.target) : 6, 4, 9));
    const plates = raw.plates.filter(function (p) { return p && Number.isFinite(p.id); }).map(function (p) {
      const copy = Object.assign({}, p, { removed: !!p.removed, hidden: !!p.hidden });
      copy.angle = Number.isFinite(p.angle) ? p.angle : 0;
      if (p.pivot && Number.isFinite(p.pivot.x) && Number.isFinite(p.pivot.y)) {
        copy.pivot = { x: p.pivot.x, y: p.pivot.y };
      } else {
        copy.pivot = null;
      }
      copy.material = p.material === 'glass' ? 'glass'
        : (p.material === 'wood' ? 'wood' : (p.z >= 1000 ? 'glass' : 'wood'));
      return copy;
    });
    const screws = raw.screws.filter(function (s) {
      return s && Number.isInteger(s.id) && typeof s.color === 'string' && typeof s.state === 'string';
    }).map(function (s) {
      const copy = Object.assign({}, s);
      if (rule !== 'classic') {
        const pip = Number.isFinite(s.pip) ? Math.round(s.pip) : 1;
        copy.pip = clamp(pip, 1, 3);
      } else {
        delete copy.pip;
      }
      if (Number.isFinite(s.ice) && s.ice > 0) copy.ice = clamp(Math.round(s.ice), 1, 9);
      else delete copy.ice;
      if (s.magnet) copy.magnet = true; else delete copy.magnet;
      if (Number.isInteger(s.linkId) && s.linkId > 0) copy.linkId = s.linkId; else delete copy.linkId;
      return copy;
    });
    const maxBoxSlots = rule === 'classic' ? BOX_CAPACITY : 8;
    const toolboxes = raw.toolboxes.slice(0, TOOLBOX_COUNT).map(function (t) {
      const slots = Array.isArray(t && t.slots) ? t.slots.slice(0, maxBoxSlots) : [];
      if (rule === 'recipe') {
        const recipe = Array.isArray(t && t.recipe) ? t.recipe.filter(function (n) {
          return n && typeof n.color === 'string' && Number.isFinite(n.need) && n.need > 0;
        }).map(function (n) { return { color: n.color, need: Math.round(n.need) }; }) : [];
        return { color: t && typeof t.color === 'string' ? t.color : (recipe[0] ? recipe[0].color : null), slots: slots, recipe: recipe };
      }
      return { color: t && t.color, slots: slots };
    });
    function sanitizeRecipeQueue(arr) {
      if (!Array.isArray(arr)) return [];
      return arr.map(function (r) {
        if (!r || !Array.isArray(r.needs)) return null;
        const needs = r.needs.filter(function (n) {
          return n && typeof n.color === 'string' && Number.isFinite(n.need) && n.need > 0;
        }).map(function (n) { return { color: n.color, need: Math.round(n.need) }; });
        return needs.length ? { needs: needs } : null;
      }).filter(Boolean);
    }
    const bufferCap = clamp(Number(raw.bufferCap) || raw.buffer.length || BUFFER_CAPACITY, 2, 10);
    const buffer = raw.buffer.slice(0, bufferCap).map(function (id) {
      return Number.isInteger(id) ? id : null;
    });
    while (buffer.length < bufferCap) buffer.push(null);
    return {
      seed: Number.isFinite(raw.seed) ? raw.seed >>> 0 : 1,
      level: Number.isFinite(raw.level) ? clamp(Math.floor(raw.level), 0, LEVEL_COUNT - 1) : 0,
      status: ['playing', 'won', 'lost'].indexOf(raw.status) >= 0 ? raw.status : 'playing',
      colors: colors,
      plates: plates,
      screws: screws,
      toolboxes: toolboxes,
      buffer: buffer,
      bufferCap: bufferCap,
      rescueAt: Number.isFinite(raw.rescueAt) ? Math.max(0, Math.floor(raw.rescueAt)) : 0,
      rescueUsed: !!raw.rescueUsed,
      rule: rule,
      target: target,
      recipeQueue: sanitizeRecipeQueue(raw.recipeQueue),
      hiddenRecipeQueue: sanitizeRecipeQueue(raw.hiddenRecipeQueue),
      boxQueue: Array.isArray(raw.boxQueue) ? raw.boxQueue.filter(function (c) { return typeof c === 'string'; }) : undefined,
      hiddenBoxQueue: Array.isArray(raw.hiddenBoxQueue) ? raw.hiddenBoxQueue.filter(function (c) { return typeof c === 'string'; }) : undefined,
      quizRescueUsed: !!raw.quizRescueUsed,
      showPips: raw.showPips === true,
      maxBufferUsed: Number.isFinite(raw.maxBufferUsed) ? Math.max(0, Math.floor(raw.maxBufferUsed)) : 0,
      moves: Number.isFinite(raw.moves) ? Math.max(0, Math.floor(raw.moves)) : 0
    };
  }

  return {
    COLORS: COLORS,
    LEVELS: LEVELS,
    LEVEL_COUNT: LEVEL_COUNT,
    levelConfig: levelConfig,
    SUM_FROM_LEVEL: SUM_FROM_LEVEL,
    RECIPE_FROM_LEVEL: RECIPE_FROM_LEVEL,
    sumTargetForLevel: sumTargetForLevel,
    specialPlanForLevel: specialPlanForLevel,
    TOOLBOX_COUNT: TOOLBOX_COUNT,
    BOX_CAPACITY: BOX_CAPACITY,
    BUFFER_CAPACITY: BUFFER_CAPACITY,
    SCREWS_PER_PLATE: SCREWS_PER_PLATE,
    SHAPE_RULES: SHAPE_RULES,
    SCREW_RADIUS: SCREW_RADIUS,
    makeRng: makeRng,
    generateLevel: generateLevel,
    isCovered: isCovered,
    isPlayable: isPlayable,
    playableIds: playableIds,
    totalRemaining: totalRemaining,
    starRating: starRating,
    clickScrew: clickScrew,
    normalizeState: normalizeState,
    boxByColor: boxByColor,
    boxSumOf: boxSumOf,
    screwPip: screwPip,
    fittingBoxIndex: fittingBoxIndex,
    boxRecipeFilled: boxRecipeFilled,
    boxRecipeRemainingFor: boxRecipeRemainingFor,
    boxAcceptsScrew: boxAcceptsScrew,
    boxRecipeDone: boxRecipeDone,
    topBlocker: topBlocker,
    generateQuiz: generateQuiz
  };
});
