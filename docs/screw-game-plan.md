# 打个螺丝（Screw Jam）接入 youCube 方案

> 状态：方案稿 · 2026-12-19 · 玩法范围＝完整核心闭环 · 技术栈待定 · 本次不写游戏代码
>
> 参考来源：
> - `IcedSoul/minigame-everyday` → `day-01-screw/`（MIT，Phaser 3 双端复刻 + Day1 拆解文章）
> - `sidhant947/ScrewJam`（GPL-3.0，Flutter，仅参考玩法设计，代码不可直接取用）
> - `Pmoney1383/Boltz-and-nutz-AI`（MIT，Unity，仅参考状态机/求解思路，属不同品类）

---

## 一、总述

在 youCube 轻量游戏站新增一款**单机解谜小游戏**「打个螺丝」。核心循环是「拆 → 放 → 消」：点掉未被遮挡的螺丝，按颜色送进顶部工具箱，同色集满 3 颗即消除并刷新新色；无匹配颜色时暂存中间 5 格备选区，备选区满且无处可去即失败。目标是达到参考仓库 Day 1 最终版的完整核心闭环水平（分层遮挡、备选区自动回流、seed 可复现随机关卡、胜负结算、存档续玩）。

新游戏沿用平台现有的**纯静态托管 + 原生前端**架构，不需要 WebSocket（纯单机）。技术栈在第五节给出两个方案的完整取舍，待你拍板后再实施。

---

## 二、核心玩法闭环

```mermaid
flowchart TD
    A[点击一颗螺丝] --> B{该螺丝是否被上层板子遮挡?}
    B -->|是| C[不可点：暗色显示 + 提示]
    B -->|否| D{4个工具箱中有同色且未满?}
    D -->|是| E[螺丝飞入对应工具箱孔洞]
    E --> F{该箱集满3颗?}
    F -->|是| G[整箱消除 → 刷新一个随机新颜色]
    G --> H[扫描备选区：同色螺丝自动回流进新箱]
    H --> I{棋盘螺丝是否全部清空?}
    I -->|是| J[胜利结算]
    I -->|否| A
    F -->|否| A
    D -->|否| K{备选区5格有空位?}
    K -->|有| L[螺丝落入备选区凹洞]
    L --> A
    K -->|无| M[失败结算：备选区已满且无匹配]
```

三条必须做对的规则（来自 Day 1 的踩坑记录，写进验收标准）：

1. **遮挡按「螺丝粒度」判定，不按「整块板子」判定**。上层板子只压住下层某颗螺丝时，只锁这一颗，同板其他螺丝仍可点；否则玩起来极其憋屈。
2. **备选区必须能自动回流**。工具箱刷出新颜色后，立即扫描备选区，同色螺丝飞回箱子、剩余螺丝左移对齐，并递归触发下一次消除。没有回流，备选区必然变成死局。
3. **颜色种类 > 工具箱数量**（如 7 色 / 4 箱），这样才会出现「必须先把某色停在备选区等待」的策略压力。颜色数 ≤ 箱数则永远能赢，游戏没有挑战。

---

## 三、核心机制拆解与伪代码

### 3.1 数据模型

```
Screw  = { id, color, x, y, plateId, state: 'fixed'|'flying'|'placed' }
Plate  = { id, x, y, w, h, screws: [3] }        // 每板严格 3 颗，板内螺丝中心间距 > 直径+8px
Toolbox= { color, count }  × 4                   // 顶部 4 箱，每箱集满 3 颗消除
Buffer = [Screw|null] × 5                        // 中间备选区 5 格
Level  = { seed, plates, screws, colors }        // seed 可复现，便于调试与测试
```

### 3.2 圆-矩形遮挡判定（螺丝粒度）

```
function isCovered(screw, upperPlates):
    for plate in upperPlates:
        if plate.id == screw.plateId: continue
        # 矩形上离螺丝圆心最近的点
        nearestX = clamp(screw.x, plate.x, plate.x + plate.w)
        nearestY = clamp(screw.y, plate.y, plate.y + plate.h)
        dx = screw.x - nearestX; dy = screw.y - nearestY
        if dx*dx + dy*dy < SCREW_RADIUS^2:
            return true        # 只要有一点被盖住就锁
    return false
```
层叠顺序由 plate.z 决定：只检查 z 高于当前板且与之相交的板。

