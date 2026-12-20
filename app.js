const prefersReducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/* ======================================================================== */
/* The dithered field                                                        */
/*                                                                           */
/* The silhouette is traced from the reference layout: a solid black pixel    */
/* mass over the right and bottom of the page, with holes and islands. Every  */
/* cell carries a small registration tick. A restrained white character trail */
/* follows the cursor path, with Bayer dithering and a gradual fade behind it. */
/* ======================================================================== */

const FIELD_ROWS = [
  '.................###.....................',
  '..................#......................',
  '.........................................',
  '.........................................',
  '....................................#....',
  '...............................#...##..#.',
  '...............................######..##',
  '................................####.#.##',
  '................................###.#####',
  '................................####..###',
  '...................#......##...##########',
  '...................#.####################',
  '..................##..###################',
  '..................#######################',
  '.........###.....########################',
  '.........#.#.############################',
  '..#.#..####.#######################.#####',
  '######.#############################.###.',
  '#####.#############################..#...',
  '###############################.##.......',
  '################################.........',
  '###################.#########............',
  '####################.#####.#.............',
  '##################.#.#.##.##.............',
  '#####################.##.##..............',
  '#####################.###.#..............'
];

const FIELD_COLS = FIELD_ROWS[0].length;
const INK = '#111109';
const PAPER = '#f4f3ee';

/* Ordered-dither threshold matrix (Bayer 4×4, values 0..15). A cell's light
   level is compared against the threshold at its position, so flat mid-tones
   become a regular pattern of characters instead of a smooth wash. */
const BAYER4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

/* A restrained, conventional ASCII density ramp, from sparse to dense. */
const FIELD_GLYPHS = ' .:-=+*#%@';
const FIELD_TRAIL_MS = 760;

