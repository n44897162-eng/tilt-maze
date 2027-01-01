/* ===================================================================
   模块 3：存档归一化 / 球皮肤 / WebAudio 音效 / 输入与传感器校准
   =================================================================== */
/* ---------- 存档 ---------- */
var SAVE_KEY = 'tiltmaze.save.v2';
function isPlainObj(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function normFinite(v, def) {
  var n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  return isFinite(n) ? n : def;
}
function normNonNegInt(v, def) {
  var n = normFinite(v, NaN);
  if (!isFinite(n)) return def;
  n = Math.floor(n);
  return n >= 0 ? n : def;
}
function normNumMap(obj, conv) {
  var out = {};
  if (!isPlainObj(obj)) return out;
  for (var k in obj) {
    if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    var n = normFinite(obj[k], NaN);
    if (!isFinite(n)) continue;
    var v = conv(n);
    if (v === null || v === undefined) continue;
    out[k] = v;
  }
  return out;
}
var Save = {
  d: null,
  def: function () {
    return {
      stars: {}, best: {}, gems: {}, skip: {}, skin: 0,
      settings: {
        sens: 1.8, speed: 1, ctrl: 'auto', invertX: false, invertY: false,
        sound: true, haptic: true, reduce: false, allowSkip: false
      },
      endless: 0,          /* 无限模式已达最高关 */
      endlessBest: 0,      /* 无限模式最远记录 */
      last: 1
    };
  },
  load: function () {
    var base = this.def();
    var raw = null;
    try { raw = localStorage.getItem(SAVE_KEY); } catch (e) { raw = null; }
    var parsed = null;
    if (raw) { try { parsed = JSON.parse(raw); } catch (e) { parsed = null; } }
    if (!isPlainObj(parsed)) parsed = {};
    var d = base;
    d.stars = normNumMap(parsed.stars, function (n) {
      return n >= 0 ? Math.min(3, Math.floor(n)) : null;
    });
    d.best = normNumMap(parsed.best, function (n) { return n >= 0 ? n : null; });
    d.gems = normNumMap(parsed.gems, function (n) { return n >= 0 ? n : null; });
    d.skip = normNumMap(parsed.skip, function (n) { return n >= 0 ? n : null; });
    var s = isPlainObj(parsed.settings) ? parsed.settings : {};
    d.settings = {
      sens: clamp(normFinite(s.sens, base.settings.sens), 0.6, 3.2),
      speed: clamp(normFinite(s.speed, base.settings.speed), 0.65, 1.45),
      ctrl: (s.ctrl === 'auto' || s.ctrl === 'gyro' || s.ctrl === 'drag') ? s.ctrl : base.settings.ctrl,
      invertX: typeof s.invertX === 'boolean' ? s.invertX : base.settings.invertX,
      invertY: typeof s.invertY === 'boolean' ? s.invertY : base.settings.invertY,
      sound: typeof s.sound === 'boolean' ? s.sound : base.settings.sound,
      haptic: typeof s.haptic === 'boolean' ? s.haptic : base.settings.haptic,
      reduce: typeof s.reduce === 'boolean' ? s.reduce : base.settings.reduce,
      allowSkip: typeof s.allowSkip === 'boolean' ? s.allowSkip : base.settings.allowSkip
    };
    d.endless = normNonNegInt(parsed.endless, base.endless);
    d.endlessBest = normNonNegInt(parsed.endlessBest, base.endlessBest);
    d.last = normNonNegInt(parsed.last, base.last);
    d.skin = normNonNegInt(parsed.skin, base.skin);
    this.d = d;
    return this.d;
  },
  flush: function () {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(this.d)); } catch (e) { }
  },
  starsOf: function (id) { return Number(this.d.stars[id]) || 0; },
  cleared: function (id) { return !!(Number(this.d.stars[id]) || Number(this.d.skip[id])); },
  total: function () {
    var s = 0;
    for (var k in this.d.stars) {
      if (!Object.prototype.hasOwnProperty.call(this.d.stars, k)) continue;
      s += Number(this.d.stars[k]) || 0;
    }
    return s;
  },
  clearedTotal: function () {
    var n = 0;
    for (var i = 1; i <= TOTAL_LEVELS; i++) if (this.cleared(i)) n++;
    return n;
  },
  chapRange: function (ch) {
    if (ch <= 1) return [1, TUT_N];
    var a = firstLevelOf(ch);
    return [a, a + CHAPTERS[ch - 1].n - 1];
  },
  chapStars: function (ch) {
    var r = this.chapRange(ch), s = 0;
    for (var i = r[0]; i <= r[1]; i++) s += Number(this.d.stars[i]) || 0;
    return s;
  },
  chapCleared: function (ch) {
    var r = this.chapRange(ch), n = 0;
    for (var i = r[0]; i <= r[1]; i++) if (this.cleared(i)) n++;
    return n;
  },
  chapMaxStars: function (ch) { return CHAPTERS[ch - 1].n * 3; },
  /* 解锁下一章：前面每章各通关 2/3 即可。按各章真实关数算，
     第一章只有 10 关，所以第二章只需 7 关而不是老的 15 关。 */
  chapNeedOne: function (ch) {
    var c = CHAPTERS[ch - 1];
    return Math.ceil((c ? c.n : 30) * 2 / 3);
  },
  chapNeed: function (ch) {
    var need = 0;
    for (var i = 1; i < ch; i++) need += this.chapNeedOne(i);
    return need;
  },
  chapRemaining: function (ch) {
    var rem = 0;
    for (var i = 1; i < ch; i++) {
      var need = this.chapNeedOne(i);
      var have = this.chapCleared(i);
      if (have < need) rem += need - have;
    }
    return rem;
  },
  unlockedChap: function (ch) {
    if (ch <= 1) return true;
    for (var i = 1; i < ch; i++) {
      if (this.chapCleared(i) < this.chapNeedOne(i)) return false;
    }
    return true;
  },
  nextPlayable: function () {
    for (var i = 1; i <= TOTAL_LEVELS; i++) if (!this.cleared(i)) return i;
    return TOTAL_LEVELS;
  },
  levelUnlocked: function (id) {
    if (id === 1) return true;
    var ch = chapterOf(id);
    if (!this.unlockedChap(ch)) return false;
    if (id === firstLevelOf(ch)) return true;
    return this.cleared(id - 1) || this.cleared(id);
  },
  /* 跳过本关：记为已通过但不给星 */
  markSkip: function (id) {
    this.d.skip[id] = 1;
    this.flush();
  }
};

