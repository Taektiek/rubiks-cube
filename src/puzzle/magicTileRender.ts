import {
  C2,
  MagicTileEngine,
  Mobius,
  VisibleHyperTile,
  cAbs,
  cAbsSq,
  cSub,
  mobiusApply,
  mobiusInv,
  mobiusMul,
  mobiusRot,
  rigidApply,
} from './magicTileEngine';

export type MagicTileProjection = 'poincare' | 'klein';

export interface MagicTileRenderOptions {
  /** Hyperbolic Möbius view transform (used for H²) */
  viewMobius: Mobius;
  /** Euclidean pan offset & zoom (used for E² Torus) */
  eucPanX: number;
  eucPanY: number;
  eucScale: number;
  /** Projection mode for hyperbolic presets */
  projection: MagicTileProjection;
  /** Quotient face currently hovered (highlights ALL copies across the surface!) */
  hoveredFace: number | null;
  /** Optional active face twist animation (in radians; positive = CCW) */
  activeTwist?: {
    face: number;
    angle: number;
  } | null;
  /** Show subtle face numbers on centers */
  showLabels?: boolean;
}

interface LocalStickerPoly {
  kind: 'center' | 'edge' | 'corner';
  /** Physical index 0..p-1 (0 for center) */
  physIdx: number;
  /** Subdivided local vertices (in canonical tile coordinates) */
  verts: C2[];
}

export interface CanonicalTileTemplate {
  p: number;
  outerVerts: C2[];
  edgeMids: C2[];
  stickers: LocalStickerPoly[];
}

function lerpC2(a: C2, b: C2, t: number): C2 {
  return { re: a.re + (b.re - a.re) * t, im: a.im + (b.im - a.im) * t };
}

function shrinkPoly(pts: C2[], factor: number): C2[] {
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p.re;
    cy += p.im;
  }
  cx /= pts.length;
  cy /= pts.length;
  return pts.map((p) => ({
    re: cx + (p.re - cx) * factor,
    im: cy + (p.im - cy) * factor,
  }));
}

function subdividePoly(pts: C2[], subsPerEdge: number): C2[] {
  if (subsPerEdge <= 1) return pts;
  const out: C2[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    for (let s = 0; s < subsPerEdge; s++) {
      out.push(lerpC2(a, b, s / subsPerEdge));
    }
  }
  return out;
}

/**
 * Precompute the canonical tile polygon & its exact (1 + 2p) sticker subdivision:
 *   - 1 center p-gon
 *   - p edge quads along each outer edge
 *   - p corner kites at each vertex
 */
