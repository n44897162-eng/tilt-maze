#!/usr/bin/env node
/* 滚球迷宫 · 回归测试
   覆盖：JS 语法、存档归一化、弹跳板物理、移动平台时间基准、风扇区域、
   暂停/死亡动画、章节解锁、滚动噪声、零值体感降级、安卓桥、
   310 固定关 + 无限模式 1..100 可解性/宝石可达性/重力区/移动平台凿墙。
   用法：node tools/test_levels.mjs
*/
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');

const ENGINE_MODULES = [
  'constants.js',
  'levels.js',
  'storage-input.js',
  'physics.js',
  'renderer.js'
];

const ASSEMBLE_ASSETS = [
  'style.css',
  'body.html',
  'constants.js',
  'levels.js',
  'bg-data.js',
  'storage-input.js',
  'physics.js',
  'renderer.js',
  'ui.js',
  'android-bridge.js'
];

let passed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; return true; }
  failures.push(name + (detail ? ': ' + detail : ''));
  return false;
}
function section(name) { console.log('\n== ' + name + ' =='); }

function createEngine() {
  const store = new Map();
  const listeners = {};
  const fakeCanvas = {
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 600 }),
    setPointerCapture: () => {},
    style: {},
    width: 0, height: 0
  };
  const ctx = {
    console,
    Math, Date, JSON, Object, Array, Number, String, Boolean, Error, TypeError, RangeError,
    isFinite, isNaN, parseInt, parseFloat,
    Uint8Array, Int16Array, Int32Array, Float32Array, Float64Array,
    setTimeout, clearTimeout,
    performance: { now: () => Date.now() },
    localStorage: {
      getItem: (k) => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); },
      clear: () => store.clear()
    },
    navigator: {},
    document: {
      getElementById: (id) => id === 'stage' ? fakeCanvas : null,
      querySelectorAll: () => [],
      querySelector: () => null,
      addEventListener: () => {},
      createElement: () => ({ getContext: () => null, style: {} }),
      readyState: 'loading'
    },
    requestAnimationFrame: () => 0,
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    __listeners: listeners,
    __fakeCanvas: fakeCanvas,
    __store: store
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const mod of ENGINE_MODULES) {
    vm.runInContext(fs.readFileSync(path.join(WEB, mod), 'utf8'), ctx, { filename: mod });
  }
  ctx.Render.measure = function () {};
  ctx.Render.buildStatic = function () {};
  ctx.Save.d = ctx.Save.def();
  return ctx;
}

/* ===================================================================
   1. JS 语法检查与构建产物完整性
   =================================================================== */
section('JS 语法检查');
const webJsFiles = fs.readdirSync(WEB).filter((f) => f.endsWith('.js')).sort();
check('web/ 存在模块化 JS 源码', webJsFiles.length >= ENGINE_MODULES.length);
check('已移除旧 engine1.js / engine2.js',
  !fs.existsSync(path.join(WEB, 'engine1.js')) && !fs.existsSync(path.join(WEB, 'engine2.js')));

for (const asset of ASSEMBLE_ASSETS) {
  const p = path.join(WEB, asset);
  check('构建资源存在且非空 web/' + asset, fs.existsSync(p) && fs.statSync(p).size > 0);
}
const expectedJsSet = new Set(ASSEMBLE_ASSETS.filter((f) => f.endsWith('.js')));
const unbundledJs = webJsFiles.filter((f) => !expectedJsSet.has(f));
check('所有 web/*.js 均已纳入打包清单', unbundledJs.length === 0, unbundledJs.join(', '));

