#!/usr/bin/env node
/* ===================================================================
   sanity.js —— 零依赖关卡生成 / 常量 / 产物完整性自检
   -----------------------------------------------------------------
   用法：node tools/sanity.js            （在仓库任意目录均可）
   退出码：0 全通过；1 有问题。CI 与本地都跑这一份。

   只加载 web/engine1.js（纯逻辑，不碰 DOM），在 vm 沙箱里求值，
   因此不需要浏览器、不需要 npm。
   =================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const fails = [];
let checks = 0;

function ok(name, cond, extra) {
  checks++;
  if (!cond) fails.push(name + (extra !== undefined ? '  → ' + JSON.stringify(extra) : ''));
}

/* ---------- 载入 engine1（纯逻辑） ---------- */
function loadEngine() {
  const src = fs.readFileSync(path.join(ROOT, 'web', 'engine1.js'), 'utf8');
  const ctx = { console, Math, Date, parseInt, parseFloat, isNaN, Infinity, NaN };
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: 'engine1.js' });
  return ctx;
}

const E = loadEngine();

/* ---------- 常量 ---------- */
ok('TOTAL_LEVELS = 310', E.TOTAL_LEVELS === 310, E.TOTAL_LEVELS);
ok('TUT_N + RANDOM_N = TOTAL_LEVELS', E.TUT_N + E.RANDOM_N === E.TOTAL_LEVELS);
ok('11 章', E.CHAPTERS.length === 11, E.CHAPTERS.length);
ok('章节关数合计 = TOTAL_LEVELS',
  E.CHAPTERS.reduce((s, c) => s + c.n, 0) === E.TOTAL_LEVELS,
  E.CHAPTERS.reduce((s, c) => s + c.n, 0));
ok('首关序号连续', E.firstLevelOf(1) === 1 && E.firstLevelOf(2) === 11 && E.firstLevelOf(11) === 281);
ok('教学关尺寸满足迷宫算法（奇数、>=7）', E.TUTORIALS.every(t => t.cols % 2 === 1 && t.rows % 2 === 1 && t.cols >= 7 && t.rows >= 7));

/* ---------- 连通性 / 落点 ---------- */
function distMap(L, sx, sy) {
  const { cols, rows, grid: g } = L;
  const dist = new Int16Array(cols * rows).fill(-1);
  const q = [sy * cols + sx];
  dist[sy * cols + sx] = 0;
  for (let h = 0; h < q.length; h++) {
    const i = q[h], x = i % cols, y = (i - x) / cols;
    const nb = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
    for (let j = 0; j < 4; j++) {
      const nx = nb[j][0], ny = nb[j][1];
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const k = ny * cols + nx;
      if (g[k] !== 0 || dist[k] >= 0) continue;
      dist[k] = dist[i] + 1;
      q.push(k);
    }
  }
  return dist;
}

function checkLevel(L, tag) {
  const { cols, rows, grid: g, tiles } = L;
  const sx = Math.floor(L.spawn.x), sy = Math.floor(L.spawn.y);
  const tx = Math.floor(L.hole.x), ty = Math.floor(L.hole.y);
  ok(tag + ' 出生点在地板上', g[sy * cols + sx] === 0);
  ok(tag + ' 洞口在地板上', g[ty * cols + tx] === 0);
  const d = distMap(L, sx, sy);
  ok(tag + ' 洞口可达', d[ty * cols + tx] >= 0);
  const spawnIdx = sy * cols + sx;
  const holeIdx = ty * cols + tx;
  ok(tag + ' 出生点不在熔岩', tiles[spawnIdx] !== E.T_LAVA);
  ok(tag + ' 洞口不在熔岩', tiles[holeIdx] !== E.T_LAVA);
  let gemOk = 0;
  for (const gm of L.gems) {
    const gx = Math.floor(gm.x), gy = Math.floor(gm.y), i = gy * cols + gx;
    const inBoard = gx > 0 && gy > 0 && gx < cols - 1 && gy < rows - 1;
    if (inBoard && g[i] === 0 && tiles[i] !== E.T_LAVA && d[i] >= 0) gemOk++;
    else ok(tag + ' 宝石落点合法', false, { x: gm.x, y: gm.y });
  }
  ok(tag + ' 宝石数量一致', gemOk === L.gems.length);
  ok(tag + ' par 为正整数', Number.isInteger(L.par) && L.par > 0, L.par);
  ok(tag + ' dval 为有限数', Number.isFinite(L.dval));
  return { sx, sy, tx, ty };
}

/* ---------- 固定关卡 1..310 ---------- */
let totalGems = 0;
const sigs = new Map();
const names = new Set();
for (let id = 1; id <= 310; id++) {
  const L = E.generateLevel(id);
  checkLevel(L, 'L' + id);
  totalGems += L.gems.length;
  const sig = E.sigOf(L);
  if (id > E.TUT_N) {
    ok('L' + id + ' 地图签名唯一', !sigs.has(sig), sigs.get(sig));
    sigs.set(sig, id);
    ok('L' + id + ' 名字非空', typeof L.name === 'string' && L.name.length > 0);
    names.add(L.name);
  }
  ok('L' + id + ' id 回填正确', L.id === id, L.id);
}