### 3.3 备选区回流（链式触发）

```
function onToolboxRefreshed(newColor):
    loop:
        idx = buffer.findIndex(s -> s && s.color == newColor)
        if idx < 0: break
        move buffer[idx] -> matching toolbox slot
        compact buffer left                  # 剩余螺丝左移对齐
        if toolbox just filled:
            clear toolbox; refresh newColor  # 递归：新颜色可能又匹配备选区
    render()
```
这一步是「备选区不会卡死」的关键，必须递归而非单次扫描。

### 3.4 随机关卡生成（seed 可复现）

```
function generateLevel(seed, rows=7, cols=3, colors=7, perColor=9):
    rng = mulberry32(seed)                   # 确定性 PRNG
    grid = rows × cols 基础格，每格抽一种随机宽高 + 抖动
    screws = shuffle([for c in colors for i in perColor])   # 共 63 颗
    for each plate: attach 3 screws, 保证板内间距
    return Level{seed, plates, screws}
```
保证可解：颜色数 × 每色颗数能被 3 整除（7×9=63 颗，21 板，每板 3 颗）。

### 3.5 渲染与性能（Day 1 踩坑直接复用）

- 所有板子合并进 **1 个 Graphics** 一次性绘制；工具箱、备选区各 1 个 Graphics——不要每个对象各维护一个。
- 螺丝用 `generateTexture()` 预生成纹理（每色「可点/不可点」各一张），运行时只切纹理、不重绘。
- 入场动画把所有元素放进 1 个 Container，用**单个 tween** 控制整体，避免几十个独立 tween 导致卡顿。
- 若走 Phaser：用 `Phaser.CANVAS` 而非 `WEBGL`（微信沙箱 readback 会卡死；且本项目无微信端，此项仅作参考）。

---

## 四、功能 → 实现映射（Feature-to-Implementation）

| 特性 | 实现模块 | 参考来源 | 优先级 |
| --- | --- | --- | --- |
| 点螺丝 / 飞入工具箱动画 | 交互层 + 动画层 | Day1 代码 `js/scene/GameScene.js` | P0 |
| 4 工具箱同色 3 颗消除 + 刷新 | `Toolbox` 状态机 | Day1 文章 §一 | P0 |
| 5 格备选区 + 凹洞视觉 | `Buffer` 组件 | Day1 文章 §2.5 | P0 |
| 备选区自动回流（链式） | `onToolboxRefreshed` | Day1 文章 §2.6 | P0 |
| 分层遮挡（螺丝粒度，圆-矩相交） | `isCovered` | Day1 文章 §2.6 | P0 |
| seed 随机关卡 | `generateLevel` + PRNG | Day1 文章 §三 | P0 |
| 胜利 / 失败结算 + 重开 | 结算场景 | Day1 代码 | P0 |
| 存档续玩（localStorage） | youCube `platform.js` 接入 | 现有游戏惯例 | P1 |
| 难度分级（可选） | 关数/颜色数/备选格数参数化 | ScrewJam 5 档（仅设计参考） | P2 |
| 音效 / 精美美术 | 暂不做 | — | P3 |

---

## 五、技术栈取舍（待你拍板）

| 维度 | 方案 A：原生 Canvas/JS（推荐） | 方案 B：Phaser 3 引擎 |
| --- | --- | --- |
| 与现有架构一致性 | 完全一致（5 款游戏都是原生） | 新增引擎，架构割裂 |
| 新增依赖 | 无 | 约 1MB 引擎文件（本地内置或 CDN） |
| 动画/场景管理 | 需自写 tween/Container（工作量中等） | 引擎自带，省力 |
| 遮挡/回流逻辑 | 自己写，完全可控 | 同样自己写（这部分引擎不帮忙） |
| 性能控制 | 手动合批，已验证可行 | 引擎优化好，但微信沙箱需 CANVAS 模式 |
| 体积/加载 | 极小 | 较大 |
| 测试接入 | 复用现有 vm 沙箱测试模式 | 需为 Phaser 造 mock，较麻烦 |
| 视觉规范 | 直接复用 `ui-foundation.css` token | 需额外处理样式桥接 |
| 适配微信小游戏 | 需自己适配 | 模板现成（但你目前是网页站） |

