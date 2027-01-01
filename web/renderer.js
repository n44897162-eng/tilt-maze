/* ===================================================================
   模块 5：背景选择 / Canvas 渲染与离屏静态层
   =================================================================== */
/* ---------- 背景选择 ----------
   章节主题 + 关卡种子：同章多数关共用一套风景（视觉统一），
   约三分之一关卡换图，并叠加不同的取景偏移，避免"每关都一个样"。 */
var BG_THEME = [0, 0, 5, 1, 2, 3, 4, 2, 4, 1, 5];

function bgForLevel(L) {
  if (typeof BG_DATA === 'undefined' || !BG_DATA.length) return -1;
  var ch = clamp(L.ch || 1, 1, BG_THEME.length);
  var base = BG_THEME[ch - 1];
  var seed = L.endless ? (7000 + L.endless * 131) : (L.id * 977 + 31);
  var r = mulberry32(seed)();
  if (r < 0.64) return base % BG_DATA.length;
  return Math.floor(mulberry32(seed + 17)() * BG_DATA.length) % BG_DATA.length;
}

/* ---------- 渲染 ---------- */
var Render = {
  cv: null, ctx: null, layer: null, lctx: null,
  W: 0, H: 0, dpr: 1, cell: 30, ox: 0, oy: 0,
  shake: 0, bgSeed: null, dots: null, anim: 0,
  init: function () {
    this.cv = document.getElementById('stage');
    this.ctx = this.cv.getContext('2d');
    this.layer = document.createElement('canvas');
    this.lctx = this.layer.getContext('2d');
    this.bgImgs = [];
    this.bgLoaded = false;
    this.loadBackdrops();
    this.resize();
    var self = this;
    window.addEventListener('resize', function () { self.resize(); });
    window.addEventListener('orientationchange', function () { setTimeout(function () { self.resize(); }, 220); });
  },

  /* AI 背景图预加载：只有 6 张、共几十 KB，一次全解出来 */
  loadBackdrops: function () {
    this.bgImgs = [];
    this.bgLoaded = false;
    if (typeof BG_DATA === 'undefined' || !BG_DATA.length) return;
    var self = this, left = BG_DATA.length;
    function done() {
      left--;
      if (left <= 0) {
        self.bgLoaded = true;
        if (Game.level) self.buildStatic();
        if (!self.titleBg) self.pickTitleBg();
      }
    }
    for (var i = 0; i < BG_DATA.length; i++) {
      var im = new Image();
      im.onload = done;
      im.onerror = done;
      im.src = BG_DATA[i];
      this.bgImgs.push(im);
    }
  },

  /* 把背景图按 cover 铺满 + 压暗，预生成一张离屏图（每关只做一次） */
  makeBg: function (img, variant) {
    var W = this.cv.width, H = this.cv.height;
    if (!W || !H) return null;
    var c = document.createElement('canvas');
    c.width = W; c.height = H;
    var g = c.getContext('2d');
    var ir = img.width / img.height, cr = W / H;
    var dw, dh, dx, dy;
    var vx = ((variant * 37) % 100) / 100, vy = ((variant * 61) % 100) / 100;
    if (ir > cr) {
      dh = H; dw = H * ir;
      dx = -(dw - W) * (0.25 + 0.5 * vx); dy = 0;
    } else {
      dw = W; dh = W / ir;
      dx = 0; dy = -(dh - H) * (0.2 + 0.55 * vy);
    }
    g.drawImage(img, dx, dy, dw, dh);
    /* 整体压暗，保证前景迷宫始终是视觉主体 */
    g.fillStyle = 'rgba(7,9,11,0.12)';
    g.fillRect(0, 0, W, H);
    /* 上下再压一层，照顾 HUD 与底部按钮的可读性 */
    var lg = g.createLinearGradient(0, 0, 0, H);
    lg.addColorStop(0, 'rgba(6,8,9,.34)');
    lg.addColorStop(0.38, 'rgba(6,8,9,.02)');
    lg.addColorStop(1, 'rgba(6,8,9,.55)');
    g.fillStyle = lg;
    g.fillRect(0, 0, W, H);
    return c;
  },

  /* 标题页背景：每次回主菜单随机换一张 */
  pickTitleBg: function () {
    if (!this.bgImgs || !this.bgImgs.length) return;
    var ready = [];
    for (var i = 0; i < this.bgImgs.length; i++) {
      var im = this.bgImgs[i];
      if (im.complete && im.naturalWidth) ready.push(i);
    }
    if (!ready.length) return;
    var idx = ready[Math.floor(Math.random() * ready.length)];
    this.titleBg = this.makeBg(this.bgImgs[idx], Math.floor(Math.random() * 200));
  },
  resize: function () {
    /* 上限压到 1.5：整屏 canvas 在 2.5 倍下像素量翻 2.8 倍，
       低端机会明显掉帧；1.5 倍在手机上看不出差别但帧率稳得多 */
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.W = window.innerWidth; this.H = window.innerHeight;
    this.cv.width = Math.round(this.W * this.dpr);
    this.cv.height = Math.round(this.H * this.dpr);
    this.cv.style.width = this.W + 'px';
    this.cv.style.height = this.H + 'px';
    this.layer.width = this.cv.width; this.layer.height = this.cv.height;
    this.vig = null; this._bgCache = null; this._bgKey = null; this.titleBg = null;
    this.measure();
    if (Game.level) this.buildStatic();
  },

  /* 暗角预渲染：原来是每帧 createRadialGradient + 全屏填充，代价很高 */
  buildVignette: function () {
    var c = document.createElement('canvas');
    c.width = this.cv.width; c.height = this.cv.height;
    var v = c.getContext('2d');
    v.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    var W = this.W, H = this.H;
    var vg = v.createRadialGradient(W / 2, H * 0.46, H * 0.30, W / 2, H * 0.5, H * 0.82);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,.62)');
    v.fillStyle = vg;
    v.fillRect(0, 0, W, H);
    this.vig = c;
  },
  measure: function () {
    var L = Game.level;
    if (!L) return;
    var topPad = 84, botPad = 74;
    var availW = this.W - 46, availH = this.H - topPad - botPad;
    var c = Math.min(availW / L.cols, availH / L.rows, 46);
    this.cell = c;
    this.ox = (this.W - L.cols * c) / 2;
    this.oy = topPad + (availH - L.rows * c) / 2;
  },
  X: function (v) { return this.ox + v * this.cell; },
  Y: function (v) { return this.oy + v * this.cell; },

  buildStatic: function () {
    var L = Game.level, c = this.cell, s = this.lctx, dpr = this.dpr;
    var W = this.W, H = this.H;
    this.lavaList = null; this.quickList = null;
    s.setTransform(dpr, 0, 0, dpr, 0, 0);
    s.clearRect(0, 0, W, H);
    /* 背景：优先用 AI 风景图，缺图时退回渐变 */
    var bgIdx = bgForLevel(L);
    var bgImg = (bgIdx >= 0 && this.bgImgs) ? this.bgImgs[bgIdx] : null;
    var bgKey = (L.id || 0) + ':' + (L.endless || 0) + ':' + bgIdx;
    if (bgImg && bgImg.complete && bgImg.naturalWidth) {
      if (!this._bgCache || this._bgKey !== bgKey) {
        this._bgCache = this.makeBg(bgImg, (L.id || 0) + (L.endless || 0) * 13);
        this._bgKey = bgKey;
      }
      if (this._bgCache) {
        s.setTransform(1, 0, 0, 1, 0, 0);
        s.drawImage(this._bgCache, 0, 0);
        s.setTransform(dpr, 0, 0, dpr, 0, 0);
        var bgG = s.createRadialGradient(W / 2, H * 0.10, 0, W / 2, H * 0.55, H * 0.95);
        bgG.addColorStop(0, 'rgba(10,12,14,.06)');
        bgG.addColorStop(1, 'rgba(5,7,8,.24)');
        s.fillStyle = bgG; s.fillRect(0, 0, W, H);
      }
    } else {
      var bg = s.createRadialGradient(W / 2, H * 0.08, 0, W / 2, H * 0.5, H * 0.85);
      bg.addColorStop(0, '#151A1D'); bg.addColorStop(1, '#07090A');
      s.fillStyle = bg; s.fillRect(0, 0, W, H);
    }

    var bx = this.ox, by = this.oy, bw = L.cols * c, bh = L.rows * c;
    var plate = CHAPTERS[L.ch - 1].plate;

    /* 板子 */
    s.save();
    s.globalAlpha = 0.80;                    /* 底板略透，背后风景可见 */
    s.shadowColor = 'rgba(0,0,0,.8)'; s.shadowBlur = 34; s.shadowOffsetY = 14;
    roundRect(s, bx, by, bw, bh, 9);
    var pg = s.createLinearGradient(bx, by, bx + bw, by + bh);
    pg.addColorStop(0, shade(plate, 1.14));
    pg.addColorStop(0.45, plate);
    pg.addColorStop(1, shade(plate, 0.82));
    s.fillStyle = pg; s.fill();
    s.restore();

    /* 拉丝 */
    s.save();
    roundRect(s, bx, by, bw, bh, 9); s.clip();
    var rr = mulberry32(L.id * 7919 + 13);
    for (var ly = by; ly < by + bh; ly += 2) {
      s.fillStyle = 'rgba(255,255,255,' + (0.008 + rr() * 0.022).toFixed(3) + ')';
      s.fillRect(bx, ly, bw, 0.6);
    }
    for (var ly2 = by; ly2 < by + bh; ly2 += 3) {
      s.fillStyle = 'rgba(0,0,0,' + (0.01 + rr() * 0.02).toFixed(3) + ')';
      s.fillRect(bx, ly2 + 1, bw, 0.5);
    }
    s.restore();

    /* 板内投影 */
    s.save();
    roundRect(s, bx + 1, by + 1, bw - 2, bh - 2, 8);
    s.strokeStyle = 'rgba(0,0,0,.55)'; s.lineWidth = 2; s.stroke();
    s.restore();

    /* 格线 */
    s.save();
    s.strokeStyle = 'rgba(255,255,255,.022)'; s.lineWidth = 1;
    for (var gx = 1; gx < L.cols; gx++) {
      s.beginPath(); s.moveTo(bx + gx * c + .5, by); s.lineTo(bx + gx * c + .5, by + bh); s.stroke();
    }
    for (var gy = 1; gy < L.rows; gy++) {
      s.beginPath(); s.moveTo(bx, by + gy * c + .5); s.lineTo(bx + bw, by + gy * c + .5); s.stroke();
    }
    s.restore();

    /* 地形块 */
    for (var y = 0; y < L.rows; y++) for (var x = 0; x < L.cols; x++) {
      var i = y * L.cols + x, t = L.tiles[i];
      if (!t || L.grid[i] === 1) continue;
      drawTile(s, x, y, t, c, bx, by, L);
    }

    /* 墙体（带投影） */
    s.save();
    s.shadowColor = 'rgba(0,0,0,.62)';
    s.shadowBlur = c * 0.20;
    s.shadowOffsetX = c * 0.07;
    s.shadowOffsetY = c * 0.11;
    s.fillStyle = '#565C60';
    for (var y2 = 0; y2 < L.rows; y2++) for (var x2 = 0; x2 < L.cols; x2++) {
      var wi2 = y2 * L.cols + x2;
      if (L.grid[wi2] === 1 && !(L.broken && L.broken[wi2])) s.fillRect(bx + x2 * c, by + y2 * c, c + 0.6, c + 0.6);
    }
    s.restore();

    /* 墙体三段：顶边高光 / 下沿侧面 / 左暗右亮 */
    var sideT = Math.min(c * 0.24, 6.5);
    for (var y3 = 0; y3 < L.rows; y3++) for (var x3 = 0; x3 < L.cols; x3++) {
      var wi3 = y3 * L.cols + x3;
      if (L.grid[wi3] !== 1 || (L.broken && L.broken[wi3])) continue;
      var px = bx + x3 * c, py = by + y3 * c;
      var up = (y3 === 0) ? 1 : L.grid[(y3 - 1) * L.cols + x3];
      var dn = (y3 === L.rows - 1) ? 1 : L.grid[(y3 + 1) * L.cols + x3];
      var lf = (x3 === 0) ? 1 : L.grid[y3 * L.cols + x3 - 1];
      var rt = (x3 === L.cols - 1) ? 1 : L.grid[y3 * L.cols + x3 + 1];
      if (!dn) {
        var g2 = s.createLinearGradient(0, py + c - sideT, 0, py + c);
        g2.addColorStop(0, '#2B3134'); g2.addColorStop(1, '#14181A');
        s.fillStyle = g2; s.fillRect(px, py + c - sideT, c + 0.6, sideT);
      }
      if (!up) { s.fillStyle = '#8A9298'; s.fillRect(px, py, c + 0.6, 1.4); }
      if (!lf) { s.fillStyle = 'rgba(0,0,0,.34)'; s.fillRect(px, py, Math.min(c * 0.12, 3), c + .5); s.fillStyle = 'rgba(255,255,255,.07)'; s.fillRect(px, py, 1, c + .5); }
      if (!rt) { s.fillStyle = 'rgba(0,0,0,.22)'; s.fillRect(px + c - Math.min(c * 0.10, 2.6), py, Math.min(c * 0.10, 2.6), c + .5); }
    }

    /* 碎石纹理 */
    for (var key in L.rub) {
      if (L.rub[key] !== 1) continue;
      var kx = (key % L.cols) * c + bx, ky = Math.floor(key / L.cols) * c + by;
      s.save(); s.globalAlpha = .5;
      s.strokeStyle = '#2B3134'; s.lineWidth = 1.2;
      for (var cr = 0; cr < 4; cr++) {
        s.beginPath();
        s.moveTo(kx + c * (0.2 + cr * 0.17), ky + c * 0.16);
        s.lineTo(kx + c * (0.28 + cr * 0.17), ky + c * 0.84);
        s.stroke();
      }
      s.restore();
    }
    /* 板边描边 */
    s.save();
    roundRect(s, bx + .5, by + .5, bw - 1, bh - 1, 9);
    s.strokeStyle = 'rgba(138,146,152,.30)'; s.lineWidth = 1; s.stroke();
    s.restore();
  },

  drawBackdrop: function (dt) {
    var ctx = this.ctx, W = this.W, H = this.H;
    this.anim += dt;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    if (!this.titleBg && this.bgLoaded) this.pickTitleBg();
    if (this.titleBg) {
      /* AI 风景背景（每次回标题页换一张） */
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.titleBg, 0, 0);
      ctx.restore();
    } else {
      var bg = ctx.createRadialGradient(W / 2, H * 0.06, 0, W * 0.5, H * 0.55, H * 0.9);
      bg.addColorStop(0, '#161C1F'); bg.addColorStop(0.55, '#0C1012'); bg.addColorStop(1, '#050708');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    }

    if (!this.dots) {
      this.dots = [];
      var rr = mulberry32(99);
      for (var i = 0; i < 26; i++) {
        this.dots.push({ x: rr(), y: rr(), r: 0.4 + rr() * 1.3, s: 0.006 + rr() * 0.02, a: 0.05 + rr() * 0.18 });
      }
    }
    var t = this.anim;
    /* 缓慢上浮的尘埃，让静态背景有一点呼吸 */
    for (var d = 0; d < this.dots.length; d++) {
      var p = this.dots[d];
      var yy = ((p.y + t * p.s) % 1);
      ctx.beginPath();
      ctx.fillStyle = 'rgba(200,215,222,' + (p.a * (0.4 + 0.6 * Math.sin(t * 1.2 + d))) + ')';
      ctx.arc(p.x * W, yy * H, p.r, 0, 6.2832);
      ctx.fill();
    }
    var vg = ctx.createRadialGradient(W / 2, H * 0.5, H * 0.25, W / 2, H * 0.5, H * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.50)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  },

  draw: function (dt) {
    if (!Game.level || Game.state === 'idle') { this.drawBackdrop(dt); return; }
    var ctx = this.ctx, L = Game.level, c = this.cell;
    this.anim += dt;
    var t = this.anim;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);

    var px = -Input.tiltX * 0.5, py = -Input.tiltY * 0.5;
    if (Save.d.settings.reduce) { px = 0; py = 0; }
    this.shake *= Math.pow(0.0025, dt);
    var sh = this.shake;
    ctx.save();
    ctx.translate(px + (Math.random() - .5) * sh, py + (Math.random() - .5) * sh);
    ctx.drawImage(this.layer, 0, 0, this.W, this.H);

    var b = Game.ball;
    var lead = (Game.state === 'playing' && UI.inited) ? Math.min(0.009, UI._acc || 0) : 0;
    var bx = this.X(b.x + b.vx * lead), by = this.Y(b.y + b.vy * lead);

    /* ---- 熔岩 ---- */
    if (!this.lavaList) {
      this.lavaList = []; this.quickList = [];
      for (var ly2 = 0; ly2 < L.rows; ly2++) for (var lx2 = 0; lx2 < L.cols; lx2++) {
        var lt = L.tiles[ly2 * L.cols + lx2];
        if (lt === T_LAVA) this.lavaList.push([lx2, ly2]);
        else if (lt === T_QUICK) this.quickList.push([lx2, ly2]);
      }
    }
    for (var li2 = 0; li2 < this.lavaList.length; li2++) {
      this.drawLava(this.lavaList[li2][0], this.lavaList[li2][1], t);
    }
    /* ---- 流沙 ---- */
    for (var qi2 = 0; qi2 < this.quickList.length; qi2++) {
      this.drawQuick(this.quickList[qi2][0], this.quickList[qi2][1], t);
    }
    /* ---- 机关底层：加速带 / 风扇 / 重力区 ---- */
    for (var i = 0; i < L.boosters.length; i++) this.drawBooster(L.boosters[i], t);
    for (var f = 0; f < L.fans.length; f++) this.drawFan(L.fans[f], t);
    for (var gz = 0; gz < L.gravs.length; gz++) this.drawGrav(L.gravs[gz], t);
    /* ---- 门 / 踏板 ---- */
    for (var dk in L.doors) { var dr = L.doors[dk]; this.drawDoor(dr, t); }
    for (var p2 = 0; p2 < L.plates.length; p2++) this.drawPlate(L.plates[p2], t);
    /* ---- 伸缩墙 ---- */
    for (var sk in L.shutters) {
      var s0 = L.shutters[sk], sx = (sk % L.cols), sy = Math.floor(sk / L.cols);
      this.drawShutter(s0, sx, sy, t);
    }
    /* ---- 移动平台 ---- */
    for (var m = 0; m < L.movers.length; m++) this.drawMover(L.movers[m], t);
    /* ---- 磁铁 / 弹跳板 / 传送门 ---- */
    for (var mg = 0; mg < L.magnets.length; mg++) this.drawMagnet(L.magnets[mg], t);
    for (var bp = 0; bp < L.bumpers.length; bp++) this.drawBumper(L.bumpers[bp], t);
    for (var po = 0; po < L.portals.length; po++) this.drawPortals(L.portals[po], t);
    /* ---- 检查点 ---- */
    for (var cp = 0; cp < L.checkpoints.length; cp++) this.drawCheckpoint(L.checkpoints[cp], t);
    /* ---- 洞口 ---- */
    this.drawHole(t);
    /* ---- 宝石 ---- */
    for (var gm = 0; gm < L.gems.length; gm++) if (!L.gems[gm].got) this.drawGem(L.gems[gm], t);
    /* ---- 影子 + 球 ---- */
    this.drawShadow(bx, by, c);
    if (Game.state !== 'dying') this.drawBall(bx, by, c, t);
    /* ---- 粒子 ---- */
    Game.drawParticles(ctx, c);
    /* ---- 迷雾 ---- */
    if (L.fog) {
      var rad = Math.max(c * 4.6, 120);
      var fg = ctx.createRadialGradient(bx, by, rad * 0.42, bx, by, rad);
      fg.addColorStop(0, 'rgba(11,14,16,0)');
      fg.addColorStop(0.55, 'rgba(11,14,16,.55)');
      fg.addColorStop(1, 'rgba(11,14,16,.97)');
      ctx.fillStyle = fg;
      ctx.fillRect(this.ox - 4, this.oy - 4, L.cols * c + 8, L.rows * c + 8);
    }
    ctx.restore();

    /* 暗角（预渲染后贴图，避免每帧建渐变） */
    if (!this.vig) this.buildVignette();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.vig, 0, 0);
    ctx.restore();
  },

  drawLava: function (x, y, t) {
    var ctx = this.ctx, c = this.cell, X = this.X(x), Y = this.Y(y);
    var pul = 0.5 + 0.5 * Math.sin(t * 1.6 + x * 1.3 + y * 0.7);
    ctx.fillStyle = '#1A0C08'; ctx.fillRect(X, Y, c, c);
    var g = ctx.createRadialGradient(X + c * .5, Y + c * .5, c * .06, X + c * .5, Y + c * .5, c * .72);
    g.addColorStop(0, 'rgba(255,122,69,' + (0.5 + pul * 0.35) + ')');
    g.addColorStop(0.45, 'rgba(210,74,50,' + (0.42 + pul * 0.2) + ')');
    g.addColorStop(1, 'rgba(60,14,8,0)');
    ctx.fillStyle = g; ctx.fillRect(X, Y, c, c);
    ctx.save(); ctx.globalAlpha = .5; ctx.strokeStyle = '#FF7A45'; ctx.lineWidth = 1;
    for (var i = 0; i < 2; i++) {
      ctx.beginPath();
      var yy = Y + c * (0.3 + i * 0.36) + Math.sin(t * 2 + x + i) * 2;
      ctx.moveTo(X + c * .16, yy);
      ctx.bezierCurveTo(X + c * .38, yy - 3, X + c * .62, yy + 3, X + c * .85, yy);
      ctx.stroke();
    }
    ctx.restore();
  },
  drawQuick: function (x, y, t) {
    var ctx = this.ctx, c = this.cell, X = this.X(x), Y = this.Y(y);
    ctx.fillStyle = '#1B1F22'; ctx.fillRect(X, Y, c, c);
    var g = ctx.createRadialGradient(X + c / 2, Y + c / 2, 1, X + c / 2, Y + c / 2, c * .62);
    g.addColorStop(0, 'rgba(0,0,0,.75)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(X, Y, c, c);
    ctx.save(); ctx.strokeStyle = 'rgba(138,146,152,.20)'; ctx.lineWidth = 1;
    for (var i = 0; i < 3; i++) {
      var k = (t * 0.55 + i / 3) % 1;
      ctx.beginPath();
      ctx.ellipse(X + c / 2, Y + c / 2, c * (0.14 + k * 0.36), c * (0.14 + k * 0.36) * .8, 0, 0, 6.2832);
      ctx.globalAlpha = (1 - k) * 0.5; ctx.stroke();
    }
    ctx.restore();
  },
  drawBooster: function (o, t) {
    var ctx = this.ctx, c = this.cell, X = this.X(o.x - .5), Y = this.Y(o.y - .5);
    ctx.save();
    ctx.globalAlpha = .85;
    ctx.fillStyle = 'rgba(95,182,204,.10)'; ctx.fillRect(X + 2, Y + 2, c - 4, c - 4);
    ctx.strokeStyle = 'rgba(95,182,204,.5)'; ctx.lineWidth = 1; ctx.strokeRect(X + 2, Y + 2, c - 4, c - 4);
    var cx = X + c / 2, cy = Y + c / 2;
    var ph = (t * 1.7) % 1;
    for (var i = 0; i < 3; i++) {
      var k = (ph + i / 3) % 1;
      var off = (k - 0.5) * c * 0.5;
      ctx.globalAlpha = 0.25 + 0.6 * (1 - Math.abs(k - 0.5) * 2);
      ctx.strokeStyle = '#5FB6CC'; ctx.lineWidth = 2;
      ctx.beginPath();
      var px2 = cx + o.dx * off, py2 = cy + o.dy * off;
      var nx = -o.dy, ny = o.dx;
      ctx.moveTo(px2 - o.dx * c * .1 + nx * c * .12, py2 - o.dy * c * .1 + ny * c * .12);
      ctx.lineTo(px2 + o.dx * c * .1, py2 + o.dy * c * .1);
      ctx.lineTo(px2 - o.dx * c * .1 - nx * c * .12, py2 - o.dy * c * .1 - ny * c * .12);
      ctx.stroke();
    }
    ctx.restore();
  },
  drawFan: function (o, t) {
    var ctx = this.ctx, c = this.cell, L = Game.level;
    ctx.save();
    for (var iy = 0; iy < o.h; iy++) for (var ix = 0; ix < o.w; ix++) {
      var cx0 = Math.floor(o.x) + ix, cy0 = Math.floor(o.y) + iy;
      if (cx0 < 0 || cy0 < 0 || cx0 >= L.cols || cy0 >= L.rows) continue;
      if (L.grid[cy0 * L.cols + cx0] !== 0) continue;
      var X = this.X(cx0), Y = this.Y(cy0);
      ctx.fillStyle = 'rgba(95,182,204,.07)';
      ctx.fillRect(X + 1, Y + 1, c - 2, c - 2);
      var k = ((t * 0.85 + (ix * 0.23 + iy * 0.41)) % 1);
      ctx.globalAlpha = 0.30 + 0.45 * (1 - Math.abs(k - .5) * 1.6);
      ctx.strokeStyle = '#5FB6CC'; ctx.lineWidth = 1.5;
      var px = X + c / 2 + o.dx * (k - .5) * c * .55;
      var py = Y + c / 2 + o.dy * (k - .5) * c * .55;
      var nx = -o.dy, ny = o.dx;
      ctx.beginPath();
      ctx.moveTo(px - o.dx * 3.4 + nx * 3.4, py - o.dy * 3.4 + ny * 3.4);
      ctx.lineTo(px + o.dx * 3.4, py + o.dy * 3.4);
      ctx.lineTo(px - o.dx * 3.4 - nx * 3.4, py - o.dy * 3.4 - ny * 3.4);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  },
  drawGrav: function (o, t) {
    var ctx = this.ctx, c = this.cell, X = this.X(o.x), Y = this.Y(o.y);
    ctx.save();
    var g = ctx.createLinearGradient(X, Y, X + o.w * c, Y + o.h * c);
    g.addColorStop(0, 'rgba(95,182,204,.10)'); g.addColorStop(1, 'rgba(95,182,204,.02)');
    ctx.fillStyle = g; ctx.fillRect(X, Y, o.w * c, o.h * c);
    ctx.strokeStyle = 'rgba(95,182,204,.30)'; ctx.lineWidth = 1;
    ctx.strokeRect(X + .5, Y + .5, o.w * c - 1, o.h * c - 1);
    for (var i = 0; i < 6; i++) {
      var k = ((t * .8 + i / 6) % 1);
      var cx = X + o.w * c / 2 + o.dx * (k - .5) * o.w * c * .95;
      var cy = Y + o.h * c / 2 + o.dy * (k - .5) * o.h * c * .95;
      ctx.globalAlpha = .38 * (1 - Math.abs(k - .5) * 1.7);
      ctx.strokeStyle = '#5FB6CC'; ctx.lineWidth = 2;
      ctx.beginPath();
      var nx = -o.dy, ny = o.dx;
      ctx.moveTo(cx - o.dx * 5 + nx * 5, cy - o.dy * 5 + ny * 5);
      ctx.lineTo(cx + o.dx * 5, cy + o.dy * 5);
      ctx.lineTo(cx - o.dx * 5 - nx * 5, cy - o.dy * 5 - ny * 5);
      ctx.stroke();
    }
    ctx.restore();
  },
  drawDoor: function (o, t) {
    var ctx = this.ctx, c = this.cell, X = this.X(o.x), Y = this.Y(o.y);
    ctx.save();
    if (o.opened) {
      ctx.strokeStyle = 'rgba(95,182,204,.55)'; ctx.lineWidth = 2;
      ctx.strokeRect(X + 3, Y + 3, c - 6, c - 6);
      ctx.setLineDash([3, 4]); ctx.globalAlpha = .5;
      ctx.strokeRect(X + 6, Y + 6, c - 12, c - 12);
      ctx.setLineDash([]);
    } else {
      var g = ctx.createLinearGradient(X, Y, X, Y + c);
      g.addColorStop(0, '#5A6266'); g.addColorStop(1, '#3A4144');
      ctx.fillStyle = g;
      ctx.fillRect(X + 1, Y + 1, c - 2, c - 2);
      ctx.fillStyle = 'rgba(0,0,0,.5)';
      ctx.fillRect(X + 1, Y + c * .62, c - 2, c * .38);
      ctx.fillStyle = '#8A9298'; ctx.fillRect(X + 1, Y + c * .60, c - 2, 1.2);
      /* 锁扣指示灯：未激活为暗青 */
      ctx.fillStyle = 'rgba(95,182,204,.42)';
      ctx.beginPath(); ctx.arc(X + c * .5, Y + c * .5, c * .09, 0, 6.2832); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 1;
      ctx.strokeRect(X + 2.5, Y + 2.5, c - 5, c - 5);
    }
    ctx.restore();
  },
  drawPlate: function (o, t) {
    var ctx = this.ctx, c = this.cell, X = this.X(o.x - .5), Y = this.Y(o.y - .5);
    ctx.save();
    ctx.fillStyle = o.on ? 'rgba(95,182,204,.30)' : 'rgba(0,0,0,.28)';
    roundRect(ctx, X + c * .18, Y + c * .18, c * .64, c * .64, 3); ctx.fill();
    ctx.strokeStyle = o.on ? '#5FB6CC' : 'rgba(138,146,152,.55)';
    ctx.lineWidth = 1.5;
    roundRect(ctx, X + c * .18, Y + c * .18, c * .64, c * .64, 3); ctx.stroke();
    if (o.on) {
      ctx.globalAlpha = .4 + .3 * Math.sin(t * 6);
      roundRect(ctx, X + c * .1, Y + c * .1, c * .8, c * .8, 4); ctx.stroke();
    }
    ctx.restore();
  },
  drawShutter: function (o, x, y, t) {
    var ctx = this.ctx, c = this.cell, X = this.X(x), Y = this.Y(y);
    var closed = Game.shutterClosed(o);
    var h = closed ? 1 : 0;
    o._h = o._h === undefined ? h : lerp(o._h, h, 0.25);
    if (o._h < 0.02) return;
    ctx.save();
    var bh = c * o._h;
    ctx.fillStyle = '#4E565A';
    ctx.fillRect(X + 1, Y + c - bh, c - 2, bh);
    ctx.fillStyle = '#8A9298';
    ctx.fillRect(X + 1, Y + c - bh, c - 2, 1.2);
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    for (var i = 0; i < 3; i++) ctx.fillRect(X + 3, Y + c - bh + 4 + i * (bh / 3), c - 6, 1);
    ctx.restore();
  },
  drawMover: function (o, t) {
    var ctx = this.ctx, c = this.cell;
    var u = 0.5 - 0.5 * Math.cos((Game.elapsed + o.phase) / o.period * 6.2832);
    var cx = o.x + o.dx * u, cy = o.y + o.dy * u;
    var X = this.X(cx - .5), Y = this.Y(cy - .5);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = c * .3; ctx.shadowOffsetY = c * .1;
    var g = ctx.createLinearGradient(X, Y, X, Y + c);
    g.addColorStop(0, '#6A7276'); g.addColorStop(1, '#3B4246');
    ctx.fillStyle = g;
    roundRect(ctx, X + 1, Y + 1, c - 2, c - 2, 3); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(138,146,152,.7)'; ctx.lineWidth = 1;
    roundRect(ctx, X + 1, Y + 1, c - 2, c - 2, 3); ctx.stroke();
    ctx.fillStyle = 'rgba(95,182,204,.8)';
    ctx.beginPath(); ctx.arc(X + c / 2, Y + c / 2, c * .09, 0, 6.2832); ctx.fill();
    ctx.restore();
  },
  drawMagnet: function (o, t) {
    var ctx = this.ctx, c = this.cell, X = this.X(o.x), Y = this.Y(o.y);
    var pulse = .5 + .5 * Math.sin(t * 2.2);
    ctx.save();
    var g = ctx.createRadialGradient(X, Y, c * .1, X, Y, o.radius * c);
    var col = o.pol > 0 ? '210,74,50' : '95,182,204';
    g.addColorStop(0, 'rgba(' + col + ',' + (0.13 + pulse * .07) + ')');
    g.addColorStop(1, 'rgba(' + col + ',0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(X, Y, o.radius * c, 0, 6.2832); ctx.fill();
    ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
    ctx.fillStyle = '#2A3033';
    ctx.beginPath(); ctx.arc(X, Y, c * .30, 0, 6.2832); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(138,146,152,.7)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(X, Y, c * .30, 0, 6.2832); ctx.stroke();
    /* 双极 */
    ctx.fillStyle = '#D24A32'; ctx.fillRect(X - c * .14, Y - c * .06, c * .12, c * .12);
    ctx.fillStyle = '#5FB6CC'; ctx.fillRect(X + c * .02, Y - c * .06, c * .12, c * .12);
    ctx.strokeStyle = 'rgba(237,241,243,.5)';
    ctx.beginPath(); ctx.moveTo(X - c * .08, Y + c * .08); ctx.lineTo(X + c * .08, Y + c * .08); ctx.stroke();
    ctx.restore();
  },
  drawBumper: function (o, t) {
    var ctx = this.ctx, c = this.cell, X = this.X(o.x), Y = this.Y(o.y);
    o.hit = Math.max(0, o.hit - 0.06);
    var s = c * (0.36 + o.hit * 0.10);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2;
    var g = ctx.createRadialGradient(X - s * .3, Y - s * .35, s * .1, X, Y, s);
    g.addColorStop(0, '#7E878C'); g.addColorStop(1, '#2E3538');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(X, Y, s, 0, 6.2832); ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = o.hit > 0.1 ? '#FFE3A3' : 'rgba(138,146,152,.6)';
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(X, Y, s, 0, 6.2832); ctx.stroke();
    ctx.fillStyle = 'rgba(138,146,152,.85)';
    ctx.beginPath();
    ctx.moveTo(X, Y - s * .56); ctx.lineTo(X + s * .40, Y + s * .34); ctx.lineTo(X - s * .40, Y + s * .34);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  },
  drawPortals: function (o, t) {
    var self = this, c = this.cell;
    function one(x, y, alt) {
      var X = self.X(x), Y = self.Y(y);
      var ctx = self.ctx;
      ctx.save();
      var g = ctx.createRadialGradient(X, Y, 1, X, Y, c * .62);
      g.addColorStop(0, 'rgba(0,0,0,.9)'); g.addColorStop(.55, 'rgba(95,182,204,.30)'); g.addColorStop(1, 'rgba(95,182,204,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(X, Y, c * .62, 0, 6.2832); ctx.fill();
      ctx.strokeStyle = alt ? '#8A9298' : '#C7D2D8'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(X, Y, c * .30, 0, 6.2832); ctx.stroke();
      ctx.strokeStyle = 'rgba(95,182,204,.85)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(X, Y, c * .22, t * 2, t * 2 + 4.2); ctx.stroke();
      ctx.restore();
    }
    one(o.ax, o.ay, false); one(o.bx, o.by, true);
  },
  drawCheckpoint: function (o, t) {
    var ctx = this.ctx, c = this.cell, X = this.X(o.x), Y = this.Y(o.y);
    ctx.save();
    ctx.strokeStyle = o.on ? 'rgba(123,224,139,.85)' : 'rgba(138,146,152,.35)';
    ctx.lineWidth = 1.4;
    if (!o.on) ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.arc(X, Y, c * .34, 0, 6.2832); ctx.stroke();
    if (o.on) {
      ctx.setLineDash([]);
      ctx.globalAlpha = .35 + .25 * Math.sin(t * 3);
      ctx.beginPath(); ctx.arc(X, Y, c * .34, 0, 6.2832); ctx.stroke();
    }
    ctx.restore();
  },
  drawHole: function (t) {
    var ctx = this.ctx, c = this.cell, o = Game.level.hole;
    var X = this.X(o.x), Y = this.Y(o.y);
    var rad = c * 0.5;
    ctx.save();
    var glow = ctx.createRadialGradient(X, Y, rad * .3, X, Y, rad * 2.1);
    glow.addColorStop(0, 'rgba(123,224,139,.34)');
    glow.addColorStop(.5, 'rgba(63,163,77,.14)');
    glow.addColorStop(1, 'rgba(63,163,77,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(X, Y, rad * 2.1, 0, 6.2832); ctx.fill();
    var ring = 0.5 + 0.5 * Math.sin(t * 2.4);
    ctx.strokeStyle = 'rgba(123,224,139,' + (0.30 + ring * 0.42) + ')';
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(X, Y, rad * (0.72 + ring * 0.16), 0, 6.2832); ctx.stroke();
    /* 孔 */
    ctx.fillStyle = '#000';
    ctx.beginPath(); ctx.arc(X, Y, rad * .88, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = 'rgba(63,163,77,.9)'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(X, Y, rad * .88, 0, 6.2832); ctx.stroke();
    /* 上升粒子 */
    if (!Save.d.settings.reduce) {
      for (var i = 0; i < 3; i++) {
        var k = ((t * .5 + i / 3) % 1);
        ctx.globalAlpha = (1 - k) * .55;
        ctx.fillStyle = '#7BE08B';
        ctx.beginPath();
        ctx.arc(X + Math.sin((i + t) * 2) * rad * .5, Y - k * rad * 1.5, 1.6, 0, 6.2832);
        ctx.fill();
      }
    }
    ctx.restore();
  },
  drawGem: function (g, t) {
    var ctx = this.ctx, c = this.cell, X = this.X(g.x), Y = this.Y(g.y);
    var s = c * 0.30, spin = Math.sin(t * 1.6 + g.x * 2) * 0.55 + 0.55;
    ctx.save();
    ctx.translate(X, Y);
    var sh = ctx.createRadialGradient(0, c * .35, 0, 0, c * .35, s * .9);
    sh.addColorStop(0, 'rgba(0,0,0,.5)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sh; ctx.beginPath(); ctx.ellipse(0, c * .2, s * .8, s * .3, 0, 0, 6.2832); ctx.fill();
    ctx.scale(0.55 + spin * 0.45, 1);
    var gr = ctx.createLinearGradient(-s, -s, s, s);
    gr.addColorStop(0, '#FFE3A3'); gr.addColorStop(.5, '#E8B44A'); gr.addColorStop(1, '#8A6420');
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.moveTo(0, -s * 1.1); ctx.lineTo(s * .82, -s * .18);
    ctx.lineTo(0, s * 1.1); ctx.lineTo(-s * .82, -s * .18);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,227,163,.85)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    ctx.beginPath();
    ctx.moveTo(0, -s * 1.1); ctx.lineTo(s * .30, -s * .2); ctx.lineTo(0, s * .1); ctx.lineTo(-s * .30, -s * .2);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  },
  drawShadow: function (bx, by, c) {
    var ctx = this.ctx;
    var ox = Input.tiltX * c * 0.16, oy = Input.tiltY * c * 0.16;
    ctx.save();
    var g = ctx.createRadialGradient(bx + ox, by + oy + c * .06, 0, bx + ox, by + oy + c * .06, c * R * 1.55);
    g.addColorStop(0, 'rgba(0,0,0,.62)'); g.addColorStop(.55, 'rgba(0,0,0,.34)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(bx + ox, by + oy + c * .06, c * R * 1.5, c * R * 1.22, 0, 0, 6.2832);
    ctx.fill();
    ctx.restore();
  },
  drawBall: function (bx, by, c, t) {
    var ctx = this.ctx, r = c * R;
    var sk = SKINS[Save.d.skin] || SKINS[0];
    ctx.save();
    var g = ctx.createRadialGradient(bx - r * .36, by - r * .42, r * .06, bx, by, r * 1.06);
    g.addColorStop(0, sk.hi);
    g.addColorStop(0.22, sk.mid);
    g.addColorStop(0.72, sk.mid);
    g.addColorStop(1, sk.dark);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(bx, by, r, 0, 6.2832); ctx.fill();
    /* 边缘暗环 */
    ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(bx, by, r - .5, 0, 6.2832); ctx.stroke();
    /* 反光弧 */
    ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.lineWidth = Math.max(1, r * .16);
    ctx.beginPath(); ctx.arc(bx, by, r * .74, 0.30, 1.55); ctx.stroke();
    /* 球面纹理：随滚动角平移，肉眼能看出球在"滚"而不是"滑" */
    ctx.save();
    ctx.beginPath(); ctx.arc(bx, by, r - 1, 0, 6.2832); ctx.clip();
    var ball = Game.ball;
    var period = Math.max(4, r * 0.82);
    var ox = ((ball.rotY || 0) * r * 0.30) % period;
    var oy = ((ball.rotX || 0) * r * 0.30) % period;
    ctx.lineWidth = Math.max(1, r * 0.055);
    ctx.strokeStyle = 'rgba(0,0,0,.13)';
    for (var q = -3; q <= 3; q++) {
      ctx.beginPath();
      ctx.moveTo(bx + ox + q * period, by - r); ctx.lineTo(bx + ox + q * period, by + r); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(bx - r, by + oy + q * period); ctx.lineTo(bx + r, by + oy + q * period); ctx.stroke();
    }
    ctx.restore();

    /* 硬高光 */
    var hg = ctx.createRadialGradient(bx - r * .34, by - r * .40, 0, bx - r * .34, by - r * .40, r * .34);
    hg.addColorStop(0, 'rgba(255,255,255,.98)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = hg;
    ctx.beginPath(); ctx.arc(bx - r * .34, by - r * .40, r * .34, 0, 6.2832); ctx.fill();
    ctx.restore();
  }
};

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function shade(hex, k) {
  var n = parseInt(hex.slice(1), 16);
  var r = clamp(((n >> 16) & 255) * k, 0, 255) | 0;
  var g = clamp(((n >> 8) & 255) * k, 0, 255) | 0;
  var b = clamp((n & 255) * k, 0, 255) | 0;
  return 'rgb(' + r + ',' + g + ',' + b + ')';
}
function drawTile(s, x, y, t, c, bx, by, L) {
  var X = bx + x * c, Y = by + y * c;
  if (t === T_ICE) {
    var g = s.createLinearGradient(X, Y, X + c, Y + c);
    g.addColorStop(0, '#46525A'); g.addColorStop(.5, '#39444C'); g.addColorStop(1, '#2F3940');
    s.fillStyle = g; s.fillRect(X, Y, c, c);
    s.save();
    s.strokeStyle = 'rgba(255,255,255,.14)'; s.lineWidth = 1;
    for (var i = 0; i < 3; i++) {
      s.beginPath();
      s.moveTo(X + c * (.14 + i * .30), Y + c * .04);
      s.lineTo(X + c * (.04 + i * .30), Y + c * .96);
      s.stroke();
    }
    s.strokeStyle = 'rgba(255,255,255,.06)';
    s.beginPath(); s.moveTo(X + c * .05, Y + c * .7); s.lineTo(X + c * .95, Y + c * .25); s.stroke();
    s.restore();
  } else if (t === T_SAND) {
    s.fillStyle = '#37332B'; s.fillRect(X, Y, c, c);
    s.save();
    var rr = mulberry32((x * 71 + y * 131) | 0);
    for (var j = 0; j < 16; j++) {
      s.fillStyle = 'rgba(0,0,0,' + (0.05 + rr() * 0.12).toFixed(2) + ')';
      s.fillRect(X + rr() * c, Y + rr() * c, 1.4, 1.4);
    }
    s.fillStyle = 'rgba(255,255,255,.035)';
    for (var j2 = 0; j2 < 8; j2++) s.fillRect(X + rr() * c, Y + rr() * c, 1.2, 1.2);
    s.restore();
  } else if (t === T_QUICK) {
    s.fillStyle = '#1B1F22'; s.fillRect(X, Y, c, c);
  } else if (t === T_LAVA) {
    s.fillStyle = '#170B07'; s.fillRect(X, Y, c, c);
  }
}