export function buildCanonicalTileTemplate(engine: MagicTileEngine): CanonicalTileTemplate {
  const p = engine.p;
  const curv = engine.curvature;

  let outerVerts: C2[];
  if (curv !== 0) {
    const rV = engine.tileVertexRadius;
    outerVerts = Array.from({ length: p }, (_, e) => {
      const ang = (2 * Math.PI * e) / p;
      return { re: rV * Math.cos(ang), im: rV * Math.sin(ang) };
    });
  } else if (p === 4) {
    // Unit square centered at 0 with edges 0=E, 1=N, 2=W, 3=S (vertices SE, NE, NW, SW)
    outerVerts = [
      { re: 0.5, im: -0.5 },
      { re: 0.5, im: 0.5 },
      { re: -0.5, im: 0.5 },
      { re: -0.5, im: -0.5 },
    ];
  } else if (p === 3) {
    // Equilateral triangle centered at (0,0) with side length 1:
    // Edge 0 = bottom (-0.5 -> +0.5), Edge 1 = right (+0.5 -> top), Edge 2 = left (top -> -0.5)
    const h = Math.sqrt(3) / 2;
    outerVerts = [
      { re: -0.5, im: -h / 3 },
      { re: 0.5, im: -h / 3 },
      { re: 0, im: (2 * h) / 3 },
    ];
  } else {
    // Pointy-top hexagon with center-to-center distance 1 along (1,0) & (1/2, sqrt(3)/2)
    const rHex = 1 / Math.sqrt(3);
    outerVerts = Array.from({ length: 6 }, (_, e) => {
      const ang = (e * Math.PI) / 3 - Math.PI / 6;
      return { re: rHex * Math.cos(ang), im: rHex * Math.sin(ang) };
    });
  }

  const edgeMids: C2[] = Array.from({ length: p }, (_, e) =>
    lerpC2(outerVerts[e], outerVerts[(e + 1) % p], 0.5),
  );

  // Inner core ring (46% of outer radius)
  const innerRatio = p >= 7 ? 0.49 : p === 4 ? 0.44 : p === 3 ? 0.42 : 0.47;
  const innerVerts: C2[] = outerVerts.map((v) => ({ re: v.re * innerRatio, im: v.im * innerRatio }));

  // Outer edge split points at 28% and 72%
  const splitA: C2[] = Array.from({ length: p }, (_, e) =>
    lerpC2(outerVerts[e], outerVerts[(e + 1) % p], 0.28),
  );
  const splitB: C2[] = Array.from({ length: p }, (_, e) =>
    lerpC2(outerVerts[e], outerVerts[(e + 1) % p], 0.72),
  );

  const subs = curv !== 0 ? 3 : 1;
  const stickers: LocalStickerPoly[] = [];

  // 1. Center p-gon
  stickers.push({
    kind: 'center',
    physIdx: 0,
    verts: subdividePoly(shrinkPoly(innerVerts, 0.91), subs),
  });

  // 2. p Edge quads
  for (let e = 0; e < p; e++) {
    const quad = [innerVerts[e], splitA[e], splitB[e], innerVerts[(e + 1) % p]];
    stickers.push({
      kind: 'edge',
      physIdx: e,
      verts: subdividePoly(shrinkPoly(quad, 0.89), subs),
    });
  }

  // 3. p Corner kites
  for (let v = 0; v < p; v++) {
    const prevE = (v - 1 + p) % p;
    const kite = [innerVerts[v], splitB[prevE], outerVerts[v], splitA[v]];
    stickers.push({
      kind: 'corner',
      physIdx: v,
      verts: subdividePoly(shrinkPoly(kite, 0.88), subs),
    });
  }

  return { p, outerVerts, edgeMids, stickers };
}

function toDisplayDisk(z: C2, projection: MagicTileProjection): C2 {
  if (projection === 'klein') {
    const r2 = cAbsSq(z);
    const s = 2 / (1 + r2);
    return { re: z.re * s, im: z.im * s };
  }
  return z;
}

export function fromDisplayDisk(w: C2, projection: MagicTileProjection): C2 {
  if (projection === 'klein') {
    const r2 = Math.min(0.998, cAbsSq(w));
    const s = 1 / (1 + Math.sqrt(Math.max(1e-6, 1 - r2)));
    return { re: w.re * s, im: w.im * s };
  }
  return w;
}

