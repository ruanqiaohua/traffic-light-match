// 《红绿灯消消乐》核心：逻辑＋Canvas 渲染＋输入，平台无关 UMD 类。
// 玩法：俯视路口 5 车道 × 7 行；直行、左转、右转三相位轮换（总周期 79 秒，
// 直行绿 30 → 黄 3 → 全红 5 → 左转绿 15 → 黄 3 → 全红 5 → 右转绿 10 → 黄 3 → 全红 5），
// 右转灯在直行绿时同步绿，左转后另有独立 10 秒；每次黄灯后加 5 秒全红
// （车全停、任意换车）；只有绿灯车道的车能拖动换车；
// 手动消除：点一辆车，消掉它所在的一整片——同色、上下左右相邻（4 方向）
// 连通的所有车；斜向挨着的不算连通（斜线 3 辆点下去不消）。只要相邻就可以消：
// 方块 4 辆全消，T 形 5 辆全消，蛇形长链整条消，直线照常消；长度 ≥3 才消。
// 换车、车流、补车都不再自动消除、不再自动加分，分数只来自点按消除。
// 消除不看灯，任何相位、任何车道都能点。
// M2 绿灯车流：绿灯期间每 1.2 秒一个流动步，绿灯车道队首车开走、整列前顶、队尾补新车。
// 逻辑与渲染分离：逻辑同步执行，渲染用位置缓动做交换/下落动画；测试可直接调逻辑。
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.TrafficLightMatch = factory();
}(typeof self !== 'undefined' ? self : this, function () {
'use strict';

var W = 420, H = 740;
var COLS = 5, ROWS = 7;
var CELL_W = 76, CELL_H = 62;
var BOARD_X = 20, BOARD_Y = 220; // 棋盘左上角
var SCORE_PER_CAR = 10, LONG_LINE_BONUS = 20;
var BEST_KEY = 'tlm_best';
// M2 绿灯车流：绿灯期间每 1200ms 一个流动步；队首车开走（上滑 130px＋淡出 400ms），整列前顶，队尾补新车
// 转弯退出：左转车沿半径 FLOW_TURN_R 的圆弧往左上走、车身逆时针转到朝左；右转车沿弧线往右上、顺时针转到朝右；直行车直着往上
var FLOW_STEP_MS = 1200, FLOW_EXIT_MS = 400, FLOW_EXIT_DY = 130, FLOW_TURN_R = 80;

// 5 种颜色：只靠车身色区分（写实版车顶不画区分图形；mark 字段保留、暂不用）
var COLORS = [
  { name: '红', fill: '#e74c3c', dark: '#b03a2e', mark: 'dot' },
  { name: '黄', fill: '#f5b301', dark: '#c78d00', mark: 'bars' },
  { name: '绿', fill: '#27ae60', dark: '#1c7a44', mark: 'tri' },
  { name: '蓝', fill: '#3b82f6', dark: '#2456b8', mark: 'sq' },
  { name: '紫', fill: '#9b59b6', dark: '#6e3586', mark: 'cross' },
];

// 三相位＋全红循环（总周期 79 秒，参考现实路口）：直行绿 30 → 黄 3 → 全红 5 → 左转绿 15 → 黄 3 → 全红 5 → 右转绿 10 → 黄 3 → 全红 5
// 右转灯在直行绿时跟直行灯同步（直行绿时右转绿、直行黄时右转黄）；左转后右转另有独立 10 秒绿＋3 秒黄，那会儿直行和左转都是红灯
var PHASES = [
  { key: 'straight', label: '直行·右转绿灯', dur: 30000, straight: 'green', left: 'red', right: 'green' },
  { key: 'syellow',  label: '黄灯',     dur: 3000, straight: 'yellow', left: 'red', right: 'yellow' },
  { key: 'allred',   label: '全红',     dur: 5000, straight: 'red',   left: 'red', right: 'red' },
  { key: 'left',     label: '左转绿灯', dur: 15000, straight: 'red',   left: 'green', right: 'red' },
  { key: 'lyellow',  label: '黄灯',     dur: 3000, straight: 'red',   left: 'yellow', right: 'red' },
  { key: 'allred',   label: '全红',     dur: 5000, straight: 'red',   left: 'red', right: 'red' },
  { key: 'right',    label: '右转绿灯', dur: 10000, straight: 'red',   left: 'red', right: 'green' },
  { key: 'ryellow',  label: '黄灯',     dur: 3000, straight: 'red',   left: 'red', right: 'yellow' },
  { key: 'allred',   label: '全红',     dur: 5000, straight: 'red',   left: 'red', right: 'red' },
];
var CYCLE_MS = (function () {
  var t = 0;
  for (var i = 0; i < PHASES.length; i++) t += PHASES[i].dur;
  return t;
})();
// 各相位起始时间（毫秒），由 PHASES 各段 dur 累加生成，避免与硬编码阈值失步
var PHASE_START = (function () {
  var starts = [], t = 0;
  for (var i = 0; i < PHASES.length; i++) { starts.push(t); t += PHASES[i].dur; }
  return starts;
})();

function mulberry32(seed) {
  var a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function TrafficLightMatch(opts) {
  opts = opts || {};
  this.canvas = opts.canvas;
  this.ctx = opts.ctx || (this.canvas && this.canvas.getContext('2d'));
  this.storage = opts.storage || null;
  this.sfx = opts.sfx || {};
  this.rng = mulberry32(opts.seed == null ? (Date.now() % 2147483647) : opts.seed);
  this.scale = 1;
  this.dpr = 1;
  this.time = 0;          // 累计毫秒（update 推进）
  this.phaseT = 0;        // 相位周期内时间（毫秒，0..79000）
  this.phase = 'menu';    // menu | playing
  this.board = [];        // [r][c] = car {color, x, y} 或 null
  this.score = 0;
  this.best = 0;
  this.tapGroup = null;   // 点按候选片 [{r, c}...]（≥3 才记，高亮用）
  this._tapCell = null;   // 本次点按的格子（<3 组时点按抬起点提示用）
  this.hint = null;       // {text, until}
  this.fx = [];           // 特效 [{x, y, color, t0, kind, dur, dy}]：消除淡出 / 开走上滑淡出
  this.flowT = 0;         // M2：绿灯流动计时（毫秒，自绿灯亮起/上一步后累计）
  this._flowGreenKey = null; // M2：当前流动的绿灯集合 'straight' | 'left' | 'right' | null（变化时重置 flowT）
  this.drag = null;       // {r, c, x0, y0}
  this._inputLockUntil = 0; // 输入锁截止时间（毫秒）：交换 0.15s / 消除 0.25s 动画期间不接受新操作
  this._texts = null;
  this.spriteBase = opts.spriteBase || 'web/sprites-realistic/'; // 写实版小车图片目录（boot 传；minigame 壳传 assets/sprites/）
  this._createImage = opts.createImage || null; // minigame 壳可传 tt.createImage
  this._carSprites = {}; // 小车图片：name → { img, ok }（ok=false 为加载失败，回落程序绘制）
  try { this.best = parseInt(this.storage && this.storage.get(BEST_KEY), 10) || 0; } catch (e) { this.best = 0; }
  this._loadCarSprites();
  this._fillBoard();
  this._raf = null;
}

TrafficLightMatch.W = W;
TrafficLightMatch.H = H;
TrafficLightMatch.COLS = COLS;
TrafficLightMatch.ROWS = ROWS;
TrafficLightMatch.COLORS = COLORS;
TrafficLightMatch.PHASES = PHASES;
TrafficLightMatch.CYCLE_MS = CYCLE_MS;
TrafficLightMatch.FLOW_STEP_MS = FLOW_STEP_MS;
TrafficLightMatch.FLOW_EXIT_MS = FLOW_EXIT_MS;
TrafficLightMatch.FLOW_TURN_R = FLOW_TURN_R;

// 开始按钮矩形（与 _renderMenu 绘制坐标共用同一常量，避免命中区与绘制失配）
var START_BTN = { x: W / 2 - 90, y: 300, w: 180, h: 56 };

TrafficLightMatch.START_BTN = START_BTN;

// 开始按钮命中判定（boot 用，不在 game-core 里写死坐标）
TrafficLightMatch.prototype.hitStartButton = function (x, y) {
  return x >= START_BTN.x && x <= START_BTN.x + START_BTN.w &&
    y >= START_BTN.y && y <= START_BTN.y + START_BTN.h;
};

TrafficLightMatch.prototype.cellCX = function (c) { return BOARD_X + c * CELL_W + CELL_W / 2; };
TrafficLightMatch.prototype.cellCY = function (r) { return BOARD_Y + r * CELL_H + CELL_H / 2; };

TrafficLightMatch.prototype.cellAt = function (x, y) {
  if (x < BOARD_X || x >= BOARD_X + COLS * CELL_W || y < BOARD_Y || y >= BOARD_Y + ROWS * CELL_H) return null;
  return { r: Math.floor((y - BOARD_Y) / CELL_H), c: Math.floor((x - BOARD_X) / CELL_W) };
};

// ---------- 相位 ----------

TrafficLightMatch.prototype.phaseIndex = function () {
  var t = ((this.phaseT % CYCLE_MS) + CYCLE_MS) % CYCLE_MS;
  for (var i = PHASES.length - 1; i >= 0; i--) {
    if (t >= PHASE_START[i]) return i;
  }
  return 0;
};

TrafficLightMatch.prototype.phaseInfo = function () {
  var i = this.phaseIndex();
  var t = ((this.phaseT % CYCLE_MS) + CYCLE_MS) % CYCLE_MS;
  var start = PHASE_START[i];
  return { def: PHASES[i], index: i, remain: (PHASES[i].dur - (t - start)) / 1000 };
};

// 第 col 列的灯色：'green' | 'yellow' | 'red'
// 0 列（1 车道）→ 左转灯；1、2、3 列（2、3、4 车道）→ 直行灯；4 列（5 车道）→ 右转灯
TrafficLightMatch.prototype.laneLight = function (col) {
  var def = PHASES[this.phaseIndex()];
  if (col === 0) return def.left;
  if (col === 4) return def.right;
  return def.straight;
};

TrafficLightMatch.prototype.laneGreen = function (col) {
  return this.laneLight(col) === 'green';
};

// 当前是否全红阶段：三个灯头都红，所有车道都停
TrafficLightMatch.prototype.isAllRed = function () {
  return PHASES[this.phaseIndex()].key === 'allred';
};

// ---------- 布盘 ----------

// 补车颜色：纯随机（补车凑出新片是好事，等玩家点）
TrafficLightMatch.prototype._pickColor = function (r, c) {
  return Math.floor(this.rng() * 5);
};

TrafficLightMatch.prototype._newCar = function (r, c, color, spawnAbove) {
  var y = this.cellCY(r);
  if (spawnAbove) y = BOARD_Y - (spawnAbove * CELL_H) + CELL_H / 2;
  return { color: color, x: this.cellCX(c), y: y };
};

TrafficLightMatch.prototype._fillBoard = function () {
  this.board = [];
  for (var r = 0; r < ROWS; r++) {
    this.board.push([]);
    for (var c = 0; c < COLS; c++) {
      this.board[r].push(this._newCar(r, c, this._pickColor(r, c), 0));
    }
  }
};

// ---------- 手动消除 ----------

// 点按消除：找 (r,c) 所在的一整片——同色、上下左右相邻（4 方向）连通的
// 所有车；斜向挨着的不算连通。只要相邻就可以消：方块、T 形、蛇形长链都整片消。
// 4 方向 flood fill（栈实现，无递归深度问题）。返回该片的格子数组 [{r, c}...]
// （含自身）；点按车为空返回 []。
TrafficLightMatch.prototype.patchAt = function (r, c) {
  var car = this.board[r] && this.board[r][c];
  if (!car) return [];
  var color = car.color;
  var self = this;
  var seen = {}, out = [], stack = [[r, c]];
  seen[r + ',' + c] = true;
  while (stack.length) {
    var p = stack.pop();
    out.push({ r: p[0], c: p[1] });
    var dirs = [[-1, 0], [0, 1], [1, 0], [0, -1]]; // 上、右、下、左（4 方向，不走斜向）
    for (var d = 0; d < 4; d++) {
      var nr = p[0] + dirs[d][0], nc = p[1] + dirs[d][1];
      if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) continue;
      if (seen[nr + ',' + nc]) continue;
      var ncar = self.board[nr][nc];
      if (ncar && ncar.color === color) {
        seen[nr + ',' + nc] = true;
        stack.push([nr, nc]);
      }
    }
  }
  return out;
};

// ---------- 交换 ----------

TrafficLightMatch.prototype._adjacent = function (a, b) {
  var dr = Math.abs(a.r - b.r), dc = Math.abs(a.c - b.c);
  return dr <= 1 && dc <= 1 && !(dr === 0 && dc === 0);
};

TrafficLightMatch.prototype._swapCells = function (a, b) {
  var t = this.board[a.r][a.c];
  this.board[a.r][a.c] = this.board[b.r][b.c];
  this.board[b.r][b.c] = t;
};

// 尝试交换 a、b 两格：只换车，不消除（换完凑出片也留着，等玩家点）。
// 返回：'ok' 换成 / 'red' 红灯拒绝 / 'no' 不相邻或未开始
TrafficLightMatch.prototype.trySwap = function (a, b) {
  if (!a || !b || !this._adjacent(a, b)) return 'no';
  if (this.phase !== 'playing') return 'no';
  if (!this.isAllRed() && (!this.laneGreen(a.c) || !this.laneGreen(b.c))) {
    this._showHint('红灯，等等');
    return 'red';
  }
  this._swapCells(a, b);
  // 交换动画 0.15 秒：动画期间不接受新操作（逻辑板已变、车还在飘，避免误操作）
  this._inputLockUntil = this.time + 150;
  return 'ok';
};

// 手动消除一组：计分 → 淡出特效 → 移除 → 下落 → 补入（不重扫、不连锁）
// 每辆 10 分，组 ≥4 辆额外 +20 分；补车凑出的新组不自动消，等玩家点
TrafficLightMatch.prototype._clearGroup = function (cells) {
  var n = cells.length;
  this.score += n * SCORE_PER_CAR + (n >= 4 ? LONG_LINE_BONUS : 0);
  if (this.score > this.best) {
    this.best = this.score;
    try { this.storage && this.storage.set(BEST_KEY, String(this.best)); } catch (e) {}
  }
  if (this.sfx.clear) this.sfx.clear();
  var self = this;
  cells.forEach(function (p) {
    var car = self.board[p.r][p.c];
    if (car) self.fx.push({ x: car.x, y: car.y, color: car.color, t0: self.time, dur: 250 });
    self.board[p.r][p.c] = null;
  });
  // 消除动画 0.25 秒：动画期间不接受新操作；重力补入逻辑立即执行（单测依赖），
  // 新车视觉上先在棋盘上方等 250ms 再滑下来（spawnDelayUntil），避免与淡出的旧车重叠
  this._inputLockUntil = this.time + 250;
  this._gravityAndRefill();
};

TrafficLightMatch.prototype._gravityAndRefill = function () {
  for (var c = 0; c < COLS; c++) {
    var stack = [];
    for (var r = ROWS - 1; r >= 0; r--) {
      if (this.board[r][c]) stack.push(this.board[r][c]);
    }
    var r2 = ROWS - 1;
    for (var i = 0; i < stack.length; i++, r2--) this.board[r2][c] = stack[i];
    var above = 1;
    for (; r2 >= 0; r2--) {
      var car = this._newCar(r2, c, this._pickColor(r2, c), above);
      car.spawnDelayUntil = this.time + 250;
      this.board[r2][c] = car;
      above++;
    }
  }
};

// ---------- M2 绿灯车流 ----------

// 一个流动步：每条绿灯车道队首（第 0 行）那辆车开走（上滑淡出），整列前顶一格，队尾补新车；
// 流动步不消除、不计分，凑出的片留着，等玩家点。
TrafficLightMatch.prototype._flowStep = function () {
  var greenCols = [];
  for (var c = 0; c < COLS; c++) if (this.laneGreen(c)) greenCols.push(c);
  if (greenCols.length === 0) return;
  var self = this;
  greenCols.forEach(function (c) {
    var top = self.board[0][c];
    if (top) {
      // 退出方向记在特效上：0 列左转车拐弯、4 列右转车拐弯、直行列直着走（渲染时按 turn 画弧线＋转车身）
      var turn = c === 0 ? 'left' : (c === 4 ? 'right' : 'straight');
      self.fx.push({ x: top.x, y: top.y, color: top.color, t0: self.time, kind: 'exit', dur: FLOW_EXIT_MS, dy: FLOW_EXIT_DY, turn: turn });
    }
    for (var r = 0; r < ROWS - 1; r++) self.board[r][c] = self.board[r + 1][c];
    // 队尾补新车：颜色纯随机（凑出新组是好事，等玩家点），从棋盘下方滑入
    var car = self._newCar(ROWS - 1, c, self._pickColor(ROWS - 1, c), 0);
    car.y = BOARD_Y + ROWS * CELL_H + CELL_H / 2;
    self.board[ROWS - 1][c] = car;
  });
  // 流动步不消除、不计分（凑出的片留着，等玩家点）
};

// ---------- 转弯退出：位置＋角度 ----------

// 退出特效的位姿（位置＋角度共用同一进度 p，0..1）：
// 直行车直着上滑（x 不动、y 上移 dy、角度 0）；左转车沿半径 FLOW_TURN_R 的
// 圆弧往左上走、车身逆时针转到朝左（p=1 时 -90°）；右转车沿弧线往右上、
// 顺时针转到朝右（p=1 时 +90°）。圆弧的圆心在车起点的正左/正右方，
// 车头始终切于弧线，所以角度与位置不会脱节、半路不跳角度。
TrafficLightMatch.prototype._exitFxPose = function (f, p) {
  var turn = f.turn || 'straight';
  if (turn === 'straight') return { x: f.x, y: f.y - (f.dy || 0) * p, rot: 0 };
  var th = (Math.PI / 2) * p; // 已转过的角度（弧度）
  var dir = turn === 'left' ? -1 : 1; // 左转 -1（逆时针），右转 +1（顺时针）
  var R = FLOW_TURN_R;
  return {
    x: f.x + dir * R * (1 - Math.cos(th)),
    y: f.y - R * Math.sin(th),
    rot: dir * th
  };
};

// ---------- 输入 ----------

TrafficLightMatch.prototype._showHint = function (text) {
  this.hint = { text: text, until: this.time + 1000 };
  if (this.sfx.deny) this.sfx.deny();
};

TrafficLightMatch.prototype.pointerDown = function (x, y) {
  if (this.phase !== 'playing') return;
  if (this._inputLocked()) return;
  var cell = this.cellAt(x, y);
  if (!cell) { this.tapGroup = null; this._tapCell = null; this.drag = null; return; }
  // 点按消除不看灯：任何相位、任何车道都能点（红灯车道也不拒绝）
  this._tapCell = cell;
  var group = this.patchAt(cell.r, cell.c);
  this.tapGroup = group.length >= 3 ? group : null; // ≥3 才记下来、高亮
  this.drag = { r: cell.r, c: cell.c, x0: x, y0: y };
};

TrafficLightMatch.prototype.pointerMove = function (x, y) {
  if (!this.drag || this.phase !== 'playing') return;
  if (this._inputLocked()) return;
  var dx = x - this.drag.x0, dy = y - this.drag.y0;
  if (Math.abs(dx) < 24 && Math.abs(dy) < 24) return;
  // 阈值与方向计算统一口径（都用 >= 24）：dx 恰为 24 时也算换车方向，避免 dc/dr 算出 0 导致无声取消高亮
  var dc = dx >= 24 ? 1 : (dx <= -24 ? -1 : 0);
  var dr = dy >= 24 ? 1 : (dy <= -24 ? -1 : 0);
  var a = { r: this.drag.r, c: this.drag.c };
  var b = { r: a.r + dr, c: a.c + dc };
  // 目标格越界：保留 drag/tapGroup（不取消高亮），等玩家拖回来或抬起按当前棋盘重算
  if (b.r < 0 || b.r >= ROWS || b.c < 0 || b.c >= COLS) return;
  this.drag = null;
  this.tapGroup = null; // 拖动换车，取消高亮
  this._tapCell = null;
  this.trySwap(a, b);
};

TrafficLightMatch.prototype.pointerUp = function () {
  if (this.phase !== 'playing') {
    this.drag = null; this.tapGroup = null; this._tapCell = null;
    return;
  }
  if (this._inputLocked()) { this.drag = null; this.tapGroup = null; this._tapCell = null; return; }
  if (!this.drag) { this.tapGroup = null; this._tapCell = null; return; } // 已拖动换过车
  // 没拖够换车距离，是一次点按：按下后棋盘可能动过，
  // 以按下的格子在当前棋盘上重算它所在的那一片（≥3 才清）；存下的 tapGroup 只做高亮用
  var cell = this._tapCell;
  var group = cell ? this.patchAt(cell.r, cell.c) : [];
  this.tapGroup = null; this.drag = null; this._tapCell = null;
  if (group.length >= 3) {
    this._clearGroup(group);
  } else if (cell) {
    this._showHint('不够 3 辆');
  }
};

// ---------- 流程 ----------

TrafficLightMatch.prototype.startGame = function () {
  this.phase = 'playing';
  this.score = 0;
  this.tapGroup = null;
  this._tapCell = null;
  this.hint = null;
  this.fx = [];
  this.phaseT = 0;
  this.flowT = 0;
  this._flowGreenKey = null;
  this.drag = null;
  this._inputLockUntil = 0;
  this._fillBoard();
};

TrafficLightMatch.prototype.backToMenu = function () {
  this.phase = 'menu';
  this.tapGroup = null;
  this._tapCell = null;
  this.drag = null;
  this._inputLockUntil = 0;
  this.hint = null;
  this.fx = [];
  this.flowT = 0;
  this._flowGreenKey = null;
};

// 只清空按压/拖动残留状态（pointercancel、窗口失焦时用，不触发点按消除）
TrafficLightMatch.prototype.clearDrag = function () {
  this.drag = null;
  this.tapGroup = null;
  this._tapCell = null;
};

// 输入是否被动画锁住（交换 0.15s / 消除 0.25s 动画期间不接受新操作）
TrafficLightMatch.prototype._inputLocked = function () {
  return this.time < this._inputLockUntil;
};

TrafficLightMatch.prototype.resize = function (w, h, dpr) {
  this.dpr = dpr || 1;
  this.scale = Math.min(w / W, h / H);
  if (this.canvas) {
    this.canvas.width = Math.round(W * this.scale * this.dpr);
    this.canvas.height = Math.round(H * this.scale * this.dpr);
  }
};

TrafficLightMatch.prototype.update = function (dt) {
  // 钳制异常 dt：负值 / NaN / 超大值都会让相位、流动、缓动算飞。
  // 上限 5000ms：单测直接调 update(1200) 模拟按压 1.2 秒是合法调用，不能钳到 100；
  // 生产帧循环 start() 里已另有 50ms 兜底。
  dt = Math.max(0, Math.min(5000, +dt || 16));
  this.time += dt;
  if (this.phase === 'playing') {
    this.phaseT += dt;
  }
  // M2 绿灯车流：绿灯集合变化（相位切换）时重置计时；绿灯期间每 1200ms 一个流动步。
  // 黄灯/红灯不流动；菜单时不流动；流动与换车不互斥。
  // 手指按着（drag 置着，点按或拖动未抬起）时不流动：棋盘在一次按压期间不动，抬起后再接着流。
  // 消除后 250ms 输入锁期间也不流动：刚补入的新车还在棋盘上方等着，流动步会把冻住的新车顶走、从天上开走（Codex 复审发现的问题）。
  if (this.phase === 'playing') {
    var gk = this.laneGreen(1) ? 'straight' : (this.laneGreen(0) ? 'left' : (this.laneGreen(4) ? 'right' : null));
    if (gk !== this._flowGreenKey) { this._flowGreenKey = gk; this.flowT = 0; }
    if (gk && !this.drag && !this._inputLocked()) {
      this.flowT += dt;
      if (this.flowT >= FLOW_STEP_MS) {
        this._flowStep();
        this.flowT -= FLOW_STEP_MS;
      }
    }
  }
  // 渲染缓动：车滑向目标格；刚补入的新车先在棋盘上方等 250ms（等消除淡出走完），再滑下来，避免与淡出的旧车重叠
  for (var r = 0; r < ROWS; r++) {
    for (var c = 0; c < COLS; c++) {
      var car = this.board[r][c];
      if (!car) continue;
      if (car.spawnDelayUntil && this.time < car.spawnDelayUntil) continue;
      var tx = this.cellCX(c), ty = this.cellCY(r);
      var k = Math.min(1, dt * 0.02);
      car.x += (tx - car.x) * k;
      car.y += (ty - car.y) * k;
      if (Math.abs(tx - car.x) < 0.5) car.x = tx;
      if (Math.abs(ty - car.y) < 0.5) car.y = ty;
    }
  }
  // 特效过期清理（按各自 dur）
  var keep = [];
  for (var i = 0; i < this.fx.length; i++) {
    if (this.time - this.fx[i].t0 < (this.fx[i].dur || 300)) keep.push(this.fx[i]);
  }
  this.fx = keep;
  if (this.hint && this.time > this.hint.until) this.hint = null;
};

TrafficLightMatch.prototype.start = function () {
  var self = this;
  if (this._raf) return;
  var last = 0;
  function frame(t) {
    var dt = last ? Math.min(50, t - last) : 16;
    last = t;
    self.update(dt);
    self.render();
    self._raf = requestAnimationFrame(frame);
  }
  this._raf = requestAnimationFrame(frame);
};

TrafficLightMatch.prototype.stop = function () {
  if (this._raf) cancelAnimationFrame(this._raf);
  this._raf = null;
};

// ---------- 测试钩子 ----------

// 直接布盘：grid 为 7×5 的颜色序号数组；越界颜色序号钳制到 0–4，避免渲染时 COLORS[color] 为 undefined
TrafficLightMatch.prototype._setBoard = function (grid) {
  this.board = [];
  for (var r = 0; r < ROWS; r++) {
    this.board.push([]);
    for (var c = 0; c < COLS; c++) {
      var col = grid[r] && grid[r][c];
      col = Math.max(0, Math.min(COLORS.length - 1, col | 0));
      this.board[r].push(this._newCar(r, c, col, 0));
    }
  }
};

// 直接改色：grid 为 7×5 的颜色序号数组，只改已有车的 color，不重建车对象（位置/缓动状态保留）；越界钳制到 0–4
TrafficLightMatch.prototype._setColors = function (grid) {
  for (var r = 0; r < ROWS; r++) {
    for (var c = 0; c < COLS; c++) {
      var car = this.board[r] && this.board[r][c];
      if (!car) continue;
      var col = grid[r] && grid[r][c];
      car.color = Math.max(0, Math.min(COLORS.length - 1, col | 0));
    }
  }
};

// 直接定相位时间（毫秒，周期内）
TrafficLightMatch.prototype._setPhaseT = function (t) {
  this.phaseT = t;
};

// ---------- 渲染 ----------

TrafficLightMatch.prototype.render = function () {
  var ctx = this.ctx;
  if (!ctx) return;
  ctx.save();
  ctx.setTransform(this.dpr * this.scale, 0, 0, this.dpr * this.scale, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (this.phase === 'menu') this._renderMenu(ctx);
  else this._renderGame(ctx);
  ctx.restore();
};

TrafficLightMatch.prototype._rr = function (ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};

TrafficLightMatch.prototype._text = function (ctx, s, x, y, size, color, align, bold) {
  ctx.fillStyle = color;
  ctx.font = (bold ? 'bold ' : '') + size + 'px sans-serif';
  ctx.textAlign = align || 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(s, x, y);
};

TrafficLightMatch.prototype._renderMenu = function (ctx) {
  // 天空与路面背景
  ctx.fillStyle = '#8ecae6';
  ctx.fillRect(0, 0, W, 240);
  ctx.fillStyle = '#5a5a5a';
  ctx.fillRect(0, 240, W, H - 240);
  // 标题
  this._text(ctx, '红绿灯消消乐', W / 2, 120, 40, '#ffffff', 'center', true);
  this._text(ctx, '拖动换车 · 点一片同色车消除（斜着不算）', W / 2, 168, 18, '#e8f4ff', 'center');
  // 三个信号灯头（与对局页一致：左=左转箭头灯，中=直行圆灯，右=右转箭头灯；直行绿＋右转绿＋左转红）
  this._drawSignalHead(ctx, W / 2 - 78, 200, 'red', 'arrow');
  this._drawSignalHead(ctx, W / 2 - 20, 200, 'green', 'round');
  this._drawSignalHead(ctx, W / 2 + 38, 200, 'green', 'arrow-right');
  // 开始按钮（坐标与 hitStartButton 共用 START_BTN 常量）
  ctx.fillStyle = '#27ae60';
  this._rr(ctx, START_BTN.x, START_BTN.y, START_BTN.w, START_BTN.h, 28);
  ctx.fill();
  this._text(ctx, '开始游戏', W / 2, 329, 24, '#ffffff', 'center', true);
  // 玩法说明（30 字，13px 刚好放得下）
  this._text(ctx, '直行绿 2、3、4 道，左转绿 1 道，右转绿 5 道，左转后独立 10 秒', W / 2, 400, 13, '#dddddd', 'center');
  this._text(ctx, '点一片挨着的同色车消除（斜着不算）· 全红 5 秒随便换车', W / 2, 426, 15, '#dddddd', 'center');
  if (this.best > 0) this._text(ctx, '最高分：' + this.best, W / 2, 462, 16, '#ffd93b', 'center', true);
  // 健康忠告
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  this._rr(ctx, 24, 640, W - 48, 66, 10);
  ctx.fill();
  this._text(ctx, '抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。', W / 2, 660, 13, '#ffffff', 'center');
  this._text(ctx, '适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。', W / 2, 682, 13, '#ffffff', 'center');
};

// 信号灯头（写实版）：x,y 左上角，40×88；lamp 为当前亮灯色；kind 'round' 圆灯 / 'arrow' 左转箭头灯 / 'arrow-right' 右转箭头灯
// 写实做法：深色灯壳带纵深、每盏灯上方遮光罩、透镜内凹有暗圈、亮灯内发光＋光晕、灭灯暗灰带微弱反光；箭头灯只在绿灯亮时画白色转向箭头
TrafficLightMatch.prototype._drawSignalHead = function (ctx, x, y, lamp, kind) {
  // 灯壳：深灰纵向渐变＋顶边高光，带一点纵深
  var g = ctx.createLinearGradient(x, y, x + 40, y);
  g.addColorStop(0, '#2b2b2e'); g.addColorStop(0.5, '#17171a'); g.addColorStop(1, '#26262a');
  ctx.fillStyle = g;
  this._rr(ctx, x, y, 40, 88, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x + 6, y + 1); ctx.lineTo(x + 34, y + 1); ctx.stroke();
  // 顶部固定座
  ctx.fillStyle = '#101012'; ctx.fillRect(x + 14, y - 2, 12, 4);
  var cy = [y + 16, y + 44, y + 72];
  var cols = ['#e74c3c', '#f5b301', '#27ae60'];
  var cores = ['#ff6b5e', '#ffd94d', '#4be07f'];
  var order = ['red', 'yellow', 'green'];
  for (var i = 0; i < 3; i++) {
    var on = order[i] === lamp;
    // 遮光罩：灯上方的半圆罩
    ctx.fillStyle = '#0c0c0e';
    ctx.beginPath(); ctx.arc(x + 20, cy[i] - 2, 13, Math.PI, 0); ctx.closePath(); ctx.fill();
    ctx.fillRect(x + 7, cy[i] - 2, 26, 4);
    // 透镜底座：内凹暗圈
    ctx.fillStyle = '#050506';
    ctx.beginPath(); ctx.arc(x + 20, cy[i], 12, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x + 20, cy[i], 12, 0, Math.PI * 2); ctx.stroke();
    if (on) {
      // 光晕
      var halo = ctx.createRadialGradient(x + 20, cy[i], 2, x + 20, cy[i], 20);
      halo.addColorStop(0, cols[i]); halo.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.35; ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(x + 20, cy[i], 20, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      // 亮灯：亮芯＋边缘渐暗
      var lg = ctx.createRadialGradient(x + 17, cy[i] - 3, 1, x + 20, cy[i], 11);
      lg.addColorStop(0, '#ffffff'); lg.addColorStop(0.35, cores[i]); lg.addColorStop(1, cols[i]);
      ctx.fillStyle = lg;
      ctx.beginPath(); ctx.arc(x + 20, cy[i], 11, 0, Math.PI * 2); ctx.fill();
      if ((kind === 'arrow' || kind === 'arrow-right') && order[i] === 'green') {
        // 箭头必须收进透镜里（透镜半径 11）：箭尖到圆心最远约 9.5，笔画半宽 2，整体不越界。
        var cx = x + 20, cyy = cy[i];
        var dir = kind === 'arrow' ? -1 : 1;
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.strokeStyle = 'rgba(255,255,255,0.95)';
        ctx.lineWidth = 4; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(cx, cyy + 8); ctx.lineTo(cx, cyy - 3);
        ctx.quadraticCurveTo(cx, cyy - 3, cx + dir * 4, cyy - 3); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx + dir * 9, cyy - 3);
        ctx.lineTo(cx + dir * 3, cyy - 8); ctx.lineTo(cx + dir * 3, cyy + 2);
        ctx.closePath(); ctx.fill();
      }
    } else {
      // 灭灯：暗灰透镜＋左上微弱反光
      var dg = ctx.createRadialGradient(x + 17, cy[i] - 3, 1, x + 20, cy[i], 10);
      dg.addColorStop(0, '#3d3d40'); dg.addColorStop(1, '#232326');
      ctx.fillStyle = dg;
      ctx.beginPath(); ctx.arc(x + 20, cy[i], 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.beginPath(); ctx.arc(x + 16, cy[i] - 4, 3, 0, Math.PI * 2); ctx.fill();
    }
  }
};

// 路面箭头：kind 'left' 左转 / 'straight' 直行 / 'both' 直行＋右转 / 'right' 只有右转
TrafficLightMatch.prototype._drawLaneArrow = function (ctx, cx, y, kind) {
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  if (kind === 'right') {
    // 只有右转弯：从竖杆底部向右拐，不画直行箭头
    ctx.beginPath();
    ctx.moveTo(cx, y + 16);
    ctx.quadraticCurveTo(cx, y - 2, cx + 16, y - 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + 24, y - 2);
    ctx.lineTo(cx + 14, y - 11);
    ctx.lineTo(cx + 14, y + 7);
    ctx.closePath();
    ctx.fill();
    return;
  }
  // 直行竖杆
  ctx.beginPath();
  ctx.moveTo(cx, y + 16);
  ctx.lineTo(cx, y - 8);
  ctx.stroke();
  // 直行箭头
  ctx.beginPath();
  ctx.moveTo(cx, y - 16);
  ctx.lineTo(cx - 9, y - 4);
  ctx.lineTo(cx + 9, y - 4);
  ctx.closePath();
  ctx.fill();
  if (kind === 'left') {
    // 左转弯：从竖杆中部向左拐
    ctx.beginPath();
    ctx.moveTo(cx, y + 16);
    ctx.quadraticCurveTo(cx, y - 2, cx - 16, y - 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 24, y - 2);
    ctx.lineTo(cx - 14, y - 11);
    ctx.lineTo(cx - 14, y + 7);
    ctx.closePath();
    ctx.fill();
  }
  if (kind === 'both') {
    // 右转弯
    ctx.beginPath();
    ctx.moveTo(cx, y + 16);
    ctx.quadraticCurveTo(cx, y - 2, cx + 16, y - 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + 24, y - 2);
    ctx.lineTo(cx + 14, y - 11);
    ctx.lineTo(cx + 14, y + 7);
    ctx.closePath();
    ctx.fill();
  }
};

// 静态顶层（斑马线、车道箭头、分隔虚线、路面边线）：与相位无关，每帧不变。
// 由 _renderGame 调用（无缓存时直绘），或由 _getTopCache 画进离屏 canvas。
TrafficLightMatch.prototype._drawTopStatic = function (ctx) {
  // 人行横道（斑马线）
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (var z = 0; z < 10; z++) {
    ctx.fillRect(BOARD_X + z * 38, 152, 20, 20);
  }
  // 车道箭头条
  var kinds = ['left', 'straight', 'straight', 'straight', 'right'];
  for (var k = 0; k < COLS; k++) {
    this._drawLaneArrow(ctx, this.cellCX(k), 198, kinds[k]);
  }
  // 车道分隔虚线
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 10]);
  for (var d = 1; d < COLS; d++) {
    var lx = BOARD_X + d * CELL_W;
    ctx.beginPath();
    ctx.moveTo(lx, BOARD_Y);
    ctx.lineTo(lx, BOARD_Y + ROWS * CELL_H);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // 路面边线
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = 3;
  ctx.strokeRect(BOARD_X, BOARD_Y, COLS * CELL_W, ROWS * CELL_H);
};

// 静态顶层缓存到离屏 canvas（逻辑尺寸 W×H），每帧只 drawImage；
// 无 document 时（Node 单测）返回 null，调用方回落直绘，画面完全一致。
TrafficLightMatch.prototype._getTopCache = function () {
  if (this._topCache) return this._topCache;
  if (typeof document === 'undefined') return null;
  var cv;
  try {
    cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
  } catch (e) { return null; }
  var c2 = cv.getContext('2d');
  if (!c2) return null;
  this._drawTopStatic(c2);
  this._topCache = cv;
  return cv;
};

TrafficLightMatch.prototype._renderGame = function (ctx) {
  var info = this.phaseInfo();
  var def = info.def;
  // 天空
  ctx.fillStyle = '#8ecae6';
  ctx.fillRect(0, 0, W, 146);
  // 信号灯头：左转箭头灯（左）＋直行圆灯（中）＋右转箭头灯（右）
  this._drawSignalHead(ctx, W / 2 - 78, 10, def.left, 'arrow');
  this._drawSignalHead(ctx, W / 2 - 20, 10, def.straight, 'round');
  this._drawSignalHead(ctx, W / 2 + 38, 10, def.right, 'arrow-right');
  // 相位文字：有绿灯时绿，黄灯时黄，全红时红
  var phaseColor = (def.straight === 'green' || def.left === 'green' || def.right === 'green') ? '#27ae60'
    : (def.straight === 'red' && def.left === 'red' && def.right === 'red' ? '#e74c3c' : '#f5b301');
  this._text(ctx, def.label + ' ' + info.remain.toFixed(1) + ' 秒', W / 2, 116, 18, phaseColor, 'center', true);
  // HUD
  this._text(ctx, '分数 ' + this.score, 66, 138, 20, '#ffffff', 'left', true);
  this._text(ctx, '最高 ' + this.best, W - 66, 138, 20, '#ffd93b', 'right', true);
  // 路面
  ctx.fillStyle = '#5a5a5a';
  ctx.fillRect(0, 146, W, H - 146);
  // 车道背景微亮（按灯色）
  for (var c = 0; c < COLS; c++) {
    var light = this.laneLight(c);
    if (light === 'green') ctx.fillStyle = 'rgba(39,174,96,0.20)';
    else if (light === 'yellow') ctx.fillStyle = 'rgba(245,179,1,0.20)';
    else ctx.fillStyle = 'rgba(231,76,60,0.10)';
    ctx.fillRect(BOARD_X + c * CELL_W, BOARD_Y, CELL_W, ROWS * CELL_H);
  }
  // 静态顶层：有缓存时 drawImage，无缓存（Node）时直绘
  var topCache = this._getTopCache();
  if (topCache) ctx.drawImage(topCache, 0, 0);
  else this._drawTopStatic(ctx);
  // 特效：消除淡出 / 开走（直行上滑＋淡出；左转/右转沿弧线拐弯＋转车身＋淡出）
  for (var i = 0; i < this.fx.length; i++) {
    var f = this.fx[i];
    var dur = f.dur || 300;
    var p = Math.min(1, (this.time - f.t0) / dur);
    var a = 1 - p;
    if (a <= 0) continue;
    ctx.globalAlpha = a;
    if (f.kind === 'exit') {
      var pose = this._exitFxPose(f, p);
      this._drawCar(ctx, pose.x, pose.y, f.color, 1, pose.rot);
    } else {
      var fy = f.y - (f.dy || 0) * p;
      var fscale = 1 + (1 - a) * 0.3;
      this._drawCar(ctx, f.x, fy, f.color, fscale);
    }
    ctx.globalAlpha = 1;
  }
  // 小车：点按候选片里的车轻微放大 1.06（DESIGN.md 选中态：白框＋轻微放大）
  // 棋盘裁剪：刚补入的新车在消除淡出期间先等在棋盘上方（spawnDelayUntil），
  // 裁剪后它们只在滑进棋盘后才可见，不会飘到天空/HUD/信号灯上（Codex 复审发现的问题）
  var hl = {};
  if (this.tapGroup) {
    for (var hi = 0; hi < this.tapGroup.length; hi++) hl[this.tapGroup[hi].r + ',' + this.tapGroup[hi].c] = true;
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(BOARD_X, BOARD_Y, COLS * CELL_W, ROWS * CELL_H);
  ctx.clip();
  for (var r = 0; r < ROWS; r++) {
    for (var cc = 0; cc < COLS; cc++) {
      var car = this.board[r][cc];
      if (!car) continue;
      this._drawCar(ctx, car.x, car.y, car.color, hl[r + ',' + cc] ? 1.06 : 1);
    }
  }
  ctx.restore();
  // 点按候选片高亮：片里每辆车一个白框
  if (this.tapGroup) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    for (var gi = 0; gi < this.tapGroup.length; gi++) {
      var gp = this.tapGroup[gi];
      this._rr(ctx, this.cellCX(gp.c) - 32, this.cellCY(gp.r) - 26, 64, 52, 10);
      ctx.stroke();
    }
  }
  // 红灯提示
  if (this.hint) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    this._rr(ctx, W / 2 - 70, 664, 140, 32, 16);
    ctx.fill();
    this._text(ctx, this.hint.text, W / 2, 681, 16, '#ffffff', 'center', true);
  }
  // 底部玩法提示
  this._text(ctx, '拖动换车 · 点一片同色车消除（斜着不算）', W / 2, 716, 13, '#cccccc', 'center');
};

// ---------- 小车图片（new Image() + onerror 回落，绝不抛错） ----------
// 图片：web/sprites/car-0..4.png（颜色序号与 COLORS 一致：0 红 1 黄 2 绿 3 蓝 4 紫）；
// preview.html 内联了 window.__SPRITES__ 时优先用内联 data URI；
// Node 单测环境没有 Image，全部回落程序绘制。
TrafficLightMatch.prototype._loadCarSprites = function () {
  var self = this;
  var makeImg = this._createImage;
  if (!makeImg) {
    try {
      if (typeof Image !== 'undefined') makeImg = function () { return new Image(); };
    } catch (e) { makeImg = null; }
  }
  if (!makeImg) return;
  var inline = null;
  try { inline = (typeof window !== 'undefined' && window.__SPRITES__) || null; } catch (e) { inline = null; }
  for (var i = 0; i < COLORS.length; i++) {
    (function (i) {
      var name = 'car-' + i;
      var rec = { img: null, ok: false };
      self._carSprites[name] = rec;
      var img;
      try { img = makeImg(); } catch (e) { return; }
      rec.img = img;
      try {
        img.onload = function () { rec.ok = true; };
        img.onerror = function () { rec.ok = false; };
        img.src = (inline && inline[name]) || (self.spriteBase + name + '.png');
      } catch (e) { rec.ok = false; }
    })(i);
  }
};

// 小车图片按高 56 逻辑像素等比画在格子正中（车头朝上）；未就绪返回 false，调用方回落程序绘制。
TrafficLightMatch.prototype._drawCarSprite = function (ctx, color) {
  var rec = this._carSprites['car-' + color];
  if (!rec || !rec.ok || !rec.img) return false;
  var iw = rec.img.naturalWidth || rec.img.width, ih = rec.img.naturalHeight || rec.img.height;
  if (!iw || !ih) return false;
  var h = 56, w = h * iw / ih;
  try { ctx.drawImage(rec.img, -w / 2, -h / 2, w, h); } catch (e) { return false; }
  return true;
};

// 俯视小车（车头朝上）：修长车身、车头收窄、车底柔和阴影、深色前后车窗带反光、
// 车头双车灯、车尾红色尾灯、带轮毂的车轮、略深的车顶板。
// 写实版不在车顶画区分图形——车漆本身够鲜艳、五色一眼可辨，车顶不加图案。
// 5 色不变，车身色一眼可辨；车型统一，只改细节。
// rot（弧度，默认 0）：转弯退出时整辆车身（图片＋程序画法）
// 跟着转，地面阴影不转；棋盘上的车永远 rot=0（车头朝上）。
// 程序画法车身（车头朝上，绕原点绘制）：车身、车灯、车窗、车顶板、尾灯、车轮。
// 由 _drawCar 调用（无缓存时直绘），或由 _getCarBodyCache 画进离屏 canvas。
TrafficLightMatch.prototype._drawCarBodyProc = function (ctx, color) {
  var def = COLORS[color];
  // 车身：车头（上）收窄、车尾（下）略宽，修长 52×50
  ctx.beginPath();
  ctx.moveTo(-14, -25);
  ctx.lineTo(14, -25);
  ctx.quadraticCurveTo(19, -25, 20, -20);
  ctx.bezierCurveTo(24, -16, 26, -13, 26, -8);
  ctx.lineTo(26, 18);
  ctx.quadraticCurveTo(26, 25, 19, 25);
  ctx.lineTo(-19, 25);
  ctx.quadraticCurveTo(-26, 25, -26, 18);
  ctx.lineTo(-26, -8);
  ctx.bezierCurveTo(-26, -13, -24, -16, -20, -20);
  ctx.quadraticCurveTo(-19, -25, -14, -25);
  ctx.closePath();
  ctx.fillStyle = def.fill;
  ctx.fill();
  ctx.strokeStyle = def.dark;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.globalAlpha = 1;
  // 车头两个车灯（前脸左右，淡黄＋微光晕）
  ctx.fillStyle = 'rgba(255,243,176,0.35)';
  ctx.beginPath(); ctx.ellipse(-13, -22, 7, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(13, -22, 7, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#fff3b0';
  ctx.beginPath(); ctx.ellipse(-13, -22, 4.5, 3, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(13, -22, 4.5, 3, 0, 0, Math.PI * 2); ctx.fill();
  // 前挡风玻璃（深色，梯形，上窄下宽）＋一道斜反光
  ctx.fillStyle = '#22303c';
  ctx.beginPath();
  ctx.moveTo(-13, -19);
  ctx.lineTo(13, -19);
  ctx.lineTo(16, -10);
  ctx.lineTo(-16, -10);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-8, -18);
  ctx.lineTo(-3, -11);
  ctx.stroke();
  // 车顶板（略深于车身，圆角矩形）
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = def.dark;
  this._rr(ctx, -15, -6, 30, 16, 6);
  ctx.fill();
  ctx.globalAlpha = 1;
  // 后窗（深色，梯形）＋一道斜反光
  ctx.fillStyle = '#22303c';
  ctx.beginPath();
  ctx.moveTo(-14, 14);
  ctx.lineTo(14, 14);
  ctx.lineTo(16, 21);
  ctx.lineTo(-16, 21);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(6, 15);
  ctx.lineTo(10, 20);
  ctx.stroke();
  // 车尾红色尾灯（左右两条，描白边，红车身上也看得清）
  ctx.fillStyle = '#d63031';
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 0.75;
  this._rr(ctx, -24, 22, 9, 3, 1.5);
  ctx.fill(); ctx.stroke();
  this._rr(ctx, 15, 22, 9, 3, 1.5);
  ctx.fill(); ctx.stroke();
  // 四个车轮（两侧各两个，半露在车身外）＋轮毂
  var wheels = [[-30, -8], [-30, 8], [22, -8], [22, 8]];
  for (var wi = 0; wi < wheels.length; wi++) {
    var wx = wheels[wi][0], wy = wheels[wi][1];
    ctx.fillStyle = '#1c1c1c';
    this._rr(ctx, wx, wy - 6.5, 8, 13, 3);
    ctx.fill();
    ctx.fillStyle = '#9aa0a6';
    ctx.beginPath();
    ctx.arc(wx + 4, wy, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#555555';
    ctx.beginPath();
    ctx.arc(wx + 4, wy, 1, 0, Math.PI * 2);
    ctx.fill();
  }
};

// 程序画法车身按颜色预渲染（离屏 canvas 72×64，车身中心在 (36,32)）；
// 无 document 时（Node 单测）返回 null，调用方回落直绘。
TrafficLightMatch.prototype._getCarBodyCache = function (color) {
  if (!this._carBodyCache) this._carBodyCache = {};
  if (this._carBodyCache[color]) return this._carBodyCache[color];
  if (typeof document === 'undefined') return null;
  var cv;
  try {
    cv = document.createElement('canvas');
    cv.width = 72; cv.height = 64;
  } catch (e) { return null; }
  var c2 = cv.getContext('2d');
  if (!c2) return null;
  c2.translate(36, 32);
  this._drawCarBodyProc(c2, color);
  this._carBodyCache[color] = cv;
  return cv;
};

TrafficLightMatch.prototype._drawCar = function (ctx, x, y, color, scale, rot) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  // 车底阴影：径向渐变、边缘淡出、只比车身略大、略向下偏移，像真实投影，不跟着车身转。
  // 别用实色椭圆——实色椭圆比图片车（约 25 宽）还宽，在绿路面上会读成盖在车底的黑盘子。
  // 图片车窄（约 25×56）、程序车宽（52×50），阴影尺寸按实际走的画法取。
  var useSprite = this._carSprites['car-' + color] && this._carSprites['car-' + color].ok;
  var shRx = useSprite ? 17 : 28, shRy = useSprite ? 30 : 26;
  ctx.save();
  ctx.translate(0, 4);
  ctx.scale(shRx / 30, shRy / 30);
  var sh = ctx.createRadialGradient(0, 0, 2, 0, 0, 30);
  sh.addColorStop(0, 'rgba(0,0,0,0.20)');
  sh.addColorStop(0.7, 'rgba(0,0,0,0.10)');
  sh.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = sh;
  ctx.beginPath(); ctx.arc(0, 0, 30, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // 车身整体旋转（图片车、程序车都在这个旋转里）
  ctx.save();
  if (rot) ctx.rotate(rot);
  // 图片车：加载成功就用图片画车身，车顶不加图案
  if (this._drawCarSprite(ctx, color)) {
    ctx.restore();
    ctx.restore();
    return;
  }
  // 程序画法：按颜色预渲染到离屏 canvas（每色一张），每帧只 drawImage；无 document 时回落直绘
  var bodyCache = this._getCarBodyCache(color);
  if (bodyCache) {
    ctx.drawImage(bodyCache, -36, -32);
  } else {
    this._drawCarBodyProc(ctx, color);
  }
  ctx.restore(); // 车身旋转
  ctx.restore(); // 平移＋缩放
};

return TrafficLightMatch;
}));