/* ---------- 球皮肤（每 30 ★ 解锁一套，10 套基底 + 2 套） ---------- */
var SKINS = [
  { n: '铬钢', hi: '#FFFFFF', mid: '#D3DAE0', dark: '#4D565C' },
  { n: '玻璃', hi: '#FFFFFF', mid: '#BFD8E4', dark: '#3E5560' },
  { n: '木球', hi: '#F7E3C0', mid: '#C08B4E', dark: '#5C3A18' },
  { n: '星空', hi: '#EAF1FF', mid: '#6C7FA8', dark: '#161B2E' },
  { n: '熔岩', hi: '#FFD9A0', mid: '#E2603A', dark: '#3A1208' },
  { n: '青铜', hi: '#FFE9B8', mid: '#B98B4A', dark: '#43301A' },
  { n: '陶瓷', hi: '#FFFFFF', mid: '#EDE6DC', dark: '#6B6257' },
  { n: '翡翠', hi: '#DCFFE8', mid: '#4FBF87', dark: '#123B2A' },
  { n: '紫晶', hi: '#F2E8FF', mid: '#9B7BD4', dark: '#2A1B44' },
  { n: '赤铜', hi: '#FFDCC8', mid: '#C97A5A', dark: '#3B1A10' },
  { n: '霜银', hi: '#FFFFFF', mid: '#DDE9EF', dark: '#54646C' },
  { n: '熔金', hi: '#FFF6D0', mid: '#E8B44A', dark: '#4A3210' }
];
function skinUnlocked(i) { return Save.total() >= i * 30; }