function mountField(canvas, host) {
  const context = canvas.getContext('2d');
  const layer = document.createElement('canvas');

  let width = 0;
  let height = 0;
  let cell = 34;
  let cols = 0;
  let rows = 0;
  let filled = null;
  let heat = null;
  let dpr = 1;

  const trail = [];
  let frame = 0;
  let busy = false;
  let hasHeat = false;

  function isFilled(col, row) {
    const gx = clamp(Math.round((col / Math.max(1, cols - 1)) * (FIELD_COLS - 1)), 0, FIELD_COLS - 1);
    const gy = clamp(Math.round((row / Math.max(1, rows - 1)) * (FIELD_ROWS.length - 1)), 0, FIELD_ROWS.length - 1);
    return FIELD_ROWS[gy][gx] === '#';
  }

  function rebuild() {
    const rect = host.getBoundingClientRect();
    width = Math.max(1, Math.round(rect.width));
    height = Math.max(1, Math.round(rect.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    cell = clamp(Math.round(width / (FIELD_COLS * 1.4)), 12, 34);
    cols = Math.ceil(width / cell);
    rows = Math.ceil(height / cell);

    filled = new Uint8Array(cols * rows);
    heat = new Float32Array(cols * rows);
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        filled[row * cols + col] = isFilled(col, row) ? 1 : 0;
      }
    }

    drawLayer();
    paint();
  }

  /* The still mass — solid cells and registration ticks — is drawn once into an
     offscreen canvas; every frame only the pixels near the pointer are redrawn. */
  function drawLayer() {
    layer.width = canvas.width;
    layer.height = canvas.height;
    const context2d = layer.getContext('2d');
    context2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    context2d.clearRect(0, 0, width, height);

    context2d.fillStyle = INK;
    for (let row = 0; row < rows; row += 1) {
      const y = row * cell;
      for (let col = 0; col < cols; col += 1) {
        if (filled[row * cols + col]) context2d.fillRect(col * cell, y, cell, cell);
      }
    }

    for (let row = 0; row <= rows; row += 1) {
      for (let col = 0; col <= cols; col += 1) {
        const onBlack = filled[clamp(row, 0, rows - 1) * cols + clamp(col, 0, cols - 1)] === 1;
        context2d.fillStyle = onBlack ? 'rgba(244, 243, 238, 0.22)' : 'rgba(17, 17, 9, 0.13)';
        context2d.fillRect(col * cell - 1.5, row * cell - 1.5, 3, 3);
      }
    }
  }

  function paint() {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(layer, 0, 0);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);

    // The white character trail is the light source; no radial halo or cursor
    // spot. A fixed ASCII ramp and Bayer threshold keep its texture coherent.
    if (hasHeat) {
      context.font = `${Math.max(7, Math.round(cell * 0.72))}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      for (let row = 0; row < rows; row += 1) {
        const y = row * cell;
        for (let col = 0; col < cols; col += 1) {
          const index = row * cols + col;
          if (!filled[index]) continue;
          const level = heat[index];
          if (level < 0.015) continue;
          const x = col * cell;
          const bayer = BAYER4[(row % 4) * 4 + (col % 4)] / 15;
          const value = clamp(level + (bayer - 0.5) * 0.16, 0, 1);
          const glyph = FIELD_GLYPHS[Math.round(value * (FIELD_GLYPHS.length - 1))];
          // Keep the underlying tile and registration marks untouched; the
          // glyph itself fades in gently instead of flashing a whole bright cell.
          context.globalAlpha = clamp(Math.pow(level, 1.15) * 0.62, 0, 0.62);
          context.fillStyle = PAPER;
          context.fillText(glyph, x + cell / 2, y + cell / 2 + 1);
          context.globalAlpha = 1;
        }
      }
    }

  }

  function recordTrailPoint(x, y, now) {
    const previous = trail[trail.length - 1];
    if (!previous || now - previous.time > FIELD_TRAIL_MS) {
      trail.length = 0;
      trail.push({ x, y, time: now });
      return;
    }

    const distance = Math.hypot(x - previous.x, y - previous.y);
    const minSpacing = Math.max(2.5, cell * 0.18);
    if (distance < minSpacing) return;

    // Interpolate long pointer jumps so a quick flick leaves a continuous line.
    const steps = Math.ceil(distance / Math.max(3, cell * 0.32));
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      trail.push({
        x: previous.x + (x - previous.x) * t,
        y: previous.y + (y - previous.y) * t,
        time: previous.time + (now - previous.time) * t,
      });
    }
    if (trail.length > 80) trail.splice(0, trail.length - 80);
  }

  function updateHeat(now) {
    while (trail.length && now - trail[0].time > FIELD_TRAIL_MS) trail.shift();
    const radius = cell * 1.65;
    let energy = 0;

    for (let row = 0; row < rows; row += 1) {
      const cy = row * cell + cell / 2;
      for (let col = 0; col < cols; col += 1) {
        const index = row * cols + col;
        let target = 0;
        if (filled[index] && trail.length) {
          const cx = col * cell + cell / 2;
          if (trail.length === 1) {
            const point = trail[0];
            const age = clamp(1 - (now - point.time) / FIELD_TRAIL_MS, 0, 1);
            const distance = Math.hypot(cx - point.x, cy - point.y);
            target = Math.pow(clamp(1 - distance / radius, 0, 1), 2) * age;
          } else {
            for (let i = 1; i < trail.length; i += 1) {
              const a = trail[i - 1];
              const b = trail[i];
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const lengthSq = dx * dx + dy * dy;
              const t = lengthSq ? clamp(((cx - a.x) * dx + (cy - a.y) * dy) / lengthSq, 0, 1) : 0;
              const distance = Math.hypot(cx - (a.x + dx * t), cy - (a.y + dy * t));
              const age = clamp(1 - (now - b.time) / FIELD_TRAIL_MS, 0, 1);
              const strength = Math.pow(clamp(1 - distance / radius, 0, 1), 2) * age;
              if (strength > target) target = strength;
            }
          }
        }

        const current = heat[index];
        heat[index] = current + (target - current) * (target > current ? 0.3 : 0.085);
        energy += heat[index];
      }
    }
    return energy;
  }

  function loop(now) {
    frame = 0;
    const energy = updateHeat(now);
    hasHeat = energy > 0.02;
    paint();
    if (!prefersReducedMotion && (trail.length || energy > 0.05)) {
      frame = requestAnimationFrame(loop);
      busy = true;
    } else {
      busy = false;
    }
  }

  function wake() {
    if (busy || frame) return;
    frame = requestAnimationFrame(loop);
    busy = true;
  }

  function trackPointer(event) {
    const rect = host.getBoundingClientRect();
    recordTrailPoint(event.clientX - rect.left, event.clientY - rect.top, performance.now());
    wake();
  }

  host.addEventListener('pointermove', trackPointer, { passive: true });
  host.addEventListener('pointerdown', trackPointer, { passive: true });
  host.addEventListener('pointerleave', () => {
    if (prefersReducedMotion) {
      trail.length = 0;
      heat.fill(0);
      hasHeat = false;
      paint();
    } else {
      wake();
    }
  });

  if ('ResizeObserver' in window) {
    let resizeFrame = 0;
    new ResizeObserver(() => {
      if (resizeFrame) cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => { resizeFrame = 0; rebuild(); });
    }).observe(host);
  } else {
    window.addEventListener('resize', rebuild);
  }

  rebuild();
}

/* ======================================================================== */
/* The dithered handoff                                                      */
/*                                                                           */
/* The bridge band between the intro and the notes dissolves the ink mass    */
/* into paper with a per-cell random threshold — the dizzy dither mode of    */
/* the plates — over a slowly waving density, so the fade stays organic at   */
/* every scale and its edge wanders like the field's silhouette. A single    */
/* editorial marquee drifts through the solid band at a steady crawl that    */
/* answers to scroll velocity.                                               */
/* ======================================================================== */

function mountBridge(canvas, host) {
  const context = canvas.getContext('2d');
  const marquee = host.querySelector('.bridge-marquee');
  const track = host.querySelector('.bridge-marquee__track');

  /* The drifting line speaks the edition's motif, one phrase per note. */
  if (track && track.childElementCount === 0) {
    const seq = STORIES
      .map((story) => `${escapeHTML(story.verb ? `Make it ${story.verb}` : 'Make it.')}<i class="bridge-marquee__sep"></i>`)
      .join('');
    track.innerHTML = `<span class="bridge-marquee__seq">${seq}</span><span class="bridge-marquee__seq">${seq}</span>`;
  }

  let width = 0;
  let height = 0;
  let dpr = 1;

  function paint() {
    const rect = host.getBoundingClientRect();
    width = Math.max(1, Math.round(rect.width));
    height = Math.max(1, Math.round(rect.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);

    const cell = width < 700 ? 8 : 12;
    const cols = Math.ceil(width / cell);
    const rows = Math.ceil(height / cell);
    const topRows = Math.max(4, Math.round(rows * .22));
    const bottomRows = Math.max(6, Math.round(rows * .45));
    const solidRows = Math.max(4, rows - topRows - bottomRows);

    /* Density per cell: a short ramp up from a light spray (so the seam under
       the hero's jagged silhouette never shows a hard edge), a solid band that
       carries the marquee, then a long ramp down — the exhale into paper.
       A slow two-axis wave rides on top so the dissolve edge wanders like the
       field's own silhouette. Cells are chosen with a per-cell random threshold
       — the plates' dizzy mode — because ordered matrices band into stripes on
       a flat ramp, while scatter keeps the fade organic at every density. */
    const densityAt = (col, row) => {
      if (row >= topRows && row < topRows + solidRows) return 1;
      const base = row < topRows
        ? .28 + .72 * ((row + .5) / topRows)
        : Math.max(0, 1 - (row - topRows - solidRows + .5) / bottomRows);
      const wave = Math.sin(col * .19 + row * .11) * Math.cos(col * .083 - row * .16);
      return clamp(base + wave * .15, 0, 1);
    };

    const hashAt = (col, row) => {
      let h = (Math.imul(col, 374761393) + Math.imul(row, 668265263)) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    };

    context.fillStyle = INK;
    for (let row = 0; row < rows; row += 1) {
      const y = row * cell;
      for (let col = 0; col < cols; col += 1) {
        if (hashAt(col, row) < densityAt(col, row)) context.fillRect(col * cell, y, cell, cell);
      }
    }

    /* Registration ticks across the solid band, drawn like the field's own. */
    context.fillStyle = 'rgba(244, 243, 238, 0.22)';
    for (let row = topRows; row <= topRows + solidRows; row += 1) {
      for (let col = 0; col <= cols; col += 1) {
        context.fillRect(col * cell - 1.5, row * cell - 1.5, 3, 3);
      }
    }

    if (marquee) marquee.style.top = `${Math.round((topRows + solidRows / 2) * cell)}px`;
  }

  let resizeFrame = 0;
  const rebuild = () => {
    if (resizeFrame) cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => { resizeFrame = 0; paint(); });
  };
  new ResizeObserver(rebuild).observe(host);
  window.addEventListener('resize', rebuild);
  paint();

  if (!track || prefersReducedMotion) return;

  let offset = 240;
  let lastTime = 0;
  let lastScrollY = window.scrollY;
  let velocity = 0;
  let running = false;

  function step(now) {
    if (!running) return;
    const delta = lastTime ? Math.min(.05, (now - lastTime) / 1000) : 1 / 60;
    lastTime = now;
    const scrollY = window.scrollY;
    const instant = (scrollY - lastScrollY) / delta;
    lastScrollY = scrollY;
    velocity += (instant - velocity) * Math.min(1, delta * 5);
    offset += (26 + clamp(velocity * .32, -260, 260)) * delta;
    const half = track.scrollWidth / 2;
    if (half > 1) {
      offset = ((offset % half) + half) % half;
      track.style.transform = `translate3d(${-offset}px, 0, 0)`;
    }
    requestAnimationFrame(step);
  }

  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && !running) {
      running = true;
      lastTime = 0;
      lastScrollY = window.scrollY;
      requestAnimationFrame(step);
    } else if (!entry.isIntersecting) {
      running = false;
    }
  }).observe(host);
}

/* ======================================================================== */
/* The closing scene                                                         */
/*                                                                           */
/* The footer ends on a printed landscape: an island horizon drawn one cell  */
/* at a time — drifting dithered clouds and a pale sun over three hill       */
/* washes, the front one as solid as the field above. The wordmark lives     */
/* between the canvases so the hills roll over it, and the whole scene       */
/* materialises like a print developing when it first enters the viewport.   */
/* ======================================================================== */

function mountFooterScene(host) {
  const skyCanvas = host.querySelector('.footer-sky');
  const backCanvas = host.querySelector('.footer-land-back');
  const frontCanvas = host.querySelector('.footer-land-front');
  if (!skyCanvas || !backCanvas || !frontCanvas) return;
  const sky = skyCanvas.getContext('2d');
  const landBack = backCanvas.getContext('2d');
  const landFront = frontCanvas.getContext('2d');

  let width = 0;
  let height = 0;
  let dpr = 1;
  let cell = 10;
  let reveal = prefersReducedMotion ? 1 : 0;
  let revealStart = 0;
  let drift = 0;
  let progress = 0;
  let visible = false;
  let frame = 0;

  const CLOUDS = [
    { y: .13, span: .23, speed: 7, seed: 11 },
    { y: .27, span: .3, speed: 5, seed: 47 },
    { y: .4, span: .26, speed: 9, seed: 83 },
    { y: .2, span: .18, speed: 4, seed: 29 }
  ];

  function hashAt(col, row) {
    let h = (Math.imul(col, 374761393) + Math.imul(row, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  /* Silhouette height for each hill layer, as a fraction of the scene. */
  const hillAt = (t, layer) => {
    if (layer === 0) return .52 + Math.sin(t * 5.1 + 1.2) * .075 + Math.sin(t * 11.7 + 4) * .03;
    if (layer === 1) return .64 + Math.sin(t * 6.4 + 3.6) * .085 + Math.sin(t * 15.1) * .025;
    return .79 + Math.sin(t * 4.2 + 2.6) * .07 + Math.sin(t * 12.9 + 5.4) * .025;
  };

  function cloudDensity(x, y) {
    let density = 0;
    for (const cloud of CLOUDS) {
      const span = cloud.span * width;
      const cx = (((cloud.seed * 61 + drift * cloud.speed * .0022) % 1) + 1) % 1;
      const px = cx * (width + span * 2) - span;
      const dx = (x - px) / span;
      const dy = (y - cloud.y * height) / (span * .3);
      const reach = 1 - (dx * dx + dy * dy);
      if (reach > 0) density = Math.max(density, reach * reach * .62);
    }
    return density;
  }

  function paintSky() {
    skyCanvas.width = Math.round(width * dpr);
    skyCanvas.height = Math.round(height * dpr);
    skyCanvas.style.width = `${width}px`;
    skyCanvas.style.height = `${height}px`;
    sky.setTransform(dpr, 0, 0, dpr, 0, 0);
    sky.clearRect(0, 0, width, height);
    const cols = Math.ceil(width / cell);
    const rows = Math.ceil((height * .62) / cell);
    const sunX = width * .78;
    const sunY = height * (.22 + progress * -.03);
    const sunR = Math.min(width, height) * .085;
    sky.fillStyle = INK;
    for (let row = 0; row < rows; row += 1) {
      const y = row * cell;
      for (let col = 0; col < cols; col += 1) {
        const x = col * cell;
        let density = cloudDensity(x, y + progress * 12);
        const sunDistance = Math.hypot(x - sunX, y - sunY) / sunR;
        if (sunDistance < 1.2) {
          const disc = sunDistance > 1 ? 0 : (1 - sunDistance * sunDistance) * .26;
          const rim = sunDistance > .82 && sunDistance < 1.04 ? .18 : 0;
          density = Math.max(density, disc + rim);
        }
        if (density > 0 && hashAt(col, row) < density * reveal) sky.fillRect(x, y, cell, cell);
      }
    }
  }

  function paintLand(target, canvasEl, layers) {
    canvasEl.width = Math.round(width * dpr);
    canvasEl.height = Math.round(height * dpr);
    canvasEl.style.width = `${width}px`;
    canvasEl.style.height = `${height}px`;
    target.setTransform(dpr, 0, 0, dpr, 0, 0);
    target.clearRect(0, 0, width, height);
    const cols = Math.ceil(width / cell);
    const rows = Math.ceil(height / cell);
    const rates = [.3, .62, 1];
    const densities = [.34, .6, 1];
    target.fillStyle = INK;
    for (const layer of layers) {
      const lift = progress * 46 * rates[layer];
      for (let col = 0; col < cols; col += 1) {
        const x = col * cell;
        const edge = hillAt(x / width, layer) * height - lift;
        for (let row = 0; row < rows; row += 1) {
          const y = row * cell;
          const depth = (y - edge) / cell;
          if (depth < -3) continue;
          let density = densities[layer];
          if (depth < 0) {
            /* Soft, dithered rim above the silhouette. */
            density = densities[layer] * (1 + depth / 3) * .55;
          } else if (layer === 2 && depth < 3) {
            density = .55 + depth * .15;
          }
          if (density <= 0) continue;
          if (hashAt(col, row) < density * reveal) target.fillRect(x, y, cell, cell);
        }
      }
    }
  }

  function paint() {
    paintSky();
    paintLand(landBack, backCanvas, [0, 1]);
    paintLand(landFront, frontCanvas, [2]);
  }

  function rebuild() {
    const rect = host.getBoundingClientRect();
    width = Math.max(1, Math.round(rect.width));
    height = Math.max(1, Math.round(rect.height));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    cell = width < 700 ? 8 : 10;
    paint();
  }

  function loop(now) {
    if (!visible) { frame = 0; return; }
    if (reveal < 1) {
      if (!revealStart) revealStart = now;
      const eased = Math.min(1, (now - revealStart) / 1200);
      reveal = 1 - Math.pow(1 - eased, 3);
      paint();
    } else if (!prefersReducedMotion) {
      drift = (now / 1000) % 1e4;
      paintSky();
    }
    frame = requestAnimationFrame(loop);
  }

  new ResizeObserver(() => rebuild()).observe(host);
  rebuild();

  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible && !frame) frame = requestAnimationFrame(loop);
  }, { threshold: .01 }).observe(host);

  /* Parallax: the scene settles as the page scrolls past it. */
  let scrollQueued = false;
  window.addEventListener('scroll', () => {
    if (scrollQueued || prefersReducedMotion) return;
    scrollQueued = true;
    requestAnimationFrame(() => {
      scrollQueued = false;
      const rect = host.getBoundingClientRect();
      progress = clamp(1 - rect.top / window.innerHeight, 0, 1);
      if (visible && reveal >= 1) paint();
    });
  }, { passive: true });
}

/* ======================================================================== */
/* Notes — image-led index, cursor preview, and fullscreen editorial stories */
/* ======================================================================== */

const PRESS_LINKS = [
  { label: '« C’est impossible d’étudier dans ces conditions »', outlet: 'Libération', url: 'https://www.liberation.fr/societe/education/cest-impossible-detudier-dans-ces-conditions-aux-antilles-les-lyceens-rejoignent-la-contestation-20261006_2BRFUJ5Z75FYJE25GXAFSYETO4/' },
  { label: 'Les cours reprennent, les revendications persistent', outlet: 'Outre-mer La 1ère', url: 'https://la1ere.franceinfo.fr/guadeloupe/mobilisation-lyceenne-en-guadeloupe-les-cours-reprennent-mais-les-revendications-persistent-1747383.html' },
  { label: 'Des situations diverses dans les établissements', outlet: 'Outre-mer La 1ère', url: 'https://la1ere.franceinfo.fr/guadeloupe/mobilisation-lyceenne-en-guadeloupe-des-situations-diverses-entre-defile-tensions-fermetures-et-reprise-des-cours-1746141.html' },
  { label: 'Le mouvement gagne du terrain en Guadeloupe', outlet: 'France-Antilles', url: 'https://www.guadeloupe.franceantilles.fr/actualite/education/mobilisation-lyceenne-le-mouvement-gagne-du-terrain-en-guadeloupe-1095184.php' },
  { label: 'Plusieurs établissements bloqués', outlet: 'RCI', url: 'https://rci.fm/guadeloupe/infos/Education/Mobilisation-lyceenne-en-Guadeloupe-plusieurs-etablissements-bloques-des-centaines' },
  { label: 'La colère des lycéens entendue par le recteur', outlet: 'Ouest-France', url: 'https://www.ouest-france.fr/education/la-chaleur-dans-les-classes-les-sargasses-qui-rendent-malade-le-recteur-de-guadeloupe-face-a-la-colere-des-lyceens-531a209c-c464-11f1-b3a8-1120a69ac78a' },
  { label: 'Mobilisation et soutien des enseignants', outlet: 'ETV', url: 'https://www.etv.gp/tv/guadeloupe-mobilisation-lyceenne-en-guadeloupe-entre-tensions-et-soutien-des-enseignants/' },
];

const STORIES = [
  {
    id: 'fawe-bim', verb: 'fast.', title: 'FAWE-BIM', summary: 'WorldEdit and FastAsyncWorldEdit, rebuilt for Fabric.', category: 'Open source · Minecraft', year: '2026',
    deck: 'The complete WorldEdit and FastAsyncWorldEdit command set, rebuilt as one standalone Fabric mod.',
    visualTone: 'fawe', visualMark: 'FAWE\nBIM', visualCaption: 'WorldEdit, but in mods',
    sections: [
      {
        label: '01 / The brief', heading: 'Every command you already know, with zero stubs',
        paragraphs: [
          'FAWE-BIM carries the whole editing vocabulary that builders rely on — WorldEdit 7.3.17 and FastAsyncWorldEdit — as a single Fabric mod for Minecraft 1.21.10. All 255 upstream command names, 300 registered spellings across // and /, are implemented with their real arguments, switches, masks and patterns: //set, //replace, //copy, //paste, //stack, //brush, //schem, /tool, /history, /snapshot, /anvil and the rest.',
          'No plugin loader, no server software fork, no placeholder commands that answer politely and do nothing. It runs in singleplayer worlds and on dedicated servers alike — and on a server, vanilla clients can join directly, see live selection dimensions above the hotbar and follow /cui particle outlines without installing anything.'
        ],
        quote: 'A command that answers politely while the engine logs the failure it did not expect is a defect, and the sweep names the command that caused it.',
        links: [
          { label: 'FAWE-BIM on Modrinth', url: 'https://modrinth.com/mod/fawe-bim' },
          { label: 'Source on GitHub', url: 'https://github.com/MaxLananas/FAWE-ButInMods' }
        ]
      },
      {
        label: '02 / The engine', heading: 'Built for multi-million-block edits',
        paragraphs: [
          'Block writes collect into per-chunk buffers of palette-packed 16³ sections and flush to the world one chunk at a time, with lighting and neighbour updates deferred until the operation completes. The history keeps a ChangeSet packed per cell — a 12-bit cell and a 20-bit state — so undo and rollback stay affordable even on enormous edits.',
          'The hot path avoids per-cell object allocation and repeated world reads: states a flush replaced are kept between flushes instead of allocating two 98k-reference arrays per chunk, and the light-cell array is built once per adapter rather than once per click. Small decisions, one and a half megabytes less garbage per chunk.'
        ],
        note: 'Engine tests run in the same Gradle invocation as the build — 35 test classes covering the parsers of patterns and masks, biome cells and history.'
      },
      {
        label: '03 / The proof', heading: 'CI drives 512 commands over rcon',
        paragraphs: [
          'The audit of the 26.2 line was replayed on the 1.21.10 port: the build boots the game with the mod inside and drives every registered command over rcon — the commands, their combinations, their refusals, and the counts that must be exactly right: a 16×16×16 selection holds 4096 blocks. The sweep reads the server log while it runs and fails on the first unexpected stack trace.',
          'It caught the bugs a builder would have felt first: //count refusing to run without a mask even though the mask is optional, pattern and mask parsers swallowing every runtime failure into a plain syntax error, and flushes re-allocating work they had already done. The whole run — build, server up in sixteen seconds, full sweep — finishes in under three minutes on a warm cache.'
        ]
      },
      {
        label: '04 / The lineage', heading: 'Standing on two open-source projects',
        paragraphs: [
          'FAWE-BIM reimplements the command set, syntax and editing workflow pioneered by two GPL-3.0 projects and would not exist without them: WorldEdit by sk89q, EngineHub and contributors, and FastAsyncWorldEdit by IntellectualSites and contributors. The mod is free software under the GNU GPL v3.0 — modpacks are welcome, as long as WorldEdit is not installed alongside it.',
          'To be precise about what this is: an unofficial reimplementation, independent and not affiliated with, endorsed by or supported by EngineHub or IntellectualSites. The credit belongs upstream; the port is mine.'
        ],
        links: [
          { label: 'Release FAWE-BIM 1.2.1', url: 'https://github.com/MaxLananas/FAWE-ButInMods/releases/tag/v1.2.1' }
        ],
        note: 'Install: Fabric Loader 0.17.3+, Fabric API 0.136.0+1.21.10, Java 21. Mod Menu is optional and opens the in-game settings screen — configuration applies immediately, with zero restarts.'
      }
    ]
  },
  {
    id: 'student-mobilisation', verb: 'beautiful.', title: 'La voix des élèves', summary: 'Ce que représenter les élèves m’a appris sur l’écoute et l’action.', category: 'Vie lycéenne · Guadeloupe', year: '2026', lang: 'fr',
    deck: 'Ce que représenter les élèves m’a appris sur l’écoute, la persévérance et l’action.',
    visualTone: 'students', visualMark: 'LA VOIX\nDES ÉLÈVES', visualCaption: 'Témoignage à la première personne',
    sections: [
      {
        label: '01 / Le contexte', heading: 'Quand les salles de classe deviennent invivables',
        paragraphs: [
          'Automne 2026 en Guadeloupe : la chaleur dans les classes, les sargasses qui rendent malade, des conditions d’étude impossibles — le mot est de Libération. Les lycéens se mobilisent, les cours reprennent parfois, les revendications persistent, et la mobilisation gagne du terrain d’un établissement à l’autre. Pour notre communauté scolaire, il s’agissait de faire entendre la voix de près de 900 élèves.',
          'Ce texte est un témoignage à la première personne, pas un reportage. Je raconte ce que j’ai vécu en représentant les élèves de mon lycée pendant cette séquence : les assemblées, les négociations, les moments de tension et les reprises de cours.'
        ],
        note: 'Les faits d’actualité sont documentés par les sept articles de presse rassemblés plus bas ; mon rôle est de témoigner, pas de les réécrire.'
      },
      {
        label: '02 / Le rôle', heading: 'Représenter, c’est d’abord écouter',
        paragraphs: [
          'Un délégué ne parle pas pour lui : il porte une parole qui n’est pas la sienne, et cette responsabilité change la façon d’écouter. J’ai appris à faire le tour des classes avant de prendre la parole, à distinguer l’urgence ressentie de la demande précise, et à tenir une position quand la salle est divisée. Représenter les autres, ce n’est pas parler à leur place : c’est écouter, repérer ce qui revient, puis formuler clairement ce qui attend encore une réponse.',
          'Avec d’autres représentants lycéens, j’ai été reçu par Ary Chalus, président de Région, le recteur Gabriele Fioni et Earvin Pascal Sainsily, adjoint au maire de Sainte-Anne délégué à la jeunesse et à la prévention de la délinquance. Cette rencontre n’a pas tout réglé ; elle a rendu les prochaines étapes plus difficiles à ignorer. J’ai aussi dû lire plus attentivement les règles et le cadre légal : les droits des élèves, ce qu’une institution peut décider et ce qui doit se négocier.'
        ],
        links: [
          { label: 'Nomination du recteur · Journal officiel', url: 'https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000051690275' },
          { label: 'Earvin Sainsily · Ville de Sainte-Anne', url: 'https://www.ville-sainteanne.fr/la-mairie/le-conseil-municipal/les-elus/les-adjoints/article/earvin-pascal-sainsily' },
          { label: 'Des représentants lycéens reçus · Outre-mer La 1ère', url: 'https://la1ere.franceinfo.fr/guadeloupe/video-mobilisation-lyceenne-en-guadeloupe-plusieurs-etablissements-bloques-des-centaines-1745415.html' }
        ],
        quote: 'Représenter les élèves, ce n’est pas parler plus fort : c’est faire en sorte que chaque voix compte au bon moment.'
      },
      {
        label: '03 / Dans la presse', heading: 'Ce que la mobilisation a changé',
        paragraphs: [
          'Des situations diverses dans les établissements, des établissements bloqués, des cours qui reprennent sans que les revendications s’effacent : la séquence a été largement couverte. Sept sources, sept regards — je les liste toutes, avec leurs liens d’origine, pour que chacun puisse vérifier.'
        ],
        sources: PRESS_LINKS
      },
      {
        label: '04 / Ce que j’en garde', heading: 'L’écoute, la constance, le concret',
        paragraphs: [
          'Je sors de cette expérience avec trois convictions : les belles idées ne valent rien sans écoute réelle ; la constance bat l’enthousiasme du premier jour ; et la seule question qui compte à la fin d’un projet collectif est simple — est-ce que ça a changé quelque chose pour quelqu’un ?',
          'C’est aussi pour ça que ce portfolio s’appelle Notes : je continue à prendre des notes sur les choses utiles, les interfaces calmes et les projets qui commencent par faire attention.'
        ]
      }
    ]
  },
  {
    id: 'gwadloup-alert', verb: 'consistent.', title: 'Gwadloup Alert', summary: 'A citizen reporting project that gives local incidents a place on the map.', category: 'Civic tech · Guadeloupe', year: '2026',
    deck: 'A citizen reporting project that gives local incidents a place on the map.',
    visualTone: 'gwadloup', visualMark: 'Gwadloup\nAlert', visualCaption: 'Civic tech · Guadeloupe',
    sections: [
      {
        label: '01 / L’idée', heading: 'Un incident local mérite une place sur la carte',
        paragraphs: [
          'Une coupure de courant, une route inondée, un feu de déchets : l’information existe, mais elle se disperse entre groupes de discussion et publications éphémères. Gwadloup Alert part d’une idée simple — donner à chaque incident local une place stable sur une carte partagée, pour que l’information serve vraiment les gens du quartier.',
          'Le projet est civic tech par nature : il ne remplace pas les services officiels, il rend visible ce que la communauté vit, quand elle le vit, à l’endroit exact où cela se passe.'
        ]
      },
      {
        label: '02 / Le produit', heading: 'Signaler, situer, suivre',
        paragraphs: [
          'Le parcours tient en trois gestes : décrire l’incident, le situer sur la carte, le suivre. Le tableau de bord rassemble les signalements récents et leur état, avec la sobriété d’interface qu’un outil d’urgence exige — lisible vite, utilisable sur un téléphone, sans compte pour consulter.',
          'La carte est le produit : chaque signalement est un point, chaque point raconte un moment vécu par quelqu’un. Vue d’ensemble, elle devient une photographie collective de ce qui se passe réellement sur le territoire.'
        ],
        note: 'Le chiffre de 60 signalements affiché sur le tableau de bord est un instantané public daté, pas une métrique permanente : les compteurs évoluent, l’image d’un jour reste celle d’un jour.'
      },
      {
        label: '03 / L’écho', heading: 'Ce que le projet a provoqué',
        paragraphs: [
          'Le projet a trouvé son public : des milliers de vues, des signalements réguliers reçus, des demandes de partenariat — selon mes propres analytics et correspondances. Il a aussi été mentionné par un grand média guadeloupéen et par la chaîne WhatsApp Buzz’Actu. Je mentionne tout cela en tant que créateur du projet : ce sont mes propres comptes rendus de sa portée, à lire comme tels.',
          'Ce qui compte à mes yeux n’est pas la visibilité : c’est la constance. Un outil de signalement ne vaut que par la confiance qu’il entretient, signalement après signalement, semaine après semaine. Un signalement est utile parce qu’il aide les gens à faire attention — mais il ne doit pas être confondu avec un avis officiel ou une enquête confirmée.'
        ],
        links: [
          { label: 'Open Gwadloup Alert', url: 'https://gwadloup.onrender.com/' }
        ],
        quote: 'La seule question qui compte à la fin : est-ce que ça a changé quelque chose pour quelqu’un ?'
      }
    ]
  },
  {
    id: 'iprof', verb: 'carefully.', title: 'iProf, rethought', summary: 'An independent concept for a calmer, clearer teacher portal.', category: 'Interface design · Concept study', year: '2026',
    deck: 'An independent concept for a calmer, clearer teacher portal — eleven annotated visuals and a full walkthrough.',
    visualTone: 'iprof', visualMark: 'iProf\nrethought', visualCaption: 'Interface study · personal redesign',
    photo: 'assets/notes/iprof-cover.webp',
    sections: [
      {
        label: '00 / The context', heading: 'Make the next useful action easier to find',
        paragraphs: [
          'iProf 2026 explores a clearer staff portal through a personal interface redesign, set in the context of the Guadeloupe education authority with fictitious demonstration data. Career, mobility, documents and messages are different tasks, but they concern the same person — the design question is how to connect those tasks without making every screen compete for attention.',
          'This is a reading of the supplied redesign, not a measured before/after comparison with the live institutional service. No user interviews, adoption figures or time savings are invented here. Interface redesign and presentation by MaxLananas; stack stated in the presentation: PHP, CSS and JavaScript.'
        ],
        note: 'Scope: 11 presentation visuals and a 47.68-second walkthrough. This portfolio is not an official Ministry website.'
      },
      {
        label: '01 / Orientation', heading: 'Orient before asking the user to navigate',
        paragraphs: [
          'The dashboard brings the current role, unread information and upcoming events into one hierarchy. A career appointment is treated as an actionable item rather than another number in a menu. This establishes a clear entry point while the persistent sidebar keeps the other services available.',
          'Design choice: show the immediate situation first; keep navigation predictable across screens.'
        ],
        figure: { src: '/assets/projects/iprof-dashboard-870b31adf6dea4f0-1280.webp', alt: 'Annotated iProf dashboard: situation summary, next career appointment and deadlines', caption: 'Dashboard — situation summary, next career appointment, upcoming deadlines.' },
        quote: 'Show the immediate situation first; keep navigation predictable across screens.'
      },
      {
        label: '02 / Time', heading: 'Give time and priorities a visible shape',
        paragraphs: [
          'The career view uses a timeline and a next-step card to make progression easier to read. The mobility presentation complements it with an ordered list of preferences, campaign information and a calendar — complementary views of a process, not evidence that the underlying career calculations or administrative rules have been validated.',
          'Design choice: separate what is happening now, what comes next and what the person can prepare.'
        ],
        figure: { src: '/assets/projects/iprof-career-6d2215dad36f02e5-1280.webp', alt: 'Career screen with progression cards and a visible career timeline', caption: 'Career — a trajectory and a next-step card, instead of a wall of numbers.' }
      },
      {
        label: '03 / Context', heading: 'Keep supporting information close to the task',
        paragraphs: [
          'Documents are organized around categories, search and visible status; the messaging screen follows the same logic with a prioritized inbox and conversation threads. The point is to reduce the need to reconstruct context when moving from a deadline to a document or a message.',
          'Design choice: expose state and context; do not make the person remember information from another screen.'
        ],
        figure: { src: '/assets/projects/iprof-documents-abc7218757bbb00b-1280.webp', alt: 'Document screen with categories, search, expiry status and document actions', caption: 'Documents — categories, search and visible status, next to the task.' }
      },
      {
        label: '04 / The system', heading: 'A shared visual language, not eleven unrelated screens',
        paragraphs: [
          'The presentation uses a blue-led palette, restrained surfaces, persistent navigation and a repeated card hierarchy. Typography separates the page’s purpose from operational information. The mobile and dark-theme presentations show how the same hierarchy adapts to narrower screens and another contrast context.',
          'What a production handoff should verify: keyboard order and visible focus; reflow at narrow widths and high zoom; empty, loading and expired states; server-side authorization and real administrative rules; usability tests with the intended staff and an accessibility audit of the implemented application.'
        ],
        links: [
          { label: 'Supplied presentation (Google Drive)', url: 'https://drive.google.com/drive/folders/15kwqtMb1Kkie324cIn-g3a04owKM88xy' }
        ],
        note: 'The project is a personal interface redesign with fictitious data. It does not claim institutional commissioning, production deployment, measured business results or independently certified accessibility.'
      }
    ]
  },
  {
    id: 'colorflow', verb: 'timeless.', title: 'Colorflow', summary: 'A small creative tool in the Minecraft universe.', category: 'Creative tool · Minecraft', year: '2025',
    deck: 'Pick a colour, find the blocks that match, compose a gradient you can actually build.',
    photo: 'assets/notes/colorflow-cover.webp', visualTone: 'colorflow', visualMark: 'Color\nflow', visualCaption: 'Fabric · Client',
    sections: [
      {
        label: '01 / The idea', heading: 'A visual idea, turned into a buildable palette',
        paragraphs: [
          'Colorflow is my in-game colour and gradient tool for Minecraft builders. It connects a colour picker with actual block choices, so a visual idea can become a palette you can build with — without leaving the game or alt-tabbing into a spreadsheet of block IDs.',
          'The heart of it is a real colour-science matcher: CIEDE2000 distance between the target colour and the block palette, giving the nine closest block matches for any colour you can point at.'
        ]
      },
      {
        label: '02 / The tool', heading: 'Picker, matcher, gradient',
        paragraphs: [
          'A visual picker with RGB and HEX inputs, block filters and an eyedropper that samples any block in the world. The nine-block result list updates as you refine the colour; block IDs copy to the clipboard, or fill the hotbar in creative mode.',
          'The gradient workspace is the second half of the tool: build adjustable gradients with real block previews, then copy or use the palette. Two tabs — matching and transitions — covering the two moments every builder knows: choosing the blocks, and making them flow into each other.'
        ],
        links: [
          { label: 'Colorflow on Modrinth', url: 'https://modrinth.com/mod/colorflow' }
        ]
      },
      {
        label: '03 / The limits', heading: 'An aid, not a guarantee',
        paragraphs: [
          'Colour differences are a selection aid, not a guarantee of an identical appearance under every shader, biome tint or resource pack. The tool computes honest distances; the world still decides how they look at golden hour.',
          'Screenshots on the release page can show an earlier interface — the current release notes list the exact options. A small tool, documented carefully, ages better than a big promise.'
        ],
        note: 'Install the matching Fabric release from Modrinth with its required dependencies, then use the Colorflow key binding to open the picker.'
      }
    ]
  },
  {
    id: 'built-worlds', verb: 'soulful.', title: 'Built worlds', summary: 'A community project, made block by block.', category: 'Minecraft · Community', year: 'Ongoing',
    deck: 'One block per metre, one bridge at a time — a community project, made block by block.',
    photo: 'assets/notes/built-worlds-cover.webp', visualTone: 'built', visualMark: 'Built\nworlds', visualCaption: 'BuildTheEarth · France',
    sections: [
      {
        label: '01 / The community', heading: 'Rebuilding the world at one block per metre',
        paragraphs: [
          'BuildTheEarth is a collaborative community rebuilding the planet in Minecraft at the scale of one block per metre. In France, the community organises large collective projects — and in September 2026, the Muséum de Toulouse invited BTE France to recreate the museum itself in Minecraft, with a public project running from 14 September 2026 to 1 February 2027 and a first-stone ceremony announced for 2 October.',
          'I contribute builds, conventions and tooling to this community. My most visible piece so far stands in Toulouse: the Pont Neuf.'
        ]
      },
      {
        label: '02 / The Pont Neuf', heading: 'The bridge in the museum’s photograph',
        paragraphs: [
          'The Muséum de Toulouse’s Minecraft feature ends with a photograph credited to BTE France — and it shows my Minecraft recreation of Toulouse’s Pont Neuf. Seeing this build included in the Muséum’s coverage of the community is a meaningful credit, and a great way to connect a personal build with Toulouse’s architectural heritage.',
          'To be precise about the scope: the photograph documents my Pont Neuf recreation; it does not mean that I built the Muséum project or represent BTE France. The museum’s image credit reads “BTE France.” The build is mine; the community work is collective.'
        ],
        quote: 'A personal build, a collective project, and a photograph published by a museum — block by block, things connect.'
      },
      {
        label: '03 / The craft', heading: 'Conventions so the world stays coherent',
        paragraphs: [
          'At one block per metre, every street sign, every railing, every roof pitch becomes a decision — and a community that rebuilds the world needs shared answers. I maintain an unofficial documentation site for building conventions around BTE France: road infrastructure, public transport and railways, buildings, street furniture, flags, logos and signs.',
          'The purpose is simple: make recurring decisions easier to find and discuss, instead of leaving every reference scattered across conversations. Unofficial, in French, and open to proposals — exactly how community documentation should work.'
        ],
        links: [
          { label: 'BTE France building guidelines', url: 'https://maxlananas.github.io/bte-fr-normalisation/' }
        ]
      },
      {
        label: '04 / Credits', heading: 'Sources and image credits',
        paragraphs: [
          'The event details and photograph are published by the Muséum de Toulouse. The photograph retains its published “BTE France” credit; image rights remain with their respective owners. BuildTheEarth France is a collaborative community — visit its official site for the project and participation information.'
        ],
        sources: [
          { label: 'Photographie publiée par le Muséum (crédit BTE France)', outlet: 'Muséum de Toulouse', url: 'https://museum.toulouse-metropole.fr/wp-content/uploads/sites/6/2026/09/1000047330.jpg' },
          { label: 'BuildTheEarth — the global project', outlet: 'BuildTheEarth', url: 'https://buildtheearth.net/' }
        ]
      }
    ]
  },
  {
    id: 'riptide', verb: '', title: 'Riptide', summary: 'A web experiment that started with a simple question.', category: 'Open source · Web app', year: '2025',
    deck: 'A build does not stay portable forever. Riptide remaps it across 34 versions of Minecraft.',
    visualTone: 'riptide', visualMark: 'Riptide', visualCaption: 'Free schematic converter · b1.8.1 → 26.2',
    sections: [
      {
        label: '01 / The question', heading: 'What happens to a build when the version changes?',
        paragraphs: [
          'A castle made in 1.21 that friends still play in 1.12. A redstone farm downgraded to 1.8 for a legacy server. An old schematic modernised for a new map. Sharing a build across Minecraft versions means mapping blocks between versions — tedious, error-prone, and exactly the kind of chore a tool should do.',
          'Riptide is my free web converter for Minecraft builds: upload a build file, choose a target version, download the converted result. No installation, no account, no conversion limit. Conversions run on the server and usually finish in a few seconds.'
        ],
        links: [
          { label: 'Open Riptide (English/French interface)', url: 'https://allofmyblocks.onrender.com/' }
        ]
      },
      {
        label: '02 / The tool', heading: '34 versions, from b1.8.1 to 26.2',
        paragraphs: [
          'It accepts .schem, .schematic, .litematic, .mcworld, .mcstructure, .nbt and .zip files, and converts between 34 versions, from beta 1.8.1 to 26.2. Litematica files are handled region by region; vanilla structure-block .nbt templates work as input or output. The result screen states how many blocks had no equivalent — and which ones.',
          'Very large builds wait in a queue and the progress bar shows the real position. Uploads are limited to 512 MB, and uploads, results and metadata are deleted automatically within 15 minutes — download the result straight away, and keep the original until the converted build has been checked in-game.'
        ],
        quote: 'Keep no trace of the work: uploads, results and metadata are deleted within 15 minutes.'
      },
      {
        label: '03 / The honest part', heading: 'A best-effort remapping, not a guarantee',
        paragraphs: [
          'Blocks that do not exist in the target version are replaced with their closest visual or functional equivalent. Modded blocks, custom block states and datapack-specific content may not survive the trip. The tool reports what it could not map instead of hiding it.',
          'Conversions run one at a time on a free-tier server — typical builds take seconds, builds above roughly 100 MB can take much longer. And Riptide is an independent fan tool: it is not affiliated with, or endorsed by, Mojang or Microsoft.'
        ],
        note: 'FAQ — How do I convert a schematic from 1.20 to 1.12? Upload the .schem or .litematic file, select 1.12 as the target version, start the conversion, and Riptide remaps the blocks that changed into a ready-to-use file.'
      }
    ]
  }
];

const notesList = document.querySelector('.notes-list');
const preview = document.querySelector('.cursor-preview');
const previewPhoto = document.querySelector('.cursor-preview__photo');
const previewDither = document.querySelector('.cursor-preview__dither');
const previewChaos = document.querySelector('.cursor-preview__chaos');
const previewArt = document.querySelector('.cursor-preview__art');
const previewCaption = document.querySelector('.cursor-preview__caption span');
const articleDialog = document.querySelector('.article-dialog');
const articleShell = document.querySelector('.article-shell');
const closeButton = document.querySelector('.article-close');
let activeStory = null;
let activeTrigger = null;
let storyTransitioning = false;
let previewFrame = 0;
let previewSwapToken = 0;
let activePreviewStory = null;
let previewTarget = { x: 0, y: 0 };
const PREVIEW_ROTATIONS = [-2.8, 1.8, -1.4, 2.5, -2, 1.25, -1.8];

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function buildRows() {
  STORIES.forEach((story, index) => {
    const button = document.createElement('button');
    button.className = 'note-row';
    button.type = 'button';
    button.dataset.story = story.id;
    button.setAttribute('aria-label', `Open ${story.title}`);

    const indexEl = document.createElement('span');
    indexEl.className = 'note-row__index';
    indexEl.setAttribute('aria-hidden', 'true');
    indexEl.textContent = `${String(index + 1).padStart(2, '0')}.`;

    const main = document.createElement('span');
    main.className = 'note-row__main';
    const prefix = document.createElement('span');
    prefix.className = 'note-row__prefix';
    prefix.textContent = story.verb ? `Make it ${story.verb}` : 'Make it.';
    const title = document.createElement('span');
    title.className = 'note-row__title';
    title.textContent = story.title;
    title.title = story.title;
    main.append(prefix, title);

    const side = document.createElement('span');
    side.className = 'note-row__side';
    const summary = document.createElement('span');
    summary.className = 'note-row__summary';
    summary.textContent = story.summary;
    const meta = document.createElement('span');
    meta.className = 'note-row__meta';
    const type = document.createElement('span');
    type.className = 'note-row__category';
    type.textContent = `${story.category} · ${story.year}`;
    const arrow = document.createElement('span');
    arrow.className = 'note-row__arrow';
    arrow.setAttribute('aria-hidden', 'true');
    const icon = document.createElement('img');
    icon.src = '/assets/icons/arrow-up-right.svg';
    icon.alt = '';
    arrow.append(icon);
    meta.append(type, arrow);
    side.append(summary, meta);

    const mobileFigure = document.createElement('span');
    mobileFigure.className = 'note-row__mobile-image';
    mobileFigure.setAttribute('aria-hidden', 'true');
    if (story.photo) {
      const mobileImage = document.createElement('img');
      mobileImage.src = story.photo;
      mobileImage.alt = '';
      mobileImage.loading = 'lazy';
      mobileFigure.append(mobileImage);
    } else {
      mobileFigure.classList.add('note-row__mobile-image--type');
      mobileFigure.dataset.tone = story.visualTone;
      mobileFigure.textContent = story.visualMark.replace('\n', ' ');
    }
    button.append(indexEl, main, side, mobileFigure);
    button.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      showPreview(story, event.clientX, event.clientY);
    });
    button.addEventListener('pointermove', (event) => {
      if (event.pointerType === 'touch') return;
      movePreview(event.clientX, event.clientY);
    }, { passive: true });
    button.addEventListener('pointerleave', hidePreview);
    button.addEventListener('focus', () => setPreviewStory(story));
    button.addEventListener('click', () => openStory(story, button));
    notesList.append(button);
  });
}
function showPreview(story, x, y) {
  preview.style.setProperty('--preview-rotation', `${PREVIEW_ROTATIONS[STORIES.indexOf(story)]}deg`);
  setPreviewStory(story);
  preview.classList.add('is-visible');
  movePreview(x, y);
}

function drawCharacterBreak() {
  const canvas = previewChaos;
  const context = canvas.getContext('2d');
  const width = canvas.width;
  const height = canvas.height;
  context.clearRect(0, 0, width, height);
  try {
    if (previewPhoto.complete && previewPhoto.naturalWidth) {
      const scale = Math.max(width / previewPhoto.naturalWidth, height / previewPhoto.naturalHeight);
      const sw = width / scale;
      const sh = height / scale;
      context.drawImage(previewPhoto, (previewPhoto.naturalWidth - sw) / 2, (previewPhoto.naturalHeight - sh) / 2, sw, sh, 0, 0, width, height);
    } else if (activePreviewStory?.visualMark) {
      const artStyle = getComputedStyle(previewArt);
      context.fillStyle = artStyle.backgroundColor || '#292929';
      context.fillRect(0, 0, width, height);
      context.fillStyle = artStyle.color;
      context.font = `600 ${Math.min(42, width * .15)}px monospace`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      const lines = activePreviewStory.visualMark.split('\n');
      lines.forEach((line, index) => context.fillText(line, width / 2, height / 2 + (index - (lines.length - 1) / 2) * 42));
    }
    context.globalAlpha = .42;
    context.imageSmoothingEnabled = false;
    const pixels = document.createElement('canvas');
    pixels.width = 42;
    pixels.height = 32;
    pixels.getContext('2d').drawImage(canvas, 0, 0, pixels.width, pixels.height);
    context.clearRect(0, 0, width, height);
    context.drawImage(pixels, 0, 0, width, height);
    context.globalAlpha = 1;
  } catch { /* A source may still be loading as the pointer changes rows. */ }
  const glyphs = '░▒▓█#%*+~<>/\\|{}[]!?';
  context.font = '9px monospace';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (let y = 5; y < height; y += 9) {
    for (let x = 5; x < width; x += 9) {
      if (Math.random() < .72) continue;
      const shade = Math.floor(Math.random() * 255);
      context.fillStyle = `rgba(${shade},${shade},${shade},${.25 + Math.random() * .7})`;
      context.fillText(glyphs[Math.floor(Math.random() * glyphs.length)], x + (Math.random() - .5) * 5, y + (Math.random() - .5) * 5);
    }
  }
}

function setPreviewStory(story) {
  if (activePreviewStory?.id === story.id) return;
  const token = ++previewSwapToken;
  const hadPrevious = Boolean(activePreviewStory);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const swap = () => {
    if (token !== previewSwapToken) return;
    previewCaption.textContent = story.title;
    preview.classList.toggle('has-photo', Boolean(story.photo));
    preview.classList.toggle('has-type-art', !story.photo);
    previewArt.textContent = story.visualMark || '';
    previewArt.dataset.tone = story.visualTone || '';
    previewArt.setAttribute('aria-label', story.visualCaption || story.title);
    previewDither.hidden = !story.photo;
    if (story.photo) {
      previewPhoto.src = story.photo;
      previewDither.src = story.photo.replace('-cover.webp', '-dither.png');
    } else {
      previewPhoto.removeAttribute('src');
      previewDither.removeAttribute('src');
    }
    previewChaos.classList.remove('is-breaking');
    previewPhoto.classList.remove('is-breaking');
    previewDither.classList.remove('is-breaking');
    previewArt.classList.remove('is-breaking');
    activePreviewStory = story;
  };

  if (!hadPrevious || reduceMotion) { swap(); return; }
  drawCharacterBreak();
  previewPhoto.classList.add('is-breaking');
  previewDither.classList.add('is-breaking');
  previewArt.classList.add('is-breaking');
  previewChaos.classList.remove('is-breaking');
  void previewChaos.offsetWidth;
  previewChaos.classList.add('is-breaking');
  window.setTimeout(swap, 145);
}

function movePreview(x, y) {
  previewTarget = { x: x + 28, y: y + 34 };
  if (!previewFrame) previewFrame = requestAnimationFrame(placePreview);
}

function placePreview() {
  previewFrame = 0;
  const bounds = preview.getBoundingClientRect();
  const x = Math.min(window.innerWidth - bounds.width / 2 - 12, Math.max(bounds.width / 2 + 12, previewTarget.x));
  const y = Math.min(window.innerHeight - bounds.height / 2 - 12, Math.max(bounds.height / 2 + 12, previewTarget.y));
  preview.style.left = `${x}px`;
  preview.style.top = `${y}px`;
}

function hidePreview() { preview.classList.remove('is-visible'); }

function linkMarkup(link) {
  return `<a class="article-link" href="${escapeHTML(link.url)}" target="_blank" rel="noreferrer"><span>${escapeHTML(link.label)}</span><span class="article-link__icon" aria-hidden="true"><img src="/assets/icons/arrow-up-right.svg" alt=""></span></a>`;
}

function sectionMarkup(section) {
  const paragraphs = (section.paragraphs || []).map((paragraph) => `<p>${escapeHTML(paragraph)}</p>`).join('');
  const figure = section.figure
    ? `<figure class="article-figure"><img src="${escapeHTML(section.figure.src)}" alt="${escapeHTML(section.figure.alt || '')}" loading="lazy"><span class="article-figure__dither" aria-hidden="true"></span><figcaption>${escapeHTML(section.figure.caption || '')}</figcaption></figure>`
    : '';
  const quote = section.quote ? `<blockquote class="article-pullquote">${escapeHTML(section.quote)}</blockquote>` : '';
  const links = section.links?.length ? `<div class="article-links">${section.links.map(linkMarkup).join('')}</div>` : '';
  const sources = section.sources?.length
    ? `<div class="article-sources">${section.sources.map((source) => `<a href="${escapeHTML(source.url)}" target="_blank" rel="noreferrer"><span>${escapeHTML(source.label)}</span><span>${escapeHTML(source.outlet)} <img src="/assets/icons/arrow-up-right.svg" alt=""></span></a>`).join('')}</div>`
    : '';
  const note = section.note ? `<p class="article-note">${escapeHTML(section.note)}</p>` : '';
  return `<section class="article-section"><p class="article-section__label">${escapeHTML(section.label)}</p><div class="article-section__content"><h2>${escapeHTML(section.heading)}</h2>${paragraphs}${figure}${quote}${links}${sources}${note}</div></section>`;
}

function renderStory(story) {
  articleShell.lang = story.lang || 'en';
  articleShell.dataset.tone = story.visualTone || '';
  articleShell.classList.remove('is-ready');
  const coverVisual = story.photo
    ? `<img class="article-cover__photo" src="${escapeHTML(story.photo)}" alt="" fetchpriority="high"><span class="article-cover__dither"></span>`
    : `<div class="article-cover__type" data-tone="${escapeHTML(story.visualTone || '')}" aria-label="${escapeHTML(story.visualCaption || story.title)}">${escapeHTML(story.visualMark || story.title).replaceAll('\n', '<br>')}<small>${escapeHTML(story.visualCaption || '')}</small></div>`;
  articleShell.innerHTML = `<div class="article-progress" aria-hidden="true"><i></i></div><header class="article-cover" data-tone="${escapeHTML(story.visualTone || '')}">${coverVisual}<span class="article-cover__shade"></span><p class="article-cover__caption">${escapeHTML(story.category)} · ${escapeHTML(story.year)}</p><div class="article-cover__headline"><p class="article-cover__verb">${story.verb ? `Make it ${escapeHTML(story.verb)}` : 'Make it.'}</p><h1>${escapeHTML(story.title)}</h1><p>${escapeHTML(story.deck)}</p></div><span class="article-scroll-cue">Read the note</span></header><div class="article-body"><div class="article-deck"><p class="eyebrow">${escapeHTML(story.summary.length > 90 ? 'In summary' : 'The note')}</p><p>${escapeHTML(story.summary)}</p></div>${story.sections.map(sectionMarkup).join('')}<footer class="article-end"><span>End of note · ${escapeHTML(story.title)} · MaxLananas</span><a href="#notes" data-close-story>Back to all notes <img src="/assets/icons/arrow-up-right.svg" alt=""></a></footer></div>`;
}

function addTransitionType(story, fromRect, toRect, reverse = false) {
  if (prefersReducedMotion) return Promise.resolve();
  const card = document.createElement('div');
  card.className = 'article-transition-type';
  card.dataset.tone = story.visualTone || '';
  const mark = document.createElement('span');
  mark.innerHTML = escapeHTML(story.visualMark || story.title).replaceAll('\n', '<br>');
  const caption = document.createElement('small');
  caption.textContent = story.visualCaption || story.category;
  card.append(mark, caption);
  card.style.left = `${fromRect.left}px`;
  card.style.top = `${fromRect.top}px`;
  card.style.width = `${fromRect.width}px`;
  card.style.height = `${fromRect.height}px`;
  document.body.append(card);
  const animation = card.animate([
    { left: `${fromRect.left}px`, top: `${fromRect.top}px`, width: `${fromRect.width}px`, height: `${fromRect.height}px` },
    { left: `${toRect.left}px`, top: `${toRect.top}px`, width: `${toRect.width}px`, height: `${toRect.height}px` },
  ], { duration: 720, easing: 'cubic-bezier(.2,.72,.16,1)', fill: 'forwards' });
  return animation.finished.catch(() => {}).then(() => card.remove());
}

function addTransitionImage(source, fromRect, toRect, reverse = false) {
  if (prefersReducedMotion || !source) return Promise.resolve();
  const image = document.createElement('img');
  image.className = 'article-transition';
  image.src = source;
  image.alt = '';
  image.style.left = `${fromRect.left}px`;
  image.style.top = `${fromRect.top}px`;
  image.style.width = `${fromRect.width}px`;
  image.style.height = `${fromRect.height}px`;
  image.style.borderRadius = reverse ? '0px' : '2px';
  document.body.append(image);
  const keyframes = [
    { left: `${fromRect.left}px`, top: `${fromRect.top}px`, width: `${fromRect.width}px`, height: `${fromRect.height}px`, borderRadius: reverse ? '0px' : '2px' },
    { left: `${toRect.left}px`, top: `${toRect.top}px`, width: `${toRect.width}px`, height: `${toRect.height}px`, borderRadius: reverse ? '2px' : '0px' },
  ];
  const animation = image.animate(keyframes, { duration: 720, easing: 'cubic-bezier(.2,.72,.16,1)', fill: 'forwards' });
  return animation.finished.catch(() => {}).then(() => image.remove());
}

async function openStory(story, trigger) {
  if (articleDialog.open) return;
  const previewRect = preview.classList.contains('is-visible') ? preview.getBoundingClientRect() : null;
  const mobileThumb = trigger.querySelector('.note-row__mobile-image')?.getBoundingClientRect();
  const origin = previewRect?.width ? previewRect : (mobileThumb?.width ? mobileThumb : trigger.getBoundingClientRect());
  activeStory = story;
  activeTrigger = trigger;
  storyTransitioning = true;
  closeButton.disabled = true;
  hidePreview();
  renderStory(story);
  articleDialog.showModal();
  articleDialog.scrollTop = 0;
  document.body.classList.add('is-article-open');
  closeButton.focus({ preventScroll: true });
  const cover = articleShell.querySelector('.article-cover');
  const destination = cover.getBoundingClientRect();
  if (story.photo) await addTransitionImage(story.photo, origin, destination);
  else await addTransitionType(story, origin, destination);
  articleShell.classList.add('is-ready');
  storyTransitioning = false;
  closeButton.disabled = false;
}

async function closeStory(animate = true) {
  if (!articleDialog.open || storyTransitioning) return;
  storyTransitioning = true;
  closeButton.disabled = true;
  articleDialog.scrollTop = 0;
  await new Promise((resolve) => requestAnimationFrame(resolve));
  const cover = articleShell.querySelector('.article-cover');
  const from = cover?.getBoundingClientRect();
  let to = activeTrigger?.getBoundingClientRect();
  if (!to || to.bottom < 0 || to.top > window.innerHeight) to = { left: window.innerWidth / 2 - 110, top: window.innerHeight / 2 - 82, width: 220, height: 164 };
  if (animate && activeStory && from) {
    if (activeStory.photo) await addTransitionImage(activeStory.photo, from, to, true);
    else await addTransitionType(activeStory, from, to, true);
  }
  articleDialog.close();
  document.body.classList.remove('is-article-open');
  activeTrigger?.focus({ preventScroll: true });
  activeTrigger = null;
  activeStory = null;
  storyTransitioning = false;
}

closeButton.addEventListener('click', () => closeStory(true));
articleDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeStory(true);
});
articleDialog.addEventListener('click', (event) => {
  if (event.target === articleDialog) closeStory(true);
  if (event.target instanceof Element && event.target.closest('[data-close-story]')) {
    event.preventDefault();
    closeStory(true);
  }
});

/* Keep the document's natural vertical list and let Lenis smooth the ride. */
if (!prefersReducedMotion && window.Lenis) {
  new window.Lenis({
    orientation: 'vertical',
    gestureOrientation: 'vertical',
    syncTouch: true,
    smoothWheel: true,
    wheelMultiplier: 0.9,
    lerp: 0.09,
    anchors: true,
    autoRaf: true,
    respectReducedMotion: true,
  });
}

/* Existing navigation becomes a centered capsule after leaving the intro. */
const heroNav = document.querySelector('.hero-nav');
const heroPanel = document.querySelector('.panel--intro');
let dockFrame = 0;
function syncNavigationDock() {
  const docked = window.scrollY > Math.max(72, window.innerHeight * .3);
  heroNav.classList.toggle('is-docked', docked);
  heroPanel.classList.toggle('has-docked-nav', docked);
}
window.addEventListener('scroll', () => {
  if (dockFrame) return;
  dockFrame = requestAnimationFrame(() => {
    dockFrame = 0;
    syncNavigationDock();
  });
}, { passive: true });
window.addEventListener('resize', syncNavigationDock);
syncNavigationDock();

buildRows();
const field = document.querySelector('.field');
if (field) mountField(field, field.closest('.panel--intro'));
const bridgeCanvas = document.querySelector('.bridge-canvas');
if (bridgeCanvas) mountBridge(bridgeCanvas, bridgeCanvas.closest('.dither-bridge'));
const footerScene = document.querySelector('.footer-scene');
if (footerScene) mountFooterScene(footerScene);

/* Reading progress, printed as a pixel tape across the open article. */
if (articleDialog) {
  articleDialog.addEventListener('scroll', () => {
    const max = articleDialog.scrollHeight - articleDialog.clientHeight;
    articleShell.style.setProperty('--read', `${max > 0 ? (articleDialog.scrollTop / max) * 100 : 0}%`);
  }, { passive: true });
}

/* Notes settle into place as the list enters the viewport. */
if (!prefersReducedMotion && 'IntersectionObserver' in window) {
  const rows = [...document.querySelectorAll('.note-row')];
  rows.forEach((row) => row.classList.add('is-entering'));
  const rowObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const row = entry.target;
      row.style.transitionDelay = `${(rows.indexOf(row) % 4) * 80}ms`;
      row.classList.add('is-revealed');
      rowObserver.unobserve(row);
    });
  }, { threshold: .12 });
  rows.forEach((row) => rowObserver.observe(row));
}
