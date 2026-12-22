import * as THREE from 'three';
import type { PreciseShapePart, Vec3 } from '../types/ifcReview';

type Mat4 = number[];

export interface AppliedShiftTransform {
  x: number;
  y: number;
  z: number;
  rotDeg: number;
}

function identityMat4(): Mat4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      out[r * 4 + c] =
        a[r * 4 + 0] * b[0 * 4 + c] +
        a[r * 4 + 1] * b[1 * 4 + c] +
        a[r * 4 + 2] * b[2 * 4 + c] +
        a[r * 4 + 3] * b[3 * 4 + c];
    }
  }
  return out;
}

function transformPoint(m: Mat4, p: Vec3): Vec3 {
  return {
    x: m[0] * p.x + m[1] * p.y + m[2] * p.z + m[3],
    y: m[4] * p.x + m[5] * p.y + m[6] * p.z + m[7],
    z: m[8] * p.x + m[9] * p.y + m[10] * p.z + m[11],
  };
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-9) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function transformDir(m: Mat4, d: Vec3): Vec3 {
  return normalize({
    x: m[0] * d.x + m[1] * d.y + m[2] * d.z,
    y: m[4] * d.x + m[5] * d.y + m[6] * d.z,
    z: m[8] * d.x + m[9] * d.y + m[10] * d.z,
  });
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function getRef(v: unknown): number | null {
  if (typeof v === 'string' && v.startsWith('#')) {
    const n = parseInt(v.slice(1), 10);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function asNum(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = parseFloat(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function asStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function parseStepArgs(src: string, start: number, end: number): unknown[] {
  const result: unknown[] = [];
  let i = start;

  function skipWs() {
    while (i < end) {
      const ch = src[i];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        i++;
      } else if (ch === '/' && i + 1 < end && src[i + 1] === '*') {
        const close = src.indexOf('*/', i + 2);
        if (close === -1 || close >= end) {
          i = end;
          break;
        }
        i = close + 2;
      } else {
        break;
      }
    }
  }

  function parseValue(depth: number): unknown {
    skipWs();
    if (i >= end || depth > 32) return null;
    const ch = src[i];
    if (ch === '(') {
      i++;
      const list: unknown[] = [];
      skipWs();
      while (i < end && src[i] !== ')') {
        const before = i;
        list.push(parseValue(depth + 1));
        skipWs();
        if (i < end && src[i] === ',') i++;
        else if (i === before) i++;
        skipWs();
      }
      if (i < end && src[i] === ')') i++;
      return list;
    }
    if (ch === "'") {
      i++;
      const strStart = i;
      let hasEsc = false;
      while (i < end) {
        if (src[i] === "'") {
          if (i + 1 < end && src[i + 1] === "'") {
            hasEsc = true;
            i += 2;
          } else {
            const out = hasEsc ? src.slice(strStart, i).replace(/''/g, "'") : src.slice(strStart, i);
            i++;
            return out;
          }
        } else {
          i++;
        }
      }
      return src.slice(strStart, end);
    }
    if (ch === ')' || ch === ',') return null;

    const tokStart = i;
    while (i < end && src[i] !== ',' && src[i] !== ')' && src[i] !== '(' && src[i] !== "'") {
      i++;
    }
    const token = src.slice(tokStart, i).trim();
    if (i < end && src[i] === '(') {
      const inner = parseValue(depth + 1);
      return inner;
    }
    if (token === '$' || token === '*') return null;
    if (token.startsWith('#')) return token;
    if (token === '.T.') return true;
    if (token === '.F.') return false;
    if (/^[+-]?\d+(\.\d+)?([eEdD][+-]?\d+)?$/.test(token)) {
      return parseFloat(token.replace(/[dD]/, 'e'));
    }
    return token;
  }

  while (i < end) {
    skipWs();
    if (i >= end) break;
    const before = i;
    result.push(parseValue(0));
    skipWs();
    if (i < end && src[i] === ',') i++;
    else if (i === before) i++;
  }
  return result;
}

interface IndexedIfcData {
  content: string;
  count: number;
  entIds: Int32Array;
  entTypeCodes: Uint16Array;
  entArgStart: Int32Array;
  entArgEnd: Int32Array;
  codeToType: string[];
  idToIdxDirect: Int32Array;
  directCap: number;
  idToIdxOverflow: Map<number, number>;
  unitScaleToFeet: number;
  argsCache: Map<number, unknown[]>;
}

const indexedCache = new Map<string, IndexedIfcData>();

function buildIndexedIfc(content: string): IndexedIfcData {
  const sig = `${content.length}_${content.slice(0, 128)}_${content.slice(-64)}`;
  const existing = indexedCache.get(sig);
  if (existing && existing.content === content) return existing;

  let cap = Math.max(4096, Math.min(262144, Math.floor(content.length / 80)));
  let count = 0;
  let entIds = new Int32Array(cap);
  let entTypeCodes = new Uint16Array(cap);
  let entArgStart = new Int32Array(cap);
  let entArgEnd = new Int32Array(cap);
  const typeToCode = new Map<string, number>();
  const codeToType: string[] = [];

  const DIRECT_LIMIT = 6_000_000;
  let directCap = Math.min(DIRECT_LIMIT, Math.max(16384, cap * 2));
  let idToIdxDirect = new Int32Array(directCap).fill(-1);
  const idToIdxOverflow = new Map<number, number>();

  const unitAssignIdxs: number[] = [];
  const unitIdxs: number[] = [];

  const grow = () => {
    const nCap = cap * 2;
    const nIds = new Int32Array(nCap);
    const nTypes = new Uint16Array(nCap);
    const nStart = new Int32Array(nCap);
    const nEnd = new Int32Array(nCap);
    nIds.set(entIds);
    nTypes.set(entTypeCodes);
    nStart.set(entArgStart);
    nEnd.set(entArgEnd);
    entIds = nIds;
    entTypeCodes = nTypes;
    entArgStart = nStart;
    entArgEnd = nEnd;
    cap = nCap;
  };

  const ensureDirect = (id: number) => {
    let nCap = directCap;
    while (nCap <= id && nCap < DIRECT_LIMIT) nCap = Math.min(DIRECT_LIMIT, nCap * 2);
    if (nCap > directCap) {
      const next = new Int32Array(nCap).fill(-1);
      next.set(idToIdxDirect);
      idToIdxDirect = next;
      directCap = nCap;
    }
  };

  const dataMatch = content.slice(0, Math.min(content.length, 65536)).match(/\bDATA\s*;/i);
  let idx = dataMatch && dataMatch.index !== undefined ? dataMatch.index + dataMatch[0].length : 0;
  const len = content.length;

  while (idx < len) {
    while (idx < len) {
      const ch = content[idx];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') idx++;
      else if (ch === '/' && idx + 1 < len && content[idx + 1] === '*') {
        const endC = content.indexOf('*/', idx + 2);
        if (endC === -1) { idx = len; break; }
        idx = endC + 2;
      } else break;
    }
    if (idx >= len) break;
    if (content[idx] !== '#') {
      if (content.startsWith('ENDSEC', idx)) break;
      const nextHash = content.indexOf('#', idx);
      if (nextHash === -1) break;
      idx = nextHash;
    }
    const hashPos = idx;
    let cursor = hashPos + 1;
    let inString = false;
    let eqPos = -1;
    let openParen = -1;
    let lastCloseParen = -1;
    let stmtEnd = -1;

    while (cursor < len) {
      const c = content[cursor];
      if (c === "'") {
        if (cursor + 1 < len && content[cursor + 1] === "'") {
          cursor += 2;
          continue;
        }
        inString = !inString;
      } else if (!inString) {
        if (c === '/' && cursor + 1 < len && content[cursor + 1] === '*') {
          const endC = content.indexOf('*/', cursor + 2);
          if (endC === -1) break;
          cursor = endC + 2;
          continue;
        }
        if (c === '=' && eqPos === -1) eqPos = cursor;
        else if (c === '(' && eqPos !== -1 && openParen === -1) openParen = cursor;
        else if (c === ')') lastCloseParen = cursor;
        else if (c === ';') {
          stmtEnd = cursor;
          break;
        }
      }
      cursor++;
    }
    if (stmtEnd === -1) break;
    idx = stmtEnd + 1;
    if (eqPos === -1 || openParen === -1 || lastCloseParen <= openParen) continue;

    let id = 0;
    let p = hashPos + 1;
    while (p < eqPos && (content[p] === ' ' || content[p] === '\t')) p++;
    let hasDigits = false;
    while (p < eqPos) {
      const code = content.charCodeAt(p);
      if (code >= 48 && code <= 57) {
        id = id * 10 + (code - 48);
        hasDigits = true;
        p++;
      } else break;
    }
    if (!hasDigits) continue;

    const rawType = content.slice(eqPos + 1, openParen).trim().toUpperCase();
    if (!rawType) continue;

    let tCode = typeToCode.get(rawType);
    if (tCode === undefined) {
      tCode = codeToType.length;
      typeToCode.set(rawType, tCode);
      codeToType.push(rawType);
    }

    if (count >= cap) grow();
    const entIdx = count++;
    entIds[entIdx] = id;
    entTypeCodes[entIdx] = tCode;
    entArgStart[entIdx] = openParen + 1;
    entArgEnd[entIdx] = lastCloseParen;

    if (id >= 0 && id < DIRECT_LIMIT) {
      if (id >= directCap) ensureDirect(id);
      idToIdxDirect[id] = entIdx;
    } else {
      idToIdxOverflow.set(id, entIdx);
    }

    if (rawType === 'IFCUNITASSIGNMENT') unitAssignIdxs.push(entIdx);
    else if (rawType === 'IFCCONVERSIONBASEDUNIT' || rawType === 'IFCSIUNIT') unitIdxs.push(entIdx);
  }

  const argsCache = new Map<number, unknown[]>();
  const getTypeByIdx = (eIdx: number) => codeToType[entTypeCodes[eIdx]];
  const getArgsByIdx = (eIdx: number) => {
    const cached = argsCache.get(eIdx);
    if (cached) return cached;
    const s = entArgStart[eIdx];
    const e = entArgEnd[eIdx];
    const parsed = e > s ? parseStepArgs(content, s, e) : [];
    argsCache.set(eIdx, parsed);
    return parsed;
  };
  const lookupIdx = (id: number) => (id >= 0 && id < directCap ? idToIdxDirect[id] : idToIdxOverflow.get(id) ?? -1);

  let unitScaleToFeet = 1 / 304.8;
  let foundExplicitUnit = false;
  const assignedUnitIdxs: number[] = [];
  for (const uaIdx of unitAssignIdxs) {
    const list = getArgsByIdx(uaIdx)[0];
    if (Array.isArray(list)) {
      for (const r of list) {
        const uid = getRef(r);
        const uIdx = uid ? lookupIdx(uid) : -1;
        if (uIdx !== -1) assignedUnitIdxs.push(uIdx);
      }
    }
  }
  const candUnits = assignedUnitIdxs.length > 0 ? assignedUnitIdxs : unitIdxs;
  const siScale = (prefixRaw: string, nameRaw: string): number | null => {
    const prefix = prefixRaw.toUpperCase();
    const name = nameRaw.toUpperCase();
    if (!name.includes('METRE') && !name.includes('METER')) return null;
    if (prefix.includes('MILLI')) return 1 / 304.8;
    if (prefix.includes('CENTI')) return 1 / 30.48;
    if (prefix.includes('DECI')) return 0.3280839895;
    if (prefix.includes('KILO')) return 3280.839895;
    return 3.280839895;
  };

  for (const uIdx of candUnits) {
    const uType = getTypeByIdx(uIdx);
    const args = getArgsByIdx(uIdx);
    if (uType === 'IFCCONVERSIONBASEDUNIT') {
      if (!asStr(args[1]).toUpperCase().includes('LENGTHUNIT')) continue;
      const mId = getRef(args[3]);
      const mIdx = mId ? lookupIdx(mId) : -1;
      if (mIdx !== -1 && getTypeByIdx(mIdx) === 'IFCMEASUREWITHUNIT') {
        const ma = getArgsByIdx(mIdx);
        const val = asNum(ma[0], NaN);
        const bId = getRef(ma[1]);
        const bIdx = bId ? lookupIdx(bId) : -1;
        if (Number.isFinite(val) && val > 0 && bIdx !== -1 && getTypeByIdx(bIdx) === 'IFCSIUNIT') {
          const ba = getArgsByIdx(bIdx);
          const sc = siScale(asStr(ba[2]), asStr(ba[3]));
          if (sc !== null) {
            unitScaleToFeet = val * sc;
            foundExplicitUnit = true;
            break;
          }
        }
      }
      const un = asStr(args[2]).toUpperCase();
      if (un.includes('FOOT') || un.includes('FEET') || un === 'FT') {
        unitScaleToFeet = 1;
        foundExplicitUnit = true;
        break;
      }
      if (un.includes('INCH') || un === 'IN') {
        unitScaleToFeet = 1 / 12;
        foundExplicitUnit = true;
        break;
      }
    }
  }
  if (!foundExplicitUnit) {
    for (const uIdx of candUnits) {
      if (getTypeByIdx(uIdx) !== 'IFCSIUNIT') continue;
      const args = getArgsByIdx(uIdx);
      if (!asStr(args[1]).toUpperCase().includes('LENGTHUNIT')) continue;
      const sc = siScale(asStr(args[2]), asStr(args[3]));
      if (sc !== null) {
        unitScaleToFeet = sc;
        break;
      }
    }
  }

  const result: IndexedIfcData = {
    content,
    count,
    entIds,
    entTypeCodes,
    entArgStart,
    entArgEnd,
    codeToType,
    idToIdxDirect,
    directCap,
    idToIdxOverflow,
    unitScaleToFeet,
    argsCache,
  };
  if (indexedCache.size >= 3) {
    const oldest = indexedCache.keys().next().value;
    if (oldest !== undefined) indexedCache.delete(oldest);
  }
  indexedCache.set(sig, result);
  return result;
}

function stripClosingDup3D(pts: Vec3[]): Vec3[] {
  if (pts.length > 2) {
    const f = pts[0];
    const l = pts[pts.length - 1];
    if (Math.hypot(f.x - l.x, f.y - l.y, f.z - l.z) < 1e-6) {
      return pts.slice(0, -1);
    }
  }
  return pts;
}

function triangulate3DFaceLoop(
  rawOuter3D: Vec3[],
  rawHoles3D: Vec3[][],
  outPositions: number[]
): void {
  const outer3D = stripClosingDup3D(rawOuter3D);
  const holes3D = rawHoles3D.map(stripClosingDup3D).filter((h) => h.length >= 3);
  if (outer3D.length < 3) return;
  if (outer3D.length === 3 && holes3D.length === 0) {
    const a = outer3D[0];
    const b = outer3D[1];
    const c = outer3D[2];
    outPositions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    return;
  }

  // Newell normal for robust planar projection even on concave/self-collinear loops
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < outer3D.length; i++) {
    const cur = outer3D[i];
    const nxt = outer3D[(i + 1) % outer3D.length];
    nx += (cur.y - nxt.y) * (cur.z + nxt.z);
    ny += (cur.z - nxt.z) * (cur.x + nxt.x);
    nz += (cur.x - nxt.x) * (cur.y + nxt.y);
  }
  const nLen = Math.hypot(nx, ny, nz);
  if (nLen < 1e-10) return;
  const nrm = { x: nx / nLen, y: ny / nLen, z: nz / nLen };

  const refAxis = Math.abs(nrm.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const uAxis = normalize(cross(refAxis, nrm));
  const vAxis = normalize(cross(nrm, uAxis));
  const origin = outer3D[0];

  const to2D = (p: Vec3): THREE.Vector2 => {
    const dx = p.x - origin.x;
    const dy = p.y - origin.y;
    const dz = p.z - origin.z;
    return new THREE.Vector2(dx * uAxis.x + dy * uAxis.y + dz * uAxis.z, dx * vAxis.x + dy * vAxis.y + dz * vAxis.z);
  };

  const contour = outer3D.map(to2D);
  const holes = holes3D.map((h) => h.map(to2D));

  // Vertex index lookup aligns 1:1 with ShapeUtils.triangulateShape(contour, holes)
  const all3D: Vec3[] = [...outer3D];
  for (const h of holes3D) {
    for (const p of h) all3D.push(p);
  }

  const faces = THREE.ShapeUtils.triangulateShape(contour, holes);
  for (const tri of faces) {
    const p0 = all3D[tri[0]];
    const p1 = all3D[tri[1]];
    const p2 = all3D[tri[2]];
    if (!p0 || !p1 || !p2) continue;
    outPositions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
  }
}

function applyShiftToVec3(p: Vec3, tf: AppliedShiftTransform): Vec3 {
  const r = ((tf.rotDeg % 360) + 360) % 360;
  let rx = p.x;
  let ry = p.y;
  if (Math.abs(r - 90) < 1e-4) {
    rx = -p.y;
    ry = p.x;
  } else if (Math.abs(r - 180) < 1e-4) {
    rx = -p.x;
    ry = -p.y;
  } else if (Math.abs(r - 270) < 1e-4) {
    rx = p.y;
    ry = -p.x;
  } else if (r > 1e-4 && Math.abs(r - 360) > 1e-4) {
    const rad = (r * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    rx = p.x * c - p.y * s;
    ry = p.x * s + p.y * c;
  }
  return { x: rx + tf.x, y: ry + tf.y, z: p.z + tf.z };
}

function applyShiftToDir(d: Vec3, rotDeg: number): Vec3 {
  const r = ((rotDeg % 360) + 360) % 360;
  if (Math.abs(r - 90) < 1e-4) return { x: -d.y, y: d.x, z: d.z };
  if (Math.abs(r - 180) < 1e-4) return { x: -d.x, y: -d.y, z: d.z };
  if (Math.abs(r - 270) < 1e-4) return { x: d.y, y: -d.x, z: d.z };
  if (r > 1e-4 && Math.abs(r - 360) > 1e-4) {
    const rad = (r * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return { x: d.x * c - d.y * s, y: d.x * s + d.y * c, z: d.z };
  }
  return d;
}

export function extractPreciseElementShape(
  ifcText: string,
  targetIfcId: number,
  appliedTransform?: AppliedShiftTransform
): PreciseShapePart[] {
  const data = buildIndexedIfc(ifcText);
  const { content, entTypeCodes, entArgStart, entArgEnd, codeToType, idToIdxDirect, directCap, idToIdxOverflow, unitScaleToFeet, argsCache } = data;

  const lookupIdx = (id: number) => (id >= 0 && id < directCap ? idToIdxDirect[id] : idToIdxOverflow.get(id) ?? -1);
  const getTypeByIdx = (eIdx: number) => codeToType[entTypeCodes[eIdx]];
  const getArgsByIdx = (eIdx: number) => {
    const cached = argsCache.get(eIdx);
    if (cached) return cached;
    const s = entArgStart[eIdx];
    const e = entArgEnd[eIdx];
    const parsed = e > s ? parseStepArgs(content, s, e) : [];
    argsCache.set(eIdx, parsed);
    return parsed;
  };

  const eIdx = lookupIdx(targetIfcId);
  if (eIdx === -1) return [];

  const resolvePoint = (refVal: unknown): Vec3 => {
    const id = getRef(refVal);
    if (!id) return { x: 0, y: 0, z: 0 };
    const pIdx = lookupIdx(id);
    if (pIdx === -1 || getTypeByIdx(pIdx) !== 'IFCCARTESIANPOINT') return { x: 0, y: 0, z: 0 };
    const coords = getArgsByIdx(pIdx)[0];
    if (!Array.isArray(coords)) return { x: 0, y: 0, z: 0 };
    return {
      x: asNum(coords[0]) * unitScaleToFeet,
      y: asNum(coords[1]) * unitScaleToFeet,
      z: asNum(coords[2]) * unitScaleToFeet,
    };
  };

  const resolveDirection = (refVal: unknown, fallback: Vec3): Vec3 => {
    const id = getRef(refVal);
    if (!id) return fallback;
    const dIdx = lookupIdx(id);
    if (dIdx === -1 || getTypeByIdx(dIdx) !== 'IFCDIRECTION') return fallback;
    const ratios = getArgsByIdx(dIdx)[0];
    if (!Array.isArray(ratios) || ratios.length < 2) return fallback;
    return normalize({
      x: asNum(ratios[0], fallback.x),
      y: asNum(ratios[1], fallback.y),
      z: ratios.length >= 3 ? asNum(ratios[2], 0) : 0,
    });
  };

  const invertRigidMat4 = (m: Mat4): Mat4 => {
    const tx = m[3];
    const ty = m[7];
    const tz = m[11];
    return [
      m[0], m[4], m[8], -(m[0] * tx + m[4] * ty + m[8] * tz),
      m[1], m[5], m[9], -(m[1] * tx + m[5] * ty + m[9] * tz),
      m[2], m[6], m[10], -(m[2] * tx + m[6] * ty + m[10] * tz),
      0, 0, 0, 1,
    ];
  };

  const resolveAxis2Placement = (refVal: unknown): Mat4 => {
    const id = getRef(refVal);
    if (!id) return identityMat4();
    const aIdx = lookupIdx(id);
    if (aIdx === -1) return identityMat4();
    const args = getArgsByIdx(aIdx);
    const loc = resolvePoint(args[0]);
    if (getTypeByIdx(aIdx) === 'IFCAXIS2PLACEMENT2D') {
      const refDir = resolveDirection(args[1], { x: 1, y: 0, z: 0 });
      const xAxis = normalize({ x: refDir.x, y: refDir.y, z: 0 });
      const zAxis = { x: 0, y: 0, z: 1 };
      const yAxis = normalize(cross(zAxis, xAxis));
      return [
        xAxis.x, yAxis.x, zAxis.x, loc.x,
        xAxis.y, yAxis.y, zAxis.y, loc.y,
        xAxis.z, yAxis.z, zAxis.z, loc.z,
        0, 0, 0, 1,
      ];
    }
    const zAxis = resolveDirection(args[1], { x: 0, y: 0, z: 1 });
    const refX = resolveDirection(args[2], { x: 1, y: 0, z: 0 });
    const d = dot(refX, zAxis);
    let xAxis: Vec3 = { x: refX.x - d * zAxis.x, y: refX.y - d * zAxis.y, z: refX.z - d * zAxis.z };
    if (Math.hypot(xAxis.x, xAxis.y, xAxis.z) < 1e-6) {
      xAxis = Math.abs(zAxis.z) < 0.9
        ? normalize(cross({ x: 0, y: 0, z: 1 }, zAxis))
        : normalize(cross({ x: 0, y: 1, z: 0 }, zAxis));
    } else {
      xAxis = normalize(xAxis);
    }
    const yAxis = normalize(cross(zAxis, xAxis));
    return [
      xAxis.x, yAxis.x, zAxis.x, loc.x,
      xAxis.y, yAxis.y, zAxis.y, loc.y,
      xAxis.z, yAxis.z, zAxis.z, loc.z,
      0, 0, 0, 1,
    ];
  };

  const resolveTransformOperator = (refVal: unknown): Mat4 => {
    const id = getRef(refVal);
    if (!id) return identityMat4();
    const tIdx = lookupIdx(id);
    if (tIdx === -1) return identityMat4();
    const args = getArgsByIdx(tIdx);
    const hasA1 = Boolean(getRef(args[0]));
    const hasA2 = Boolean(getRef(args[1]));
    const hasA3 = Boolean(getRef(args[4]));
    let axis1: Vec3;
    let axis2: Vec3;
    let axis3: Vec3;

    if (!hasA1 && !hasA2 && hasA3) {
      axis3 = resolveDirection(args[4], { x: 0, y: 0, z: 1 });
      axis1 = Math.abs(axis3.z) < 0.9
        ? normalize(cross({ x: 0, y: 0, z: 1 }, axis3))
        : normalize(cross({ x: 0, y: 1, z: 0 }, axis3));
      axis2 = normalize(cross(axis3, axis1));
    } else {
      axis1 = resolveDirection(args[0], { x: 1, y: 0, z: 0 });
      if (!hasA2 && hasA3) {
        axis3 = resolveDirection(args[4], { x: 0, y: 0, z: 1 });
        axis2 = normalize(cross(axis3, axis1));
      } else {
        const rawA2 = resolveDirection(args[1], Math.abs(axis1.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 });
        const d12 = dot(rawA2, axis1);
        axis2 = { x: rawA2.x - d12 * axis1.x, y: rawA2.y - d12 * axis1.y, z: rawA2.z - d12 * axis1.z };
        axis2 = Math.hypot(axis2.x, axis2.y, axis2.z) < 1e-6
          ? normalize(cross({ x: 0, y: 0, z: 1 }, axis1))
          : normalize(axis2);
        axis3 = resolveDirection(args[4], normalize(cross(axis1, axis2)));
      }
    }
    const origin = resolvePoint(args[2]);
    const s1 = asNum(args[3], 1);
    const s2 = asNum(args[5], s1);
    const s3 = asNum(args[6], s1);
    return [
      axis1.x * s1, axis2.x * s2, axis3.x * s3, origin.x,
      axis1.y * s1, axis2.y * s2, axis3.y * s3, origin.y,
      axis1.z * s1, axis2.z * s2, axis3.z * s3, origin.z,
      0, 0, 0, 1,
    ];
  };

  const resolveLocalPlacement = (refVal: unknown, depth = 0): Mat4 => {
    const id = getRef(refVal);
    if (!id || depth > 24) return identityMat4();
    const pIdx = lookupIdx(id);
    if (pIdx === -1 || getTypeByIdx(pIdx) !== 'IFCLOCALPLACEMENT') return identityMat4();
    const args = getArgsByIdx(pIdx);
    return mulMat4(resolveLocalPlacement(args[0], depth + 1), resolveAxis2Placement(args[1]));
  };

  const extract2DCurve = (curveRef: unknown): [number, number][] => {
    const cid = getRef(curveRef);
    const cIdx = cid ? lookupIdx(cid) : -1;
    if (cIdx === -1) return [];
    const cType = getTypeByIdx(cIdx);
    const ca = getArgsByIdx(cIdx);
    const pts: [number, number][] = [];

    if (cType === 'IFCPOLYLINE' && Array.isArray(ca[0])) {
      for (const pRef of ca[0].slice(0, 512)) {
        const p = resolvePoint(pRef);
        pts.push([p.x, p.y]);
      }
    } else if (cType === 'IFCINDEXEDPOLYCURVE') {
      const pid = getRef(ca[0]);
      const pIdx = pid ? lookupIdx(pid) : -1;
      const coordList = pIdx !== -1 ? getArgsByIdx(pIdx)[0] : null;
      if (Array.isArray(coordList)) {
        for (const c of coordList.slice(0, 512)) {
          if (Array.isArray(c)) {
            pts.push([asNum(c[0]) * unitScaleToFeet, asNum(c[1]) * unitScaleToFeet]);
          }
        }
      }
    } else if (cType === 'IFCCOMPOSITECURVE' && Array.isArray(ca[0])) {
      for (const segRef of ca[0].slice(0, 128)) {
        const sid = getRef(segRef);
        const sIdx = sid ? lookupIdx(sid) : -1;
        if (sIdx === -1) continue;
        const sa = getArgsByIdx(sIdx);
        // IFCCOMPOSITECURVESEGMENT(..., ParentCurve[2])
        const sub = extract2DCurve(sa[2]);
        for (const pt of sub) pts.push(pt);
      }
    } else if (cType === 'IFCTRIMMEDCURVE') {
      const basisId = getRef(ca[0]);
      const bIdx = basisId ? lookupIdx(basisId) : -1;
      if (bIdx !== -1 && getTypeByIdx(bIdx) === 'IFCCIRCLE') {
        const ba = getArgsByIdx(bIdx);
        const pos = resolveAxis2Placement(ba[0]);
        const r = asNum(ba[1]) * unitScaleToFeet;
        const cx = pos[3];
        const cy = pos[7];
        const p1Ref = Array.isArray(ca[1]) ? ca[1].find((x) => getRef(x) !== null) : null;
        const p2Ref = Array.isArray(ca[2]) ? ca[2].find((x) => getRef(x) !== null) : null;
        const t1Num = Array.isArray(ca[1]) ? ca[1].find((x) => typeof x === 'number') as number | undefined : undefined;
        const t2Num = Array.isArray(ca[2]) ? ca[2].find((x) => typeof x === 'number') as number | undefined : undefined;
        let a1 = t1Num ?? 0;
        let a2 = t2Num ?? Math.PI * 2;
        if (p1Ref && p2Ref) {
          const p1 = resolvePoint(p1Ref);
          const p2 = resolvePoint(p2Ref);
          a1 = Math.atan2(p1.y - cy, p1.x - cx);
          a2 = Math.atan2(p2.y - cy, p2.x - cx);
        }
        const sense = ca[3] !== false;
        if (sense && a2 <= a1) a2 += Math.PI * 2;
        if (!sense && a1 <= a2) a1 += Math.PI * 2;
        const segs = 12;
        for (let k = 0; k <= segs; k++) {
          const ang = a1 + ((a2 - a1) * k) / segs;
          pts.push([cx + Math.cos(ang) * r, cy + Math.sin(ang) * r]);
        }
      } else if (basisId) {
        return extract2DCurve(ca[0]);
      }
    } else if (cType === 'IFCCIRCLE') {
      const pos = resolveAxis2Placement(ca[0]);
      const r = asNum(ca[1]) * unitScaleToFeet;
      const cx = pos[3];
      const cy = pos[7];
      for (let k = 0; k < 24; k++) {
        const ang = (k / 24) * Math.PI * 2;
        pts.push([cx + Math.cos(ang) * r, cy + Math.sin(ang) * r]);
      }
    }

    if (pts.length >= 2) {
      const f = pts[0];
      const l = pts[pts.length - 1];
      if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-5) pts.pop();
    }
    return pts;
  };

  const resolveEdgeLoop3D = (loopIdx: number): Vec3[] => {
    const edgeRefs = getArgsByIdx(loopIdx)[0];
    if (!Array.isArray(edgeRefs)) return [];
    const pts: Vec3[] = [];
    for (const oeRef of edgeRefs.slice(0, 256)) {
      const oeId = getRef(oeRef);
      const oeIdx = oeId ? lookupIdx(oeId) : -1;
      if (oeIdx === -1) continue;
      const oeArgs = getArgsByIdx(oeIdx);
      const edgeElId = getRef(oeArgs[2]);
      const orientation = oeArgs[3] !== false;
      const eeIdx = edgeElId ? lookupIdx(edgeElId) : -1;
      if (eeIdx === -1) continue;
      const eeArgs = getArgsByIdx(eeIdx);
      const vRef = orientation ? eeArgs[0] : eeArgs[1];
      const vId = getRef(vRef);
      const vIdx = vId ? lookupIdx(vId) : -1;
      if (vIdx !== -1) {
        pts.push(resolvePoint(getArgsByIdx(vIdx)[0]));
      }
    }
    return pts;
  };

  const extractProfileShape = (
    profRef: unknown,
    depth = 0
  ): { outer?: [number, number][]; holes?: [number, number][][]; posMat: Mat4; radiusFt?: number; rectDimsFt?: [number, number] } => {
    if (depth > 4) return { posMat: identityMat4() };
    const id = getRef(profRef);
    const pIdx = id ? lookupIdx(id) : -1;
    if (pIdx === -1) return { posMat: identityMat4() };
    const pType = getTypeByIdx(pIdx);
    const pa = getArgsByIdx(pIdx);

    if (pType === 'IFCDERIVEDPROFILEDEF' || pType === 'IFCMIRROREDPROFILEDEF') {
      return extractProfileShape(pa[2], depth + 1);
    }

    if (pType === 'IFCARBITRARYCLOSEDPROFILEDEF' || pType === 'IFCARBITRARYPROFILEDEFWITHVOIDS') {
      const outer = extract2DCurve(pa[2]);
      const holes: [number, number][][] = [];
      if (pType === 'IFCARBITRARYPROFILEDEFWITHVOIDS' && Array.isArray(pa[3])) {
        for (const hRef of pa[3]) {
          const hp = extract2DCurve(hRef);
          if (hp.length >= 3) holes.push(hp);
        }
      }
      return { outer: outer.length >= 3 ? outer : undefined, holes: holes.length > 0 ? holes : undefined, posMat: identityMat4() };
    }

    if (pType === 'IFCCENTERLINEPROFILEDEF' || pType === 'IFCARBITRARYOPENPROFILEDEF') {
      const clPts = extract2DCurve(pa[pType === 'IFCCENTERLINEPROFILEDEF' ? 3 : 2]);
      const thkFt =
        pType === 'IFCCENTERLINEPROFILEDEF'
          ? Math.max(0.01, asNum(pa[4], 0.25 / 12 / unitScaleToFeet) * unitScaleToFeet)
          : 0.25 / 12;
      if (clPts.length >= 2) {
        const leftSide: [number, number][] = [];
        const rightSide: [number, number][] = [];
        const ht = thkFt * 0.5;
        for (let i = 0; i < clPts.length; i++) {
          const pPrev = clPts[Math.max(0, i - 1)];
          const pNext = clPts[Math.min(clPts.length - 1, i + 1)];
          const dx = pNext[0] - pPrev[0];
          const dy = pNext[1] - pPrev[1];
          const l = Math.hypot(dx, dy) || 1;
          const nx = -dy / l;
          const ny = dx / l;
          leftSide.push([clPts[i][0] + nx * ht, clPts[i][1] + ny * ht]);
          rightSide.push([clPts[i][0] - nx * ht, clPts[i][1] - ny * ht]);
        }
        const outer = [...leftSide, ...rightSide.reverse()];
        return { outer: outer.length >= 4 ? outer : undefined, posMat: identityMat4() };
      }
      return { posMat: identityMat4() };
    }

    const posMat = pa[2] ? resolveAxis2Placement(pa[2]) : identityMat4();

    if (pType === 'IFCRECTANGLEPROFILEDEF') {
      const w = asNum(pa[3]) * unitScaleToFeet;
      const d = asNum(pa[4]) * unitScaleToFeet;
      return { posMat, rectDimsFt: [w, d] };
    }
    if (pType === 'IFCCIRCLEPROFILEDEF') {
      return { posMat, radiusFt: asNum(pa[3]) * unitScaleToFeet };
    }
    if (pType === 'IFCCIRCLEHOLLOWPROFILEDEF') {
      const rOut = asNum(pa[3]) * unitScaleToFeet;
      const t = asNum(pa[4], rOut * 0.15) * unitScaleToFeet;
      const rIn = Math.max(0.01, rOut - t);
      const outer: [number, number][] = [];
      const hole: [number, number][] = [];
      for (let k = 0; k < 24; k++) {
        const ang = (k / 24) * Math.PI * 2;
        outer.push([Math.cos(ang) * rOut, Math.sin(ang) * rOut]);
        hole.push([Math.cos(-ang) * rIn, Math.sin(-ang) * rIn]);
      }
      return { posMat, outer, holes: [hole] };
    }
    if (pType === 'IFCRECTANGLEHOLLOWPROFILEDEF') {
      const w = asNum(pa[3]) * unitScaleToFeet * 0.5;
      const d = asNum(pa[4]) * unitScaleToFeet * 0.5;
      const t = Math.min(w * 0.45, d * 0.45, Math.max(0.01, asNum(pa[5], (w + d) * 0.12) * unitScaleToFeet));
      const outer: [number, number][] = [[-w, -d], [w, -d], [w, d], [-w, d]];
      const hole: [number, number][] = [[-w + t, -d + t], [-w + t, d - t], [w - t, d - t], [w - t, -d + t]];
      return { posMat, outer, holes: [hole] };
    }
    if (pType === 'IFCISHAPEPROFILEDEF') {
      const hw = asNum(pa[3]) * unitScaleToFeet * 0.5;
      const hd = asNum(pa[4]) * unitScaleToFeet * 0.5;
      const tw = Math.min(hw * 0.8, Math.max(0.01, asNum(pa[5], hw * 0.15) * unitScaleToFeet)) * 0.5;
      const tf = Math.min(hd * 0.6, Math.max(0.01, asNum(pa[6], hd * 0.18) * unitScaleToFeet));
      const outer: [number, number][] = [
        [-hw, -hd], [hw, -hd], [hw, -hd + tf], [tw, -hd + tf],
        [tw, hd - tf], [hw, hd - tf], [hw, hd], [-hw, hd],
        [-hw, hd - tf], [-tw, hd - tf], [-tw, -hd + tf], [-hw, -hd + tf],
      ];
      return { posMat, outer };
    }
    if (pType === 'IFCLSHAPEPROFILEDEF') {
      const d = asNum(pa[3]) * unitScaleToFeet;
      const w = asNum(pa[4] ?? pa[3]) * unitScaleToFeet;
      const t = Math.min(w * 0.45, d * 0.45, Math.max(0.01, asNum(pa[5], Math.min(w, d) * 0.16) * unitScaleToFeet));
      const hw = w * 0.5;
      const hd = d * 0.5;
      const outer: [number, number][] = [
        [-hw, -hd], [hw, -hd], [hw, -hd + t], [-hw + t, -hd + t], [-hw + t, hd], [-hw, hd],
      ];
      return { posMat, outer };
    }
    if (pType === 'IFCCSHAPEPROFILEDEF' || pType === 'IFCUSHAPEPROFILEDEF') {
      const d = asNum(pa[3]) * unitScaleToFeet;
      const w = asNum(pa[4]) * unitScaleToFeet;
      const t = Math.min(w * 0.45, d * 0.35, Math.max(0.01, asNum(pa[5], w * 0.16) * unitScaleToFeet));
      const tf = pType === 'IFCUSHAPEPROFILEDEF'
        ? Math.min(d * 0.35, Math.max(0.01, asNum(pa[6], t) * unitScaleToFeet))
        : t;
      const hw = w * 0.5;
      const hd = d * 0.5;
      const outer: [number, number][] = [
        [-hw, -hd], [hw, -hd], [hw, -hd + tf], [-hw + t, -hd + tf],
        [-hw + t, hd - tf], [hw, hd - tf], [hw, hd], [-hw, hd],
      ];
      return { posMat, outer };
    }
    if (pType === 'IFCTSHAPEPROFILEDEF') {
      const d = asNum(pa[3]) * unitScaleToFeet;
      const w = asNum(pa[4]) * unitScaleToFeet;
      const tw = Math.min(w * 0.5, Math.max(0.01, asNum(pa[5], w * 0.14) * unitScaleToFeet)) * 0.5;
      const tf = Math.min(d * 0.45, Math.max(0.01, asNum(pa[6], d * 0.14) * unitScaleToFeet));
      const hw = w * 0.5;
      const hd = d * 0.5;
      const outer: [number, number][] = [
        [-hw, hd - tf], [hw, hd - tf], [hw, hd], [-hw, hd],
      ];
      void outer;
      return {
        posMat,
        outer: [
          [-tw, -hd], [tw, -hd], [tw, hd - tf], [hw, hd - tf],
          [hw, hd], [-hw, hd], [-hw, hd - tf], [-tw, hd - tf],
        ],
      };
    }

    if (pType === 'IFCASYMMETRICISHAPEPROFILEDEF') {
      const hbw = asNum(pa[3]) * unitScaleToFeet * 0.5;
      const hd = asNum(pa[4]) * unitScaleToFeet * 0.5;
      const tw = Math.min(hbw * 0.8, Math.max(0.01, asNum(pa[5], hbw * 0.15) * unitScaleToFeet)) * 0.5;
      const tfb = Math.min(hd * 0.5, Math.max(0.01, asNum(pa[6], hd * 0.16) * unitScaleToFeet));
      const htw = asNum(pa[8], hbw * 2) * unitScaleToFeet * 0.5;
      const tft = Math.min(hd * 0.5, Math.max(0.01, asNum(pa[9], tfb / unitScaleToFeet) * unitScaleToFeet));
      return {
        posMat,
        outer: [
          [-hbw, -hd], [hbw, -hd], [hbw, -hd + tfb], [tw, -hd + tfb],
          [tw, hd - tft], [htw, hd - tft], [htw, hd], [-htw, hd],
          [-htw, hd - tft], [-tw, hd - tft], [-tw, -hd + tfb], [-hbw, -hd + tfb],
        ],
      };
    }
    if (pType === 'IFCZSHAPEPROFILEDEF') {
      const hd = asNum(pa[3]) * unitScaleToFeet * 0.5;
      const fw = asNum(pa[4]) * unitScaleToFeet;
      const tw = Math.min(fw * 0.5, Math.max(0.01, asNum(pa[5], fw * 0.15) * unitScaleToFeet)) * 0.5;
      const tf = Math.min(hd * 0.5, Math.max(0.01, asNum(pa[6], tw * 2 / unitScaleToFeet) * unitScaleToFeet));
      return {
        posMat,
        outer: [
          [-fw + tw, hd], [tw, hd], [tw, -hd + tf], [fw - tw, -hd + tf],
          [fw - tw, -hd], [-tw, -hd], [-tw, hd - tf], [-fw + tw, hd - tf],
        ],
      };
    }

    return { posMat };
  };

  const parts: PreciseShapePart[] = [];

  const collectFromItems = (items: unknown[], worldMat: Mat4, depth = 0) => {
    if (depth > 5 || parts.length >= 128) return;
    for (const itemRef of items.slice(0, 128)) {
      let curId = getRef(itemRef);
      let guard = 0;
      while (curId && guard < 48) {
        guard++;
        const gIdx = lookupIdx(curId);
        if (gIdx === -1) break;
        const gType = getTypeByIdx(gIdx);
        const ga = getArgsByIdx(gIdx);

        if (gType === 'IFCBOOLEANCLIPPINGRESULT' || gType === 'IFCBOOLEANRESULT') {
          curId = getRef(ga[1]);
          continue;
        }
        if (gType === 'IFCCSGSOLID') {
          curId = getRef(ga[0]);
          continue;
        }
        if (gType === 'IFCMAPPEDITEM') {
          const mapId = getRef(ga[0]);
          const mapIdx = mapId ? lookupIdx(mapId) : -1;
          if (mapIdx !== -1) {
            const ma = getArgsByIdx(mapIdx);
            const mapOrigin = resolveAxis2Placement(ma[0]);
            const targetMat = resolveTransformOperator(ga[1]);
            const mappedWorld = mulMat4(worldMat, mulMat4(targetMat, invertRigidMat4(mapOrigin)));
            const repId = getRef(ma[1]);
            const repIdx = repId ? lookupIdx(repId) : -1;
            const subItems = repIdx !== -1 ? getArgsByIdx(repIdx)[3] : null;
            if (Array.isArray(subItems)) {
              collectFromItems(subItems, mappedWorld, depth + 1);
            }
          }
          break;
        }

        if (gType === 'IFCEXTRUDEDAREASOLID' || gType === 'IFCEXTRUDEDAREASOLIDTAPERED') {
          const solidMat = ga[1] ? resolveAxis2Placement(ga[1]) : identityMat4();
          const prof = extractProfileShape(ga[0]);
          const combined = mulMat4(mulMat4(worldMat, solidMat), prof.posMat);
          const extDirLocal = resolveDirection(ga[2], { x: 0, y: 0, z: 1 });
          const extDirW = transformDir(mulMat4(worldMat, solidMat), extDirLocal);
          const depthFt = asNum(ga[3]) * unitScaleToFeet;
          if (depthFt > 1e-4) {
            const start = transformPoint(combined, { x: 0, y: 0, z: 0 });
            const end: Vec3 = {
              x: start.x + extDirW.x * depthFt,
              y: start.y + extDirW.y * depthFt,
              z: start.z + extDirW.z * depthFt,
            };
            if (prof.outer && prof.outer.length >= 3) {
              parts.push({
                kind: 'extruded_polygon',
                outer: prof.outer,
                holes: prof.holes,
                start,
                end,
                xAxis: transformDir(combined, { x: 1, y: 0, z: 0 }),
                yAxis: transformDir(combined, { x: 0, y: 1, z: 0 }),
              });
            } else if (prof.radiusFt && prof.radiusFt > 0) {
              parts.push({ kind: 'cylinder', start, end, radiusFt: prof.radiusFt });
            } else if (prof.rectDimsFt && prof.rectDimsFt[0] > 0 && prof.rectDimsFt[1] > 0) {
              parts.push({
                kind: 'oriented_box',
                center: { x: (start.x + end.x) * 0.5, y: (start.y + end.y) * 0.5, z: (start.z + end.z) * 0.5 },
                xAxis: transformDir(combined, { x: 1, y: 0, z: 0 }),
                yAxis: transformDir(combined, { x: 0, y: 1, z: 0 }),
                zAxis: extDirW,
                sizeXFt: prof.rectDimsFt[0],
                sizeYFt: prof.rectDimsFt[1],
                sizeZFt: depthFt,
              });
            }
          }
          break;
        }

        if (gType === 'IFCRIGHTCIRCULARCYLINDER') {
          const primMat = ga[0] ? resolveAxis2Placement(ga[0]) : identityMat4();
          const combined = mulMat4(worldMat, primMat);
          const hFt = asNum(ga[1]) * unitScaleToFeet;
          const rFt = asNum(ga[2]) * unitScaleToFeet;
          if (hFt > 0 && rFt > 0) {
            const p0 = transformPoint(combined, { x: 0, y: 0, z: 0 });
            const dir = transformDir(combined, { x: 0, y: 0, z: 1 });
            parts.push({
              kind: 'cylinder',
              start: p0,
              end: { x: p0.x + dir.x * hFt, y: p0.y + dir.y * hFt, z: p0.z + dir.z * hFt },
              radiusFt: rFt,
            });
          }
          break;
        }

        if (gType === 'IFCBLOCK') {
          const primMat = ga[0] ? resolveAxis2Placement(ga[0]) : identityMat4();
          const combined = mulMat4(worldMat, primMat);
          const xFt = asNum(ga[1]) * unitScaleToFeet;
          const yFt = asNum(ga[2]) * unitScaleToFeet;
          const zFt = asNum(ga[3]) * unitScaleToFeet;
          if (xFt > 0 && yFt > 0 && zFt > 0) {
            parts.push({
              kind: 'oriented_box',
              center: transformPoint(combined, { x: xFt * 0.5, y: yFt * 0.5, z: zFt * 0.5 }),
              xAxis: transformDir(combined, { x: 1, y: 0, z: 0 }),
              yAxis: transformDir(combined, { x: 0, y: 1, z: 0 }),
              zAxis: transformDir(combined, { x: 0, y: 0, z: 1 }),
              sizeXFt: xFt,
              sizeYFt: yFt,
              sizeZFt: zFt,
            });
          }
          break;
        }

        if (
          gType === 'IFCFACETEDBREP' ||
          gType === 'IFCFACETEDBREPWITHVOIDS' ||
          gType === 'IFCADVANCEDBREP' ||
          gType === 'IFCFACEBASEDSURFACEMODEL' ||
          gType === 'IFCSHELLBASEDSURFACEMODEL'
        ) {
          let shellIds: number[] = [];
          if (
            gType === 'IFCFACETEDBREP' ||
            gType === 'IFCFACETEDBREPWITHVOIDS' ||
            gType === 'IFCADVANCEDBREP'
          ) {
            const sId = getRef(ga[0]);
            if (sId) shellIds = [sId];
          } else if (Array.isArray(ga[0])) {
            shellIds = ga[0].map(getRef).filter((v): v is number => v !== null);
          }
          const positions: number[] = [];
          for (const shellId of shellIds) {
            const shellIdx = lookupIdx(shellId);
            const faces = shellIdx !== -1 ? getArgsByIdx(shellIdx)[0] : null;
            if (!Array.isArray(faces)) continue;
            for (const fRef of faces.slice(0, 6000)) {
              const fId = getRef(fRef);
              const fIdx = fId ? lookupIdx(fId) : -1;
              const bounds = fIdx !== -1 ? getArgsByIdx(fIdx)[0] : null;
              if (!Array.isArray(bounds)) continue;
              let outerLoop: Vec3[] | null = null;
              const holeLoops: Vec3[][] = [];
              for (const bRef of bounds) {
                const bId = getRef(bRef);
                const bIdx = bId ? lookupIdx(bId) : -1;
                if (bIdx === -1) continue;
                const bType = getTypeByIdx(bIdx);
                const bArgs = getArgsByIdx(bIdx);
                const loopId = getRef(bArgs[0]);
                const loopIdx = loopId ? lookupIdx(loopId) : -1;
                if (loopIdx === -1) continue;
                const loopType = getTypeByIdx(loopIdx);
                let loopLocal: Vec3[] = [];
                if (loopType === 'IFCPOLYLOOP') {
                  const polyRefs = getArgsByIdx(loopIdx)[0];
                  if (Array.isArray(polyRefs)) {
                    loopLocal = polyRefs.map(resolvePoint);
                  }
                } else if (loopType === 'IFCEDGELOOP') {
                  loopLocal = resolveEdgeLoop3D(loopIdx);
                }
                if (loopLocal.length < 3) continue;
                const loopWorld = loopLocal.map((lp) => transformPoint(worldMat, lp));
                if (!outerLoop || bType === 'IFCFACEOUTERBOUND') {
                  if (outerLoop) holeLoops.push(outerLoop);
                  outerLoop = loopWorld;
                } else {
                  holeLoops.push(loopWorld);
                }
              }
              if (outerLoop) {
                triangulate3DFaceLoop(outerLoop, holeLoops, positions);
              }
            }
          }
          if (positions.length >= 9) {
            parts.push({ kind: 'tri_mesh', positions });
          }
          break;
        }

        if (gType === 'IFCTRIANGULATEDFACESET') {
          const coordId = getRef(ga[0]);
          const coordIdx = coordId ? lookupIdx(coordId) : -1;
          const rawCoords = coordIdx !== -1 ? getArgsByIdx(coordIdx)[0] : null;
          const coordIndexList = ga[3];
          const pnIndex = Array.isArray(ga[4]) ? ga[4] : null;
          if (Array.isArray(rawCoords) && Array.isArray(coordIndexList)) {
            const worldPts: Vec3[] = new Array(rawCoords.length);
            for (let i = 0; i < rawCoords.length; i++) {
              const c = rawCoords[i] as number[];
              worldPts[i] = transformPoint(worldMat, {
                x: asNum(c?.[0]) * unitScaleToFeet,
                y: asNum(c?.[1]) * unitScaleToFeet,
                z: asNum(c?.[2]) * unitScaleToFeet,
              });
            }
            const getPt = (oneBased: number): Vec3 | undefined => {
              const mapped = pnIndex ? asNum(pnIndex[oneBased - 1], oneBased) : oneBased;
              return worldPts[mapped - 1];
            };
            const positions: number[] = [];
            for (const tri of coordIndexList.slice(0, 20000)) {
              if (!Array.isArray(tri) || tri.length < 3) continue;
              const p0 = getPt(asNum(tri[0]));
              const p1 = getPt(asNum(tri[1]));
              const p2 = getPt(asNum(tri[2]));
              if (!p0 || !p1 || !p2) continue;
              positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
            }
            if (positions.length >= 9) parts.push({ kind: 'tri_mesh', positions });
          }
          break;
        }

        if (gType === 'IFCPOLYGONALFACESET') {
          const coordId = getRef(ga[0]);
          const coordIdx = coordId ? lookupIdx(coordId) : -1;
          const rawCoords = coordIdx !== -1 ? getArgsByIdx(coordIdx)[0] : null;
          const faceRefs = ga[2];
          const pnIndex = Array.isArray(ga[3]) ? ga[3] : null;
          if (Array.isArray(rawCoords) && Array.isArray(faceRefs)) {
            const worldPts: Vec3[] = new Array(rawCoords.length);
            for (let i = 0; i < rawCoords.length; i++) {
              const c = rawCoords[i] as number[];
              worldPts[i] = transformPoint(worldMat, {
                x: asNum(c?.[0]) * unitScaleToFeet,
                y: asNum(c?.[1]) * unitScaleToFeet,
                z: asNum(c?.[2]) * unitScaleToFeet,
              });
            }
            const getPt = (oneBased: number): Vec3 | undefined => {
              const mapped = pnIndex ? asNum(pnIndex[oneBased - 1], oneBased) : oneBased;
              return worldPts[mapped - 1];
            };
            const positions: number[] = [];
            for (const fRef of faceRefs.slice(0, 6000)) {
              const fid = getRef(fRef);
              const fIdx = fid ? lookupIdx(fid) : -1;
              if (fIdx === -1) continue;
              const fa = getArgsByIdx(fIdx);
              const outerIdxList = fa[0];
              if (!Array.isArray(outerIdxList)) continue;
              const outer3D = outerIdxList.map((idxVal) => getPt(asNum(idxVal))).filter((v): v is Vec3 => Boolean(v));
              const holes3D: Vec3[][] = [];
              if (Array.isArray(fa[1])) {
                for (const innerList of fa[1]) {
                  if (!Array.isArray(innerList)) continue;
                  const hPts = innerList.map((idxVal) => getPt(asNum(idxVal))).filter((v): v is Vec3 => Boolean(v));
                  if (hPts.length >= 3) holes3D.push(hPts);
                }
              }
              triangulate3DFaceLoop(outer3D, holes3D, positions);
            }
            if (positions.length >= 9) parts.push({ kind: 'tri_mesh', positions });
          }
          break;
        }

        if (gType === 'IFCGEOMETRICSET' || gType === 'IFCGEOMETRICCURVESET') {
          if (Array.isArray(ga[0])) collectFromItems(ga[0], worldMat, depth + 1);
          break;
        }
        break;
      }
    }
  };

  const args = getArgsByIdx(eIdx);
  const worldMat = resolveLocalPlacement(args[5]);
  const prodDefId = getRef(args[6]);
  const prodIdx = prodDefId ? lookupIdx(prodDefId) : -1;
  const reps = prodIdx !== -1 ? getArgsByIdx(prodIdx)[2] : null;
  if (Array.isArray(reps)) {
    // Prefer Body / Solid / Tessellation representation over Box / Axis
    const sortedReps = reps
      .map((r) => {
        const rid = getRef(r);
        const rIdx = rid ? lookupIdx(rid) : -1;
        if (rIdx === -1) return null;
        const ra = getArgsByIdx(rIdx);
        const rIdStr = asStr(ra[1]).toUpperCase();
        const rTypeStr = asStr(ra[2]).toUpperCase();
        const priority =
          rIdStr === 'BODY' ||
          rTypeStr.includes('BREP') ||
          rTypeStr.includes('TESSELLATION') ||
          rTypeStr.includes('SWEPTSOLID') ||
          rTypeStr.includes('CSG')
            ? 3
            : rIdStr === 'BOX'
            ? 0
            : 2;
        return { priority, items: ra[3] };
      })
      .filter((v): v is { priority: number; items: unknown } => Boolean(v && Array.isArray(v.items)))
      .sort((a, b) => b.priority - a.priority);

    for (const rep of sortedReps) {
      collectFromItems(rep.items as unknown[], worldMat, 0);
      if (parts.length > 0) break;
    }
  }

  if (!appliedTransform) return parts;
  return parts.map((part) => {
    if (part.kind === 'cylinder') {
      return {
        ...part,
        start: applyShiftToVec3(part.start, appliedTransform),
        end: applyShiftToVec3(part.end, appliedTransform),
      };
    }
    if (part.kind === 'oriented_box') {
      return {
        ...part,
        center: applyShiftToVec3(part.center, appliedTransform),
        xAxis: applyShiftToDir(part.xAxis, appliedTransform.rotDeg),
        yAxis: applyShiftToDir(part.yAxis, appliedTransform.rotDeg),
        zAxis: applyShiftToDir(part.zAxis, appliedTransform.rotDeg),
      };
    }
    if (part.kind === 'extruded_polygon') {
      return {
        ...part,
        start: applyShiftToVec3(part.start, appliedTransform),
        end: applyShiftToVec3(part.end, appliedTransform),
        xAxis: applyShiftToDir(part.xAxis, appliedTransform.rotDeg),
        yAxis: applyShiftToDir(part.yAxis, appliedTransform.rotDeg),
      };
    }
    const shifted: number[] = [];
    for (let i = 0; i < part.positions.length; i += 3) {
      const p = applyShiftToVec3(
        { x: part.positions[i], y: part.positions[i + 1], z: part.positions[i + 2] },
        appliedTransform
      );
      shifted.push(p.x, p.y, p.z);
    }
    return { ...part, positions: shifted };
  });
}