for (const f of webJsFiles) {
  const filePath = path.join(WEB, f);
  const src = fs.readFileSync(filePath, 'utf8');
  try {
    execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
    check('node --check web/' + f, true);
  } catch (e) {
    check('node --check web/' + f, false, (e.stderr ? e.stderr.toString('utf8') : e.message).trim());
  }
  try {
    new vm.Script(src, { filename: f });
    check('syntax web/' + f, true);
  } catch (e) {
    check('syntax web/' + f, false, e.message);
  }
}
const distHtml = path.join(ROOT, 'dist', 'index.html');
if (fs.existsSync(distHtml)) {
  const html = fs.readFileSync(distHtml, 'utf8');
  check('dist/index.html 非空', html.length > 0);
  check('dist/index.html 含内联样式', /<style>[\s\S]+<\/style>/.test(html));
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  check('dist/index.html 含内联脚本', scripts.length > 0);
  for (let i = 0; i < scripts.length; i++) {
    const tmpJs = path.join(os.tmpdir(), 'tiltmaze-inline-' + process.pid + '-' + i + '.js');
    try {
      fs.writeFileSync(tmpJs, scripts[i][1], 'utf8');
      execFileSync(process.execPath, ['--check', tmpJs], { stdio: 'pipe' });
      check('node --check dist inline script ' + i, true);
    } catch (e) {
      check('node --check dist inline script ' + i, false, (e.stderr ? e.stderr.toString('utf8') : e.message).trim());
    } finally {
      if (fs.existsSync(tmpJs)) fs.unlinkSync(tmpJs);
    }
    try {
      new vm.Script(scripts[i][1], { filename: 'dist-inline-' + i + '.js' });
      check('syntax dist inline script ' + i, true);
    } catch (e) {
      check('syntax dist inline script ' + i, false, e.message);
    }
  }
  for (const sym of ['TOTAL_LEVELS', 'GRAV_GAME', 'BG_DATA', 'generateLevel', 'var Save =', 'var Input =', 'var Game =', 'var Render =', 'var UI =']) {
    check('dist/index.html 包含核心模块符号 ' + sym, html.includes(sym));
  }
  const hasExternal = /<script[^>]+src=|<link[^>]+href=["']?https?:\/\/|@import|url\(["']?https?:\/\/|fetch\(|XMLHttpRequest|WebSocket/.test(html);
  check('dist/index.html 无外部资源引用', !hasExternal);
} else {
  console.log('  (dist/index.html 不存在，跳过产物语法检查；请先运行 python tools/assemble.py)');
}

/* ===================================================================
   2. Save.load 损坏存档归一化
   =================================================================== */
section('Save.load 存档归一化');
{
  const eng = createEngine();
  const { Save } = eng;
  function loadRaw(raw) {
    if (raw === null) eng.localStorage.removeItem('tiltmaze.save.v2');
    else eng.localStorage.setItem('tiltmaze.save.v2', raw);
    return Save.load();
  }
  let d = loadRaw('{"stars":{},"settings":"oops"}');
  check('settings 为字符串时不抛异常', d && d.settings && d.settings.sens === 1.8 && d.settings.ctrl === 'auto');
  check('best/gems 补齐为普通对象', d.best && typeof d.best === 'object' && !Array.isArray(d.best) &&
    d.gems && typeof d.gems === 'object' && !Array.isArray(d.gems));

  d = loadRaw('{"stars":{"1":"3","2":"abc","3":null,"4":2.7,"5":-1,"6":99},"skip":"abc",' +
    '"endless":"5","endlessBest":-3,"last":"x","skin":"2",' +
    '"settings":{"sens":"2.5","speed":"bad","ctrl":"weird","sound":"yes","haptic":0,"invertX":1,"invertY":true,"allowSkip":true}}');
  check('stars 字符串转数字并限制 0..3', d.stars[1] === 3 && d.stars[2] === undefined &&
    d.stars[3] === undefined && d.stars[4] === 2 && d.stars[5] === undefined && d.stars[6] === 3);
  check('Save.total 返回数字且不拼接字符串', typeof Save.total() === 'number' && Save.total() === 8);
  check('skip 字符串归一化为普通对象', d.skip && typeof d.skip === 'object' && !Array.isArray(d.skip));
  let skipOk = true;
  try { Save.markSkip(2); } catch (e) { skipOk = false; }
  check('markSkip 在损坏 skip 后可写', skipOk && d.skip[2] === 1);
  check('endless/endlessBest/last/skin 归一化为非负整数', d.endless === 5 && d.endlessBest === 0 && d.last === 1 && d.skin === 2);
  check('settings 逐项按类型校验', d.settings.sens === 2.5 && d.settings.speed === 1 &&
    d.settings.ctrl === 'auto' && d.settings.sound === true && d.settings.haptic === true &&
    d.settings.invertX === false && d.settings.invertY === true && d.settings.allowSkip === true);

  d = loadRaw('not json');
  check('非法 JSON 回退默认存档', d && d.stars && typeof d.stars === 'object' &&
    d.settings.sens === 1.8 && d.endless === 0 && d.last === 1);
  d = loadRaw('[]');
  check('数组存档回退默认', d && d.settings && d.settings.ctrl === 'auto');
  d = loadRaw('{"stars":{"__proto__":{"polluted":1},"1":2}}');
  check('危险键被过滤且原型未污染', d.stars[1] === 2 && ({}).polluted === undefined && d.stars.polluted === undefined);
  d = loadRaw('{"stars":{"1":1e999}}');
  check('Infinity 值被丢弃', d.stars[1] === undefined);
  d = loadRaw('{"stars":{"1":3},"settings":{"sens":999,"speed":0}}');
  check('sens/speed 被限制到安全范围', d.settings.sens === 3.2 && d.settings.speed === 0.65);
}

/* ===================================================================
   3. 弹跳板物理
   =================================================================== */
section('弹跳板物理');
{
  const eng = createEngine();
  const { Game, Render, Save, Input } = eng;
  Save.d = Save.def();
  const L8 = eng.generateLevel(8);
  Game.level = L8;
  Game.state = 'playing';
  Game.elapsed = 0;
  Game.deathT = 0;
  Game.particles = [];
  Game.gemsGot = 0;
  Game.checkpoint = { x: L8.spawn.x, y: L8.spawn.y };
  Game.ball = { x: 3.5, y: 8.5, vx: 0, vy: -5 };
  Input.ax = 0; Input.ay = 0;
  Render.shake = 0;
  const bp = L8.bumpers[0];
  check('教学关 8 含弹跳板', !!bp && bp.x === 3.5 && bp.y === 7.5);
  for (let i = 0; i < 40; i++) Game.step(1 / 120);
  check('球撞弹跳板后法向速度反向', Game.ball.vy > 0.5, 'vy=' + Game.ball.vy);
  const dist = Math.hypot(Game.ball.x - bp.x, Game.ball.y - bp.y);
  check('球被推出弹跳板半径外', dist >= 0.30 + bp.r - 1e-6, 'd=' + dist);
  check('弹跳板 hit 标记被置 1', bp.hit === 1);
  check('弹跳板触发震屏', Render.shake > 0);

  const savedLevel = Game.level;
  Game.level = null;
  let nullOk = true;
  try { Game.step(1 / 120); } catch (e) { nullOk = false; }
  check('Game.step 在 level 为空时安全返回', nullOk);
  Game.level = savedLevel;
}

/* ===================================================================
   4. 移动平台绘制与碰撞时间基准
   =================================================================== */
section('移动平台绘制与碰撞时间基准');
{
  const eng = createEngine();
  const { Game, Render, Save } = eng;
  Save.d = Save.def();
  const L221 = eng.generateLevel(221);
  check('第 221 关含移动平台', L221.movers.length > 0);
  const m = L221.movers[0];
  Game.level = L221;
  Game.state = 'playing';
  Game.ball = { x: L221.spawn.x, y: L221.spawn.y, vx: 0, vy: 0 };
  Game.elapsed = 1.234;
  Render.anim = 30;
  Render.cell = 30; Render.ox = 0; Render.oy = 0;
  let captured = null;
  Render.ctx = {
    save() {}, restore() {}, beginPath() {}, closePath() {}, fill() {}, stroke() {}, arc() {}, fillRect() {},
    createLinearGradient() { return { addColorStop() {} }; },
    moveTo(x, y) { if (!captured) captured = { x, y }; },
    arcTo() {}
  };
  Game.collideMovers(0);
  const px = m.px, py = m.py;
  captured = null;
  Render.drawMover(m, Render.anim);
  const drawnX = (captured.x - 4) / Render.cell + 0.5;
  const drawnY = (captured.y - 1) / Render.cell + 0.5;
  check('drawMover 与 collideMovers 位置一致',
    Math.abs(drawnX - px) < 1e-6 && Math.abs(drawnY - py) < 1e-6,
    'draw=(' + drawnX + ',' + drawnY + ') phys=(' + px + ',' + py + ')');
  Render.anim = 99;
  captured = null;
  Render.drawMover(m, Render.anim);
  const drawnX2 = (captured.x - 4) / Render.cell + 0.5;
  const drawnY2 = (captured.y - 1) / Render.cell + 0.5;
  check('drawMover 不受 Render.anim 影响',
    Math.abs(drawnX2 - px) < 1e-6 && Math.abs(drawnY2 - py) < 1e-6);
}

/* ===================================================================
   5. 风扇物理区域
   =================================================================== */
section('风扇物理区域');
{
  const eng = createEngine();
  const { Game, Save, Input } = eng;
  Save.d = Save.def();
  function makeFanLevel() {
    const cols = 9, rows = 9;
    const grid = new Uint8Array(cols * rows).fill(1);
    for (let y = 1; y < rows - 1; y++) for (let x = 1; x < cols - 1; x++) grid[y * cols + x] = 0;
    return {
      id: 0, ch: 1, k: 1, cols, rows,
      name: '', desc: '', dval: 1,
      grid, tiles: new Uint8Array(cols * rows),
      spawn: { x: 1.5, y: 7.5 }, hole: { x: 7.5, y: 1.5 },
      gems: [], checkpoints: [], magnets: [], bumpers: [], boosters: [],
      fans: [{ x: 2, y: 2, w: 3, h: 3, dx: 1, dy: 0 }],
      movers: [], shutters: {}, plates: [], doors: {}, portals: [],
      gravs: [], rub: {}, fog: false, par: 10, pathLen: 10
    };
  }
  function fanPushAt(cx, cy) {
    const L = makeFanLevel();
    Game.level = L;
    Game.state = 'playing';
    Game.elapsed = 0;
    Game.deathT = 0;
    Game.particles = [];
    Game.gemsGot = 0;
    Game.checkpoint = { x: L.spawn.x, y: L.spawn.y };
    Game.ball = { x: cx, y: cy, vx: 0, vy: 0 };
    Input.ax = 0; Input.ay = 0;
    Game.step(1 / 120);
    return Game.ball.vx;
  }
  let fanOk = true;
  for (let y = 2; y <= 4; y++) for (let x = 2; x <= 4; x++) {
    const vx = fanPushAt(x + 0.5, y + 0.5);
    if (!(vx > 0.01)) { fanOk = false; failures.push('fan inside miss @' + x + ',' + y + ' vx=' + vx); }
  }
  check('风扇 3×3 区域内每个格中心都受推力', fanOk);
  const vxLeft = fanPushAt(1.5, 2.5);
  const vxRight = fanPushAt(5.5, 2.5);
  const vxTop = fanPushAt(2.5, 1.5);
  const vxBottom = fanPushAt(2.5, 5.5);
  check('风扇区域外不受推力',
    Math.abs(vxLeft) < 1e-6 && Math.abs(vxRight) < 1e-6 &&
    Math.abs(vxTop) < 1e-6 && Math.abs(vxBottom) < 1e-6,
    'L=' + vxLeft + ' R=' + vxRight + ' T=' + vxTop + ' B=' + vxBottom);
}

/* ===================================================================
   6. 暂停与死亡动画
   =================================================================== */
section('暂停与死亡动画');
{
  const eng = createEngine();
  const { Game, Save } = eng;
  Save.d = Save.def();
  const L1 = eng.generateLevel(1);
  Game.level = L1;
  Game.state = 'playing';
  Game.elapsed = 0;
  Game.deathT = 0;
  Game.particles = [];
  Game.gemsGot = 0;
  Game.checkpoint = { x: L1.spawn.x, y: L1.spawn.y };
  Game.ball = { x: L1.spawn.x, y: L1.spawn.y, vx: 0, vy: 0 };
  Game.die('lava');
  check('die 后进入 dying', Game.state === 'dying');
  Game.pause();
  check('dying 期间 pause 进入 paused 并记录 _resumeState',
    Game.state === 'paused' && Game._resumeState === 'dying');
  const deathT0 = Game.deathT;
  const elapsed0 = Game.elapsed;
  for (let i = 0; i < 160; i++) Game.step(1 / 120);
  check('paused 期间 deathT/elapsed 冻结',
    Game.state === 'paused' && Game.deathT === deathT0 && Game.elapsed === elapsed0);
  Game.resume();
  check('resume 恢复 dying', Game.state === 'dying');
  for (let i = 0; i < 160; i++) Game.step(1 / 120);
  check('dying 计时结束后复活为 playing', Game.state === 'playing');
  Game.state = 'ready';
  Game.pause();
  check('ready 期间 pause 进入 paused', Game.state === 'paused' && Game._resumeState === 'ready');
  Game.resume();
  check('resume 恢复 ready', Game.state === 'ready');
}

/* ===================================================================
   7. 章节解锁规则
   =================================================================== */
section('章节解锁规则');
{
  const eng = createEngine();
  const { Save } = eng;
  Save.d = Save.def();
  for (let i = 1; i <= 10; i++) Save.d.stars[i] = 3;
  for (let i = 11; i <= 27; i++) Save.d.stars[i] = 3;
  check('第一章全清 + 第二章 17/30 不解锁第三章', Save.unlockedChap(3) === false);
  check('第一章 10 关解锁第二章', Save.unlockedChap(2) === true);
  Save.d.stars[28] = 3; Save.d.stars[29] = 3; Save.d.stars[30] = 3;
  check('第二章达到 20/30 解锁第三章', Save.unlockedChap(3) === true);
  Save.d = Save.def();
  for (let i = 1; i <= 7; i++) Save.d.stars[i] = 3;
  check('第一章 7 关解锁第二章', Save.unlockedChap(2) === true);
  check('第二章第 1 关只检查章节解锁', Save.levelUnlocked(11) === true);
  check('第二章第 2 关仍需第 11 关通过', Save.levelUnlocked(12) === false);
  Save.d.stars[11] = 1;
  check('通过第 11 关后解锁第 12 关', Save.levelUnlocked(12) === true);
  Save.d = Save.def();
  for (let i = 1; i <= 6; i++) Save.d.stars[i] = 3;
  check('第一章 6 关不解锁第二章', Save.unlockedChap(2) === false && Save.levelUnlocked(11) === false);
  check('chapRemaining 按章计算', Save.chapRemaining(2) === 1);
}

/* ===================================================================
   8. 滚动噪声停止
   =================================================================== */
section('滚动噪声停止');
{
  const eng = createEngine();
  const { Snd, Save, Game } = eng;
  Save.d = Save.def();
  let target = -1;
  Snd.ready = true;
  Snd.ctx = { currentTime: 1 };
  Snd.rollG = { gain: { value: 0, setTargetAtTime: (v) => { target = v; } } };
  Snd.rollF = { frequency: { setTargetAtTime: () => {} } };
  Snd.roll(5, false);
  check('Snd.roll 设置正增益目标', target > 0);
  target = -1;
  Snd.stopRoll();
  check('Snd.stopRoll 将增益目标归零', target === 0);
  Save.d.settings.sound = false;
  let stops = 0;
  const origStop = Snd.stopRoll;
  Snd.stopRoll = function () { stops++; return origStop.apply(this, arguments); };
  const L1 = eng.generateLevel(1);
  Game.level = L1; Game.state = 'playing'; Game.elapsed = 0; Game.deathT = 0;
  Game.particles = []; Game.gemsGot = 0;
  Game.checkpoint = { x: L1.spawn.x, y: L1.spawn.y };
  Game.ball = { x: L1.spawn.x, y: L1.spawn.y, vx: 0, vy: 0 };
  Game.pause();
  check('Game.pause 调用 stopRoll', stops >= 1);
  stops = 0; Game.resume(); Game.state = 'playing'; Game.die('lava');
  check('Game.die 调用 stopRoll', stops >= 1);
  stops = 0; Game.state = 'playing'; Game.win();
  check('Game.win 调用 stopRoll', stops >= 1);
}

/* ===================================================================
   9. 零值 deviceorientation 降级
   =================================================================== */
section('零值 deviceorientation 降级');
{
  const eng = createEngine();
  const { Input, Save } = eng;
  Save.d = Save.def();
  Save.d.settings.ctrl = 'auto';
  Input.init();
  const fire = (type, ev) => { for (const fn of (eng.__listeners[type] || [])) fn(ev); };
  for (let i = 0; i < 5; i++) fire('deviceorientation', { beta: 0, gamma: 0 });
  check('零值事件不设置 hasGyro', Input.hasGyro === false);
  Input.applyMode(Input.hasGyro);
  check('零值事件后模式降级为 drag', Input.mode === 'drag');
  Input.update(1 / 60);
  check('零值事件后输出为零', Input.ax === 0 && Input.ay === 0);

  const down = (eng.__listeners.pointerdown || [])[0];
  const move = (eng.__listeners.pointermove || [])[0];
  const up = (eng.__listeners.pointerup || [])[0];
  down({ clientX: 200, clientY: 300, pointerId: 1, isPrimary: true, button: 0 });
  move({ clientX: 260, clientY: 300 });
  Input.update(1 / 60);
  check('drag 模式下拖拽仍可控制', Input.drag.on === true && Input.ax > 0);
  up({});
  Input.keys['arrowright'] = true;
  Input.update(1 / 60);
  check('键盘方向键仍可控制', Input.ax > 0);
  Input.keys['arrowright'] = false;

  fire('deviceorientation', { beta: 12, gamma: 6 });
  check('非零事件激活 hasGyro 并切到 gyro', Input.hasGyro === true && Input.mode === 'gyro');
  Input.update(1 / 60);
  check('体感模式输出非零加速度', Math.hypot(Input.ax, Input.ay) > 0);
  for (let i = 0; i < 120; i++) {
    fire('deviceorientation', { beta: 0, gamma: 0 });
    Input.update(1 / 60);
  }
  check('持续零值 2 秒后自动降级为 drag', Input.mode === 'drag' && Input.hasGyro === false);

  Input.permAsked = false;
  Input.hasGyro = false;
  Input.mode = 'drag';
  const perm = await Input.requestPermission();
  check('requestPermission 零值事件返回 false 并降级', perm === false && Input.mode === 'drag');
}

/* ===================================================================
   10. 安卓桥返回键与后台暂停
   =================================================================== */
section('安卓桥返回键与后台暂停');
{
  const elements = {};
  function makeEl(id, hidden) {
    const classes = new Set(hidden ? ['hide'] : []);
    return {
      id,
      classList: {
        contains: (c) => classes.has(c),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); }
      },
      remove() { this.removed = true; }
    };
  }
  elements['screen-settings'] = makeEl('screen-settings', true);
  elements['panel-pause'] = makeEl('panel-pause', true);
  elements['panel-result'] = makeEl('panel-result', true);
  elements['screen-title'] = makeEl('screen-title', false);
  const ctx = {
    console, Math, Date, JSON, Object, Array, Number, String, Boolean, Error, isFinite, isNaN, parseInt, parseFloat,
    setTimeout, clearTimeout,
    document: {
      readyState: 'complete',
      getElementById: (id) => elements[id] || null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    UI: {
      _fromPause: false,
      pauseCalls: 0, resumeCalls: 0, showCalls: [], hideAllCalls: 0,
      pause() { this.pauseCalls++; },
      resume() { this.resumeCalls++; },
      show(n) { this.showCalls.push(n); },
      hideAll() { this.hideAllCalls++; elements['screen-settings'].classList.add('hide'); },
      reallyStart() {}
    },
    Game: { state: 'paused' },
    Snd: {
      ctx: {
        state: 'running',
        suspend() { this.state = 'suspended'; },
        resume() { this.state = 'running'; }
      },
      stopCalls: 0,
      stopRoll() { this.stopCalls++; }
    }
  };
  ctx.window = ctx;
  ctx.NativeTilt = { hasSensor: () => false };
  vm.createContext(ctx);
  vm.runInContext('window = globalThis;', ctx);
  vm.runInContext(fs.readFileSync(path.join(WEB, 'android-bridge.js'), 'utf8'), ctx, { filename: 'android-bridge.js' });

  ctx.UI._fromPause = true;
  ctx.Game.state = 'paused';
  elements['screen-settings'].classList.remove('hide');
  elements['panel-pause'].classList.remove('hide');
  const backRet = ctx.onAndroidBack();
  check('暂停中设置页按返回键不恢复游戏',
    backRet === true && ctx.UI.resumeCalls === 0 && ctx.UI._fromPause === false);
  check('设置页关闭并恢复暂停面板',
    elements['screen-settings'].classList.contains('hide') &&
    !elements['panel-pause'].classList.contains('hide'));

  ctx.Game.state = 'ready';
  ctx.UI.pauseCalls = 0;
  ctx.Snd.stopCalls = 0;
  ctx.Snd.ctx.state = 'running';
  ctx.__nativePause();
  check('__nativePause 在 ready 状态调用 UI.pause', ctx.UI.pauseCalls === 1);
  check('__nativePause 停止滚动噪声并挂起音频',
    ctx.Snd.stopCalls === 1 && ctx.Snd.ctx.state === 'suspended');
  ctx.Game.state = 'dying';
  ctx.UI.pauseCalls = 0;
  ctx.__nativePause();
  check('__nativePause 在 dying 状态调用 UI.pause', ctx.UI.pauseCalls === 1);
  ctx.Game.state = 'playing';
  ctx.UI.pauseCalls = 0;
  ctx.__nativePause();
  check('__nativePause 在 playing 状态调用 UI.pause', ctx.UI.pauseCalls === 1);
  ctx.Snd.ctx.state = 'suspended';
  ctx.__nativeResume();
  check('__nativeResume 恢复音频上下文', ctx.Snd.ctx.state === 'running');
}