**改动清单差异**

- 方案 A：`public/screw/{index.html, game.js, screw.css, core.js}` 4 个文件即可，core.js 可独立测试。
- 方案 B：上述结构 + `js/libs/phaser.min.js`（本地内置）+ 场景文件拆分；`index.html` 走引擎引导。

**推荐**：方案 A（原生 Canvas/JS）。理由：玩法核心是逻辑密集（遮挡、回流、状态机）而非渲染密集，Phaser 帮不上核心难点；原生方案零依赖、体积小、直接复用现有 UI token 与测试体系，长期维护成本最低。Day 1 文章已验证纯代码绘制图形完全能做出完整手感。若你后续明确要做微信小游戏双端发布，再考虑方案 B。

---

## 六、youCube 接入清单（两方案通用）

| 序号 | 文件 | 改动 | 说明 |
| --- | --- | --- | --- |
| 1 | `public/screw/` | 新建目录与页面 | 游戏本体，静态可托管 |
| 2 | `server.js` `routeRedirects` | 加 `'/screw': '/screw/'` | 稳定尾斜杠 URL（可选但建议） |
| 3 | `public/index.html` | 加一张游戏卡片 | `data-game-id="screw"`，复用 `.game-card` 样式 |
| 4 | `public/platform.js` | 白名单正则加 `screw/`、续玩逻辑加一项 | 「最近游玩」与「继续游戏」面板 |
| 5 | `package.json` | 加 `test:screw` 并纳入 `test:all` | 复用 vm 沙箱测 core.js 纯逻辑 |
| 6 | `server.js` 静态路由 | 无需改 | `serveStatic` 自动服务 `public/` 下新目录 |
| 7 | 资源版本号 | 跑 `npm run version:assets` | 改了 HTML/JS 后必须刷新 `?v=`，否则哈希测试失败 |

测试重点（放在 `tests/test_screw.js`，纯逻辑不依赖 DOM）：遮挡判定、回流链式触发、关卡可解性（颗数被 3 整除）、备选区满判负、seed 可复现。

---

## 七、里程碑（分步实施，确认后再动手）

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| M1 核心逻辑 | 数据模型、遮挡判定、工具箱消除、备选区与回流、关卡生成，`core.js` 纯逻辑 + 单测 | 单测全绿，逻辑可 seed 复现 |
| M2 渲染与交互 | Canvas 绘制、点击飞入动画、合批与纹理预生成 | 真机/浏览器截图手感正常、不卡顿 |
| M3 结算与存档 | 胜负弹窗、重开、localStorage 存档续玩 | 刷新页面能续玩 |
| M4 平台接入 | 首页卡片、路由、platform.js、版本号、测试纳入 test:all | `npm run test:all` 全绿，首页可进入新游戏 |

---

## 八、风险与注意事项

1. **协议**：ScrewJam 是 GPL-3.0，只能借鉴玩法描述，**不要复制其代码或资源**；IcedSoul 与 Boltz-and-nutz-AI 是 MIT，可参考思路但美术仍需自制（原仓库也声明不抄美术）。
2. **遮挡粒度**：必须按螺丝判定，这是手感成败的关键，不要用整板锁定偷懒。
3. **备选区回流**：必须递归，否则中后期必死局。
4. **颜色数 > 箱数**：否则游戏无挑战。
5. **版本哈希**：任何 JS/CSS 内容改动都要同步刷新引用页的 `?v=`，否则 `test_platform` 的哈希断言会失败。
6. **视觉规范**：工具箱/螺丝用 `--ui-*` token 映射，系统操作用蓝紫主色，避免风格漂移。

---

## 九、结论与待办

- 玩法范围已定：**完整核心闭环**。
- 技术栈**待拍板**：推荐方案 A（原生 Canvas/JS），理由见第五节。
- 下一步：你确认技术栈后，按 M1→M4 分步实施；本方案稿不涉及任何游戏代码改动。
