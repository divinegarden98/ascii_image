(() => {
  'use strict';

  const CW = 7;
  const CH = 9;
  const RAMP = '.:-~+*!?7%80';
  const MAX_RIPPLES = 12;
  const MAX_DISPLACEMENT = 12;
  const MOTE_COUNT = 34;
  const MOTE_CHARS = ['.', '·', '*', '+', '~', '°'];
  const SPARK_CHARS = ['*', '+', '✦', '·', '°', '~'];
  const MOTE_COLORS = ['#ffe8c2', '#ffd4b8', '#fff4df', '#e3ecff', '#f7d8ff'];

  function decodeImg(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = (err) => reject(err);
      img.src = src;
    });
  }

  function tracePath(context, pts) {
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) {
        context.moveTo(pts[i][0], pts[i][1]);
      } else {
        context.lineTo(pts[i][0], pts[i][1]);
      }
    }
  }

  /**
   * Initialize the interactive ASCII portrait renderer on the current page's canvas.
   */
  window.initAsciiPortrait = function initAsciiPortrait(v) {
    const cv = document.getElementById('c');
    const ctx = cv.getContext('2d');
    const nextLink = document.getElementById('next-view');

    const sheet = document.createElement('canvas');
    const s = sheet.getContext('2d');

    const eyeCanvas = document.createElement('canvas');
    const g2 = eyeCanvas.getContext('2d', { willReadFrequently: true });

    const tmpCanvas = document.createElement('canvas');
    const tmpCtx = tmpCanvas.getContext('2d', { willReadFrequently: true });

    let isQuick = false;
    try {
      isQuick = location.hash === '#quick' || window.name === 'asciiQuick';
      if (window.name === 'asciiQuick') window.name = '';
      if (location.hash === '#quick' && history.replaceState) {
        history.replaceState(null, '', location.pathname + location.search);
      }
    } catch (_) {}

    let cells = [];
    let mouse = null;
    let t0 = null;
    let lastNow = null;
    let ripples = [];
    let motes = [];
    let sparks = [];
    let nextBlinkAt = -1;
    let blinkStart = -1;
    let blinkDur = 210;
    let doubleBlinkPending = false;
    let currentEyeImg = null;
    let lastHoverX = -999;
    let lastHoverY = -999;
    let lastHoverAt = 0;

    const rippleOut = { ox: 0, oy: 0, glow: 0, spread: 0 };

    function paint(cell, char, boost) {
      if (s.font !== cell.sheetFont) {
        s.font = cell.sheetFont;
      }
      s.fillStyle = cell.bg;
      s.fillRect(cell.x, cell.y, cell.w, cell.h);
      s.fillStyle =
        boost === 1
          ? cell.fg
          : `rgb(${Math.min(255, (cell.r * boost) | 0)},${Math.min(255, (cell.g * boost) | 0)},${Math.min(255, (cell.b * boost) | 0)})`;
      s.fillText(char, cell.x + cell.w / 2, cell.y + cell.h / 2);
    }

    function toCanvasPoint(e) {
      const b = cv.getBoundingClientRect();
      if (!b.width || !b.height || !cv.width || !cv.height) return null;
      return {
        x: ((e.clientX - b.left) * cv.width) / b.width,
        y: ((e.clientY - b.top) * cv.height) / b.height
      };
    }

    function toCanvas(zx, zy) {
      return [
        ((v.eyeOffsetX + zx / v.eyeZoom) * v.origCvW) / v.refW - v.cropOx,
        ((v.eyeOffsetY + zy / v.eyeZoom) * v.origCvH) / v.refH - v.cropOy
      ];
    }

    function toEyePx(cx, cy) {
      return [
        (((cx + v.cropOx) * v.refW) / v.origCvW - v.eyeOffsetX) * v.eyeZoom,
        (((cy + v.cropOy) * v.refH) / v.origCvH - v.eyeOffsetY) * v.eyeZoom
      ];
    }

    function initMotes() {
      motes = [];
      for (let i = 0; i < MOTE_COUNT; i++) {
        motes.push({
          x: Math.random() * cv.width,
          y: Math.random() * cv.height,
          vx: (Math.random() - 0.5) * 8,
          vy: -(6 + Math.random() * 14),
          baseVy: -(6 + Math.random() * 14),
          alpha: 0.14 + Math.random() * 0.34,
          size: 6 + ((Math.random() * 4) | 0),
          phase: Math.random() * Math.PI * 2,
          char: MOTE_CHARS[(Math.random() * MOTE_CHARS.length) | 0],
          color: MOTE_COLORS[(Math.random() * MOTE_COLORS.length) | 0]
        });
      }
    }

    function spawnClickSparkles(x, y) {
      const now = performance.now();
      for (let i = 0; i < 14; i++) {
        const angle = (i / 14) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
        const speed = 28 + Math.random() * 62;
        sparks.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 22,
          born: now,
          dur: 0.75 + Math.random() * 0.45,
          size: 7 + ((Math.random() * 4) | 0),
          char: SPARK_CHARS[(Math.random() * SPARK_CHARS.length) | 0],
          color: MOTE_COLORS[(Math.random() * MOTE_COLORS.length) | 0]
        });
      }
      if (sparks.length > 70) sparks.splice(0, sparks.length - 70);
    }

    function computeRipple(x, y, now, out) {
      let ox = 0;
      let oy = 0;
      let glow = 0;
      let spread = 0;

      for (let i = 0; i < ripples.length; i++) {
        const r = ripples[i];
        if (now < r.born) continue;
        const age = (now - r.born) / 1000;
        const progress = age / r.dur;
        if (progress >= 1) continue;

        const dx = x - r.x;
        const dy = y - r.y;
        const dist = Math.hypot(dx, dy);
        const radius = age * r.speed * (1 - 0.14 * progress);
        const u = (dist - radius) / r.band;
        if (Math.abs(u) >= 1) continue;

        const fade = Math.min(1, age / 0.06) * (1 - progress) ** 1.9;
        const env = (1 - u * u) ** 2;
        const wave = Math.cos(u * Math.PI * 1.45) * env * fade * r.strength;
        const radialScale = dist / Math.hypot(dist, 20);
        const nx = dist > 0 ? dx / dist : 0;
        const ny = dist > 0 ? dy / dist : 0;

        ox += nx * radialScale * wave * r.disp;
        oy += ny * radialScale * wave * r.disp;
        if (wave > 0) glow += wave * r.glowScale;
        spread += env * fade * r.strength;
      }

      const mag = Math.hypot(ox, oy);
      if (mag > MAX_DISPLACEMENT) {
        const clampScale = (MAX_DISPLACEMENT * Math.tanh(mag / MAX_DISPLACEMENT)) / mag;
        ox *= clampScale;
        oy *= clampScale;
      }

      out.ox = ox;
      out.oy = oy;
      out.glow = glow;
      out.spread = spread;
    }

    function pushRipple(r) {
      ripples.push(r);
      if (ripples.length > MAX_RIPPLES) {
        ripples.splice(0, ripples.length - MAX_RIPPLES);
      }
    }

    function addHoverWave(pt, now) {
      if (pt.x < 0 || pt.x > cv.width || pt.y < 0 || pt.y > cv.height) return;
      if (t0 === null || now - t0 < (isQuick ? 160 : 2400)) return;
      if (now - lastHoverAt < 48 || Math.hypot(pt.x - lastHoverX, pt.y - lastHoverY) < 24) return;

      lastHoverX = pt.x;
      lastHoverY = pt.y;
      lastHoverAt = now;

      pushRipple({
        x: pt.x,
        y: pt.y,
        strength: 0.48,
        speed: 205,
        band: 50,
        dur: 0.9,
        disp: 2.0,
        glowScale: 0.9,
        born: now
      });
    }

    function addClickWave(e) {
      const pt = toCanvasPoint(e);
      if (!pt) return;
      const now = performance.now();
      pushRipple({
        x: pt.x,
        y: pt.y,
        strength: 1.15,
        speed: 350,
        band: 72,
        dur: 1.25,
        disp: 4.2,
        glowScale: 1,
        born: now
      });
      pushRipple({
        x: pt.x,
        y: pt.y,
        strength: 0.62,
        speed: 270,
        band: 54,
        dur: 1.05,
        disp: 2.4,
        glowScale: 0.85,
        born: now + 110
      });
      spawnClickSparkles(pt.x, pt.y);
    }

    function computeBlinkShut(now) {
      if (nextBlinkAt < 0) {
        nextBlinkAt = now + 1200 + Math.random() * 1600;
      }
      if (blinkStart < 0 && now >= nextBlinkAt) {
        blinkStart = now;
        blinkDur = 210 + Math.random() * 45;
      }
      if (blinkStart < 0) return 0;

      const p = (now - blinkStart) / blinkDur;
      if (p >= 1) {
        blinkStart = -1;
        if (doubleBlinkPending) {
          doubleBlinkPending = false;
          nextBlinkAt = now + 150 + Math.random() * 90;
        } else {
          doubleBlinkPending = Math.random() < 0.22;
          nextBlinkAt = now + 1900 + Math.random() * 2900;
        }
        return 0;
      }

      return Math.sin(p * Math.PI);
    }

    function drawEyes(now, eyeRevealAlpha, eyeBreathY) {
      if (eyeRevealAlpha <= 0.01 || !currentEyeImg) return;

      const eyes = v.eyes;
      g2.drawImage(currentEyeImg, 0, 0, eyeCanvas.width, eyeCanvas.height);
      const shut = computeBlinkShut(now);

      for (let ei = 0; ei < eyes.length; ei++) {
        const eye = eyes[ei];
        let tx = 0;
        let ty = 0;

        if (mouse) {
          const [ex, ey] = toCanvas(eye.iris[0], eye.iris[1]);
          const dx = mouse.x - ex;
          const dy = mouse.y - (ey + eyeBreathY);
          const d = Math.hypot(dx, dy) || 1;
          const pull = Math.min(1, d / 220);
          tx = (dx / d) * pull * v.pullX(dx);
          ty = (dy / d) * pull * v.pullY;
        }

        eye.look[0] += (tx - eye.look[0]) * 0.18;
        eye.look[1] += (ty - eye.look[1]) * 0.18;
        const ix = eye.iris[0] + eye.look[0];
        const iy = eye.iris[1] + eye.look[1];

        g2.save();
        g2.beginPath();
        tracePath(g2, eye.up);
        for (let i = eye.low.length - 1; i >= 0; i--) {
          g2.lineTo(eye.low[i][0], eye.low[i][1]);
        }
        g2.clip();

        let minY = eye.up[0][1];
        let maxY = eye.low[0][1];
        for (let i = 1; i < eye.up.length; i++) minY = Math.min(minY, eye.up[i][1]);
        for (let i = 1; i < eye.low.length; i++) maxY = Math.max(maxY, eye.low[i][1]);
        const scleraGrad = g2.createLinearGradient(0, minY, 0, maxY);
        scleraGrad.addColorStop(0, '#908882');
        scleraGrad.addColorStop(0.45, '#aea7a1');
        scleraGrad.addColorStop(1, '#a39c96');
        g2.fillStyle = scleraGrad;
        g2.fillRect(0, 0, eyeCanvas.width, eyeCanvas.height);

        g2.fillStyle = '#1c1514';
        g2.beginPath();
        g2.arc(ix, iy, v.irisR, 0, Math.PI * 2);
        g2.fill();
        g2.fillStyle = '#100b0a';
        g2.beginPath();
        g2.arc(ix, iy, v.pupilR, 0, Math.PI * 2);
        g2.fill();
        g2.fillStyle = '#d8d2cc';
        g2.beginPath();
        g2.arc(ix + v.reflX, iy + v.reflY, v.reflR, 0, Math.PI * 2);
        g2.fill();
        g2.restore();

        g2.strokeStyle = '#331f1b';
        g2.lineCap = 'round';
        g2.lineJoin = 'round';
        g2.lineWidth = v.lidW;
        g2.beginPath();
        tracePath(g2, eye.up);
        g2.stroke();

        if (shut > 0.02) {
          const lid = eye.up.map((p, i) => [p[0], p[1] + (eye.low[i][1] - p[1]) * shut]);
          g2.fillStyle = '#9a6554';
          g2.beginPath();
          for (let i = 0; i < eye.up.length; i++) {
            const px = eye.up[i][0];
            const py = eye.up[i][1] - v.lidExtendY;
            if (i === 0) g2.moveTo(px, py);
            else g2.lineTo(px, py);
          }
          for (let i = lid.length - 1; i >= 0; i--) {
            g2.lineTo(lid[i][0], lid[i][1]);
          }
          g2.fill();
          g2.lineWidth = v.shutW;
          g2.beginPath();
          tracePath(g2, lid);
          g2.stroke();
        }
      }

      const W = v.eyeW;
      const H = v.eyeH;
      const boostTone = v.boostTone;

      ctx.save();
      ctx.font = v.eyeFont;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (let ei = 0; ei < eyes.length; ei++) {
        const eye = eyes[ei];
        const [cx, cy, rx, ry] = eye.area;
        const sx = Math.max(0, Math.floor(cx - rx));
        const sy = Math.max(0, Math.floor(cy - ry));
        const sw = Math.min(eyeCanvas.width, Math.ceil(cx + rx) + 1) - sx;
        const sh = Math.min(eyeCanvas.height, Math.ceil(cy + ry) + 1) - sy;
        const px = g2.getImageData(sx, sy, sw, sh).data;

        const [x0, y0] = toCanvas(cx - rx, cy - ry);
        const [x1, y1] = toCanvas(cx + rx, cy + ry);

        for (let y = y0; y < y1; y += H) {
          for (let x = x0; x < x1; x += W) {
            const u = ((x + W / 2 - x0) / (x1 - x0)) * 2 - 1;
            const vn = ((y + H / 2 - y0) / (y1 - y0)) * 2 - 1;
            const r2 = u * u + vn * vn;
            if (r2 > 1) continue;
            const edgeAlpha = (r2 > 0.82 ? Math.max(0, (1 - r2) / 0.18) : 1) * eyeRevealAlpha;

            const [epx, epy] = toEyePx(x + W / 2, y + H / 2);
            const zx = Math.min(sx + sw - 1, Math.max(sx, Math.round(epx)));
            const zy = Math.min(sy + sh - 1, Math.max(sy, Math.round(epy)));
            const i = ((zy - sy) * sw + (zx - sx)) * 4;
            const r = boostTone(px[i]);
            const gr = boostTone(px[i + 1]);
            const b = boostTone(px[i + 2]);

            let ox = 0;
            let oy = 0;
            let eyeGlow = 0;
            let pad = 0;
            if (ripples.length > 0) {
              computeRipple(x, y, now, rippleOut);
              ox = rippleOut.ox;
              oy = rippleOut.oy;
              eyeGlow = Math.min(1, rippleOut.glow * 0.45);
              pad = rippleOut.spread > 0.05 ? Math.min(1.4, rippleOut.spread * 1.1) : 0;
            }

            const drawX = x + ox;
            const drawY = y + eyeBreathY + oy;
            if (edgeAlpha < 1) ctx.globalAlpha = edgeAlpha;
            ctx.fillStyle = `rgb(${(r * 0.44) | 0},${(gr * 0.44) | 0},${(b * 0.44) | 0})`;
            ctx.fillRect(drawX - pad * 0.5, drawY - pad * 0.5, W + 0.3 + pad, H + 0.3 + pad);
            const glR = (r + (255 - r) * eyeGlow * 0.5) | 0;
            const glG = (gr + (255 - gr) * eyeGlow * 0.5) | 0;
            const glB = (b + (255 - b) * eyeGlow * 0.5) | 0;
            ctx.fillStyle = `rgb(${glR},${glG},${glB})`;
            const light = (0.299 * r + 0.587 * gr + 0.114 * b) / 255;
            const ch = RAMP[Math.min(RAMP.length - 1, (light ** 0.78 * RAMP.length) | 0)];
            ctx.fillText(ch, drawX + W / 2, drawY + H / 2);
            if (edgeAlpha < 1) ctx.globalAlpha = 1;
          }
        }
      }

      ctx.restore();
    }

    function updateAndDrawMotes(now, dt) {
      if (motes.length === 0) return;

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let lastSize = -1;

      for (let i = 0; i < motes.length; i++) {
        const m = motes[i];
        if (mouse) {
          const dx = m.x - mouse.x;
          const dy = m.y - mouse.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 8100 && d2 > 1) {
            const d = Math.sqrt(d2);
            const push = ((90 - d) / 90) * 65 * dt;
            m.vx += (dx / d) * push;
            m.vy += (dy / d) * push;
          }
        }

        m.vx *= Math.max(0, 1 - dt * 0.9);
        m.vy += (m.baseVy - m.vy) * Math.min(1, dt * 1.4);
        m.x += (m.vx + Math.sin(now * 0.00085 + m.phase) * 5.5) * dt;
        m.y += m.vy * dt;

        if (m.y < -12) {
          m.y = cv.height + 12;
          m.x = Math.random() * cv.width;
        } else if (m.y > cv.height + 12) {
          m.y = -12;
        }
        if (m.x < -12) m.x = cv.width + 12;
        else if (m.x > cv.width + 12) m.x = -12;

        const twinkle = 0.65 + 0.35 * Math.sin(now * 0.0022 + m.phase);
        if (m.size !== lastSize) {
          ctx.font = `bold ${m.size}px monospace`;
          lastSize = m.size;
        }
        ctx.globalAlpha = m.alpha * twinkle;
        ctx.fillStyle = m.color;
        ctx.fillText(m.char, m.x, m.y);
      }

      ctx.restore();
    }

    function updateAndDrawSparks(now, dt) {
      if (sparks.length === 0) return;

      sparks = sparks.filter((sp) => (now - sp.born) / 1000 < sp.dur);
      if (sparks.length === 0) return;

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let lastSize = -1;

      for (let i = 0; i < sparks.length; i++) {
        const sp = sparks[i];
        const age = Math.max(0, (now - sp.born) / 1000);
        const progress = age / sp.dur;
        sp.vx *= Math.max(0, 1 - dt * 1.8);
        sp.vy -= 18 * dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;

        if (sp.size !== lastSize) {
          ctx.font = `bold ${sp.size}px monospace`;
          lastSize = sp.size;
        }
        ctx.globalAlpha = Math.sin(Math.min(1, progress * 5) * Math.PI * 0.5) * (1 - progress) * 0.9;
        ctx.fillStyle = sp.color;
        ctx.fillText(sp.char, sp.x, sp.y);
      }

      ctx.restore();
    }

    function frame(now) {
      if (t0 === null) t0 = now;
      const dt = lastNow === null ? 0.016 : Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      const t = (now - t0) / 1000 + (isQuick ? 0.04 : 0);

      const coalesceDur = isQuick ? 0.16 : 1.25;
      const eyeStartAt = isQuick ? 0 : 2.95;
      const eyeFadeDur = isQuick ? 0.14 : 0.35;

      ctx.clearRect(0, 0, cv.width, cv.height);

      updateAndDrawMotes(now, dt);

      if (cells.length > 0) {
        for (let n = 0; n < 70; n++) {
          const c = cells[(Math.random() * cells.length) | 0];
          if (n < 9) {
            paint(c, RAMP[(Math.random() * RAMP.length) | 0], 1.32);
          } else {
            paint(c, c.char, 1);
          }
        }

        if (ripples.length > 0) {
          ripples = ripples.filter((r) => now < r.born || (now - r.born) / 1000 < r.dur);
        }

        const breathWave = Math.sin(t * 1.45);
        const hasRipples = ripples.length > 0;

        if (hasRipples) {
          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
        }

        for (let i = 0; i < cells.length; i++) {
          const c = cells[i];
          const k = Math.min(1, Math.max(0, (t - c.d) / coalesceDur));
          if (!k) continue;

          const e = isQuick ? 1 : 1 - (1 - k) ** 3;
          const revealAlpha = isQuick ? k : k < 0.45 ? k / 0.45 : 1;
          let ox = 0;
          let oy = breathWave * c.breathAmp;
          let glow = 0;
          let pad = 0;

          if (hasRipples) {
            computeRipple(c.x, c.y, now, rippleOut);
            ox += rippleOut.ox;
            oy += rippleOut.oy;
            glow = rippleOut.glow;
            pad = rippleOut.spread > 0.05 ? Math.min(2.2, rippleOut.spread * 1.8) : 0;
          }

          const x = c.sx + (c.x - c.sx) * e + ox;
          const y = c.sy + (c.y - c.sy) * e + oy;

          if (revealAlpha < 1) ctx.globalAlpha = revealAlpha;
          if (pad > 0) {
            ctx.drawImage(sheet, c.x, c.y, c.w, c.h, x - pad * 0.5, y - pad * 0.5, c.w + pad, c.h + pad);
          } else {
            ctx.drawImage(sheet, c.x, c.y, c.w, c.h, x, y, c.w, c.h);
          }
          if (revealAlpha < 1) ctx.globalAlpha = 1;

          if (glow > 0.08) {
            if (ctx.font !== c.sheetFont) ctx.font = c.sheetFont;
            ctx.globalAlpha = Math.min(0.62, glow * 0.44) * revealAlpha;
            ctx.fillStyle = c.hi;
            ctx.fillText(c.char, x + c.w / 2, y + c.h / 2);
            ctx.globalAlpha = 1;
          }
        }

        if (hasRipples) {
          ctx.restore();
        }

        const eyeRevealAlpha = Math.min(1, Math.max(0, (t - eyeStartAt) / eyeFadeDur));
        if (eyeRevealAlpha > 0.01 && currentEyeImg && currentEyeImg.complete && currentEyeImg.naturalWidth > 0) {
          drawEyes(now, eyeRevealAlpha, breathWave * 0.3);
        }
      }

      updateAndDrawSparks(now, dt);

      requestAnimationFrame(frame);
    }

    function addCellsFromImage(img, left, top, w, h, sheetFont, isFace) {
      tmpCanvas.width = img.width;
      tmpCanvas.height = img.height;
      tmpCtx.clearRect(0, 0, tmpCanvas.width, tmpCanvas.height);
      tmpCtx.drawImage(img, 0, 0);

      const p = tmpCtx.getImageData(0, 0, tmpCanvas.width, tmpCanvas.height).data;

      for (let y = 0; y < tmpCanvas.height; y++) {
        for (let x = 0; x < tmpCanvas.width; x++) {
          const i = (y * tmpCanvas.width + x) * 4;
          if (p[i + 3] < 128) continue;

          const targetX = left + x * w;
          const targetY = top + y * h;
          if (v.inFace) {
            const cx = isFace ? left + (x >> 1) * CW + CW / 2 : targetX + w / 2;
            const cy = isFace ? top + (y >> 1) * CH + CH / 2 : targetY + h / 2;
            if (v.inFace(cx, cy, cv.width, cv.height) !== isFace) continue;
          }

          const r = p[i];
          const gr = p[i + 1];
          const b = p[i + 2];
          const light = (0.299 * r + 0.587 * gr + 0.114 * b) / 255;
          const rampIdx = Math.min(RAMP.length - 1, (light ** 0.7 * RAMP.length) | 0);

          const nx = (targetX + w / 2) / cv.width;
          const ny = (targetY + h / 2) / cv.height;
          const origNy = v.faceSrc ? ny : (y + v.breathRowOffset) / v.breathOrigRows;

          let sx = targetX;
          let sy = targetY;
          let delay = 0;
          if (!isQuick) {
            const dxFace = (nx - v.faceFocus[0]) * v.faceWeightX;
            const dyFace = ny - v.faceFocus[1];
            const faceDist = Math.hypot(dxFace, dyFace);
            const angle = Math.atan2(dyFace, dxFace) + (Math.random() - 0.5) * 0.9 + 0.45;
            const mistSpread = (26 + faceDist * 145) * (0.65 + Math.random() * 0.7);
            sx = targetX + Math.cos(angle) * mistSpread;
            sy = targetY + Math.sin(angle) * mistSpread;
            delay = 0.12 + faceDist * 1.45 + Math.random() * 0.28;
          }

          const cell = {
            x: targetX,
            y: targetY,
            w,
            h,
            sheetFont,
            r,
            g: gr,
            b,
            bg: `rgb(${(r * 0.42) | 0},${(gr * 0.42) | 0},${(b * 0.42) | 0})`,
            fg: `rgb(${r},${gr},${b})`,
            hi: `rgb(${(r + (255 - r) * 0.52) | 0},${(gr + (255 - gr) * 0.52) | 0},${(b + (255 - b) * 0.52) | 0})`,
            char: RAMP[rampIdx],
            breathAmp: v.breathBaseAmp + 1.15 * Math.max(0, (origNy - v.breathTopCut) / (1 - v.breathTopCut)),
            sx,
            sy,
            d: delay
          };
          cells.push(cell);
          paint(cell, cell.char, 1);
        }
      }
    }

    cv.addEventListener('pointerdown', addClickWave);
    cv.addEventListener('dblclick', () => {
      if (!v.isFull) return;
      const zoomed = cv.classList.toggle('zoom');
      document.body.style.alignItems = zoomed ? 'flex-start' : 'center';
    });

    window.addEventListener('pointermove', (e) => {
      const pt = toCanvasPoint(e);
      if (pt) {
        mouse = pt;
        addHoverWave(pt, performance.now());
      }
    });
    document.addEventListener('pointerleave', () => {
      mouse = null;
    });
    window.addEventListener('pointercancel', () => {
      mouse = null;
    });
    window.addEventListener('blur', () => {
      mouse = null;
    });

    if (nextLink) {
      nextLink.addEventListener('click', () => {
        try {
          window.name = 'asciiQuick';
        } catch (_) {}
      });
    }

    window.addEventListener('keydown', (e) => {
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && nextLink) {
        e.preventDefault();
        try {
          window.name = 'asciiQuick';
        } catch (_) {}
        window.location.href = nextLink.getAttribute('href');
      }
    });

    const jobs = [decodeImg(v.photoSrc), decodeImg(v.eyesSrc)];
    if (v.faceSrc) jobs.push(decodeImg(v.faceSrc));

    Promise.all(jobs).then(([photoImg, eyesImg, faceImg]) => {
      currentEyeImg = eyesImg;
      cv.classList.toggle('portrait-full', Boolean(v.isFull));
      cv.width = sheet.width = photoImg.width * CW;
      cv.height = sheet.height = photoImg.height * CH;
      eyeCanvas.width = v.eyeCanvasW;
      eyeCanvas.height = v.eyeCanvasH;

      s.textAlign = 'center';
      s.textBaseline = 'middle';

      cells = [];
      addCellsFromImage(photoImg, 0, 0, CW, CH, 'bold 10px monospace', false);
      if (faceImg && v.faceBox) {
        addCellsFromImage(faceImg, v.faceBox.x, v.faceBox.y, CW / 2, CH / 2, 'bold 5px monospace', true);
      }

      initMotes();
      if (cells.length > 0) {
        requestAnimationFrame(frame);
      }
    });
  };
})();