/* ===================================================================
   11. 重力区边界语义 / 压力板门 / 移动平台挤压 / 弹出避熔岩
   =================================================================== */
section('物理边界回归');
{
  const eng = createEngine();
  const { Game, Save } = eng;
  Save.d = Save.def();

  const Lg = {
    cols: 25, rows: 25,
    gravs: [
      { x: 11, y: 15, w: 1, h: 5, dx: 0, dy: -1, a: 3.5 },
      { x: 7, y: 21, w: 5, h: 1, dx: 1, dy: 0, a: 3.5 }
    ]
  };
  Game.level = Lg;
  let gOk = true;
  for (let y = 15; y <= 19; y++) if (!Game.gravityAt(11.5, y + 0.5)) gOk = false;
  if (Game.gravityAt(11.5, 14.5) || Game.gravityAt(11.5, 20.5)) gOk = false;
  for (let x = 7; x <= 11; x++) if (!Game.gravityAt(x + 0.5, 21.5)) gOk = false;
  if (Game.gravityAt(6.5, 21.5) || Game.gravityAt(12.5, 21.5)) gOk = false;
  check('重力区覆盖 run 首尾格且不越界', gOk);

  const LD = {
    cols: 7, rows: 7,
    grid: new Uint8Array(49).fill(0),
    tiles: new Uint8Array(49),
    doors: { [3 * 7 + 3]: { opened: false, x: 3, y: 3, t: 0 } },
    shutters: {}, broken: {}, rub: {},
    ball: { x: 1.5, y: 1.5, vx: 0, vy: 0 }
  };
  for (let i = 0; i < 7; i++) {
    LD.grid[i] = 1; LD.grid[6 * 7 + i] = 1; LD.grid[i * 7] = 1; LD.grid[i * 7 + 6] = 1;
  }
  LD.grid[3 * 7 + 3] = 1;
  Game.level = LD;
  check('关闭的门阻挡', Game.solidFull(3, 3) === true);
  LD.doors[3 * 7 + 3].opened = true;
  check('打开的门可通行', Game.solidFull(3, 3) === false);

  const LM = {
    cols: 9, rows: 9,
    grid: new Uint8Array(81).fill(0),
    tiles: new Uint8Array(81),
    movers: [{ x: 4.5, y: 4.5, dx: 0, dy: 0, period: 2, phase: 0 }],
    bumpers: [], magnets: [], fans: [], boosters: [], gravs: [], gems: [],
    checkpoints: [], plates: [], doors: {}, portals: [], shutters: {}, rub: {}, broken: {},
    spawn: { x: 1.5, y: 1.5 }, hole: { x: 7.5, y: 7.5 }, par: 10, pathLen: 10
  };
  Game.level = LM; Game.state = 'playing'; Game.elapsed = 0; Game.deathT = 0;
  Game.particles = []; Game.gemsGot = 0;
  Game.ball = { x: 4.5, y: 4.5, vx: 0, vy: 0 };
  Game.collideMovers(1 / 120);
  check('球心落入平台内部时挤压计时累加', Game.ball._crush > 0);

  const LE = {
    cols: 9, rows: 9,
    grid: new Uint8Array(81).fill(0),
    tiles: new Uint8Array(81),
    gravs: [], movers: [], bumpers: [], magnets: [], fans: [], boosters: [], gems: [],
    checkpoints: [], plates: [], doors: {}, portals: [], shutters: {}, rub: {}, broken: {},
    spawn: { x: 1.5, y: 1.5 }, hole: { x: 7.5, y: 7.5 }, par: 10, pathLen: 10
  };
  for (let i = 0; i < 9; i++) {
    LE.grid[i] = 1; LE.grid[8 * 9 + i] = 1; LE.grid[i * 9] = 1; LE.grid[i * 9 + 8] = 1;
  }
  LE.tiles[4 * 9 + 5] = eng.T_LAVA;
  Game.level = LE; Game.state = 'playing';
  Game.ball = { x: 4.5, y: 4.5, vx: 0, vy: 0 };
  Game.ejectZone({ dx: 1, dy: 0 });
  check('ejectZone 不把球送入熔岩',
    LE.tiles[Math.floor(Game.ball.y) * 9 + Math.floor(Game.ball.x)] !== eng.T_LAVA);
}

