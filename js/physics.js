/* Vault Rider - bike physics.
 * The bike is one rigid body. Two wheels collide with the terrain using
 * impulses (no springs), so the contact is stiff and stable at a fixed step.
 * Pure math, no DOM.
 */
(function (global) {
  'use strict';

  var CFG = {
    G: 1400,            // gravity (px/s^2)
    WB: 96,             // wheel base (px)
    R: 21,              // wheel radius (px)
    MU: 1.35,           // tire grip
    ENGINE: 2300,       // engine push (px/s^2)
    BRAKE: 2400,        // brake force (px/s^2)
    REVERSE: 700,       // slow reverse push (px/s^2)
    MAX_SPEED: 780,     // engine push fades to zero at this speed
    WHEELIE: 78000,     // torque that lifts the front wheel under gas
    WHEELIE_LIMIT: -0.22, // do not push the front wheel higher than this
    LEAN_TORQUE: 36000, // rider lean torque
    INV_I: 1 / 2400,    // inverse moment of inertia (mass = 1)
    AIR_DRAG: 0.10,
    HEAD_F: 8,          // rider head offset forward from center
    HEAD_U: 62,         // rider head offset up from center
    HEAD_R: 10,         // rider head radius
    MAX_OMEGA: 13,
    MAX_SPEED_ABS: 1400,
    ROLLING: 0.02       // rolling resistance factor
  };

  var FIXED_DT = 1 / 180;

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function BikePhysics(terrain) {
    this.terrain = terrain;
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.angle = 0;
    this.av = 0;
    this.crashed = false;
    this.rearGrounded = false;
    this.frontGrounded = false;
    this.wheelSpin = 0;
    this.airTime = 0;
    this.landingImpact = 0;
    this._wasGrounded = false;
  }

  BikePhysics.prototype.reset = function (x, y) {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.angle = 0;
    this.av = 0;
    this.crashed = false;
    this.rearGrounded = false;
    this.frontGrounded = false;
    this.wheelSpin = 0;
    this.airTime = 0;
    this.landingImpact = 0;
    this._wasGrounded = false;
  };

  BikePhysics.prototype.step = function (dt, input) {
    if (this.crashed) return;

    var t = this.terrain;
    var fx = Math.cos(this.angle);
    var fy = Math.sin(this.angle);
    var ux = Math.sin(this.angle);
    var uy = -Math.cos(this.angle);

    var gas = input.gas ? 1 : 0;
    var brake = input.brake ? 1 : 0;
    var lean = (input.leanForward ? 1 : 0) - (input.leanBack ? 1 : 0);

    var half = CFG.WB * 0.5;
    var wheels = [-half, half];
    var contactSpeed = 0;
    var grounded = 0;
    var rearContact = false;
    var frontContact = false;
    var i, off, rx, ry, wx, wy, h, s, inv, nx, ny, pen;

    // 1) Find contacts with the terrain.
    for (i = 0; i < 2; i++) {
      off = wheels[i];
      rx = fx * off;
      ry = fy * off;
      wx = this.x + rx;
      wy = this.y + ry;
      h = t.heightAt(wx);
      s = t.slopeAt(wx);
      inv = 1 / Math.sqrt(1 + s * s);
      nx = s * inv;
      ny = -inv;
      pen = CFG.R - (h - wy) * inv;
      if (pen > 0) {
        grounded++;
        if (i === 0) rearContact = true;
        else frontContact = true;
      }
    }

    // 2) Body forces and control torques -> velocity.
    this.vy += CFG.G * dt;
    this.vx -= this.vx * CFG.AIR_DRAG * dt;
    this.vy -= this.vy * CFG.AIR_DRAG * dt;

    if (rearContact && gas && this.angle > CFG.WHEELIE_LIMIT) {
      this.av -= CFG.WHEELIE * CFG.INV_I * dt;
    }
    if (lean !== 0) {
      this.av += lean * CFG.LEAN_TORQUE * CFG.INV_I * (grounded ? 0.55 : 1) * dt;
    }

    // 3) Contact impulses: first pass resolves normal + drive, second cleans up.
    for (var iter = 0; iter < 2; iter++) {
      for (i = 0; i < 2; i++) {
        off = wheels[i];
        rx = fx * off;
        ry = fy * off;
        wx = this.x + rx;
        wy = this.y + ry;
        h = t.heightAt(wx);
        s = t.slopeAt(wx);
        inv = 1 / Math.sqrt(1 + s * s);
        nx = s * inv;
        ny = -inv;
        pen = CFG.R - (h - wy) * inv;
        if (pen <= 0) continue;

        var tx = inv;
        var ty = s * inv;

        // Normal impulse.
        var rvx = this.vx - this.av * ry;
        var rvy = this.vy + this.av * rx;
        var vn = rvx * nx + rvy * ny;
        var jn = 0;
        if (vn < 0) {
          var rn = rx * ny - ry * nx;
          jn = -vn / (1 + rn * rn * CFG.INV_I);
          this.vx += jn * nx;
          this.vy += jn * ny;
          this.av += (rx * (jn * ny) - ry * (jn * nx)) * CFG.INV_I;
          if (vn < contactSpeed) contactSpeed = vn;
        }

        // Drive / brake impulse on the first pass only.
        if (iter === 0 && jn > 0) {
          rvx = this.vx - this.av * ry;
          rvy = this.vy + this.av * rx;
          var vt = rvx * tx + rvy * ty;
          var want = 0;
          if (i === 0 && gas) {
            want += CFG.ENGINE * dt * Math.max(0, 1 - Math.max(0, this.vx) / CFG.MAX_SPEED);
          }
          if (brake) {
            want -= (vt > 25 ? CFG.BRAKE : CFG.REVERSE) * dt;
          }
          want -= vt * CFG.ROLLING * dt;

          var maxF = CFG.MU * jn;
          var jt = clamp(want, -maxF, maxF);
          if (jt !== 0) {
            this.vx += jt * tx;
            this.vy += jt * ty;
            this.av += (rx * (jt * ty) - ry * (jt * tx)) * CFG.INV_I;
          }
        }
      }
    }

    // 4) Damping, clamps, integration.
    var damp = grounded ? 2.2 : 0.35;
    this.av *= Math.max(0, 1 - damp * dt);
    this.av = clamp(this.av, -CFG.MAX_OMEGA, CFG.MAX_OMEGA);

    var sp = Math.hypot(this.vx, this.vy);
    if (sp > CFG.MAX_SPEED_ABS) {
      var sc = CFG.MAX_SPEED_ABS / sp;
      this.vx *= sc;
      this.vy *= sc;
    }

    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.angle += this.av * dt;

    // 5) Position correction so wheels do not sink into the ground.
    fx = Math.cos(this.angle);
    fy = Math.sin(this.angle);
    for (i = 0; i < 2; i++) {
      off = wheels[i];
      rx = fx * off;
      ry = fy * off;
      wx = this.x + rx;
      wy = this.y + ry;
      h = t.heightAt(wx);
      s = t.slopeAt(wx);
      inv = 1 / Math.sqrt(1 + s * s);
      nx = s * inv;
      ny = -inv;
      pen = CFG.R - (h - wy) * inv;
      if (pen > 0.02) {
        var push = (pen - 0.02) * 0.7;
        this.x += nx * push;
        this.y += ny * push;
      }
    }

    // 6) Landing detection for dust and camera shake.
    this.landingImpact = 0;
    if (grounded > 0) {
      if (!this._wasGrounded && this.airTime > 0.12) {
        this.landingImpact = -contactSpeed;
      }
      this.airTime = 0;
      this._wasGrounded = true;
    } else {
      this.airTime += dt;
      this._wasGrounded = false;
    }

    // 7) Wheel spin for drawing only.
    var spin = this.vx / CFG.R;
    if (rearContact && gas) spin += 16;
    this.wheelSpin += spin * dt;

    this.rearGrounded = rearContact;
    this.frontGrounded = frontContact;

    // Keep the bike inside the world on the left side.
    if (this.x < 40) {
      this.x = 40;
      if (this.vx < 0) this.vx = 0;
    }

    // 8) Crash when the rider's head touches the ground.
    var hx = this.x + fx * CFG.HEAD_F + ux * CFG.HEAD_U;
    var hy = this.y + fy * CFG.HEAD_F + uy * CFG.HEAD_U;
    if (hy + CFG.HEAD_R > t.heightAt(hx)) {
      this.crashed = true;
      this.vx = 0;
      this.vy = 0;
      this.av = 0;
    }
  };

  var api = { BikePhysics: BikePhysics, CFG: CFG, FIXED_DT: FIXED_DT };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    global.VaultPhysics = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