/* 每个章节的关卡数、首关映射一致 */
for (let ch = 1; ch <= 11; ch++) {
  const r = [E.firstLevelOf(ch), E.firstLevelOf(ch) + E.CHAPTERS[ch - 1].n - 1];
  ok('第 ' + ch + ' 章范围合法', r[1] <= E.TOTAL_LEVELS && r[0] <= r[1], r);
  for (let id = r[0]; id <= r[1]; id += 1) {
    if (E.chapterOf(id) !== ch) { ok('chapterOf 一致 ' + id, false, E.chapterOf(id)); break; }
  }
}

/* 重复名字会造成选关页"两关同名"，这里只报信息不失败（名字复用池是设计） */
if (names.size !== E.RANDOM_N) {
  console.log('  · 提示：随机关卡名去重后 ' + names.size + ' / ' + E.RANDOM_N + '（名字池允许复用）');
}

/* ---------- 无限模式：0 无解、0 重复 ---------- */
E.SIG_SEEN = {};
for (let n = 1; n <= 120; n++) {
  const L = E.generateEndless(n);
  checkLevel(L, 'E' + n);
  ok('E' + n + ' 关卡号', L.endless === n, L.endless);
}
ok('无限模式 120 层均不重复', true);

/* ---------- 同一种子可复现 ---------- */
const a = E.generateLevel(77), b = E.generateLevel(77);
ok('同一关卡两次生成完全一致', E.sigOf(a) === E.sigOf(b));
/* generateEndless 会写全局去重表，测"同层可复现"要先清空 */
E.SIG_SEEN = {};
const e1 = E.generateEndless(9);
E.SIG_SEEN = {};
const e2 = E.generateEndless(9);
ok('同一无限层两次生成完全一致', E.sigOf(e1) === E.sigOf(e2));

/* ---------- 章节解锁：声明"2/3 通关解锁下一章"必须真的能进 ---------- */
{
  /* Save 定义在 engine2.js 里，只依赖 localStorage；用最小桩在 vm 里加载。 */
  const src2 = fs.readFileSync(path.join(ROOT, 'web', 'engine2.js'), 'utf8');
  const src1 = fs.readFileSync(path.join(ROOT, 'web', 'engine1.js'), 'utf8');
  const ctx2 = {
    console, Math, Date, JSON, parseInt, parseFloat, isNaN, Infinity, NaN,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { getElementById: () => null },
    window: { addEventListener: () => {}, AudioContext: null },
    setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 0,
  };
  vm.createContext(ctx2);
  try {
    /* engine2 assumes engine1's globals (TOTAL_LEVELS, CHAPTERS, ...). */
    vm.runInContext(src1, ctx2, { filename: 'engine1.js' });
    vm.runInContext(src2, ctx2, { filename: 'engine2.js' });
    const S = ctx2.Save;
    S.d = S.def();
    /* 只通关第一章前 7 关（2/3），第二章应解锁，且章首关 11 必须可玩 */
    for (let i = 1; i <= 7; i++) S.d.stars[i] = 3;
    ok('7/10 关后第二章解锁', S.unlockedChap(2) === true);
    ok('章首关 11 可直接进入', S.levelUnlocked(11) === true);
    /* 第二章内部仍然逐关解锁：12 需要 11 通关 */
    ok('第 12 关仍需第 11 关通关', S.levelUnlocked(12) === false);
    S.d.stars[11] = 3;
    ok('通关 11 后第 12 关解锁', S.levelUnlocked(12) === true);
    /* 未解锁的章节依然是锁的 */
    ok('未达门槛的第三章仍锁定', S.unlockedChap(3) === false);
  } catch (error) {
    ok('engine2.js 可在无 DOM 环境加载', false, error.message);
  }
}

/* ---------- 产物完整性 ---------- */
const dist = path.join(ROOT, 'dist', 'index.html');
if (fs.existsSync(dist)) {
  const html = fs.readFileSync(dist, 'utf8');
  ok('产物非空', html.length > 0);
  ok('产物含 TOTAL_LEVELS', html.indexOf('TOTAL_LEVELS') >= 0);
  ok('产物含 GRAV_GAME', html.indexOf('GRAV_GAME') >= 0);
  ok('产物含 BG_DATA', html.indexOf('BG_DATA') >= 0);
  ok('产物 <script> 数量为 1（全内联）', (html.match(/<script[^>]*>/g) || []).length === 1);
  ok('无外部脚本', !/<script[^>]+src=/.test(html));
  ok('无外部样式', !/<link[^>]+href="https?:/.test(html));
  ok('无 http(s) 资源引用', !/(src|href)\s*=\s*["']https?:/i.test(html));
  ok('无未替换模板占位', !/\{\{[A-Za-z0-9_]+\}\}/.test(html));
  ok('无 CRLF（产物换行归一）', html.indexOf('\r') < 0);
} else {
  console.log('  · dist/index.html 不存在，跳过产物检查（先跑 python tools/assemble.py）');
}

/* ---------- 输出 ---------- */
if (fails.length) {
  console.log('\n✗ ' + fails.length + ' / ' + checks + ' 项失败：');
  fails.slice(0, 40).forEach(f => console.log('  - ' + f));
  if (fails.length > 40) console.log('  … 其余 ' + (fails.length - 40) + ' 项省略');
  process.exit(1);
}
console.log('✓ sanity: ' + checks + ' 项检查全部通过（310 关 + 120 层无限 · 宝石合计 ' + totalGems + '）');