/* ===================================================================
   12. 310 固定关 + 无限模式 1..100 校验
   =================================================================== */
function analyzeLevel(L, T_LAVA) {
  const cols = L.cols, rows = L.rows;
  const sx = Math.floor(L.spawn.x), sy = Math.floor(L.spawn.y);
  const hx = Math.floor(L.hole.x), hy = Math.floor(L.hole.y);
  const start = sy * cols + sx, goal = hy * cols + hx;
  const openDoors = {};
  let seen = new Uint8Array(cols * rows);
  for (let iter = 0; iter < 16; iter++) {
    seen = new Uint8Array(cols * rows);
    if (L.tiles[start] === T_LAVA) break;
    if (L.grid[start] === 1 && !L.doors[start]) break;
    const q = [start]; seen[start] = 1;
    for (let head = 0; head < q.length; head++) {
      const i = q[head], x = i % cols, y = (i - x) / cols;
      const nb = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
      for (const [nx, ny] of nb) {
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const k = ny * cols + nx;
        if (seen[k] || L.tiles[k] === T_LAVA) continue;
        if (L.doors[k]) { if (!openDoors[k]) continue; }
        else if (L.grid[k] === 1) continue;
        seen[k] = 1; q.push(k);
      }
    }
    let changed = false;
    for (const pl of L.plates) {
      const pi = Math.floor(pl.y) * cols + Math.floor(pl.x);
      if (seen[pi] && !openDoors[pl.door]) { openDoors[pl.door] = 1; changed = true; }
    }
    if (!changed) break;
  }
  let path = null;
  if (seen[start] && seen[goal]) {
    const prev = new Int32Array(cols * rows).fill(-2);
    prev[start] = -1;
    const q = [start];
    for (let head = 0; head < q.length; head++) {
      const i = q[head];
      if (i === goal) break;
      const x = i % cols, y = (i - x) / cols;
      const nb = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
      for (const [nx, ny] of nb) {
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const k = ny * cols + nx;
        if (prev[k] !== -2 || !seen[k]) continue;
        prev[k] = i; q.push(k);
      }
    }
    if (prev[goal] !== -2) {
      path = [];
      let cur = goal;
      while (cur !== -1) { path.push([cur % cols, Math.floor(cur / cols)]); cur = prev[cur]; }
      path.reverse();
    }
  }
  return { seen, openDoors, path };
}

