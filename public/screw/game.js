'use strict';

/*
 * 打个螺丝 · 渲染与交互层
 *
 * 界面严格复刻 IcedSoul/minigame-everyday 的 day-01-screw（MIT）：
 *  - 逻辑画布 720×1280，背景 #2d3142
 *  - 7 色调色板：#e63946/#f4a261/#e9c46a/#2a9d8f/#457b9d/#9b5de5/#f15bb5
 *  - 顶部工具箱 140×90 彩色圆角矩形 + 顶部标签 + 3 孔；备选区深色框 + 5 圆洞
 *  - 板子 5 种木色 + 阴影 + 上沿高光 + 木纹线；螺丝半径 24 + 深色描边 + 白高光，不可点 alpha 0.4
 * 规格来源：day-01-screw/js/core/config.js、js/core/levelData.js、js/scene/GameScene.js、js/main.js
 *
 * 逻辑规则由 screw_core.js 负责（20 关递进 / 乱序布局 / 保底隐藏层）。
 * 本文件只做绘制与交互，不修改任何规则数据。
 */
(function () {
  const Core = window.ScrewCore;
  if (!Core) throw new Error('ScrewCore 未加载');

  const SAVE_KEY = 'screw_save_v1';
  const PROGRESS_KEY = 'screw_progress_v1';

  // ── IcedSoul 原始规格（逐值照搬） ──
  const VIEW_W = 720;
  const VIEW_H = 1280;
  const BG = '#2d3142';                 // main.js backgroundColor
  const SCREW_RADIUS = 24;              // config.js
  const BOARD_RADIUS = 16;
  const BOX_SLOT_CAPACITY = 3;
  const SCREW_MIN_DIST = SCREW_RADIUS * 2 + 8;

  // config.js 的 7 色，按 core 的颜色名顺序一一映射。
  const REF_COLORS = ['#e63946', '#f4a261', '#e9c46a', '#2a9d8f', '#457b9d', '#9b5de5', '#f15bb5'];
  const REF_NAMES = ['red', 'orange', 'yellow', 'teal', 'blue', 'purple', 'pink'];
  const COLOR_NAMES = {
    coral: '红', amber: '橙', mint: '黄', azure: '青',
    violet: '蓝', rose: '紫', lime: '粉'
  };
  const CORE_ORDER = ['coral', 'amber', 'mint', 'azure', 'violet', 'rose', 'lime'];
  function colorHex(name) {
    const idx = CORE_ORDER.indexOf(name);
    return REF_COLORS[idx >= 0 ? idx : 0];
  }
  function colorCn(name) { return COLOR_NAMES[name] || '红'; }

  // levelData.js 布局常量（逻辑坐标）
  const BOX_Y = 170, BOX_W = 140, BOX_H = 90, BOX_GAP = 16;
  // 底部备选区托盘：参考 Screw Jam 的独立托盘——口径放大到 46（螺丝半径 24 的约 1.9 倍），
  // 面板 584×136，5 个洞排开占满中下部，视觉分量与上方两个工具箱平衡。
  const BUFFER_HOLE_R = 46, BUFFER_GAP = 18, BUFFER_CY = 308, BUFFER_PAD_X = 26, BUFFER_PAD_Y = 22;
  const PLAY_TOP = 400, PLAY_BOTTOM = 1240, PLAY_LEFT = 50, PLAY_RIGHT = 670;
  // 可见裁剪区：比摆放区略放宽，留出悬挂摆动余量（底部到画布底，垂出部分自然出画）。
  const CLIP_LEFT = 24, CLIP_TOP = 372, CLIP_RIGHT = 696, CLIP_BOTTOM = 1280;
  const WOOD_COLORS = ['#a0826d', '#8f725c', '#b89576', '#7c6654', '#c4a37e'];
  const GLASS_TINTS = ['#9fd4ff', '#c6b8ff', '#9fe6d6', '#bcd4ff'];
  const GRAVITY = 3400;                 // 木板掉落加速度（逻辑像素/秒²）

  let canvas, ctx, dpr = 1;
  let state = null;
  let animations = [];
  let falling = [];                     // 正在掉落的木板（重力 + 旋转）
  let particles = [];                   // 木屑粒子
  let wobbles = Object.create(null);    // plateId -> { t, dur, amp } 拆螺丝后的木板轻晃 / 被挡提示
  let swings = Object.create(null);     // plateId -> { t, dur } 单螺丝支点垂下的摆动动画
  let blockFlashes = Object.create(null); // plateId -> { t, dur } 点击被挡螺丝时高亮压住它的上层板
  let shake = { t: 0, dur: 0, amp: 0 }; // 掉落时的轻微震感
  let selectedBox = 0;                  // 配方模式：当前选中的目标工具箱
  let quizCtx = null;                   // 失败点救赎题上下文（打开答题时才非空）
  let hitMap = Object.create(null);
  let rafId = 0;
  let hintText = '';
  let hintUntil = 0;
  let resultShown = false;

  function resetFx() {
    falling = [];
    particles = [];
    wobbles = Object.create(null);
    swings = Object.create(null);
    blockFlashes = Object.create(null);
    shake = { t: 0, dur: 0, amp: 0 };
  }

  // 颜色工具：hex → rgb / 混色 / 带透明度
  function hexToRgb(hex) {
    let h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h, 16) || 0;
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  function mixHex(hex, other, t) {
    const a = hexToRgb(hex), b = hexToRgb(other);
    const r = Math.round(a.r + (b.r - a.r) * t);
    const g = Math.round(a.g + (b.g - a.g) * t);
    const bl = Math.round(a.b + (b.b - a.b) * t);
    return 'rgb(' + r + ',' + g + ',' + bl + ')';
  }
  function rgbaHex(hex, alpha) {
    const c = hexToRgb(hex);
    return 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',' + alpha + ')';
  }

  // ── WebAudio 合成手感音效（无外链素材，首次手势后创建） ──
  let audioCtx = null;
  function getAudioCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') { try { audioCtx.resume(); } catch (e) {} }
    return audioCtx;
  }
  function sfxTone(ac, freq, start, dur, type, gain) {
    const t0 = ac.currentTime + start;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain || 0.05, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(ac.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.03);
  }
  function playSfx(kind) {
    try {
      if (navigator.vibrate) {
        navigator.vibrate(kind === 'drop' ? 24 : (kind === 'clear' ? 12 : (kind === 'pick' || kind === 'rescue' ? 6 : 0)));
      }
    } catch (e) {}
    let ac = null;
    try { ac = getAudioCtx(); } catch (e) { ac = null; }
    if (!ac) return;
    try {
      if (kind === 'pick') sfxTone(ac, 520, 0, 0.05, 'triangle', 0.042);
      else if (kind === 'buffer') sfxTone(ac, 220, 0, 0.09, 'sine', 0.038);
      else if (kind === 'refill') sfxTone(ac, 440, 0, 0.07, 'triangle', 0.032);
      else if (kind === 'clear') { sfxTone(ac, 660, 0, 0.10, 'sine', 0.05); sfxTone(ac, 880, 0.07, 0.14, 'sine', 0.055); }
      else if (kind === 'thaw') { sfxTone(ac, 1180, 0, 0.08, 'sine', 0.04); sfxTone(ac, 1560, 0.06, 0.12, 'sine', 0.034); }
      else if (kind === 'swing') sfxTone(ac, 180, 0, 0.16, 'sawtooth', 0.022);
      else if (kind === 'drop') { sfxTone(ac, 110, 0, 0.18, 'sine', 0.065); sfxTone(ac, 72, 0.02, 0.22, 'triangle', 0.05); }
      else if (kind === 'rescue') { sfxTone(ac, 784, 0, 0.1, 'sine', 0.05); sfxTone(ac, 1047, 0.08, 0.16, 'sine', 0.05); }
      else if (kind === 'win') [523, 659, 784, 1047].forEach(function (f, i) { sfxTone(ac, f, i * 0.09, 0.16, 'sine', 0.05); });
      else if (kind === 'lose') [392, 330, 262].forEach(function (f, i) { sfxTone(ac, f, i * 0.1, 0.18, 'triangle', 0.048); });
    } catch (e) {}
  }

  // 四章主题：每 5 关一章
  const CHAPTERS = [
    '第一章 · 木匠入门',
    '第二章 · 纯色轮转',
    '第三章 · 叠板迷宫',
    '第四章 · 冰索大师'
  ];

  function $(id) { return document.getElementById(id); }
  function cssVar(name) {
    try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || ''; }
    catch (e) { return ''; }
  }
  function clampNum(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  // 逻辑(720×1280) → 画布(720×1280)，等比缩放适配 CSS 宽度。
  function sx(lx) { return lx * VIEW_W / 720; }
  function sy(ly) { return ly * VIEW_H / 1280; }
  function sc(v) { return v * VIEW_W / 720; }

  // ---------- 初始化 ----------
  function init() {
    canvas = $('screwCanvas');
    if (!canvas) return;
    ctx = canvas.getContext('2d');
    resize();
    window.addEventListener('resize', resize);
    canvas.addEventListener('pointerdown', onPointerDown);
    const restart = $('screwRestart');
    if (restart) restart.addEventListener('click', newGame);
    const again = $('screwResultAgain');
    if (again) again.addEventListener('click', newGame);
    const next = $('screwResultNext');
    if (next) next.addEventListener('click', function () { startLevel(Math.min(Core.LEVEL_COUNT - 1, (state.level || 0) + 1)); });
    const toLevels = $('screwResultLevels');
    if (toLevels) toLevels.addEventListener('click', function () { hideResult(); showLevelSelect(); });
    const selectBtn = $('screwOpenLevels');
    if (selectBtn) selectBtn.addEventListener('click', showLevelSelect);
    const closeSelect = $('screwLevelClose');
    if (closeSelect) closeSelect.addEventListener('click', function () {
      hideLevelSelect();
      if (!state) startLevel(0);
    });
    const quizSkip = $('screwQuizSkip');
    if (quizSkip) quizSkip.addEventListener('click', function () { finishQuiz(false); });
    if (!resumeOrNew()) showLevelSelect();
  }

  function resize() {
    dpr = Math.min(2, (window.devicePixelRatio && window.devicePixelRatio > 0) ? window.devicePixelRatio : 1);
    canvas.width = Math.round(VIEW_W * dpr);
    canvas.height = Math.round(VIEW_H * dpr);
  }

  // ---------- 存档 / 进度 ----------
  function loadProgress() {
    try {
      const raw = JSON.parse(localStorage.getItem(PROGRESS_KEY) || 'null');
      if (!raw || !Number.isInteger(raw.unlocked)) return { unlocked: 1, best: {}, bestStars: {} };
      return {
        unlocked: clampNum(raw.unlocked, 1, Core.LEVEL_COUNT),
        best: raw.best && typeof raw.best === 'object' ? raw.best : {},
        bestStars: raw.bestStars && typeof raw.bestStars === 'object' ? raw.bestStars : {}
      };
    } catch (e) { return { unlocked: 1, best: {}, bestStars: {} }; }
  }
  function saveProgress(p) { try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch (e) {} }
  function unlockNext(level, stars) {
    const p = loadProgress();
    const next = level + 2;
    if (next > p.unlocked && next <= Core.LEVEL_COUNT) p.unlocked = next;
    const key = String(level);
    if (!p.best[key] || state.moves < p.best[key]) p.best[key] = state.moves;
    if (Number.isFinite(stars) && (!p.bestStars[key] || stars > p.bestStars[key])) p.bestStars[key] = stars;
    saveProgress(p);
  }
  function saveState() {
    try {
      if (!state || state.status !== 'playing') { localStorage.removeItem(SAVE_KEY); return; }
      localStorage.setItem(SAVE_KEY, JSON.stringify(state));
    } catch (e) {}
  }
  function loadState() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      return raw ? Core.normalizeState(JSON.parse(raw)) : null;
    } catch (e) { return null; }
  }

  function startLevel(level) {
    state = Core.generateLevel({ level: level, seed: (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0 });
    animations = []; hitMap = Object.create(null); resultShown = false; hintText = '';
    resetFx();
    selectedBox = 0;
    quizCtx = null; hideQuiz();
    hideLevelSelect(); hideResult(); saveState();
    setHint(state.rule === 'recipe'
      ? '第 ' + (level + 1) + ' 关 · 先点工具箱选目标，再点配方需要的颜色凑满 3 颗'
      : (state.rule === 'sum'
        ? '第 ' + (level + 1) + ' 关 · 同色螺丝点数凑满 ' + state.target + ' 才消除'
        : '第 ' + (level + 1) + ' 关 · 点未被压住的螺丝，同色会飞进对应工具箱'));
    startLoop();
  }
  function newGame() { startLevel(state ? (state.level || 0) : 0); }
  function resumeOrNew() {
    const saved = loadState();
    if (saved && saved.status === 'playing' && saved.screws.length) {
      state = saved; animations = []; hitMap = Object.create(null); resultShown = false;
      resetFx();
      selectedBox = 0;
      quizCtx = null; hideQuiz();
      hideResult(); setHint('已恢复上局，继续把螺丝送进工具箱'); startLoop();
      return true;
    }
    return false;
  }

  // ---------- 交互 ----------
  function onPointerDown(event) {
    if (!state || state.status !== 'playing') return;
    const rect = canvas.getBoundingClientRect();
    const px = (event.clientX - rect.left) * (VIEW_W / (rect.width || VIEW_W));
    const py = (event.clientY - rect.top) * (VIEW_H / (rect.height || VIEW_H));
    // 配方模式：先判断是否点了工具箱（选择当前目标箱）
    if (state.rule === 'recipe') {
      const total = state.toolboxes.length;
      for (let i = 0; i < total; i++) {
        const g = boxGeom(i, total);
        if (px >= g.cx - g.w / 2 - sc(6) && px <= g.cx + g.w / 2 + sc(6) &&
            py >= g.cy - g.h / 2 - sc(6) && py <= g.cy + g.h / 2 + sc(4)) {
          if (selectedBox !== i) setHint('已选目标箱 · 点它配方里需要的颜色螺丝');
          selectedBox = i;
          return;
        }
      }
    }
    let target = null, best = Infinity;
    Object.keys(hitMap).forEach(function (key) {
      const hit = hitMap[key];
      const dx = px - hit.x, dy = py - hit.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= hit.r && dist < best) { best = dist; target = Number(key); }
    });
    if (target === null) return;
    const before = state;
    const result = Core.clickScrew(before, target, {
      rng: Math.random,
      boxIndex: state.rule === 'recipe' ? selectedBox : undefined,
      deferFailure: true
    });
    if (!result.ok && result.reason === 'quiz-needed') { openQuiz(before, target); return; }
    if (!result.ok) {
      state = result.state;
      if (result.reason === 'covered') {
        const blocker = Core.topBlocker(before, target);
        if (blocker) {
          wobbles[blocker.plateId] = { t: 0, dur: 360, amp: 0.05 };
          blockFlashes[blocker.plateId] = { t: 0, dur: 460 };
          setHint(blocker.material === 'glass' ? '被上层玻璃板压住了，先拆它上面的螺丝' : '被上层木板压住了，先拆它上面的螺丝');
        } else {
          setHint('这颗螺丝被上层木板压住了，先拆上面的');
        }
      } else if (result.reason === 'frozen') {
        const fs = before.screws.find(function (s) { return s.id === target; });
        setHint('冰冻螺丝：还需送出 ' + (fs && fs.ice ? fs.ice : 0) + ' 颗螺丝解冻');
      } else if (result.reason === 'link-blocked') {
        setHint('绳系两颗要一起放：箱子或备选需同时放得下它们');
      }
      return;
    }
    settleClick(before, result);
  }

  function settleClick(before, result) {
    state = result.state;
    playEvents(before, result.events);
    if (state.status === 'won') {
      setHint('全部清空，通关！');
      unlockNext(state.level || 0, Core.starRating(state));
      showResult(true); saveState();
    } else if (state.status === 'lost') {
      const noFixed = !state.screws.some(function (s) { return s.state === 'fixed'; });
      setHint(noFixed
        ? '没有可拆的螺丝了，残留配方未凑齐'
        : (state.rule === 'recipe'
          ? '备选区已满，当前箱装不下这颗'
          : (state.rule === 'sum' ? '备选区已满，同色箱余量也塞不下' : '备选区已满，没有匹配的工具箱')));
      showResult(false); saveState();
    } else saveState();
  }

  // ---------- 救赎答题（失败点弹出；答对给本关备选 +1 格的塞满豁免） ----------
  function hideQuiz() { const el = $('screwQuiz'); if (el) el.hidden = true; }
  function openQuiz(before, target) {
    const quiz = Core.generateQuiz(before, Math.random);
    quizCtx = { before: before, target: target, quiz: quiz };
    const el = $('screwQuiz');
    if (!el) { finishQuiz(false); return; }
    $('screwQuizPrompt').textContent = quiz.prompt;
    $('screwQuizNote').textContent = '答对：本关获得 1 次救赎（备选格 +1，自动收下这颗螺丝）。答错或放弃：按原规则结束本局，没有额外惩罚。';
    const optsEl = $('screwQuizOptions');
    optsEl.replaceChildren();
    quiz.options.forEach(function (val, idx) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ui-button ui-button--secondary screw-quiz-option';
      btn.textContent = String(val);
      btn.addEventListener('click', function () { finishQuiz(idx === quiz.answerIndex); });
      optsEl.appendChild(btn);
    });
    el.hidden = false;
  }
  function finishQuiz(correct) {
    if (!quizCtx) return;
    const ctx = quizCtx;
    quizCtx = null;
    hideQuiz();
    const result = Core.clickScrew(ctx.before, ctx.target, {
      rng: Math.random,
      boxIndex: ctx.before.rule === 'recipe' ? selectedBox : undefined,
      quizRescue: !!correct
    });
    if (result.ok) {
      settleClick(ctx.before, result);
      if (correct && state.status === 'playing') { setHint('答对了！获得救赎：备选格 +1，已收下这颗螺丝'); playSfx('rescue'); }
      else if (!correct && state.status === 'lost') setHint('答错了，本局结束');
    }
  }

  // ---------- 事件 → 动画 ----------
  function oldScrewPos(before, id) {
    const s = before.screws.find(function (item) { return item.id === id; });
    if (!s) return { x: sx(360), y: sy(PLAY_TOP) };
    return { x: sx(s.x), y: sy(s.y) };
  }
  function boxGeom(index, total) {
    const totalW = total * BOX_W + (total - 1) * BOX_GAP;
    const startX = (720 - totalW) / 2;
    return { cx: sx(startX + index * (BOX_W + BOX_GAP) + BOX_W / 2), cy: sy(BOX_Y), w: sc(BOX_W), h: sc(BOX_H) };
  }
  function boxIndexFromEvent(event, st) {
    if (Number.isInteger(event.boxIndex) && event.boxIndex >= 0 && event.boxIndex < st.toolboxes.length) return event.boxIndex;
    const i = st.toolboxes.findIndex(function (t) { return t.color === event.boxColor; });
    return i >= 0 ? i : 0;
  }
  // 经典规则：飞入箱中第 index 个圆孔；点数规则：飞入箱体中央的点数进度处。
  function boxTargetPos(boxIndex, slotIndex, afterState) {
    const g = boxGeom(Math.max(0, boxIndex), afterState.toolboxes.length);
    if (afterState.rule !== 'classic') return { x: g.cx, y: g.cy + sc(10) };
    const t = (slotIndex + 1) / (BOX_SLOT_CAPACITY + 1);
    return { x: g.cx - g.w / 2 + g.w * t, y: g.cy + sc(8) };
  }
  // 备选格布局：≥7 格（救赎 +1 后）时自动缩小圆洞与间距，保证仍在画布内。
  function bufferLayout(n) {
    if (n >= 7) return { r: 34, gap: 12, padX: 20, padY: 18, cy: BUFFER_CY };
    return { r: BUFFER_HOLE_R, gap: BUFFER_GAP, padX: BUFFER_PAD_X, padY: BUFFER_PAD_Y, cy: BUFFER_CY };
  }
  function bufferHolePos(slot) {
    const n = state ? state.buffer.length : 5;
    const lay = bufferLayout(n);
    const totalHolesW = n * (lay.r * 2) + (n - 1) * lay.gap;
    const startCx = (720 - totalHolesW) / 2 + lay.r;
    return { x: sx(startCx + slot * (lay.r * 2 + lay.gap)), y: sy(lay.cy) };
  }
  function playEvents(before, events) {
    events.forEach(function (event) {
      if (event.type === 'pick') {
        // 拆掉一颗但木板还有其他螺丝固定（尚未只剩单颗悬挂）：木板朝缺口方向轻晃一下。
        const s = before.screws.find(function (item) { return item.id === event.screwId; });
        const plate = s ? before.plates.find(function (p) { return p.id === s.plateId; }) : null;
        const after = plate ? state.plates.find(function (p) { return p.id === plate.id; }) : null;
        if (s && plate && after && !after.removed && !after.angle) wobblePlate(plate, s);
        if (s) playSfx('pick');
        if (s && s.magnet) setHint('磁铁螺丝：放进箱子会额外触发一次备选回流');
      } else if (event.type === 'plate-swing') {
        // 只剩一颗侧边螺丝：木板以它为支点，从水平摆到竖直垂下（仍被钉住）。
        delete wobbles[event.plateId];
        swings[event.plateId] = { t: 0, dur: 640 };
        playSfx('swing');
      } else if (event.type === 'plate-drop') {
        // 木板最后一颗螺丝已卸掉：等螺丝飞出后整块木板受重力倾倒、旋转、坠落。
        const plate = before.plates.find(function (p) { return p.id === event.plateId; });
        const cause = before.screws.find(function (item) { return item.id === event.causeScrewId; });
        if (plate) {
          startPlateFall(plate, cause);
          shake.t = 0; shake.dur = 140; shake.amp = 3;
        }
        playSfx('drop');
      } else if (event.type === 'fly-toolbox' || event.type === 'fly-buffer') {
        const s = before.screws.find(function (item) { return item.id === event.screwId; });
        if (!s) return;
        let to;
        if (event.type === 'fly-toolbox') {
          const boxIndex = boxIndexFromEvent(event, state);
          const box = state.toolboxes[boxIndex];
          const slotIndex = box ? box.slots.indexOf(event.screwId) : 0;
          to = boxTargetPos(boxIndex, Math.max(0, slotIndex), state);
        } else {
          to = bufferHolePos(event.slot);
          if (event.rescued) setHint('救赎成功！备选格 +1，已收下这颗螺丝');
          else if (event.overflow) {
            setHint(state.rule === 'recipe'
              ? '当前目标箱不需要这颗 / 余量不够，先放备选区'
              : '点数会超出同色箱余量，先放备选区');
          }
          playSfx('buffer');
        }
        animations.push(makeFly(s.color, oldScrewPos(before, event.screwId), to, 420, 0, s.pip));
      } else if (event.type === 'reflow') {
        const s = before.screws.find(function (item) { return item.id === event.screwId; });
        const from = (s && s.state === 'buffer')
          ? bufferHolePos(Math.max(0, before.buffer.indexOf(event.screwId)))
          : oldScrewPos(before, event.screwId);
        const boxIndex = boxIndexFromEvent(event, state);
        const box = state.toolboxes[boxIndex];
        const slotIndex = box ? box.slots.indexOf(event.screwId) : 0;
        animations.push(makeFly(s ? s.color : event.boxColor, from, boxTargetPos(boxIndex, Math.max(0, slotIndex), state), 340, 120, s ? s.pip : undefined));
        playSfx('refill');
      } else if (event.type === 'clear') {
        animations.push({ type: 'clear', boxColor: event.boxColor, boxIndex: event.boxIndex, t: 0, dur: 340 });
        playSfx('clear');
      } else if (event.type === 'refill') {
        playSfx('refill');
      } else if (event.type === 'thaw') {
        const s = state.screws.find(function (item) { return item.id === event.screwId; });
        setHint('冰冻螺丝解冻了！');
        if (s) spawnIceBurst(sx(s.x), sy(s.y));
        playSfx('thaw');
      } else if (event.type === 'ice-tick') {
        // 冰冻层数变化由画面上的倒计时徽章直接体现
      } else if (event.type === 'rescue') {
        setHint('隐藏层解锁！新玻璃板浮现');
        animations.push({ type: 'rescue-flash', t: 0, dur: 600 });
        playSfx('rescue');
      } else if (event.type === 'win') {
        playSfx('win');
      } else if (event.type === 'lose') {
        playSfx('lose');
      }
    });
  }
  function makeFly(color, from, to, dur, delay, pip) {
    return { type: 'fly', color: color, pip: pip, from: from, to: to, t: -(delay || 0), dur: dur };
  }

  function wobblePlate(plate, screw) {
    const cx = plate.x + plate.w / 2;
    const dir = screw.x < cx ? -1 : 1;
    wobbles[plate.id] = { t: 0, dur: 300, amp: dir * 0.03 };
  }

  function pendulumProgress(p) {
    // 欠阻尼单摆阶跃响应：0 起步加速 → 约 6% 过冲 → 回摆一次衰减停稳。
    const q = Math.min(1, Math.max(0, p));
    const decay = Math.exp(-6.5 * q);
    return 1 - decay * (Math.cos(9 * q) + (6.5 / 9) * Math.sin(9 * q));
  }

  // 当前显示角度：核心已把 plate.angle 设为目标角，摆动动画从 0 用单摆曲线追上去。
  function plateAngleNow(plate) {
    const target = plate.angle || 0;
    if (!target) return 0;
    const sf = swings[plate.id];
    if (!sf) return target;
    const p = Math.min(1, sf.t / sf.dur);
    return target * pendulumProgress(p);
  }

  // 绕支点旋转后的木板世界中心（逻辑坐标）。
  function plateCenterWorld(plate, angle) {
    const cx = plate.x + plate.w / 2, cy = plate.y + plate.h / 2;
    if (!angle || !plate.pivot) return { x: cx, y: cy };
    const px = plate.pivot.x, py = plate.pivot.y;
    const dx = cx - px, dy = cy - py;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    return { x: px + dx * cos - dy * sin, y: py + dx * sin + dy * cos };
  }

  function startPlateFall(plate, cause) {
    // 从当前姿态（可能已竖直悬挂）开始掉落，而不是跳回水平原位。
    const angle0 = plateAngleNow(plate);
    const c = plateCenterWorld(plate, angle0);
    const cx = sx(c.x), cy = sy(c.y);
    const dir = cause ? (cause.x < plate.x + plate.w / 2 ? -1 : 1) : (Math.random() < 0.5 ? -1 : 1);
    const material = plate.material === 'glass' ? 'glass' : 'wood';
    const palette = material === 'glass' ? GLASS_TINTS : WOOD_COLORS;
    const idx = ((plate.z % palette.length) + palette.length) % palette.length;
    const baseO = { x: plate.x + plate.w / 2, y: plate.y + plate.h / 2 };
    falling.push({
      cx: cx, cy: cy,
      w: sc(plate.w), h: sc(plate.h), r: sc(BOARD_RADIUS),
      color: palette[idx], material: material, seed: plate.id,
      poly: Array.isArray(plate.poly) ? plate.poly.map(function (p) { return { x: sc(p.x - baseO.x), y: sc(p.y - baseO.y) }; }) : null,
      t: -160, dur: 1500, dropped: false,
      vx: dir * (20 + Math.random() * 26),
      vy: 30,
      rot: angle0,
      spin: dir * (1.0 + Math.random() * 1.1)
    });
  }

  function spawnChips(f) {
    for (let i = 0; i < 10; i++) {
      particles.push({
        x: f.cx + (Math.random() - 0.5) * f.w * 0.86,
        y: f.cy + f.h * 0.25 + (Math.random() - 0.5) * f.h * 0.3,
        vx: (Math.random() - 0.5) * 220,
        vy: -40 - Math.random() * 120,
        size: sc(4 + Math.random() * 6),
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 14,
        t: 0, dur: 360 + Math.random() * 220,
        color: f.color
      });
    }
  }

  function spawnIceBurst(x, y) {
    for (let i = 0; i < 9; i++) {
      particles.push({
        x: x + (Math.random() - 0.5) * sc(20),
        y: y + (Math.random() - 0.5) * sc(20),
        vx: (Math.random() - 0.5) * 210,
        vy: -50 - Math.random() * 130,
        size: sc(3 + Math.random() * 4),
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 14,
        t: 0, dur: 340 + Math.random() * 180,
        color: i % 2 ? '#d7f3ff' : '#a9dcff'
      });
    }
  }

  function stepAnimations(dt) {
    animations.forEach(function (a) { a.t += dt; });
    animations = animations.filter(function (a) { return a.t < a.dur; });

    falling.forEach(function (f) {
      f.t += dt;
      if (!f.dropped && f.t >= 0) { f.dropped = true; spawnChips(f); }
    });
    falling = falling.filter(function (f) { return f.t < f.dur; });

    const sec = dt / 1000;
    particles.forEach(function (p) {
      p.t += dt;
      p.x += p.vx * sec; p.y += p.vy * sec; p.vy += 1800 * sec; p.rot += p.vr * sec;
    });
    particles = particles.filter(function (p) { return p.t < p.dur; });

    Object.keys(wobbles).forEach(function (id) {
      const w = wobbles[id];
      w.t += dt;
      if (w.t >= w.dur) delete wobbles[id];
    });

    Object.keys(swings).forEach(function (id) {
      const s = swings[id];
      s.t += dt;
      if (s.t >= s.dur) delete swings[id];
    });

    Object.keys(blockFlashes).forEach(function (id) {
      const f = blockFlashes[id];
      f.t += dt;
      if (f.t >= f.dur) delete blockFlashes[id];
    });

    if (shake.t < shake.dur) shake.t += dt;
  }

  // ---------- 渲染循环 ----------
  function startLoop() {
    if (rafId) return;
    let last = 0;
    function frame(now) {
      const dt = last ? Math.min(64, now - last) : 16;
      last = now;
      if (state) { stepAnimations(dt); draw(now); if (!rafId) return; }
      rafId = requestAnimationFrame(frame);
    }
    rafId = requestAnimationFrame(frame);
  }
  function roundRect(x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  function clipPlayfield() {
    ctx.beginPath();
    ctx.rect(sx(CLIP_LEFT), sy(CLIP_TOP), sc(CLIP_RIGHT - CLIP_LEFT), sc(CLIP_BOTTOM - CLIP_TOP));
    ctx.clip();
  }
  // 预告条：箱子下方显示“下一个（两个）”` 或“下一个配方”，把随机刷新变成可预判规划。
  function drawQueuePreview() {
    let tokens = null;
    if (state.rule === 'recipe') {
      let recipe = null;
      if (Array.isArray(state.recipeQueue) && state.recipeQueue.length) recipe = state.recipeQueue[0];
      else if (state.rescueUsed && Array.isArray(state.hiddenRecipeQueue) && state.hiddenRecipeQueue.length) recipe = state.hiddenRecipeQueue[0];
      if (recipe && Array.isArray(recipe.needs) && recipe.needs.length) {
        tokens = [{ text: '下一个配方', color: '#aeb6d6' }];
        recipe.needs.forEach(function (n, i) {
          if (i > 0) tokens.push({ text: '+', color: '#8c94b5' });
          tokens.push({ dot: colorHex(n.color) });
          tokens.push({ text: colorCn(n.color) + ' ' + n.need, color: '#ffffff' });
        });
      }
    } else if (Array.isArray(state.boxQueue)) {
      const upcoming = [];
      for (let i = 0; i < 2; i++) {
        let c = state.boxQueue[i];
        if ((c === undefined || c === null) && state.rescueUsed && Array.isArray(state.hiddenBoxQueue)) {
          const hi = i - state.boxQueue.length;
          if (hi >= 0) c = state.hiddenBoxQueue[hi];
        }
        if (c) upcoming.push(c);
      }
      if (upcoming.length) {
        tokens = [{ text: '下一个', color: '#aeb6d6' }];
        upcoming.forEach(function (c) {
          tokens.push({ dot: colorHex(c) });
          tokens.push({ text: colorCn(c), color: '#ffffff' });
        });
      }
    }
    if (!tokens || !tokens.length) return;
    ctx.save();
    ctx.font = '600 ' + Math.round(sc(14)) + 'px sans-serif';
    ctx.textBaseline = 'middle';
    let total = 0;
    tokens.forEach(function (tk) {
      if (tk.dot) { total += sc(11); tk.w = sc(11); }
      else { tk.w = ctx.measureText(tk.text).width; total += tk.w; }
    });
    const gap = sc(5);
    total += gap * (tokens.length - 1);
    const padX = sc(12), h = sc(25);
    const pillW = total + padX * 2;
    const cy = sy(235);
    const x = (720 - pillW) / 2, y = cy - h / 2;
    ctx.fillStyle = 'rgba(18,21,40,0.88)';
    roundRect(x, y, pillW, h, h / 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = sc(1);
    roundRect(x, y, pillW, h, h / 2); ctx.stroke();
    let cur = x + padX;
    tokens.forEach(function (tk) {
      if (tk.dot) {
        ctx.fillStyle = tk.dot;
        ctx.beginPath(); ctx.arc(cur + sc(5), cy, sc(5), 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = sc(1);
        ctx.beginPath(); ctx.arc(cur + sc(5), cy, sc(5), 0, Math.PI * 2); ctx.stroke();
      } else {
        ctx.fillStyle = tk.color || '#ffffff';
        ctx.textAlign = 'left';
        ctx.fillText(tk.text, cur, cy + sc(0.5));
      }
      cur += tk.w + gap;
    });
    ctx.restore();
  }

  function draw(now) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.save();
    if (shake.t < shake.dur) {
      const k = 1 - shake.t / shake.dur;
      ctx.translate(Math.sin(shake.t * 0.09) * shake.amp * k, Math.cos(shake.t * 0.13) * shake.amp * k);
    }
    drawHUD();
    drawToolboxes(now);
    drawBuffer();
    drawBoards();
    drawLinks();
    drawFalling();
    drawParticles();
    drawAnimations();
    drawHint(now);
    ctx.restore();
    if (resultShown) { ctx.fillStyle = 'rgba(20,22,42,0.35)'; ctx.fillRect(0, 0, VIEW_W, VIEW_H); }
  }

  // HUD（照 GameScene.buildHUD：白色标题 + 灰色状态，居中）
  function drawHUD() {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.font = '500 30px sans-serif';
    ctx.fillText('打个螺丝 · 第 ' + ((state.level || 0) + 1) + ' 关', VIEW_W / 2, sy(50));
    ctx.fillStyle = '#cccccc';
    ctx.font = '400 18px sans-serif';
    const remaining = Core.totalRemaining(state);
    ctx.fillText('剩余 ' + remaining + ' 颗 · 备选 ' + state.buffer.filter(function (id) { return id !== null; }).length + '/' + state.buffer.length + ' 格', VIEW_W / 2, sy(88));
  }

  // 工具箱（照 GameScene.drawToolboxInto；点数规则下显示「已凑 / 目标」与进度条）
  function boxPipSum(box) {
    let sum = 0;
    if (!box || !box.slots) return 0;
    box.slots.forEach(function (id) {
      const s = state.screws.find(function (item) { return item.id === id; });
      if (s) sum += (Number.isFinite(s.pip) ? s.pip : 1);
    });
    return sum;
  }
  function recipeFilledLocal(box, color) {
    let sum = 0;
    if (!box || !box.slots) return 0;
    box.slots.forEach(function (id) {
      const s = state.screws.find(function (item) { return item.id === id; });
      if (s && s.color === color) sum += (Number.isFinite(s.pip) ? s.pip : 1);
    });
    return sum;
  }
  function drawToolboxes(now) {
    const total = state.toolboxes.length;
    const isRecipe = state.rule === 'recipe';
    state.toolboxes.forEach(function (box, index) {
      const g = boxGeom(index, total);
      const bodyX = g.cx - g.w / 2, bodyY = g.cy - g.h / 2 + sc(10);
      const bodyH = g.h - sc(10);
      const hasRecipe = isRecipe && Array.isArray(box.recipe) && box.recipe.length > 0;
      const fill = colorHex(box.color || (box.recipe && box.recipe[0] ? box.recipe[0].color : 'coral'));
      const dark = '#1a1d2e';
      let flash = 0;
      animations.forEach(function (a) {
        if (a.type === 'clear' && a.t >= 0 && (a.boxIndex === index || (a.boxIndex === undefined && a.boxColor === box.color))) {
          flash = Math.max(flash, 1 - a.t / a.dur);
        }
      });
      ctx.save();
      if (isRecipe) {
        // 配方箱：深色卡片 + 顶部混色条（按配方颜色比例分段，2 色或 3 色）
        ctx.fillStyle = '#232741';
        roundRect(bodyX, bodyY, g.w, bodyH, sc(12)); ctx.fill();
        if (hasRecipe) {
          ctx.save();
          roundRect(bodyX, bodyY, g.w, bodyH, sc(12)); ctx.clip();
          const sumNeed = box.recipe.reduce(function (a, n) { return a + n.need; }, 0) || 1;
          let stripX = bodyX;
          box.recipe.forEach(function (n) {
            const wseg = g.w * (n.need / sumNeed);
            ctx.fillStyle = colorHex(n.color);
            ctx.fillRect(stripX, bodyY, wseg + 0.5, sc(9));
            stripX += wseg;
          });
          ctx.fillStyle = 'rgba(255,255,255,0.16)';
          ctx.fillRect(bodyX, bodyY, g.w, sc(3));
          ctx.restore();
        }
        ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = sc(2);
        roundRect(bodyX, bodyY, g.w, bodyH, sc(12)); ctx.stroke();
        // 顶部标签：配方
        const hw = sc(50), hh = sc(20);
        ctx.fillStyle = '#15192d';
        roundRect(g.cx - hw / 2, g.cy - g.h / 2 - sc(2), hw, hh, sc(8)); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = '500 ' + Math.round(sc(13)) + 'px sans-serif';
        ctx.fillText('配方', g.cx, g.cy - g.h / 2 + sc(9));
        if (!hasRecipe) {
          ctx.fillStyle = 'rgba(255,255,255,0.55)';
          ctx.font = '500 ' + Math.round(sc(14)) + 'px sans-serif';
          ctx.fillText('等待配方', g.cx, g.cy + sc(10));
        } else {
          const rows = box.recipe.slice(0, 3);
          const dense = rows.length >= 3;
          const rowGap = sc(dense ? 14 : 22);
          const firstY = dense ? g.cy - sc(12) : g.cy - sc(4);
          const dotR = sc(dense ? 7 : 8);
          const rowFont = '700 ' + Math.round(sc(dense ? 13 : 14)) + 'px sans-serif';
          let totalFilled = 0, totalNeed = 0;
          rows.forEach(function (n, i) {
            const y = firstY + i * rowGap;
            const filled = Math.min(n.need, recipeFilledLocal(box, n.color));
            totalFilled += filled; totalNeed += n.need;
            const dotX = g.cx - sc(42);
            ctx.fillStyle = colorHex(n.color);
            ctx.beginPath(); ctx.arc(dotX, y, dotR, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = sc(1.5);
            ctx.beginPath(); ctx.arc(dotX, y, dotR, 0, Math.PI * 2); ctx.stroke();
            ctx.fillStyle = 'rgba(255,255,255,0.55)';
            ctx.beginPath(); ctx.arc(dotX - dotR * 0.3, y - dotR * 0.3, dotR * 0.25, 0, Math.PI * 2); ctx.fill();
            ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
            ctx.font = rowFont;
            ctx.fillStyle = '#ffffff';
            ctx.fillText(colorCn(n.color) + ' ' + filled + '/' + n.need, g.cx - sc(28), y + sc(0.5));
          });
          const bw = g.w - sc(30), bh = sc(7), bx = g.cx - bw / 2, by = g.cy + g.h / 2 - sc(17);
          ctx.fillStyle = 'rgba(0,0,0,0.35)';
          roundRect(bx, by, bw, bh, sc(3.5)); ctx.fill();
          const ratio = Math.max(0, Math.min(1, totalFilled / (totalNeed || 1)));
          if (ratio > 0) {
            ctx.fillStyle = 'rgba(255,255,255,0.92)';
            roundRect(bx, by, Math.max(sc(5), bw * ratio), bh, sc(3.5)); ctx.fill();
          }
        }
      } else if (!box.color) {
        // 队列已用完的空箱占位：深色空箱
        ctx.fillStyle = '#2a2e46';
        roundRect(bodyX, bodyY, g.w, bodyH, sc(12)); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = sc(2);
        roundRect(bodyX, bodyY, g.w, bodyH, sc(12)); ctx.stroke();
        const hw = sc(50), hh = sc(20);
        ctx.fillStyle = '#15192d';
        roundRect(g.cx - hw / 2, g.cy - g.h / 2 - sc(2), hw, hh, sc(8)); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = '500 ' + Math.round(sc(13)) + 'px sans-serif';
        ctx.fillText('空', g.cx, g.cy - g.h / 2 + sc(9));
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fillText('等待补箱', g.cx, g.cy + sc(10));
      } else {
        // 经典 / 单色点数：沿用彩色箱体
        ctx.fillStyle = fill;
        roundRect(bodyX, bodyY, g.w, bodyH, sc(12)); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        roundRect(bodyX, bodyY, g.w, sc(14), sc(12)); ctx.fill();
        const hw = sc(50), hh = sc(20);
        ctx.fillStyle = '#222639';
        roundRect(g.cx - hw / 2, g.cy - g.h / 2 - sc(2), hw, hh, sc(8)); ctx.fill();
        ctx.fillStyle = fill;
        roundRect(g.cx - hw / 2 + sc(4), g.cy - g.h / 2 + sc(2), hw - sc(8), hh - sc(6), sc(6)); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = '500 ' + Math.round(sc(14)) + 'px sans-serif';
        ctx.fillText(colorCn(box.color), g.cx, g.cy - g.h / 2 + sc(9));
        ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = sc(2);
        roundRect(bodyX, bodyY, g.w, bodyH, sc(12)); ctx.stroke();

        if (state.rule === 'sum') {
          const sum = boxPipSum(box);
          const target = state.target || 6;
          const txt = sum + ' / ' + target;
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.font = '700 ' + Math.round(sc(26)) + 'px sans-serif';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = sc(4.5);
          ctx.strokeText(txt, g.cx, g.cy + sc(10));
          ctx.fillStyle = '#ffffff';
          ctx.fillText(txt, g.cx, g.cy + sc(10));
          const bw = g.w - sc(38), bh = sc(8), bx = g.cx - bw / 2, by = g.cy + g.h / 2 - sc(26);
          ctx.fillStyle = 'rgba(0,0,0,0.28)';
          roundRect(bx, by, bw, bh, sc(4)); ctx.fill();
          const ratio = Math.max(0, Math.min(1, sum / target));
          if (ratio > 0) {
            ctx.fillStyle = 'rgba(255,255,255,0.94)';
            roundRect(bx, by, Math.max(sc(6), bw * ratio), bh, sc(4)); ctx.fill();
          }
        } else {
          const holeR = sc(14);
          for (let h = 0; h < BOX_SLOT_CAPACITY; h++) {
            const p = { x: g.cx - g.w / 2 + g.w * ((h + 1) / (BOX_SLOT_CAPACITY + 1)), y: g.cy + sc(8) };
            if (h < box.slots.length) {
              ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(p.x, p.y, holeR, 0, Math.PI * 2); ctx.fill();
              ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(p.x, p.y, holeR - sc(3), 0, Math.PI * 2); ctx.fill();
              ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = sc(2);
              ctx.beginPath();
              ctx.moveTo(p.x - holeR * 0.45, p.y); ctx.lineTo(p.x + holeR * 0.45, p.y);
              ctx.moveTo(p.x, p.y - holeR * 0.45); ctx.lineTo(p.x, p.y + holeR * 0.45);
              ctx.stroke();
            } else {
              ctx.fillStyle = dark; ctx.beginPath(); ctx.arc(p.x, p.y, holeR, 0, Math.PI * 2); ctx.fill();
              ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = sc(2);
              ctx.beginPath(); ctx.arc(p.x, p.y, holeR, 0, Math.PI * 2); ctx.stroke();
            }
          }
        }
      }
      if (flash > 0) {
        ctx.globalAlpha = flash * 0.7; ctx.fillStyle = '#ffffff';
        roundRect(bodyX, bodyY, g.w, bodyH, sc(12)); ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (isRecipe && selectedBox === index) {
        // 当前选中的目标箱：金色高亮描边
        ctx.strokeStyle = 'rgba(255,214,102,0.96)';
        ctx.lineWidth = sc(4.5);
        roundRect(bodyX - sc(3), bodyY - sc(3), g.w + sc(6), bodyH + sc(6), sc(14)); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = sc(1.5);
        roundRect(bodyX - sc(1), bodyY - sc(1), g.w + sc(2), bodyH + sc(2), sc(13)); ctx.stroke();
      }
      ctx.restore();
    });
  }

  // 备选区（照 GameScene.buildBuffer：深色圆角框 + N 个圆洞 + 内阴影）
  function drawBuffer() {
    const n = state.buffer.length;
    const lay = bufferLayout(n);
    const totalHolesW = n * (lay.r * 2) + (n - 1) * lay.gap;
    const rectW = totalHolesW + lay.padX * 2;
    const rectH = lay.r * 2 + lay.padY * 2;
    const cx = 720 / 2, cy = lay.cy;
    ctx.save();
    ctx.fillStyle = '#2a2d44';
    roundRect(sx(cx - rectW / 2), sy(cy - rectH / 2), sc(rectW), sc(rectH), sc(20)); ctx.fill();
    ctx.strokeStyle = '#6a6e8e'; ctx.lineWidth = sc(2);
    roundRect(sx(cx - rectW / 2), sy(cy - rectH / 2), sc(rectW), sc(rectH), sc(20)); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    roundRect(sx(cx - rectW / 2) + sc(4), sy(cy - rectH / 2) + sc(4), sc(rectW) - sc(8), sc(10), sc(20)); ctx.fill();
    for (let i = 0; i < n; i++) {
      const p = bufferHolePos(i);
      const r = sc(lay.r);
      ctx.fillStyle = '#14162a'; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = sc(2);
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.arc(p.x + sc(2), p.y + sc(2), r - sc(3), 0, Math.PI * 2); ctx.fill();
      const id = state.buffer[i];
      if (id !== null && id !== undefined) {
        const s = state.screws.find(function (item) { return item.id === id; });
        if (s) drawScrew(p.x, p.y, sc(SCREW_RADIUS), s.color, true, s.pip);
      }
    }
    ctx.restore();
  }

  // 板子 + 螺丝：木质板有厚度/渐变/木纹/双层投影；顶层磨砂亚克力半透明，能透出下层。
  function paintWoodBoard(x, y, w, h, r, color, seed) {
    // 双层投影（柔影 + 接触影），比旧单层黑影更有“浮起”的层叠感
    ctx.fillStyle = 'rgba(0,0,0,0.11)';
    roundRect(x + sc(8), y + sc(12), w, h, r + sc(2)); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.17)';
    roundRect(x + sc(4), y + sc(7), w, h, r); ctx.fill();
    // 板厚（底侧深色边，2.5D 厚度）
    const thick = sc(6);
    ctx.fillStyle = mixHex(color, '#2b1b10', 0.42);
    roundRect(x, y + thick, w, h, r); ctx.fill();
    // 板身：上亮下暗渐变
    const grad = ctx.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, mixHex(color, '#ffffff', 0.16));
    grad.addColorStop(0.45, color);
    grad.addColorStop(1, mixHex(color, '#3a2618', 0.20));
    ctx.fillStyle = grad;
    roundRect(x, y, w, h, r); ctx.fill();
    // 木纹（裁在板内，低对比；按 seed 错开）
    ctx.save();
    roundRect(x, y, w, h, r); ctx.clip();
    for (let i = 0; i < 3; i++) {
      const yy = y + h * ((i + 1) / 4) + (((seed * 13 + i * 29) % 9) - 4) * sc(0.8);
      const amp = (((seed * 7 + i * 11) % 5) - 2) * sc(0.9);
      ctx.strokeStyle = i === 1 ? 'rgba(255,255,255,0.07)' : 'rgba(45,25,10,0.13)';
      ctx.lineWidth = sc(1.4);
      ctx.beginPath();
      ctx.moveTo(x + sc(8), yy);
      ctx.bezierCurveTo(x + w * 0.33, yy + amp, x + w * 0.66, yy - amp, x + w - sc(8), yy + amp * 0.4);
      ctx.stroke();
    }
    if (seed % 3 === 1) {
      const kx = x + w * 0.68, ky = y + h * 0.62;
      ctx.strokeStyle = 'rgba(45,25,10,0.12)'; ctx.lineWidth = sc(1.2);
      ctx.beginPath(); ctx.ellipse(kx, ky, sc(5), sc(3), 0.3, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();
    // 顶部高光 + 上沿倒角线
    const hl = ctx.createLinearGradient(0, y, 0, y + sc(16));
    hl.addColorStop(0, 'rgba(255,255,255,0.30)');
    hl.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hl;
    roundRect(x, y, w, sc(16), r); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.24)'; ctx.lineWidth = sc(1.5);
    ctx.beginPath(); ctx.moveTo(x + r * 0.6, y + sc(1.5)); ctx.lineTo(x + w - r * 0.6, y + sc(1.5)); ctx.stroke();
    // 外深描边 + 内浅描边
    ctx.strokeStyle = 'rgba(0,0,0,0.42)'; ctx.lineWidth = sc(2);
    roundRect(x, y, w, h, r); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = sc(1);
    roundRect(x + sc(1), y + sc(1), w - sc(2), h - sc(2), Math.max(4, r - sc(1))); ctx.stroke();
  }

  function paintGlassBoard(x, y, w, h, r, tint, seed) {
    // 玻璃投影更轻、带冷色
    ctx.fillStyle = 'rgba(8,12,26,0.12)';
    roundRect(x + sc(8), y + sc(12), w, h, r + sc(2)); ctx.fill();
    ctx.fillStyle = 'rgba(8,12,26,0.16)';
    roundRect(x + sc(4), y + sc(7), w, h, r); ctx.fill();
    // 玻璃板厚（半透明深色侧边）
    const thick = sc(5);
    ctx.fillStyle = 'rgba(10,16,32,0.34)';
    roundRect(x, y + thick, w, h, r); ctx.fill();
    // 半透明板身：透出下层木板与螺丝（部分信息）
    const grad = ctx.createLinearGradient(0, y, 0, y + h);
    grad.addColorStop(0, rgbaHex(tint, 0.46));
    grad.addColorStop(0.55, rgbaHex(tint, 0.30));
    grad.addColorStop(1, rgbaHex(tint, 0.42));
    ctx.fillStyle = grad;
    roundRect(x, y, w, h, r); ctx.fill();
    // 磨砂斜向高光带 + 顶部亮边 + 细划痕
    ctx.save();
    roundRect(x, y, w, h, r); ctx.clip();
    const sheen = ctx.createLinearGradient(x, y, x + w, y + h);
    sheen.addColorStop(0, 'rgba(255,255,255,0.24)');
    sheen.addColorStop(0.35, 'rgba(255,255,255,0.05)');
    sheen.addColorStop(0.62, 'rgba(255,255,255,0.16)');
    sheen.addColorStop(1, 'rgba(255,255,255,0.02)');
    ctx.fillStyle = sheen;
    ctx.fillRect(x, y, w, h);
    const topGlow = ctx.createLinearGradient(0, y, 0, y + sc(18));
    topGlow.addColorStop(0, 'rgba(255,255,255,0.36)');
    topGlow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = topGlow;
    ctx.fillRect(x, y, w, sc(18));
    ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = sc(1);
    ctx.beginPath();
    const scratchY = y + h * (0.35 + ((seed * 7) % 5) * 0.08);
    ctx.moveTo(x + w * 0.1, scratchY);
    ctx.lineTo(x + w * 0.62, scratchY + h * 0.12);
    ctx.stroke();
    ctx.restore();
    // 玻璃亮边（外白内彩）
    ctx.strokeStyle = 'rgba(255,255,255,0.62)'; ctx.lineWidth = sc(2.2);
    roundRect(x, y, w, h, r); ctx.stroke();
    ctx.strokeStyle = rgbaHex(tint, 0.55); ctx.lineWidth = sc(1);
    roundRect(x + sc(2), y + sc(2), w - sc(4), h - sc(4), Math.max(4, r - sc(2))); ctx.stroke();
  }

  function paintBoard(cx, cy, w, h, color, r, opts) {
    const o = opts || {};
    const x = cx - w / 2, y = cy - h / 2;
    if (o.material === 'glass') paintGlassBoard(x, y, w, h, r, color, o.seed || 0);
    else paintWoodBoard(x, y, w, h, r, color, o.seed || 0);
  }

  // 多边形木板/玻璃板（十字、斜长条、∩、L 等复杂板型）
  function polyPath(points, dx, dy) {
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (i === 0) ctx.moveTo(p.x + (dx || 0), p.y + (dy || 0));
      else ctx.lineTo(p.x + (dx || 0), p.y + (dy || 0));
    }
    ctx.closePath();
  }
  function paintPolyBoard(points, color, opts) {
    const o = opts || {};
    const material = o.material === 'glass' ? 'glass' : 'wood';
    const seed = o.seed || 0;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    points.forEach(function (p) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    });
    const w = maxX - minX, h = maxY - minY;
    ctx.lineJoin = 'round';
    // 投影 + 厚度
    ctx.fillStyle = material === 'glass' ? 'rgba(8,12,26,0.12)' : 'rgba(0,0,0,0.11)';
    polyPath(points, sc(8), sc(12)); ctx.fill();
    ctx.fillStyle = material === 'glass' ? 'rgba(8,12,26,0.16)' : 'rgba(0,0,0,0.17)';
    polyPath(points, sc(4), sc(7)); ctx.fill();
    ctx.fillStyle = material === 'glass' ? 'rgba(10,16,32,0.34)' : mixHex(color, '#2b1b10', 0.42);
    polyPath(points, 0, sc(6)); ctx.fill();

    if (material === 'glass') {
      const grad = ctx.createLinearGradient(0, minY, 0, maxY);
      grad.addColorStop(0, rgbaHex(color, 0.46));
      grad.addColorStop(0.55, rgbaHex(color, 0.30));
      grad.addColorStop(1, rgbaHex(color, 0.42));
      ctx.fillStyle = grad;
      polyPath(points, 0, 0); ctx.fill();
      ctx.save();
      polyPath(points, 0, 0); ctx.clip();
      const sheen = ctx.createLinearGradient(minX, minY, maxX, maxY);
      sheen.addColorStop(0, 'rgba(255,255,255,0.24)');
      sheen.addColorStop(0.4, 'rgba(255,255,255,0.05)');
      sheen.addColorStop(0.68, 'rgba(255,255,255,0.16)');
      sheen.addColorStop(1, 'rgba(255,255,255,0.02)');
      ctx.fillStyle = sheen;
      ctx.fillRect(minX, minY, w, h);
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,255,255,0.62)'; ctx.lineWidth = sc(2.4);
      polyPath(points, 0, 0); ctx.stroke();
      ctx.strokeStyle = rgbaHex(color, 0.55); ctx.lineWidth = sc(1);
      polyPath(points, 0, 0); ctx.stroke();
    } else {
      const grad = ctx.createLinearGradient(0, minY, 0, maxY);
      grad.addColorStop(0, mixHex(color, '#ffffff', 0.16));
      grad.addColorStop(0.45, color);
      grad.addColorStop(1, mixHex(color, '#3a2618', 0.20));
      ctx.fillStyle = grad;
      polyPath(points, 0, 0); ctx.fill();
      ctx.save();
      polyPath(points, 0, 0); ctx.clip();
      for (let i = 0; i < 4; i++) {
        const yy = minY + h * ((i + 0.7) / 4.6) + (((seed * 13 + i * 29) % 9) - 4) * sc(0.8);
        ctx.strokeStyle = i === 1 ? 'rgba(255,255,255,0.08)' : 'rgba(45,25,10,0.14)';
        ctx.lineWidth = sc(1.4);
        ctx.beginPath();
        ctx.moveTo(minX + sc(6), yy);
        ctx.bezierCurveTo(minX + w * 0.33, yy + sc(3), minX + w * 0.66, yy - sc(3), maxX - sc(6), yy + sc(1));
        ctx.stroke();
      }
      const hl = ctx.createLinearGradient(0, minY, 0, minY + sc(20));
      hl.addColorStop(0, 'rgba(255,255,255,0.26)');
      hl.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = hl;
      ctx.fillRect(minX, minY, w, sc(20));
      ctx.restore();
      ctx.strokeStyle = 'rgba(0,0,0,0.44)'; ctx.lineWidth = sc(2.2);
      polyPath(points, 0, 0); ctx.stroke();
    }
  }

  function wobbleAngle(w) {
    const p = Math.min(1, w.t / w.dur);
    return w.amp * Math.sin(Math.PI * 2 * p) * (1 - p);
  }

  function rotatePoint(px, py, cx, cy, angle) {
    const dx = px - cx, dy = py - cy;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
  }

  // 冰冻螺丝：淡蓝冰壳 + 裂纹 + 右下角解冻倒计时徽章
  function drawIceOverlay(cx, cy, r, ice) {
    ctx.save();
    ctx.fillStyle = 'rgba(186,230,253,0.56)';
    ctx.beginPath(); ctx.arc(cx, cy, r + sc(1.5), 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(240,249,255,0.95)'; ctx.lineWidth = sc(2.6);
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = sc(2); ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI / 3 + 0.5;
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(a) * r * 0.55, cy - Math.sin(a) * r * 0.55);
      ctx.lineTo(cx + Math.cos(a) * r * 0.55, cy + Math.sin(a) * r * 0.55);
      ctx.stroke();
    }
    const bx = cx + r * 0.64, by = cy + r * 0.64, br = r * 0.56;
    ctx.fillStyle = '#0b3b66';
    ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#eaf7ff'; ctx.lineWidth = sc(2);
    ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = '700 ' + Math.round(r * 0.78) + 'px sans-serif';
    ctx.fillText(String(ice), bx, by + r * 0.03);
    ctx.restore();
  }

  // 磁铁螺丝：金色双环 + 右上星芒
  function drawMagnetRing(cx, cy, r) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,214,102,0.95)'; ctx.lineWidth = sc(3);
    ctx.beginPath(); ctx.arc(cx, cy, r + sc(3.2), 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = sc(1.2);
    ctx.beginPath(); ctx.arc(cx, cy, r + sc(5), 0, Math.PI * 2); ctx.stroke();
    const sx0 = cx + r * 0.78, sy0 = cy - r * 0.78;
    ctx.fillStyle = '#ffe08a';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const ang = i * Math.PI / 4;
      const rr = i % 2 === 0 ? sc(6) : sc(2.6);
      const px = sx0 + Math.cos(ang) * rr, py = sy0 + Math.sin(ang) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // 绳系一拖二：两颗同色螺丝之间的麻绳与中点绳结
  function drawLinks() {
    const seen = {};
    ctx.save();
    clipPlayfield();
    state.screws.forEach(function (s) {
      if (!s.linkId || seen[s.linkId] || s.state !== 'fixed') return;
      const other = state.screws.find(function (x) { return x.linkId === s.linkId && x.id !== s.id; });
      if (!other || other.state !== 'fixed') return;
      seen[s.linkId] = true;
      const x1 = sx(s.x), y1 = sy(s.y), x2 = sx(other.x), y2 = sy(other.y);
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(42,24,12,0.8)'; ctx.lineWidth = sc(6.5);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = '#d7b27c'; ctx.lineWidth = sc(3.4);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = sc(1.2);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.fillStyle = '#b98d55';
      ctx.beginPath(); ctx.arc(mx, my, sc(5), 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(42,24,12,0.8)'; ctx.lineWidth = sc(2);
      ctx.beginPath(); ctx.arc(mx, my, sc(5), 0, Math.PI * 2); ctx.stroke();
    });
    ctx.restore();
  }

  function drawBoards() {
    hitMap = Object.create(null);
    const sorted = state.plates.slice().sort(function (a, b) { return a.z - b.z; });
    ctx.save();
    clipPlayfield();
    sorted.forEach(function (plate) {
      if (plate.removed || plate.hidden) return;
      // core 的 plate.x/y 已是左上角坐标（720×1280 空间），直接映射，不再减半宽。
      const cx = sx(plate.x + plate.w / 2), cy = sy(plate.y + plate.h / 2);
      const w = sc(plate.w), h = sc(plate.h), r = sc(BOARD_RADIUS);
      const material = plate.material === 'glass' ? 'glass' : 'wood';
      const palette = material === 'glass' ? GLASS_TINTS : WOOD_COLORS;
      const c = palette[((plate.z % palette.length) + palette.length) % palette.length];

      // 旋转中心：单螺丝悬挂绕剩下那颗螺丝；普通轻晃绕板心。
      const swingAngle = plateAngleNow(plate);
      const wob = wobbles[plate.id];
      const angle = swingAngle + (wob ? wobbleAngle(wob) : 0);
      const piv = (plate.angle && plate.pivot) ? plate.pivot : { x: plate.x + plate.w / 2, y: plate.y + plate.h / 2 };
      const pvx = sx(piv.x), pvy = sy(piv.y);

      ctx.save();
      if (angle) {
        ctx.translate(pvx, pvy);
        ctx.rotate(angle);
        ctx.translate(-pvx, -pvy);
      }
      if (Array.isArray(plate.poly) && plate.poly.length) paintPolyBoard(plate.poly, c, { material: material, seed: plate.id });
      else paintBoard(cx, cy, w, h, c, r, { material: material, seed: plate.id });

      // 被点击的挡路板：亮一圈金边（让玩家知道“是这个压着”）
      const bf = blockFlashes[plate.id];
      if (bf && bf.t < bf.dur) {
        const k = 1 - bf.t / bf.dur;
        ctx.strokeStyle = 'rgba(255,213,79,' + (0.9 * k).toFixed(3) + ')';
        ctx.lineWidth = sc(5);
        ctx.lineJoin = 'round';
        if (Array.isArray(plate.poly) && plate.poly.length) polyPath(plate.poly, 0, 0);
        else roundRect(cx - w / 2 - sc(2), cy - h / 2 - sc(2), w + sc(4), h + sc(4), r + sc(2));
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.4 * k).toFixed(3) + ')';
        ctx.lineWidth = sc(1.8);
        if (Array.isArray(plate.poly) && plate.poly.length) polyPath(plate.poly, 0, 0);
        else roundRect(cx - w / 2, cy - h / 2, w, h, r);
        ctx.stroke();
      }

      // 该板螺丝（在同一个旋转变换内绘制；hitMap 用旋转后的坐标）
      // 注意：被压住的螺丝也写入 hitMap，这样点到它时能晃/高亮压住它的上层板。
      state.screws.forEach(function (s) {
        if (s.plateId !== plate.id || s.state !== 'fixed') return;
        const baseX = sx(s.x), baseY = sy(s.y);
        const hit = angle ? rotatePoint(baseX, baseY, pvx, pvy, angle) : { x: baseX, y: baseY };
        const playable = Core.isPlayable(state, s.id);
        drawScrew(baseX, baseY, sc(SCREW_RADIUS), s.color, playable, s.pip);
        if (s.ice > 0) drawIceOverlay(baseX, baseY, sc(SCREW_RADIUS), s.ice);
        if (s.magnet) drawMagnetRing(baseX, baseY, sc(SCREW_RADIUS));
        hitMap[String(s.id)] = { x: hit.x, y: hit.y, r: sc(SCREW_RADIUS) + 8, playable: playable };
      });
      ctx.restore();
    });
    ctx.restore();
  }

  // 掉落的木板：等待螺丝先飞出（t<0）→ 受重力加速下落 + 旋转，随底板裁切滑出屏外。
  function drawFalling() {
    if (!falling.length) return;
    ctx.save();
    clipPlayfield();
    falling.forEach(function (f) {
      const s = Math.max(0, f.t) / 1000;
      const x = f.cx + f.vx * s;
      const y = f.cy + f.vy * s + 0.5 * GRAVITY * s * s;
      const rot = f.rot + f.spin * s;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      if (Array.isArray(f.poly) && f.poly.length) paintPolyBoard(f.poly, f.color, { material: f.material, seed: f.seed });
      else paintBoard(0, 0, f.w, f.h, f.color, f.r, { material: f.material, seed: f.seed });
      ctx.restore();
    });
    ctx.restore();
  }

  function drawParticles() {
    if (!particles.length) return;
    ctx.save();
    particles.forEach(function (p) {
      const k = 1 - p.t / p.dur;
      if (k <= 0) return;
      ctx.save();
      ctx.globalAlpha = k;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.restore();
    });
    ctx.restore();
  }

  /** 螺丝：黑影 → 底色圆 → 暗环 → 内圆 →（十字槽或点数）→ 白高光 → 白描边；被挡住时透明度降到 0.68（透过玻璃仍隐约可见）。 */
  function drawScrew(cx, cy, r, color, enabled, pip) {
    const fill = colorHex(color);
    const alpha = enabled ? 1 : 0.68;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.arc(cx + sc(2), cy + sc(3), r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.beginPath(); ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(cx, cy, r * 0.6, 0, Math.PI * 2); ctx.fill();
    if (state && state.showPips && Number.isFinite(pip) && pip > 0) {
      // 点数规则：螺丝头中央显示点数（1~3）
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.font = '700 ' + Math.round(r * 1.34) + 'px sans-serif';
      const txt = String(pip);
      ctx.strokeStyle = enabled ? 'rgba(17,17,17,0.82)' : 'rgba(17,17,17,0.32)';
      ctx.lineWidth = Math.max(2.5, r * 0.2);
      ctx.strokeText(txt, cx, cy + r * 0.06);
      ctx.fillStyle = enabled ? '#ffffff' : 'rgba(255,255,255,0.55)';
      ctx.fillText(txt, cx, cy + r * 0.06);
    } else {
      ctx.strokeStyle = enabled ? 'rgba(17,17,17,0.85)' : 'rgba(17,17,17,0.3)';
      ctx.lineWidth = Math.max(2, r * 0.14); ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.45, cy); ctx.lineTo(cx + r * 0.45, cy);
      ctx.moveTo(cx, cy - r * 0.45); ctx.lineTo(cx, cy + r * 0.45);
      ctx.stroke();
    }
    ctx.fillStyle = enabled ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.18)';
    ctx.beginPath(); ctx.arc(cx - r * 0.35, cy - r * 0.35, r * 0.13, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = enabled ? 'rgba(255,255,255,0.8)' : 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  function drawAnimations() {
    animations.forEach(function (a) {
      if (a.type !== 'fly' || a.t < 0) return;
      const t = Math.min(1, a.t / a.dur);
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const x = a.from.x + (a.to.x - a.from.x) * ease;
      const y = a.from.y + (a.to.y - a.from.y) * ease - Math.sin(t * Math.PI) * sc(60);
      drawScrew(x, y, sc(SCREW_RADIUS) * (1 + Math.sin(t * Math.PI) * 0.2), a.color, true, a.pip);
    });
  }

  function setHint(text) { hintText = text; hintUntil = Date.now() + 3200; }
  function drawHint(now) {
    if (!hintText || now > hintUntil) return;
    ctx.save();
    ctx.font = '400 18px sans-serif';
    const w = ctx.measureText(hintText).width + 32;
    ctx.fillStyle = '#222639';
    roundRect((VIEW_W - w) / 2, sy(388), w, sc(36), sc(18)); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(hintText, VIEW_W / 2, sy(406));
    ctx.restore();
  }

  // ---------- 选关 / 结算 ----------
  function showLevelSelect() {
    const overlay = $('screwLevelSelect');
    if (!overlay) return;
    const progress = loadProgress();
    const grid = $('screwLevelGrid');
    if (grid) {
      grid.replaceChildren();
      for (let i = 0; i < Core.LEVEL_COUNT; i++) {
        if (i % 5 === 0) {
          const ch = document.createElement('div');
          ch.className = 'screw-chapter-label';
          ch.textContent = CHAPTERS[Math.floor(i / 5)] || '';
          grid.appendChild(ch);
        }
        const unlocked = (i + 1) <= progress.unlocked;
        const best = progress.best[String(i)];
        const cfg = Core.levelConfig(i);
        const plan = Core.specialPlanForLevel(i);
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'screw-level' + (unlocked ? '' : ' is-locked') + (best ? ' is-cleared' : '') + (plan.hard ? ' is-hard' : '');
        card.disabled = !unlocked;
        const meta = cfg.colorCount + ' 色 · ' + cfg.toolboxCount + ' 箱 · ' + cfg.bufferCap + ' 备选';
        const stars = progress.bestStars && progress.bestStars[String(i)];
        const starsHtml = stars ? '<span class="lv-stars">' + '★'.repeat(stars) + '☆'.repeat(3 - stars) + '</span>' : '';
        const tags = [];
        if (plan.hard) tags.push('<span class="lv-tag lv-tag--hard">HARD</span>');
        if (plan.ice) tags.push('<span class="lv-tag lv-tag--ice">冰冻×' + plan.ice + '</span>');
        if (plan.magnet) tags.push('<span class="lv-tag lv-tag--magnet">磁铁</span>');
        if (plan.rope) tags.push('<span class="lv-tag lv-tag--rope">绳系</span>');
        card.innerHTML = '<span class="lv-no">' + (i + 1) + '</span>' +
          '<span class="lv-meta">' + meta + '</span>' +
          (starsHtml ? starsHtml : '') +
          (tags.length ? '<span class="lv-tags">' + tags.join('') + '</span>' : '') +
          '<span class="lv-best">' + (best ? '最佳 ' + best + ' 步' : (unlocked ? '未通关' : '未解锁')) + '</span>';
        if (unlocked) card.addEventListener('click', function () { startLevel(i); });
        grid.appendChild(card);
      }
    }
    const summary = $('screwLevelSummary');
    if (summary) summary.textContent = '已解锁 ' + progress.unlocked + ' / ' + Core.LEVEL_COUNT + ' 关';
    overlay.hidden = false;
  }
  function hideLevelSelect() { const o = $('screwLevelSelect'); if (o) o.hidden = true; }
  function hideResult() { const o = $('screwResult'); if (o) o.hidden = true; resultShown = false; }
  function showResult(won) {
    const overlay = $('screwResult');
    if (!overlay) return;
    resultShown = true;
    const level = state.level || 0;
    $('screwResultTitle').textContent = won ? ('第 ' + (level + 1) + ' 关 · 通关！') : '挑战失败';
    const starsEl = $('screwResultStars');
    if (starsEl) {
      if (won) {
        const stars = Core.starRating(state);
        starsEl.textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
      } else {
        starsEl.textContent = '';
      }
    }
    $('screwResultText').textContent = won
      ? '备选最高占用 ' + (state.maxBufferUsed || 0) + ' 格 · 共用了 ' + state.moves + ' 步' +
        (state.quizRescueUsed ? '（用了救赎，最高两星）。' : '。')
      : (state.rule === 'recipe'
        ? '备选区已满或配方没能凑齐，再来一局试试。'
        : (state.rule === 'sum'
          ? '备选区已满，同色箱剩余点数也放不下这颗螺丝，再来一局试试。'
          : '备选区已满且没有匹配的工具箱，再来一局试试。'));
    const nextBtn = $('screwResultNext');
    if (nextBtn) { nextBtn.hidden = !(won && level + 1 < Core.LEVEL_COUNT); nextBtn.textContent = '下一关 →'; }
    const backBtn = $('screwResultLevels');
    if (backBtn) backBtn.hidden = false;
    overlay.hidden = false;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.__screwTest = {
    getState: function () { return state; },
    setState: function (s) { state = s; selectedBox = 0; },
    selectBox: function (i) { selectedBox = i; },
    getSelectedBox: function () { return selectedBox; },
    getQuiz: function () { return quizCtx ? quizCtx.quiz : null; },
    answerQuiz: function (correct) { finishQuiz(!!correct); },
    click: function (id, boxIndex) {
      if (!state || state.status !== 'playing') return null;
      const before = state;
      const options = { rng: Math.random };
      if (state.rule === 'recipe') options.boxIndex = Number.isInteger(boxIndex) ? boxIndex : selectedBox;
      const result = Core.clickScrew(before, id, options);
      state = result.state;
      playEvents(before, result.events);
      if (state.status === 'playing') saveState();
      return result;
    },
    newGame: newGame,
    startLevel: startLevel,
    showLevelSelect: showLevelSelect,
    loadProgress: loadProgress,
    getFx: function () {
      return {
        falling: falling.length,
        particles: particles.length,
        wobbles: Object.keys(wobbles).length,
        swings: Object.keys(swings).length,
        blocks: Object.keys(blockFlashes).length,
        shaking: shake.t < shake.dur
      };
    },
    VIEW_W: VIEW_W, VIEW_H: VIEW_H
  };
})();
