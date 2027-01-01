/* ===================================================================
   模块 4：固定步长物理 / 碰撞检测 / 粒子与关卡状态机
   =================================================================== */
/* ---------- 游戏 ---------- */
var Game = {
  level: null, state: 'idle', elapsed: 0, deathT: 0,
  ball: { x: 0, y: 0, vx: 0, vy: 0 },
  gemsGot: 0, particles: [], portalCD: 0, alive: true,
  onWin: null, onDie: null,

  load: function (id, endlessN) {
    Snd.stopRoll();
    applyTuning();
    this.endlessN = endlessN || 0;
    this.level = this.endlessN ? generateEndless(this.endlessN) : generateLevel(id);
    var L = this.level;
    L.gems.forEach(function (g) { g.got = false; });
    L.checkpoints.forEach(function (c) { c.on = false; });
    for (var k in L.doors) L.doors[k].opened = false;
    for (var sk in L.shutters) L.shutters[sk]._h = undefined;
    L.plates.forEach(function (p) { p.on = false; });
    L.bumpers.forEach(function (bp) { bp.hit = 0; });
    L.movers.forEach(function (m) { m.px = m.x; m.py = m.y; });
    for (var rk in L.rub) L.rub[rk] = 1;
    L.broken = {};
    this.particles = [];
    this.gemsGot = 0;
    this.elapsed = 0;
    this.deathT = 0;
    this._resumeState = null;
    this.portalCD = 0;
    this.ball.x = L.spawn.x; this.ball.y = L.spawn.y;
    this.ball.vx = 0; this.ball.vy = 0;
    this.ball._crush = 0;
    this.checkpoint = { x: L.spawn.x, y: L.spawn.y };
    this.state = 'ready';
    Input.beginLearn();       /* 开场卡期间平均采样握姿，球此时不动 */
    Render.measure();
    Render.buildStatic();
  },
  start: function () {
    this.state = 'playing';
    this.elapsed = 0;
    this._resumeState = null;
    Snd.stopRoll();
    Input.endLearn();         /* 定稿零点，游戏过程中绝不再改 */
  },
  pause: function () {
    if (this.state === 'playing' || this.state === 'dying' || this.state === 'ready') {
      this._resumeState = this.state;
      this.state = 'paused';
      Snd.stopRoll();
    }
  },
  resume: function () {
    if (this.state === 'paused') {
      this.state = this._resumeState || 'playing';
      this._resumeState = null;
    }
  },

  tileAt: function (x, y) {
    var L = this.level, cx = Math.floor(x), cy = Math.floor(y);
    if (cx < 0 || cy < 0 || cx >= L.cols || cy >= L.rows) return T_FLOOR;
    return L.tiles[cy * L.cols + cx];
  },
  shutterClosed: function (o) {
    var p = (this.elapsed + o.phase) % o.period;
    return p < o.period * 0.5;
  },
  solidFull: function (cx, cy) {
    var L = this.level;
    if (cx < 0 || cy < 0 || cx >= L.cols || cy >= L.rows) return true;
    var i = cy * L.cols + cx;
    var dr = L.doors[i];
    if (dr) return !dr.opened;
    if (L.grid[i] === 1) {
      if (L.broken && L.broken[i]) return false;
      return true;
    }
    var sh = L.shutters[i];
    if (sh && this.shutterClosed(sh)) {
      if (Math.floor(this.ball.x) === cx && Math.floor(this.ball.y) === cy) return false;
      return true;
    }
    return false;
  },
  gravityAt: function (x, y) {
    var L = this.level;
    for (var i = 0; i < L.gravs.length; i++) {
      var g = L.gravs[i];
      if (x >= g.x && x <= g.x + g.w && y >= g.y && y <= g.y + g.h) return g;
    }
    return null;
  },

  step: function (dt) {
    if (!this.level) return;
    if (this.state !== 'playing' && this.state !== 'dying') return;
    var L = this.level, b = this.ball;
    this.elapsed += dt;
    this.updateParticles(dt);
    if (this.state === 'dying') {
      this.deathT += dt;
      if (this.deathT > 1.15) this.respawn();
      return;
    }

    var ax = 0, ay = 0;
    var gz = this.gravityAt(b.x, b.y);
    if (gz) {
      /* 重力区：方向锁定，但保留 45% 的倾斜控制，避免被顶死在岔口 */
      ax = gz.dx * gz.a + Input.ax * 0.45;
      ay = gz.dy * gz.a + Input.ay * 0.45;
      /* 防呆：被重力区顶在墙上时把球送出去，避免永久卡死 */
      this._gzT = (this._gzT || 0) + dt;
      if (this._gzT > 2.2) {
        var spd0 = Math.hypot(b.vx, b.vy);
        if (spd0 < 0.25) { this.ejectZone(gz); this._gzT = 0; return; }
      }
    } else { ax = Input.ax; ay = Input.ay; this._gzT = 0; }

    var tile = this.tileAt(b.x, b.y);
    var damp = tile === T_ICE ? DAMP.ice : tile === T_SAND ? DAMP.sand : tile === T_QUICK ? DAMP.quick : DAMP.floor;
    var roll = tile === T_ICE ? ROLL.ice : tile === T_SAND ? ROLL.sand : ROLL.floor;

    /* 流沙 */
    if (tile === T_QUICK) {
      var ccx = Math.floor(b.x) + .5, ccy = Math.floor(b.y) + .5;
      var dxq = ccx - b.x, dyq = ccy - b.y, dq = Math.hypot(dxq, dyq);
      if (dq > 0.02) { ax += dxq / dq * 3.0; ay += dyq / dq * 3.0; }
    }
    /* 磁铁 */
    for (var i = 0; i < L.magnets.length; i++) {
      var m = L.magnets[i];
      var dxm = m.x - b.x, dym = m.y - b.y, dm = Math.hypot(dxm, dym);
      if (dm < m.radius && dm > 0.18) {
        var f = m.strength * (1 - dm / m.radius) * m.pol;
        ax += dxm / dm * f; ay += dym / dm * f;
      }
    }
    /* 风扇：按格子坐标判定，与绘制的 3×3 区域一致 */
    var fbx = Math.floor(b.x), fby = Math.floor(b.y);
    for (var f2 = 0; f2 < L.fans.length; f2++) {
      var fn = L.fans[f2];
      if (fbx >= fn.x && fbx < fn.x + fn.w && fby >= fn.y && fby < fn.y + fn.h) {
        ax += fn.dx * 3; ay += fn.dy * 3;
      }
    }
    /* 加速带 */
    for (var b2 = 0; b2 < L.boosters.length; b2++) {
      var bo = L.boosters[b2];
      if (Math.abs(b.x - bo.x) < 0.55 && Math.abs(b.y - bo.y) < 0.55) {
        ax += bo.dx * 6; ay += bo.dy * 6;
      }
    }

    /* 反向制动：球正朝一个方向滚、玩家往反方向拉时，先给一段制动加成。
       顺向时完全不介入，所以不影响"一倾斜就滚"的顺滑，只让换向更干脆。 */
    var vdot = b.vx * ax + b.vy * ay;
    if (vdot < -0.05) {
      ax *= 1.6; ay *= 1.6;
      damp *= 1.8;
    }

    b.vx += ax * dt; b.vy += ay * dt;
    var f3 = Math.exp(-damp * dt);
    b.vx *= f3; b.vy *= f3;
    var sp = Math.hypot(b.vx, b.vy);
    if (sp > 1e-5) {
      var ns = Math.max(0, sp - roll * dt);
      b.vx *= ns / sp; b.vy *= ns / sp;
      sp = ns;
    }
    if (sp > VMAX) { b.vx *= VMAX / sp; b.vy *= VMAX / sp; sp = VMAX; }
    if (sp < 0.015 && Math.hypot(ax, ay) < 0.05) { b.vx = 0; b.vy = 0; sp = 0; }
    /* 低速且玩家已回正时快速收敛，避免球以极低速无限" creeping" 停不干净。
       高速段完全不介入，顺滑的滑行手感保留。 */
    if (sp > 0 && sp < 0.4 && Math.hypot(ax, ay) < 0.4) {
      b.vx *= 0.80; b.vy *= 0.80;
    }

    b.x += b.vx * dt; b.y += b.vy * dt;
    /* 滚动角：滚过的弧长 / 半径，用来转动球面纹理 */
    b.rotX = (b.rotX || 0) + b.vy * dt / R;
    b.rotY = (b.rotY || 0) + b.vx * dt / R;
    this.collide(dt);
    this.collideMovers(dt);
    this.collideBumpers();
    this.portalCD = Math.max(0, this.portalCD - dt);

    /* 洞口吸附 */
    var dxh = L.hole.x - b.x, dyh = L.hole.y - b.y, dh = Math.hypot(dxh, dyh);
    if (dh < 1.3 && dh > 0.001) {
      var pull = 2.0 * (1 - dh / 1.3);
      b.vx += dxh / dh * pull * dt * 6; b.vy += dyh / dh * pull * dt * 6;
    }
    if (dh < HOLE_R) { this.win(); return; }

    /* 宝石 */
    for (var g3 = 0; g3 < L.gems.length; g3++) {
      var gem = L.gems[g3];
      if (gem.got) continue;
      if (Math.hypot(gem.x - b.x, gem.y - b.y) <= GEM_R) {
        gem.got = true; this.gemsGot++;
        Snd.gem(); haptic(12);
        this.burst(gem.x, gem.y, '#E8B44A', 9, 1.6);
        if (this.onGem) this.onGem(this.gemsGot, L.gems.length);
      }
    }
    /* 检查点 */
    for (var c2 = 0; c2 < L.checkpoints.length; c2++) {
      var cp = L.checkpoints[c2];
      if (!cp.on && Math.hypot(cp.x - b.x, cp.y - b.y) < 0.55) {
        cp.on = true; this.checkpoint = { x: cp.x, y: cp.y };
        this.burst(cp.x, cp.y, '#7BE08B', 7, 1.2);
        Snd.tone(660, .14, 'sine', .14, 0);
      }
    }
    /* 压力板 */
    for (var p3 = 0; p3 < L.plates.length; p3++) {
      var pl = L.plates[p3];
      var inside = Math.hypot(pl.x - b.x, pl.y - b.y) < 0.44;
      if (inside && !pl.on) {
        pl.on = true;
        var dr2 = L.doors[pl.door];
        if (dr2) dr2.opened = true;
        Snd.tone(520, .14, 'square', .1, 0);
        haptic(10);
        this.burst(pl.x, pl.y, '#5FB6CC', 6, 1.2);
      }
    }
    /* 传送门 */
    if (L.portals.length && this.portalCD <= 0) {
      for (var p4 = 0; p4 < L.portals.length; p4++) {
        var po = L.portals[p4];
        if (Math.hypot(po.ax - b.x, po.ay - b.y) < 0.45) {
          this.port(po.bx, po.by); break;
        }
        if (Math.hypot(po.bx - b.x, po.by - b.y) < 0.45) {
          this.port(po.ax, po.ay); break;
        }
      }
    }
    /* 熔岩 */
    if (this.tileAt(b.x, b.y) === T_LAVA) { this.die('lava'); return; }

    Snd.roll(sp, tile === T_ICE);
  },
  ejectZone: function (gz) {
    var b = this.ball, L = this.level;
    for (var step = 1.2; step >= 0.4; step -= 0.4) {
      var nx = b.x + gz.dx * step, ny = b.y + gz.dy * step;
      var cx = Math.floor(nx), cy = Math.floor(ny);
      if (cx < 1 || cy < 1 || cx > L.cols - 2 || cy > L.rows - 2) continue;
      if (this.solidFull(cx, cy)) continue;
      if (L.tiles[cy * L.cols + cx] === T_LAVA) continue;
      b.x = nx; b.y = ny; b.vx = gz.dx * 1.2; b.vy = gz.dy * 1.2;
      this.burst(nx, ny, '#5FB6CC', 8, 1.4);
      return;
    }
  },
  port: function (x, y) {
    var b = this.ball;
    this.burst(b.x, b.y, '#5FB6CC', 10, 1.8);
    b.x = x; b.y = y;
    this.portalCD = 0.55;
    this.burst(x, y, '#5FB6CC', 10, 1.8);
    Snd.tone(420, .16, 'sine', .16, 0, 900);
    haptic(14);
  },
  collide: function (dt) {
    var L = this.level, b = this.ball, r = R;
    var maxImpact = 0;
    for (var iter = 0; iter < 2; iter++) {
      var x0 = Math.floor(b.x - r) - 1, x1 = Math.floor(b.x + r) + 1;
      var y0 = Math.floor(b.y - r) - 1, y1 = Math.floor(b.y + r) + 1;
      for (var cy = y0; cy <= y1; cy++) for (var cx = x0; cx <= x1; cx++) {
        if (!this.solidFull(cx, cy)) continue;
        var qx = clamp(b.x, cx, cx + 1), qy = clamp(b.y, cy, cy + 1);
        var dx = b.x - qx, dy = b.y - qy, d2 = dx * dx + dy * dy;
        if (d2 >= r * r) continue;
        var nx, ny, pen;
        if (d2 > 1e-9) {
          var d = Math.sqrt(d2); nx = dx / d; ny = dy / d; pen = r - d;
        } else {
          var l = b.x - cx, rr = cx + 1 - b.x, tp = b.y - cy, bt = cy + 1 - b.y;
          var mm = Math.min(l, rr, tp, bt);
          if (mm === l) { nx = -1; ny = 0; pen = l + r; }
          else if (mm === rr) { nx = 1; ny = 0; pen = rr + r; }
          else if (mm === tp) { nx = 0; ny = -1; pen = tp + r; }
          else { nx = 0; ny = 1; pen = bt + r; }
        }
        b.x += nx * pen; b.y += ny * pen;
        var vn = b.vx * nx + b.vy * ny;
        if (vn < 0) {
          var impact = -vn;
          if (impact > maxImpact) maxImpact = impact;
          /* 碎石：速度 > 6 格/s 撞碎 */
          if (L.rub[cy * L.cols + cx] === 1 && impact > 6) {
            if (!L.broken) L.broken = {};
            L.broken[cy * L.cols + cx] = 1;
            L.rub[cy * L.cols + cx] = 0;
            this.burst(cx + .5, cy + .5, '#8A9298', 12, 2.4);
            Render.shake = Math.max(Render.shake, 5);
            haptic(26); Snd.hit(0.9);
            Render.buildStatic();
          } else if (impact > 0.45) {
            /* 真正撞上墙：反弹 + 一次性切向摩擦 */
            b.vx -= (1 + REST) * vn * nx;
            b.vy -= (1 + REST) * vn * ny;
            var tx = -ny, ty = nx;
            var vt = b.vx * tx + b.vy * ty;
            var nvt = vt * (1 - WFRIC);
            b.vx += (nvt - vt) * tx; b.vy += (nvt - vt) * ty;
          } else {
            /* 贴墙 / 沿墙滑行：只吃掉法向速度，切向速度原样保留。
               以前这里每帧都乘一次 0.85 摩擦，球一碰墙就被吸住。 */
            b.vx -= vn * nx;
            b.vy -= vn * ny;
          }
        }
      }
    }
    if (maxImpact > 0.6) this.onImpact(maxImpact);
  },
  collideMovers: function (dt) {
    var L = this.level, b = this.ball, r = R;
    for (var i = 0; i < L.movers.length; i++) {
      var m = L.movers[i];
      var u = 0.5 - 0.5 * Math.cos((this.elapsed + m.phase) / m.period * 6.2832);
      m.px = m.x + m.dx * u;
      m.py = m.y + m.dy * u;
      var hw = 0.5, hh = 0.5;
      var qx = clamp(b.x, m.px - hw, m.px + hw), qy = clamp(b.y, m.py - hh, m.py + hh);
      var dx = b.x - qx, dy = b.y - qy, d2 = dx * dx + dy * dy;
      if (d2 < r * r) {
        var pen = 0;
        if (d2 > 1e-9) {
          var d = Math.sqrt(d2), nx = dx / d, ny = dy / d; pen = r - d;
          b.x += nx * pen; b.y += ny * pen;
          var vn = b.vx * nx + b.vy * ny;
          if (vn < 0) { b.vx -= (1 + 0.4) * vn * nx; b.vy -= (1 + 0.4) * vn * ny; }
        } else {
          var lft = b.x - (m.px - hw), rgt = (m.px + hw) - b.x;
          var top = b.y - (m.py - hh), bot = (m.py + hh) - b.y;
          var mn = Math.min(lft, rgt, top, bot);
          if (mn === lft) { b.x = m.px - hw - r; if (b.vx > 0) b.vx = 0; }
          else if (mn === rgt) { b.x = m.px + hw + r; if (b.vx < 0) b.vx = 0; }
          else if (mn === top) { b.y = m.py - hh - r; if (b.vy > 0) b.vy = 0; }
          else { b.y = m.py + hh + r; if (b.vy < 0) b.vy = 0; }
          pen = mn + r;
        }
        /* 深度重叠才判定挤压（防止贴住平台即死） */
        if (pen > 0.26) {
          b._crush = (b._crush || 0) + dt;
          if (b._crush > 0.7) { this.die('crush'); return; }
        } else b._crush = 0;
      } else b._crush = 0;
    }
  },
  collideBumpers: function () {
    var L = this.level, b = this.ball;
    for (var i = 0; i < L.bumpers.length; i++) {
      var bp = L.bumpers[i];
      var dx = b.x - bp.x, dy = b.y - bp.y;
      var rr = R + bp.r;
      var d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr) continue;
      var d = Math.sqrt(d2), nx, ny;
      if (d > 1e-6) { nx = dx / d; ny = dy / d; }
      else {
        var sp0 = Math.hypot(b.vx, b.vy);
        if (sp0 > 1e-6) { nx = -b.vx / sp0; ny = -b.vy / sp0; }
        else { nx = 0; ny = -1; }
      }
      b.x = bp.x + nx * rr; b.y = bp.y + ny * rr;
      var vn = b.vx * nx + b.vy * ny;
      if (vn < 0) {
        var impact = -vn;
        b.vx -= (1 + 0.8) * vn * nx;
        b.vy -= (1 + 0.8) * vn * ny;
        bp.hit = 1;
        if (impact > 0.35) {
          var power = clamp(impact / VMAX, 0, 1);
          Snd.hit(power);
          haptic(impact < 3 ? 10 : 20);
          Render.shake = Math.max(Render.shake, power * 4.5);
        }
      }
    }
  },
  onImpact: function (impact) {
    var power = clamp(impact / VMAX, 0, 1);
    var ms = impact < 3 ? 8 : (impact < 6 ? 16 : 28);
    haptic(ms);
    Snd.hit(power);
    Render.shake = Math.max(Render.shake, power * 4.5);
  },
  die: function (why) {
    if (this.state !== 'playing') return;
    this.state = 'dying';
    this.deathT = 0;
    this._resumeState = null;
    this.ball._crush = 0;
    Snd.stopRoll();
    this.burst(this.ball.x, this.ball.y, '#D24A32', 14, 3.2);
    Snd.die(); haptic(30);
    Render.shake = 7;
    if (this.onDie) this.onDie();
  },
  respawn: function () {
    var b = this.ball;
    b.x = this.checkpoint.x; b.y = this.checkpoint.y;
    b.vx = 0; b.vy = 0; b._crush = 0;
    this.portalCD = 0.4;
    this.state = 'playing';
    this._resumeState = null;
    this.burst(b.x, b.y, '#8E9AA1', 8, 1.4);
  },
  win: function () {
    if (this.state !== 'playing') return;
    this.state = 'won';
    this._resumeState = null;
    Snd.stopRoll();
    var L = this.level;
    var allGem = L.gems.length === 0 || this.gemsGot === L.gems.length;
    var stars = 1;
    if (this.elapsed <= L.par) stars = 2;
    if (this.elapsed <= L.par && allGem) stars = 3;
    if (L.gems.length === 0 && this.elapsed <= L.par) stars = 3;
    this.burst(L.hole.x, L.hole.y, '#7BE08B', 16, 2.6);
    Snd.hole(); haptic(20);
    if (this.onWin) this.onWin(stars, this.elapsed);
  },
  burst: function (x, y, color, n, sp) {
    if (Save.d.settings.reduce) n = Math.ceil(n * 0.4);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * 6.2832, v = (0.4 + Math.random()) * sp;
      this.particles.push({
        x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        life: 0.5 + Math.random() * 0.6, max: 1.1, color: color, size: 0.04 + Math.random() * 0.06,
        g: 0.6
      });
    }
  },
  updateParticles: function (dt) {
    for (var i = this.particles.length - 1; i >= 0; i--) {
      var p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vx *= 0.94; p.vy *= 0.94; p.vy += p.g * dt * 0.2;
    }
  },
  drawParticles: function (ctx, c) {
    for (var i = 0; i < this.particles.length; i++) {
      var p = this.particles[i];
      ctx.globalAlpha = clamp(p.life / 0.7, 0, 1);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(Render.X(p.x), Render.Y(p.y), p.size * c * 1.6, 0, 6.2832);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
};