function checkLevel(eng, L, label, isEndless) {
  const T_LAVA = eng.T_LAVA;
  const cols = L.cols, rows = L.rows;
  const a = analyzeLevel(L, T_LAVA);
  if (!check(label + ' 可解', !!a.path, 'no path')) return;
  check(label + ' validateLevel 通过', eng.validateLevel(L, a.path) === true);

  const randomLike = isEndless || L.id > eng.TUT_N;
  const expectedPathLen = randomLike ? Math.max(4, a.path.length) : a.path.length;
  const expectedPar = Math.max(8, Math.ceil(Math.max(4, a.path.length) * 0.42) + (randomLike ? 2 : 3));
  check(label + ' pathLen/par 与最终路径一致',
    L.pathLen === expectedPathLen && L.par === expectedPar,
    'pathLen=' + L.pathLen + ' par=' + L.par + ' expected=' + expectedPar);

  let pathLava = false;
  for (const [x, y] of a.path) if (L.tiles[y * cols + x] === T_LAVA) pathLava = true;
  check(label + ' 最短路不经过熔岩', !pathLava);

  let doorsOk = true;
  for (const k in L.doors) if (!a.openDoors[k]) doorsOk = false;
  check(label + ' 所有门压力板可达', doorsOk);

  let gemsOk = true, gemDetail = '';
  const gemCells = new Set();
  for (const g of L.gems) {
    const gx = Math.floor(g.x), gy = Math.floor(g.y), idx = gy * cols + gx;
    if (gx < 0 || gy < 0 || gx >= cols || gy >= rows || L.grid[idx] === 1 ||
        L.tiles[idx] === T_LAVA || !a.seen[idx]) {
      gemsOk = false; gemDetail += ' bad(' + g.x + ',' + g.y + ')';
    }
    if (Math.abs(g.x - L.hole.x) < 0.7 && Math.abs(g.y - L.hole.y) < 0.7) {
      gemsOk = false; gemDetail += ' onHole';
    }
    if (gemCells.has(idx)) { gemsOk = false; gemDetail += ' dup'; }
    gemCells.add(idx);
  }
  check(label + ' 宝石全部可达且合法', gemsOk, gemDetail);

  let moversOk = true;
  for (const m of L.movers) {
    const bx = Math.floor(m.x), by = Math.floor(m.y);
    const cx = bx + m.dx, cy = by + m.dy;
    if (cx < 0 || cy < 0 || cx >= cols || cy >= rows || L.grid[cy * cols + cx] !== 0) {
      moversOk = false; break;
    }
    const nb = [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]];
    for (const [nx, ny] of nb) {
      if (nx === bx && ny === by) continue;
      if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && L.grid[ny * cols + nx] === 0) {
        moversOk = false; break;
      }
    }
    if (!moversOk) break;
  }
  check(label + ' 移动平台凿墙不形成捷径', moversOk);

  let gravOk = true, gravDetail = '';
  eng.Game.level = L;
  for (const g of L.gravs) {
    if (g.dy === 0) { if (!(g.w >= 4 && g.h === 1)) { gravOk = false; gravDetail += ' dimH'; } }
    else { if (!(g.h >= 4 && g.w === 1)) { gravOk = false; gravDetail += ' dimV'; } }
    for (let y = g.y; y < g.y + g.h; y++) for (let x = g.x; x < g.x + g.w; x++) {
      if (x < 0 || y < 0 || x >= cols || y >= rows || L.grid[y * cols + x] !== 0 ||
          L.tiles[y * cols + x] === T_LAVA) {
        gravOk = false; gravDetail += ' cell(' + x + ',' + y + ')';
      }
      if (!eng.Game.gravityAt(x + 0.5, y + 0.5)) {
        gravOk = false; gravDetail += ' at(' + x + ',' + y + ')';
      }
    }
  }
  check(label + ' 重力区覆盖完整', gravOk, gravDetail);

  let fansOk = true;
  for (const f of L.fans) if (!Number.isInteger(f.x) || !Number.isInteger(f.y)) fansOk = false;
  check(label + ' 风扇坐标对齐格子', fansOk);
}