function pointInPoly(px: number, py: number, pts: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y;
    const xj = pts[j].x, yj = pts[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Hit-test a canvas pixel coordinate (px, py) to find the exact tile in `cover` under the cursor!
 */
export function pickMagicTileAt(
  px: number,
  py: number,
  width: number,
  height: number,
  engine: MagicTileEngine,
  template: CanonicalTileTemplate,
  cover: VisibleHyperTile[],
  opts: MagicTileRenderOptions,
): { tile: VisibleHyperTile; screenCenter: { x: number; y: number } } | null {
  const cx = width * 0.5;
  const cy = height * 0.5;
  const curv = engine.curvature;
  const diskRadius = Math.min(width, height) * 0.445;

  if (curv === -1) {
    const nx = (px - cx) / diskRadius;
    const ny = -(py - cy) / diskRadius;
    if (nx * nx + ny * ny > 0.995) return null;

    for (const tile of cover) {
      const m = mobiusMul(opts.viewMobius, tile.mobius, -1);
      const poly = template.outerVerts.map((v) => {
        const d = toDisplayDisk(mobiusApply(m, v, -1), opts.projection);
        return { x: cx + d.re * diskRadius, y: cy - d.im * diskRadius };
      });
      if (pointInPoly(px, py, poly)) {
        const tc = toDisplayDisk(mobiusApply(m, { re: 0, im: 0 }, -1), opts.projection);
        return {
          tile,
          screenCenter: { x: cx + tc.re * diskRadius, y: cy - tc.im * diskRadius },
        };
      }
    }
    return null;
  }

  if (curv === 1) {
    // Spherical stereographic projection (scale ~0.42 of diskRadius so front hemisphere + equator fit cleanly)
    const sphScale = diskRadius * 0.42;
    for (const tile of cover) {
      const m = mobiusMul(opts.viewMobius, tile.mobius, 1);
      const tc = mobiusApply(m, { re: 0, im: 0 }, 1);
      if (cAbs(tc) > 2.35) continue; // skip back pole exploding to infinity
      const poly = template.outerVerts.map((v) => {
        const d = mobiusApply(m, v, 1);
        return { x: cx + d.re * sphScale, y: cy - d.im * sphScale };
      });
      if (pointInPoly(px, py, poly)) {
        return {
          tile,
          screenCenter: { x: cx + tc.re * sphScale, y: cy - tc.im * sphScale },
        };
      }
    }
    return null;
  }

  // Euclidean flat torus hit-test
  const unitPx = Math.min(width, height) * 0.165 * opts.eucScale;
  for (const tile of cover) {
    const poly = template.outerVerts.map((v) => {
      const w = rigidApply(tile.rigid, v);
      return {
        x: cx + (w.re + opts.eucPanX) * unitPx,
        y: cy - (w.im + opts.eucPanY) * unitPx,
      };
    });
    if (pointInPoly(px, py, poly)) {
      return {
        tile,
        screenCenter: {
          x: cx + (tile.center.re + opts.eucPanX) * unitPx,
          y: cy - (tile.center.im + opts.eucPanY) * unitPx,
        },
      };
    }
  }
  return null;
}

/**
 * Render the entire Hyperbolic (Poincaré / Klein Disk) or Euclidean Torus puzzle onto Canvas2D.
 */
export function renderMagicTileCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  engine: MagicTileEngine,
  template: CanonicalTileTemplate,
  cover: VisibleHyperTile[],
  opts: MagicTileRenderOptions,
): void {
  const cx = width * 0.5;
  const cy = height * 0.5;
  const curv = engine.curvature;
  const isHyp = curv === -1;
  const isSph = curv === 1;
  const diskRadius = Math.min(width, height) * 0.445;
  const sphScale = diskRadius * 0.42;
  const unitPx = Math.min(width, height) * 0.165 * opts.eucScale;

  ctx.clearRect(0, 0, width, height);

  // Studio background
  const bg = ctx.createRadialGradient(cx, cy, 20, cx, cy, Math.max(width, height) * 0.65);
  bg.addColorStop(0, '#131829');
  bg.addColorStop(0.55, '#0b0e17');
  bg.addColorStop(1, '#070910');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  if (isHyp) {
    ctx.save();
    const diskBg = ctx.createRadialGradient(cx, cy, diskRadius * 0.1, cx, cy, diskRadius * 1.04);
    diskBg.addColorStop(0, '#0f1422');
    diskBg.addColorStop(0.92, '#080b13');
    diskBg.addColorStop(1, '#05070c');
    ctx.beginPath();
    ctx.arc(cx, cy, diskRadius, 0, Math.PI * 2);
    ctx.fillStyle = diskBg;
    ctx.fill();
    ctx.clip();
  } else {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, diskRadius * 1.03, 0, Math.PI * 2);
    ctx.fillStyle = '#090c14';
    ctx.fill();
    ctx.clip();
  }

  // Precompute turning-tile lookup if a face twist is actively animating!
  const active = opts.activeTwist;
  interface TurnWheelInfo {
    tile: VisibleHyperTile;
    rotMob: Mobius;
    angle: number;
    center: C2;
    worldVerts: C2[];
    worldMids: C2[];
  }
  const turningWheels: TurnWheelInfo[] = [];

  if (active && Math.abs(active.angle) > 1e-4) {
    const oppFace = engine.antipodalOf ? engine.antipodalOf[active.face] : -1;
    for (const tile of cover) {
      const isMain = tile.face === active.face;
      const isOpp = oppFace >= 0 && oppFace !== active.face && tile.face === oppFace;
      if (!isMain && !isOpp) continue;
      const wheelAngle = isOpp ? -active.angle : active.angle;

      if (curv !== 0) {
        const rLocal = mobiusRot(wheelAngle);
        const rotMob = mobiusMul(
          tile.mobius,
          mobiusMul(rLocal, mobiusInv(tile.mobius), curv),
          curv,
        );
        const worldVerts = template.outerVerts.map((v) => mobiusApply(tile.mobius, v, curv));
        const worldMids = template.edgeMids.map((m) => mobiusApply(tile.mobius, m, curv));
        turningWheels.push({ tile, rotMob, angle: wheelAngle, center: tile.center, worldVerts, worldMids });
      } else {
        const worldVerts = template.outerVerts.map((v) => rigidApply(tile.rigid, v));
        const worldMids = template.edgeMids.map((m) => rigidApply(tile.rigid, m));
        turningWheels.push({
          tile,
          rotMob: { a: { re: 1, im: 0 }, b: { re: 0, im: 0 } },
          angle: tile.rigid.mirrorX ? -wheelAngle : wheelAngle,
          center: tile.center,
          worldVerts,
          worldMids,
        });
      }
    }
  }

  // Helper to check if a sticker on `tile` belongs to any turning wheel
  const findStickerWheel = (
    tile: VisibleHyperTile,
    kind: 'center' | 'edge' | 'corner',
    physIdx: number,
  ): TurnWheelInfo | null => {
    if (turningWheels.length === 0) return null;
    const own = turningWheels.find((w) => w.tile.id === tile.id);
    if (own) return own;
    if (kind === 'center') return null;

    if (kind === 'edge') {
      const mWorld = curv !== 0
        ? mobiusApply(tile.mobius, template.edgeMids[physIdx], curv)
        : rigidApply(tile.rigid, template.edgeMids[physIdx]);
      const tol = isHyp ? 0.025 : isSph ? 0.06 : 0.08;
      for (const w of turningWheels) {
        for (const wm of w.worldMids) {
          if (cAbs(cSub(mWorld, wm)) < tol) return w;
        }
      }
      return null;
    }

    const vWorld = curv !== 0
      ? mobiusApply(tile.mobius, template.outerVerts[physIdx], curv)
      : rigidApply(tile.rigid, template.outerVerts[physIdx]);
    const tol = isHyp ? 0.025 : isSph ? 0.06 : 0.08;
    for (const w of turningWheels) {
      for (const wv of w.worldVerts) {
        if (cAbs(cSub(vWorld, wv)) < tol) return w;
      }
    }
    return null;
  };

  const mapPoint = (
    tile: VisibleHyperTile,
    localPt: C2,
    wheel: TurnWheelInfo | null,
  ): { x: number; y: number } => {
    if (curv !== 0) {
      let worldPt = mobiusApply(tile.mobius, localPt, curv);
      if (wheel) {
        worldPt = mobiusApply(wheel.rotMob, worldPt, curv);
      }
      const viewPt = mobiusApply(opts.viewMobius, worldPt, curv);
      if (isHyp) {
        const d = toDisplayDisk(viewPt, opts.projection);
        return { x: cx + d.re * diskRadius, y: cy - d.im * diskRadius };
      }
      return { x: cx + viewPt.re * sphScale, y: cy - viewPt.im * sphScale };
    }

    let worldPt = rigidApply(tile.rigid, localPt);
    if (wheel) {
      const dx = worldPt.re - wheel.center.re;
      const dy = worldPt.im - wheel.center.im;
      const c = Math.cos(wheel.angle);
      const s = Math.sin(wheel.angle);
      worldPt = {
        re: wheel.center.re + c * dx - s * dy,
        im: wheel.center.im + s * dx + c * dy,
      };
    }
    return {
      x: cx + (worldPt.re + opts.eucPanX) * unitPx,
      y: cy - (worldPt.im + opts.eucPanY) * unitPx,
    };
  };

  const drawStickerPoly = (
    tile: VisibleHyperTile,
    st: LocalStickerPoly,
    wheel: TurnWheelInfo | null,
    isHovered: boolean,
  ) => {
    const fs = engine.faces[tile.face];
    const logIdx = (st.physIdx + tile.edgeOffset) % engine.p;
    const colorIdx =
      st.kind === 'center'
        ? fs.center
        : st.kind === 'edge'
          ? fs.edges[logIdx]
          : fs.corners[logIdx];

    const pts = st.verts.map((v) => mapPoint(tile, v, wheel));
    // Skip microscopic far-boundary stickers (< 1.5px span)
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const pt of pts) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    if (maxX - minX < 1.3 && maxY - minY < 1.3) return;

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();

    ctx.fillStyle = engine.colors[colorIdx % engine.colors.length];
    ctx.fill();

    // Subtle crisp bevel edge
    ctx.lineWidth = Math.min(1.6, Math.max(0.45, (maxX - minX) * 0.045));
    ctx.strokeStyle = isHovered ? 'rgba(255,255,255,0.65)' : 'rgba(6, 9, 16, 0.82)';
    ctx.stroke();
  };

  // Pass 1: Draw tile dark backing + all stationary stickers
  interface DeferredSticker {
    tile: VisibleHyperTile;
    st: LocalStickerPoly;
    wheel: TurnWheelInfo;
    isHovered: boolean;
  }
  const deferredRotating: DeferredSticker[] = [];

  for (const tile of cover) {
    // On spherical stereographic projection, skip the single back-pole tile that explodes to infinity
    if (isSph) {
      const vc = mobiusApply(mobiusMul(opts.viewMobius, tile.mobius, 1), { re: 0, im: 0 }, 1);
      if (cAbs(vc) > 2.45) continue;
    }
    const isHovered = opts.hoveredFace !== null && tile.quotientFace === opts.hoveredFace;

    // Draw dark plastic tile silhouette underneath
    const outerPts = template.outerVerts.map((v) => mapPoint(tile, v, null));
    ctx.beginPath();
    ctx.moveTo(outerPts[0].x, outerPts[0].y);
    for (let i = 1; i < outerPts.length; i++) ctx.lineTo(outerPts[i].x, outerPts[i].y);
    ctx.closePath();
    ctx.fillStyle = isHovered ? 'rgba(30, 41, 66, 0.96)' : 'rgba(9, 12, 20, 0.94)';
    ctx.fill();

    for (const st of template.stickers) {
      const wheel = findStickerWheel(tile, st.kind, st.physIdx);
      if (wheel) {
        deferredRotating.push({ tile, st, wheel, isHovered });
      } else {
        drawStickerPoly(tile, st, null, isHovered);
      }
    }
  }

  // Pass 2: Draw actively rotating hyperbolic/Euclidean wheel stickers cleanly on top!
  for (const item of deferredRotating) {
    drawStickerPoly(item.tile, item.st, item.wheel, item.isHovered);
  }

  // Pass 3: Luminous hover outline around ALL periodic copies of the hovered quotient face!
  if (opts.hoveredFace !== null) {
    ctx.save();
    for (const tile of cover) {
      if (tile.quotientFace !== opts.hoveredFace) continue;
      if (isSph) {
        const vc = mobiusApply(mobiusMul(opts.viewMobius, tile.mobius, 1), { re: 0, im: 0 }, 1);
        if (cAbs(vc) > 2.45) continue;
      }
      const wheel =
        turningWheels.find((w) => w.tile.id === tile.id) ?? null;
      const outerPts = template.outerVerts.map((v) => mapPoint(tile, v, wheel));
      ctx.beginPath();
      ctx.moveTo(outerPts[0].x, outerPts[0].y);
      for (let i = 1; i < outerPts.length; i++) ctx.lineTo(outerPts[i].x, outerPts[i].y);
      ctx.closePath();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.stroke();
    }
    ctx.restore();
  }

  // Optional subtle face number labels on larger center stickers
  if (opts.showLabels) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const tile of cover) {
      if (isSph) {
        const vc = mobiusApply(mobiusMul(opts.viewMobius, tile.mobius, 1), { re: 0, im: 0 }, 1);
        if (cAbs(vc) > 2.45) continue;
      }
      const wheel = turningWheels.find((w) => w.tile.id === tile.id) ?? null;
      const cPt = mapPoint(tile, { re: 0, im: 0 }, wheel);
      const v0 = mapPoint(tile, template.outerVerts[0], wheel);
      const rad = Math.hypot(v0.x - cPt.x, v0.y - cPt.y);
      if (rad < 20) continue;
      ctx.font = `700 ${Math.min(14, Math.max(10, Math.round(rad * 0.28)))}px ui-monospace, SFMono-Regular, monospace`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.strokeText(String(tile.quotientFace + 1), cPt.x, cPt.y);
      ctx.fillStyle = 'rgba(8, 11, 20, 0.92)';
      ctx.fillText(String(tile.quotientFace + 1), cPt.x, cPt.y);
    }
    ctx.restore();
  }

  ctx.restore();

  // Crisp glowing horizon ring around the Poincaré / Klein Disk or Torus aperture
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, isHyp ? diskRadius : diskRadius * 1.03, 0, Math.PI * 2);
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = isHyp ? 'rgba(56, 189, 248, 0.42)' : 'rgba(129, 140, 248, 0.32)';
  ctx.stroke();
  ctx.restore();
}