/* ---------- 音效（WebAudio 合成，无外部资源） ---------- */
var Snd = {
  ctx: null, master: null, rollG: null, rollF: null, rollOn: false, ready: false,
  init: function () {
    if (this.ready) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(this.ctx.destination);
      /* 滚动噪声 */
      var len = this.ctx.sampleRate * 1.2;
      var buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      var dat = buf.getChannelData(0);
      for (var i = 0; i < len; i++) dat[i] = (Math.random() * 2 - 1) * 0.55;
      var src = this.ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      var flt = this.ctx.createBiquadFilter();
      flt.type = 'lowpass'; flt.frequency.value = 420; flt.Q.value = 0.9;
      var g = this.ctx.createGain(); g.gain.value = 0;
      src.connect(flt); flt.connect(g); g.connect(this.master);
      src.start();
      this.rollG = g; this.rollF = flt;
      this.ready = true;
    } catch (e) { }
  },
  resume: function () { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); },
  on: function () { return Save.d && Save.d.settings.sound; },
  roll: function (speed, ice) {
    if (!this.ready || !this.on()) { if (this.rollG) this.rollG.gain.value = 0; return; }
    var v = clamp(speed / VMAX, 0, 1);
    var target = ice ? 0 : (0.006 + v * 0.085);
    this.rollG.gain.setTargetAtTime(target, this.ctx.currentTime, 0.06);
    this.rollF.frequency.setTargetAtTime(300 + v * 900, this.ctx.currentTime, 0.08);
  },
  stopRoll: function () {
    if (!this.rollG) return;
    var g = this.rollG.gain;
    try {
      if (this.ctx && g.setTargetAtTime) g.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      else g.value = 0;
    } catch (e) {
      try { g.value = 0; } catch (e2) { }
    }
  },
  hit: function (power) {
    if (!this.ready || !this.on()) return;
    var c = this.ctx, t = c.currentTime;
    var dur = 0.05 + power * 0.05;
    var b = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
    var d = b.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
    var s = c.createBufferSource(); s.buffer = b;
    var f = c.createBiquadFilter(); f.type = 'bandpass';
    f.frequency.value = 260 + power * 420; f.Q.value = 1.4;
    var g = c.createGain(); g.gain.value = 0.25 + power * 0.55;
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t);
  },
  tone: function (freq, dur, type, vol, delay, slideTo) {
    if (!this.ready || !this.on()) return;
    var c = this.ctx, t = c.currentTime + (delay || 0);
    var o = c.createOscillator(), g = c.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.2, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  },
  gem: function () { this.tone(880, .12, 'sine', .18, 0); this.tone(1320, .14, 'sine', .14, .07); this.tone(1760, .18, 'sine', .1, .14); },
  hole: function () {
    this.tone(200, .18, 'sine', .28, 0, 90);
    this.tone(523, .22, 'triangle', .2, .16);
    this.tone(784, .3, 'triangle', .16, .26);
    this.tone(1047, .42, 'triangle', .12, .36);
  },
  die: function () {
    if (!this.ready || !this.on()) return;
    this.tone(160, .18, 'sawtooth', .16, 0, 60);
    this.tone(96, .24, 'square', .1, .05, 42);
  },
  ui: function () { this.tone(660, .07, 'square', .05, 0); },
  star: function (i) { this.tone(784 + i * 220, .18, 'triangle', .2, 0); }
};
function haptic(ms, amp) {
  if (!Save.d.settings.haptic) return;
  if (window.nativeVibrate) { window.nativeVibrate(ms); return; }
  if (!navigator.vibrate) return;
  try { navigator.vibrate(ms); } catch (e) { }
}