section('固定关卡 1..310 校验');
{
  const eng = createEngine();
  for (let id = 1; id <= 310; id++) {
    let L;
    try { L = eng.generateLevel(id); } catch (e) { check('level ' + id + ' 生成', false, e.message); continue; }
    checkLevel(eng, L, 'L' + id, false);
  }
}

section('无限模式 1..100 校验');
{
  const eng = createEngine();
  for (let n = 1; n <= 100; n++) {
    let L;
    try { L = eng.generateEndless(n); } catch (e) { check('endless ' + n + ' 生成', false, e.message); continue; }
    checkLevel(eng, L, 'E' + n, true);
  }
}

section('无限模式缓存与去重');
{
  const eng = createEngine();
  const e1 = eng.generateEndless(1);
  const e1b = eng.generateEndless(1);
  check('同一层重玩返回同一关', e1 === e1b && e1.spawn.x === e1b.spawn.x && e1.spawn.y === e1b.spawn.y);
  check('ENDLESS_CACHE 按层缓存', eng.ENDLESS_CACHE[1] === e1);
  check('SIG_SEEN 有界', Object.keys(eng.SIG_SEEN).length <= eng.SIG_MAX);
  for (let n = 2; n <= 560; n++) eng.generateEndless(n);
  check('生成 560 层后 SIG_SEEN 仍不超过上限',
    Object.keys(eng.SIG_SEEN).length <= eng.SIG_MAX,
    'size=' + Object.keys(eng.SIG_SEEN).length);
  check('ENDLESS_CACHE 覆盖 560 层', Object.keys(eng.ENDLESS_CACHE).length === 560);
  eng.resetEndlessCache();
  check('resetEndlessCache 清空缓存与签名表',
    Object.keys(eng.ENDLESS_CACHE).length === 0 && Object.keys(eng.SIG_SEEN).length === 0);
  const e1c = eng.generateEndless(1);
  check('清空缓存后同层仍生成同一关',
    e1c.spawn.x === e1.spawn.x && e1c.spawn.y === e1.spawn.y &&
    e1c.hole.x === e1.hole.x && e1c.hole.y === e1.hole.y);
}

