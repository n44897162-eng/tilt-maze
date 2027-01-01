/* ===================================================================
   滚球迷宫 · Tilt Maze
   模块 1：物理与手感常量 / 章节配置 / 数学工具
   -----------------------------------------------------------------
   关卡结构：第 1 章 = 10 关教学；第 2-11 章 = 300 关随机，难度递增
   另有无限模式：按序号无限生成，签名去重，保证有解
   =================================================================== */
'use strict';

/* ---------- 物理与手感常量 ---------- */
var R = 0.30;          // 球半径（格）
var GEM_R = 0.42;      // 宝石判定
var HOLE_R = 0.45;     // 洞口判定
var VMAX_BASE = 9;     // 基础最大速度 格/s（可被"球速"设置缩放）
var ACC_BASE = 11;     // 基础最大加速度 格/s²
var VMAX = VMAX_BASE, ACC_MAX = ACC_BASE;
var REST = 0.20;       // 墙面弹性
var WFRIC = 0.05;      // 墙面摩擦（只在真正撞击时扣一次）
var GRAV = 9.8;
/* 倾斜输入：单位是"重力在屏幕平面的分量"（1.0 = 1g，约等于 90° 竖直）
   物理模型：球的加速度 = g × 倾斜分量，像把真实的迷宫盘端在手里。
   倾斜多少度就受多少力，不做饱和压缩，也不再放大死区后的补偿。 */
var TILT_DZ = 0.004;   // 死区 ≈ 0.23°，几乎等于没有，轻微倾斜就能推动球
var TILT_SAT = 0.50;   // 仅用于界面气泡的显示比例
var TILT_CURVE = 1.0;  // 线性（保留字段以便调参）
var GRAV_GAME = 26;    // 1g 对应的游戏加速度，单位 格/s²

var DAMP = { floor: 0.28, ice: 0.07, sand: 2.6, quick: 0.62 };
var ROLL = { floor: 0.06, ice: 0.015, sand: 0.80, quick: 0.22 };

var T_FLOOR = 0, T_ICE = 1, T_SAND = 2, T_QUICK = 3, T_LAVA = 4;

/* 球速设置（0.65 ~ 1.45）同时缩放速度上限与加速度，
   让"慢速"不只是限制上限，而是整体变柔和；"快速"则更灵敏更冲。 */
function applyTuning() {
  var s = (typeof Save !== 'undefined' && Save.d) ? Save.d.settings : { speed: 1 };
  var sp = s.speed || 1;
  VMAX = VMAX_BASE * sp;
  ACC_MAX = ACC_BASE * (0.55 + 0.45 * sp);
}

/* ---------- 章节：11 章 310 关 ---------- */
var TUT_N = 10;          // 教学关数
var RANDOM_N = 300;      // 随机关数
var TOTAL_LEVELS = TUT_N + RANDOM_N;

var CHAPTERS = [
  { i: 1,  name: '玻璃庭院', plate: '#2C3134', mech: '入门 · 每关只教一件事', n: 10 },
  { i: 2,  name: '石壁回廊', plate: '#2E3330', mech: '基础移动 · 宝石 · 检查点', n: 30 },
  { i: 3,  name: '寒霜长廊', plate: '#2A3238', mech: '冰面 · 预判惯性', n: 30 },
  { i: 4,  name: '流沙遗迹', plate: '#332E28', mech: '沙地 · 流沙 · 碎石', n: 30 },
  { i: 5,  name: '磁极工坊', plate: '#3A3327', mech: '磁铁 · 画弧线', n: 30 },
  { i: 6,  name: '弹跳林',   plate: '#2B3532', mech: '弹跳板 · 加速带', n: 30 },
  { i: 7,  name: '风蚀断层', plate: '#2F3330', mech: '风扇 · 移动平台', n: 30 },
  { i: 8,  name: '熔火地宫', plate: '#322A28', mech: '伸缩墙 · 熔岩 · 压力板', n: 30 },
  { i: 9,  name: '倒悬高塔', plate: '#2C2B33', mech: '重力区 · 重新理解「下」', n: 30 },
  { i: 10, name: '镜影回廊', plate: '#2E3438', mech: '传送门 · 迷雾', n: 30 },
  { i: 11, name: '核心熔炉', plate: '#2B2622', mech: '全机制组合 · 终局', n: 30 }
];

function chapterOf(id) {
  if (id <= TUT_N) return 1;
  return 2 + Math.floor((id - TUT_N - 1) / 30);
}
function levelsInChapter(ch) { return CHAPTERS[ch - 1].n; }
function firstLevelOf(ch) {
  if (ch <= 1) return 1;
  return TUT_N + (ch - 2) * 30 + 1;
}

/* ---------- 工具 ---------- */
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    var t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function fmtTime(s) {
  s = Math.max(0, Math.floor(s));
  var m = Math.floor(s / 60), r = s % 60;
  return m + ':' + (r < 10 ? '0' : '') + r;
}
function pick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }
