// The reactor orb. States: idle, listening, thinking, speaking. Colour follows the tier at work.
(function () {
  const canvas = document.getElementById('orb');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const css = getComputedStyle(document.documentElement);
  const col = (v, fb) => (css.getPropertyValue(v).trim() || fb);
  const COLORS = { 0: col('--ink', '#f2f8ff'), 1: col('--t1', '#8fd3ff'), 2: col('--t2', '#ffd27a'), 3: col('--t3', '#ff5c8a') };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let state = 'idle'; let tier = 1; let level = 0; let target = 0; let t = 0; let W = 0; let H = 0; let dpr = 1;

  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const motes = Array.from({ length: 48 }, () => ({ a: rnd() * Math.PI * 2, r: 1.05 + rnd() * 0.5, s: 0.1 + rnd() * 0.4, z: 0.6 + rnd() * 1.6 }));

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = Math.max(1, W * dpr); canvas.height = Math.max(1, H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (reduce) frame(0);
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);

  function rgba(hex, a) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }

  function frame(dt) {
    t += dt;
    const speed = { idle: 0.25, listening: 0.6, thinking: 2.2, speaking: 0.9 }[state];
    if (state === 'speaking' && !reduce) target = 0.35 + 0.35 * Math.abs(Math.sin(t * 7.3) * Math.sin(t * 2.1));
    if (state === 'thinking') target = 0.25 + 0.1 * Math.sin(t * 4);
    if (state === 'idle') target = 0.08 + 0.05 * Math.sin(t * 1.2);
    level += (target - level) * 0.15;
    const c = COLORS[tier] || COLORS[1];
    const cx = W / 2; const cy = H / 2; const R = Math.max(30, Math.min(W, H) * 0.34);
    ctx.clearRect(0, 0, W, H);

    // halo
    const halo = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.9);
    halo.addColorStop(0, rgba(c, 0.18 + level * 0.25)); halo.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, R * 1.9, 0, Math.PI * 2); ctx.fill();

    // tick ring
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * 0.05 * speed);
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2; const long = i % 6 === 0;
      ctx.strokeStyle = rgba(COLORS[0], long ? 0.55 : 0.22); ctx.lineWidth = long ? 2 : 1;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * R * 1.22, Math.sin(a) * R * 1.22);
      ctx.lineTo(Math.cos(a) * R * (long ? 1.32 : 1.27), Math.sin(a) * R * (long ? 1.32 : 1.27)); ctx.stroke();
    }
    ctx.restore();

    // segmented arcs, counter-rotating
    const arcs = [[1.1, 3, 0.6, 3], [0.98, 5, -0.9, 2], [0.86, 2, 1.4, 5]];
    for (const [rr, n, dir, w] of arcs) {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * dir * speed);
      ctx.strokeStyle = rgba(c, 0.85); ctx.lineWidth = w; ctx.lineCap = 'round';
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2; const len = (Math.PI * 2 / n) * (state === 'thinking' ? 0.55 + 0.3 * Math.sin(t * 3 + i) : 0.6);
        ctx.beginPath(); ctx.arc(0, 0, R * rr, a0, a0 + len); ctx.stroke();
      }
      ctx.restore();
    }

    // voice ring: a circle that ripples with the level
    ctx.beginPath();
    for (let i = 0; i <= 160; i++) {
      const a = (i / 160) * Math.PI * 2;
      const wobble = (state === 'listening' || state === 'speaking') ? level * 0.12 * (Math.sin(a * 6 + t * 6) + Math.sin(a * 11 - t * 9) * 0.5) : 0;
      const r = R * (0.72 + wobble);
      const x = cx + Math.cos(a) * r; const y = cy + Math.sin(a) * r;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.strokeStyle = rgba(COLORS[0], 0.7); ctx.lineWidth = 1.5; ctx.stroke();

    // core: base, shadow plane, light edge
    const core = R * (0.42 + level * 0.18);
    const g = ctx.createRadialGradient(cx - core * 0.25, cy - core * 0.3, core * 0.05, cx, cy, core);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.35, rgba(c, 0.95)); g.addColorStop(1, rgba(c, 0.15));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, core, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = rgba('#ffffff', 0.5); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, core, Math.PI * 1.1, Math.PI * 1.6); ctx.stroke();

    // motes
    for (const m of motes) {
      const a = m.a + t * m.s * speed * 0.6; const r = R * m.r;
      ctx.fillStyle = rgba(c, 0.35 + 0.4 * Math.sin(t + m.a) ** 2);
      ctx.beginPath(); ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.92, m.z, 0, Math.PI * 2); ctx.fill();
    }
  }

  let last = performance.now();
  function loop(now) { frame(Math.min(0.05, (now - last) / 1000)); last = now; requestAnimationFrame(loop); }
  resize();
  if (!reduce) requestAnimationFrame(loop);

  window.Orb = {
    setState(s, tr) { state = s; if (tr) tier = tr; if (reduce) frame(0); },
    setTier(tr) { tier = tr; if (reduce) frame(0); },
    setLevel(v) { target = Math.max(0, Math.min(1, v)); },
    get state() { return state; },
  };
})();