/* ===================================================================
   13. 静态检查
   =================================================================== */
section('静态检查');
{
  const eng = createEngine();
  check('Game.fixSolid 死代码已移除', typeof eng.Game.fixSolid === 'undefined');
  const uiSrc = fs.readFileSync(path.join(WEB, 'ui.js'), 'utf8');
  check('UI.onWin 不再写入内联 animation:none',
    !/style\.animation\s*=\s*['"]none['"]/.test(uiSrc) && /style\.animation\s*=\s*['"]['"]/.test(uiSrc));
  check('UI 在暂停/标题/退出/清空时调用 Snd.stopRoll',
    (uiSrc.match(/Snd\.stopRoll\(\)/g) || []).length >= 4);
  const renderSrc = fs.readFileSync(path.join(WEB, 'renderer.js'), 'utf8');
  check('drawMover 使用 Game.elapsed', /drawMover[\s\S]*?Game\.elapsed/.test(renderSrc));
  const javaSrc = fs.readFileSync(path.join(ROOT, 'android', 'src', 'com', 'tiltmaze', 'game', 'MainActivity.java'), 'utf8');
  check('MainActivity.loadGame 使用 try-with-resources',
    /try\s*\(\s*InputStream\s+is\s*=\s*getAssets\(\)\.open/.test(javaSrc));
  check('MainActivity.onResume 捕获 final WebView',
    /final\s+WebView\s+w\s*=\s*web\s*;/.test(javaSrc));
  check('MainActivity.onPause 在 JS 回调/延时后再 onPause',
    /evaluateJavascript\("window\.__nativePause[\s\S]*?onReceiveValue[\s\S]*?pauseWebView\.run\(\)[\s\S]*?postDelayed\(pauseWebView/.test(javaSrc) &&
    /pauseWebView[\s\S]*?w\.onPause\(\)/.test(javaSrc));
}

/* ===================================================================
   汇总
   =================================================================== */
console.log('\n========================================');
console.log('通过: ' + passed + '，失败: ' + failures.length);
if (failures.length) {
  console.log('\n失败项:');
  for (const f of failures.slice(0, 80)) console.log(' - ' + f);
  if (failures.length > 80) console.log(' ... 其余 ' + (failures.length - 80) + ' 项省略');
  process.exit(1);
}
console.log('全部测试通过');
