import { useEffect, useRef } from 'react';
import { loginUrl, type ProviderId, type Providers } from '../api/auth';
import './login.css';

/**
 * Login de Tamaya. Animación "ocho cohetes": un cohete sube hasta el hueco del
 * logo y estalla en 8 cohetes que dibujan los rayos. Empieza de noche (oscuro) y
 * termina en el tema que el usuario tenga guardado; después queda el pulso.
 * El logo es SVG propio: punto central + 8 rayos con un punto en la punta.
 */

const ERRORS: Record<string, string> = {
  forbidden: 'Tu cuenta no tiene acceso a Tamaya.',
  denied: 'Cancelaste el inicio de sesión.',
  state: 'El intento de inicio de sesión caducó. Vuelve a intentarlo.',
  unverified: 'Tu cuenta no tiene un email verificado.',
  failed: 'No se pudo completar el inicio de sesión. Inténtalo de nuevo.',
};

const RAYS = Array.from({ length: 8 }, (_, k) => {
  const a = k * Math.PI / 4 - Math.PI / 2;
  return { a, c: Math.cos(a), s: Math.sin(a) };
});

const INK_LIGHT = '#0f172a';
const INK_DARK = '#f8fafc';
const K = 200 / 1400;          // unidades del SVG (-700..700) → px con el logo a 200px
const TB = 1.0;                // segundo en que el primer cohete llega y estalla
const TI = TB + 1.6;           // a partir de aquí, solo el pulso

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const outBack = (u: number) => { const c = 1.9; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); };
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a: string, b: string, u: number) => {
  const A = hex(a), B = hex(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * u)).join(',')})`;
};

interface Part {
  x: number; y: number; vx: number; vy: number; life: number; max: number;
  r: number; g: number; drag: number; col: string; to?: string;
}
interface RayEls { g: SVGGElement | null; line: SVGLineElement | null; dot: SVGCircleElement | null }

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.6-4.9H1.4v3.1A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.4 14.4a7.2 7.2 0 0 1 0-4.8V6.5H1.4a12 12 0 0 0 0 11l4-3.1z" />
      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.4 6.5l4 3.1C6.3 6.9 8.9 4.8 12 4.8z" />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2.17c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a10.9 10.9 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5z" />
    </svg>
  );
}

function setRay(
  els: RayEls, r: (typeof RAYS)[number],
  o: { len?: number; dot?: number; op?: number; col: string; sc?: number },
) {
  const len = o.len ?? 1;
  els.line?.setAttribute('x2', String(r.c * (96 + 474 * len)));
  els.line?.setAttribute('y2', String(r.s * (96 + 474 * len)));
  els.dot?.setAttribute('cx', String(r.c * (96 + 532 * len)));
  els.dot?.setAttribute('cy', String(r.s * (96 + 532 * len)));
  els.dot?.setAttribute('r', String(18 * (o.dot ?? 1)));
  els.line?.setAttribute('stroke', o.col);
  els.dot?.setAttribute('fill', o.col);
  if (els.g) {
    els.g.style.opacity = String(o.op ?? 1);
    els.g.setAttribute('transform', `scale(${o.sc ?? 1})`);
  }
}

export function Login({ providers, next }: { providers: Providers; next: string }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const logoRef = useRef<SVGSVGElement>(null);
  const groupRef = useRef<SVGGElement>(null);
  const centerRef = useRef<SVGCircleElement>(null);
  const rayRefs = useRef<RayEls[]>(RAYS.map(() => ({ g: null, line: null, dot: null })));

  const error = new URLSearchParams(window.location.search).get('error');
  const enabled = (['google', 'github'] as ProviderId[]).filter((p) => providers[p]);

  useEffect(() => {
    const root = rootRef.current, cv = canvasRef.current, logo = logoRef.current;
    const group = groupRef.current, center = centerRef.current;
    const cx = cv?.getContext('2d');
    if (!root || !cv || !logo || !group || !center || !cx) return;

    const centerEl: SVGCircleElement = center;
    const groupEl: SVGGElement = group;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isDarkTheme = () => document.documentElement.classList.contains('dark');
    const ink = () => (isDarkTheme() ? INK_DARK : INK_LIGHT);
    const finalLight = () => !isDarkTheme();

    let W = 0, H = 0, bx = 0, by = 0, raf = 0, last = 0;
    let mx = 0, my = 0, tx = 0, ty = 0;
    let burst = false, toneSet = false;
    const parts: Part[] = [];
    const arrived = RAYS.map(() => reduced);
    const t0 = performance.now();

    function layout() {
      const dpr = window.devicePixelRatio || 1;
      W = root!.clientWidth; H = root!.clientHeight;
      cv!.width = W * dpr; cv!.height = H * dpr;
      cx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      const rb = root!.getBoundingClientRect(), r = logo!.getBoundingClientRect();
      bx = r.left - rb.left + r.width / 2;
      by = r.top - rb.top + r.height / 2;
    }
    layout();

    const spawn = (p: Partial<Part>) => parts.push({ x: 0, y: 0, vx: 0, vy: 0, life: 1, max: 1, r: 2, g: 0, drag: 0, col: '#fff', ...p });
    const applyTone = () => root.classList.toggle('tl-light', finalLight());

    // Arranca de noche; con movimiento reducido salta directo al estado final.
    root.classList.remove('tl-light');
    if (reduced) applyTone();
    RAYS.forEach((r, i) => setRay(rayRefs.current[i], r, { op: 0, col: INK_DARK }));
    centerEl.setAttribute('r', '0');

    const onTheme = new MutationObserver(() => { if (toneSet) applyTone(); });
    onTheme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    const onMove = (e: PointerEvent) => {
      const r = logo.getBoundingClientRect();
      tx = e.clientX - (r.left + r.width / 2); ty = e.clientY - (r.top + r.height / 2);
    };
    const onResize = () => layout();
    window.addEventListener('pointermove', onMove);
    window.addEventListener('resize', onResize);

    function frame(now: number) {
      const t = reduced ? 99 : (now - t0) / 1000;
      const dt = Math.min(0.033, (now - (last || now)) / 1000);
      last = now;
      cx!.clearRect(0, 0, W, H);

      // --- cohete inicial: sube desde abajo hasta el hueco del logo ---
      if (t < TB) {
        const u = t / TB, e = 1 - Math.pow(1 - u, 2.2);
        const x = bx + Math.sin(u * 10) * 7 * (1 - u), y = H + 14 + (by - H - 14) * e;
        spawn({ x: x + rnd(-1.5, 1.5), y, vx: rnd(-14, 14), vy: rnd(20, 60), max: 0.55, life: 0.55, col: '#e5e7eb', r: rnd(1, 2) });
        cx!.fillStyle = '#fff'; cx!.shadowColor = '#fff'; cx!.shadowBlur = 14;
        cx!.beginPath(); cx!.arc(x, y, 3, 0, 6.283); cx!.fill(); cx!.shadowBlur = 0;
      } else if (!burst) {
        burst = true;
        if (!reduced) for (let i = 0; i < 18; i++) {
          const a = rnd(0, 6.283), v = rnd(40, 160);
          spawn({ x: bx, y: by, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 3, max: 0.6, life: 0.6, col: '#fff', r: 1.6 });
        }
      }

      // --- ocho cohetes dibujan los rayos ---
      const tb = t - TB;
      const col = ink();
      if (t < TI) {
        centerEl.setAttribute('r', String(tb > 0 ? 47 * clamp(outBack(clamp(tb / 0.4))) : 0));
        centerEl.setAttribute('fill', tb < 1.3 ? mix('#ffffff', col, clamp((tb - 0.9) / 0.4)) : col);
        if (tb > 0.85 && !toneSet) { toneSet = true; applyTone(); }   // de noche a tema final
        RAYS.forEach((r, i) => {
          const els = rayRefs.current[i];
          const u = clamp((tb - i * 0.06) / 0.55), e = 1 - Math.pow(1 - u, 3);
          if (tb < 0 || u <= 0) return setRay(els, r, { op: 0, col: '#fff' });
          if (u >= 1 && !arrived[i]) {
            arrived[i] = true;
            const px = bx + r.c * 628 * K, py = by + r.s * 628 * K;
            for (let k = 0; k < 16; k++) {
              const a = rnd(0, 6.283), v = rnd(40, 170);
              spawn({ x: px, y: py, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 3.2, g: 90, max: 0.8, life: 0.8, col: '#f59e0b', to: INK_LIGHT, r: rnd(1.2, 2.2) });
            }
          }
          const since = u >= 1 ? tb - (i * 0.06 + 0.55) : 0;
          const pop = u >= 1 ? 1 + 0.7 * Math.exp(-since * 9) : 1;
          const fade = u >= 1 ? clamp(since / 0.5) : 0;
          setRay(els, r, { len: e, dot: pop, op: 1, col: u < 1 ? '#fff' : mix('#ffffff', col, fade) });
          if (u < 1) {
            const hx = bx + r.c * (96 + 532 * e) * K, hy = by + r.s * (96 + 532 * e) * K;
            cx!.fillStyle = '#fff'; cx!.shadowColor = '#fff'; cx!.shadowBlur = 10;
            cx!.beginPath(); cx!.arc(hx, hy, 2.6, 0, 6.283); cx!.fill(); cx!.shadowBlur = 0;
            spawn({ x: hx, y: hy, vx: rnd(-12, 12), vy: rnd(-12, 12), max: 0.35, life: 0.35, col: '#e5e7eb', r: 1.4 });
          }
        });
      } else {
        // --- pulso final: respira y se estira hacia el cursor ---
        if (!toneSet) { toneSet = true; applyTone(); }
        mx += (tx - mx) * 0.08; my += (ty - my) * 0.08;
        const ca = Math.atan2(my, mx), cd = Math.min(1, Math.hypot(mx, my) / 400), tt = t - TI;
        centerEl.setAttribute('r', String(47 + Math.sin(tt * 2) * 5));
        centerEl.setAttribute('fill', col);
        RAYS.forEach((r, i) => {
          const near = Math.max(0, Math.cos(r.a - ca)) * cd * 0.18;
          setRay(rayRefs.current[i], r, { sc: 1 + Math.sin(tt * 1.6 - i * 0.8) * 0.04 + near, dot: 1 + near * 3, col });
        });
        groupEl.setAttribute('transform', `rotate(${Math.sin(tt * 0.4) * 3 + mx * 0.01})`);
      }

      // --- partículas ---
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.life -= dt;
        if (p.life <= 0) { parts.splice(i, 1); continue; }
        const dec = Math.exp(-p.drag * dt);
        p.vx *= dec; p.vy = p.vy * dec + p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
        const k = p.life / p.max;
        cx!.globalAlpha = clamp(k * 1.4);
        cx!.fillStyle = p.to ? mix(p.col, p.to, 1 - k) : p.col;
        cx!.beginPath(); cx!.arc(p.x, p.y, p.r, 0, 6.283); cx!.fill();
        cx!.globalAlpha = 1;
      }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      onTheme.disconnect();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  return (
    <div className="tl-root" ref={rootRef}>
      <canvas className="tl-canvas" ref={canvasRef} aria-hidden="true" />
      <main className="tl-main">
        <svg className="tl-logo" ref={logoRef} viewBox="-700 -700 1400 1400" role="img" aria-label="Logo de Tamaya">
          <g ref={groupRef}>
            <circle ref={centerRef} r="0" fill={INK_DARK} />
            {RAYS.map((r, i) => (
              <g key={i} ref={(el) => { rayRefs.current[i].g = el; }} style={{ opacity: 0 }}>
                <line ref={(el) => { rayRefs.current[i].line = el; }} x1={r.c * 96} y1={r.s * 96} x2={r.c * 570} y2={r.s * 570}
                      stroke={INK_DARK} strokeWidth="24" strokeLinecap="round" />
                <circle ref={(el) => { rayRefs.current[i].dot = el; }} cx={r.c * 628} cy={r.s * 628} r="18" fill={INK_DARK} />
              </g>
            ))}
          </g>
        </svg>
        <div className="tl-rest">
          <h1 className="tl-title">Tamaya</h1>
          <p className="tl-sub">Inicia sesión para continuar</p>
          <div className="tl-card">
            {error && <div className="tl-alert" role="alert">{ERRORS[error] ?? ERRORS.failed}</div>}
            {enabled.length === 0 ? (
              <p className="tl-empty">
                El acceso no está configurado. Define <code>ACCESS_GOOGLE</code> y/o <code>ACCESS_GITHUB</code> (y
                sus credenciales) en el <code>.env</code> del servidor.
              </p>
            ) : (
              <>
                {providers.google && (
                  <a className="tl-btn" href={loginUrl('google', next)}><GoogleIcon />Continuar con Google</a>
                )}
                {providers.github && (
                  <a className="tl-btn" href={loginUrl('github', next)}><GitHubIcon />Continuar con GitHub</a>
                )}
              </>
            )}
          </div>
          <small className="tl-note">Solo cuentas autorizadas pueden acceder.</small>
        </div>
      </main>
    </div>
  );
}