/* ---------- 输入（指导书 2.2.1 / 2.2.5） ---------- */
var Input = {
  mode: 'drag', ax: 0, ay: 0, tiltX: 0, tiltY: 0,
  hasGyro: false, permAsked: false,
  nativeGet: null,
  gx: 0, gy: 0, gz: 1,                 /* 归一化重力：1.0 = 1g */
  rawG: 0, rawB: 0, sG: 0, sB: 0,     /* rawG 左右、rawB 前后；s* 为低通后的值 */
  baseG: 0, baseB: 0, hasReading: false,

  /* 开场握姿学习：球还没开始动的那一秒里，把用户当前握姿平均成"水平面"。
     和 Teeter 一样是绝对重力参考系，只是允许玩家竖着/斜着拿，不必非得放平。
     关键是学完之后就冻结，游戏过程中再也不动零点。 */
  learning: false, learnN: 0, learnG: 0, learnB: 0, pendingCal: false,

  drag: { on: false, ax: 0, ay: 0, cx: 0, cy: 0, x: 0, y: 0 },
  keys: {},
  _lastB: 0, _lastG: 0, _gyroSeen: false, _lastGyroAt: 0, _flatT: 0, _noReadT: 0,

  init: function () {
    var self = this;
    window.addEventListener('deviceorientation', function (e) {
      if (self.nativeGet) return;
      if (e.beta === null || e.beta === undefined) return;
      var b = clamp(e.beta, -90, 90), g = clamp(e.gamma || 0, -90, 90);
      var sb = Math.sin(b * Math.PI / 180), sg = Math.sin(g * Math.PI / 180);
      if (!self.hasReading) { self.sB = sb; self.sG = sg; }
      self.rawB = sb; self.rawG = sg; self.gz = Math.cos(b * Math.PI / 180);
      self.hasReading = true;
      self._lastGyroAt = Date.now();
      /* 只有出现非零读数或明显变化才认定体感可用，避免零值事件锁死输入 */
      var nonZero = Math.abs(b) > 0.5 || Math.abs(g) > 0.5;
      var changed = self._gyroSeen && (Math.abs(b - self._lastB) > 0.5 || Math.abs(g - self._lastG) > 0.5);
      self._lastB = b; self._lastG = g; self._gyroSeen = true;
      if (nonZero || changed) {
        self._flatT = 0;
        if (!self.hasGyro) {
          self.hasGyro = true;
          self.applyMode(true);
        }
      }
      if (self.pendingCal) { self.pendingCal = false; self.doCalibrate(); }
    }, true);
    window.addEventListener('keydown', function (e) {
      var k = (e.key || '').toLowerCase();
      if (!k) return;
      self.keys[k] = true;
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].indexOf(k) >= 0) e.preventDefault();
    });
    window.addEventListener('keyup', function (e) {
      var k = (e.key || '').toLowerCase();
      if (k) self.keys[k] = false;
    });
    window.addEventListener('blur', function () {
      self.keys = {};
      self.drag.on = false; self.drag.ax = 0; self.drag.ay = 0;
    });
    this.bindDrag();
  },

  requestPermission: function () {
    var self = this;
    if (this.nativeGet) return Promise.resolve(true);
    if (this.permAsked) return Promise.resolve(this.hasGyro);
    this.permAsked = true;
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      return DeviceOrientationEvent.requestPermission().then(function (r) {
        var ok = r === 'granted';
        if (!ok) self.permAsked = false;
        self.applyMode(ok && self.hasGyro);
        return ok && self.hasGyro;
      }).catch(function () { self.permAsked = false; self.applyMode(false); return false; });
    }
    return new Promise(function (res) {
      setTimeout(function () { self.applyMode(self.hasGyro); res(self.hasGyro); }, 260);
    });
  },

  /* 开场学习：只在 ready 阶段采样，start 时定稿。
     重要：左右轴绝不学习——那是玩家的主要控制输入，学掉会造成"往这边倾没反应"。
     只补偿明显竖持(|gy|>0.55)时前后方向的静态重力，避免球一开局就贴底。 */
  beginLearn: function () { this.learning = true; this.learnN = 0; this.learnG = 0; this.learnB = 0; },
  endLearn: function () {
    this.learning = false;
    var bb = this.learnN > 8 ? this.learnB / this.learnN : 0;
    this.baseG = 0;
    this.baseB = Math.abs(bb) > 0.55 ? bb : 0;
    this.sG = 0; this.sB = this.baseB;
  },
  calibrate: function () {
    if (!this.hasReading) { this.pendingCal = true; return false; }
    this.doCalibrate();
    return true;
  },
  doCalibrate: function () {
    this.baseG = this.rawG; this.baseB = this.rawB;
    this.sG = this.rawG; this.sB = this.rawB;
  },

  applyMode: function (gyroOK) {
    if (!Save.d) return;
    var s = Save.d.settings.ctrl;
    if (s === 'drag') this.mode = 'drag';
    else if (s === 'gyro') this.mode = gyroOK ? 'gyro' : 'drag';
    else this.mode = gyroOK ? 'gyro' : 'drag';
  },

  bindDrag: function () {
    var self = this, cv = document.getElementById('stage');
    function setFrom(ev) {
      var r = cv.getBoundingClientRect();
      var x = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
      var y = (ev.touches ? ev.touches[0].clientY : ev.clientY) - r.top;
      var dx = (x - self.drag.cx) / 78, dy = (y - self.drag.cy) / 78;
      var m = Math.hypot(dx, dy);
      if (m > 1) { dx /= m; dy /= m; }
      self.drag.ax = dx; self.drag.ay = dy;
    }
    cv.addEventListener('pointerdown', function (e) {
      if (e.isPrimary === false) return;
      if (e.button !== undefined && e.button !== 0) return;
      self.drag.on = true; self.drag.cx = e.clientX - cv.getBoundingClientRect().left;
      self.drag.cy = e.clientY - cv.getBoundingClientRect().top;
      self.drag.ax = 0; self.drag.ay = 0;
      try { cv.setPointerCapture(e.pointerId); } catch (err) { }
    });
    cv.addEventListener('pointermove', function (e) { if (self.drag.on) setFrom(e); });
    cv.addEventListener('pointerup', function () { self.drag.on = false; self.drag.ax = 0; self.drag.ay = 0; });
    cv.addEventListener('pointercancel', function () { self.drag.on = false; self.drag.ax = 0; self.drag.ay = 0; });
  },

  update: function (dt) {
    /* 安卓原生桥：只有三个数，重力分量 */
    if (this.nativeGet) {
      var nv = this.nativeGet();
      if (nv) {
        this.gx = nv[0]; this.gy = nv[1]; this.gz = nv[2];
        /* 关键：Android 加速度计的 x 轴符号与 DeviceOrientationEvent.gamma 相反。
           设备右倾（右边低）时加速度计 x 为负、gamma 为正。
           这里统一取反成"右倾为正"，与浏览器路径、和玩家直觉一致。 */
        this.rawG = -nv[0];
        this.rawB = nv[1];
        if (!this.hasReading) { this.sG = -nv[0]; this.sB = nv[1]; }
        if (this.pendingCal) { this.pendingCal = false; this.doCalibrate(); }
        this.hasReading = true; this.hasGyro = true;
        this._lastGyroAt = Date.now();
      }
    }
    if (this.learning && this.hasReading) {
      this.learnN++;
      this.learnG += this.rawG; this.learnB += this.rawB;
    }

    var K = (Save.d && Save.d.settings) ? Save.d.settings.sens : 1.8;

    /* 拖拽 / 键盘：任何模式下都可作为后备输入 */
    if (this.drag.on) {
      this.ax = this.drag.ax * ACC_MAX; this.ay = this.drag.ay * ACC_MAX;
      this.tiltX = this.drag.ax; this.tiltY = this.drag.ay;
      return;
    }
    var kx = 0, ky = 0;
    if (this.keys['arrowleft'] || this.keys['a']) kx -= 1;
    if (this.keys['arrowright'] || this.keys['d']) kx += 1;
    if (this.keys['arrowup'] || this.keys['w']) ky -= 1;
    if (this.keys['arrowdown'] || this.keys['s']) ky += 1;
    if (kx || ky) {
      var m2 = Math.hypot(kx, ky);
      this.ax = kx / m2 * ACC_MAX; this.ay = ky / m2 * ACC_MAX;
      this.tiltX = kx / m2; this.tiltY = ky / m2;
      return;
    }

    if (this.mode === 'gyro' && this.hasReading) {
      if (!this.nativeGet) {
        /* 长时间零值/无变化读数：自动降级到拖拽，避免输入锁死 */
        var now = Date.now();
        var flat = Math.abs(this.rawG) < 0.004 && Math.abs(this.rawB) < 0.004;
        if (flat) this._flatT = (this._flatT || 0) + dt; else this._flatT = 0;
        var stale = this._lastGyroAt && (now - this._lastGyroAt > 1500);
        if (this._flatT > 1.5 || stale) {
          this.hasGyro = false;
          this.applyMode(false);
          this.ax = 0; this.ay = 0; this.tiltX = 0; this.tiltY = 0;
          if (typeof UI !== 'undefined' && UI && UI.toast) UI.toast('未检测到有效体感数据，已切换为拖拽');
          return;
        }
      }
      /* 18ms 低通：只用来压住加速度计噪声，绝不做角度积分或零点漂移 */
      var a = 1 - Math.exp(-dt / 0.018);
      this.sG = lerp(this.sG, this.rawG, a);
      this.sB = lerp(this.sB, this.rawB, a);
      var rg = this.sG - this.baseG, rb = this.sB - this.baseB;
      var st = (Save.d && Save.d.settings) ? Save.d.settings : {};
      if (st.invertX) rg = -rg;   /* 少数机型/横握时可手动翻转 */
      if (st.invertY) rb = -rb;

      var mag = Math.hypot(rg, rb);
      if (mag < TILT_DZ) { this.ax = 0; this.ay = 0; this.tiltX = 0; this.tiltY = 0; return; }

      /* Teeter 的核心：重力在迷宫盘平面上的分量，直接就是球的加速度。
         倾斜多少就受多少力，方向就是球滚动的方向。 */
      var acc = mag * GRAV_GAME * (K / 1.8);
      this.ax = rg / mag * acc;
      this.ay = rb / mag * acc;
      this.tiltX = rg; this.tiltY = rb;
      return;
    }
    if (this.mode === 'gyro') {
      if (!this.nativeGet) {
        this._noReadT = (this._noReadT || 0) + dt;
        if (this._noReadT > 1.5) {
          this.hasGyro = false;
          this.applyMode(false);
          this._noReadT = 0;
          if (typeof UI !== 'undefined' && UI && UI.toast) UI.toast('未检测到体感数据，已切换为拖拽');
        }
      }
      this.ax = 0; this.ay = 0; this.tiltX = 0; this.tiltY = 0;
      return;
    }

    /* 拖拽 / 键盘无输入时缓慢回正 */
    this.ax = 0; this.ay = 0; this.tiltX *= 0.9; this.tiltY *= 0.9;
  }
};
