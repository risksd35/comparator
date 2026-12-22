import type { ElementRole, ParsedIfcElement, ParsedIfcModel, PreciseShapePart, Vec3 } from '../types/ifcReview';

type Mat4 = number[]; // 16-element row-major 4x4 matrix

function identityMat4(): Mat4 {
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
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

function transformDir(m: Mat4, d: Vec3): Vec3 {
  const v = {
    x: m[0] * d.x + m[1] * d.y + m[2] * d.z,
    y: m[4] * d.x + m[5] * d.y + m[6] * d.z,
    z: m[8] * d.x + m[9] * d.y + m[10] * d.z,
  };
  return normalize(v);
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-9) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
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

function parseStepArgs(src: string, start: number, end: number, maxListItems = Infinity): unknown[] {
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

    // Tuple / list: (...)
    if (ch === '(') {
      i++;
      const list: unknown[] = [];
      skipWs();
      while (i < end && src[i] !== ')') {
        if (depth === 0 && list.length >= maxListItems) {
          // Fast-skip remainder of oversized coordinate/face list
          let parenDepth = 1;
          let inS = false;
          while (i < end && parenDepth > 0) {
            const c = src[i++];
            if (c === "'") {
              if (src[i] === "'") i++;
              else inS = !inS;
            } else if (!inS) {
              if (c === '(') parenDepth++;
              else if (c === ')') parenDepth--;
            }
          }
          return list;
        }
        const before = i;
        list.push(parseValue(depth + 1));
        skipWs();
        if (i < end && src[i] === ',') {
          i++;
        } else if (i === before) {
          i++;
        }
        skipWs();
      }
      if (i < end && src[i] === ')') i++;
      return list;
    }

    // String literal: '...' with '' escape
    if (ch === "'") {
      i++;
      const strStart = i;
      let hasEscape = false;
      while (i < end) {
        if (src[i] === "'") {
          if (i + 1 < end && src[i + 1] === "'") {
            hasEscape = true;
            i += 2;
          } else {
            const out = hasEscape
              ? src.slice(strStart, i).replace(/''/g, "'")
              : src.slice(strStart, i);
            i++;
            return out;
          }
        } else {
          i++;
        }
      }
      return src.slice(strStart, end);
    }

    if (ch === ')' || ch === ',') {
      return null;
    }

    // Scalar or typed wrapper e.g. IFCLABEL('W14X211') / IFCLENGTHMEASURE(0.3048)
    const tokStart = i;
    while (i < end && src[i] !== ',' && src[i] !== ')' && src[i] !== '(' && src[i] !== "'") {
      i++;
    }
    const token = src.slice(tokStart, i).trim();

    if (i < end && src[i] === '(') {
      const inner = parseValue(depth + 1);
      if (Array.isArray(inner) && inner.length === 1) {
        return inner[0];
      }
      return inner;
    }

    if (token === '$' || token === '*') return null;
    if (token.startsWith('#')) {
      const ref = parseInt(token.slice(1), 10);
      return Number.isNaN(ref) ? token : { ref };
    }
    if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(token)) {
      return parseFloat(token);
    }
    return token;
  }

  while (i < end) {
    skipWs();
    if (i >= end) break;
    const before = i;
    result.push(parseValue(0));
    skipWs();
    if (i < end && src[i] === ',') {
      i++;
    } else if (i < end && src[i] === ')') {
      i++;
    } else if (i === before) {
      i++;
    }
  }
  return result;
}

function isRef(val: unknown): val is { ref: number } {
  return typeof val === 'object' && val !== null && 'ref' in val;
}

function getRef(val: unknown): number | null {
  return isRef(val) ? val.ref : null;
}

function asStr(val: unknown): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number') return String(val);
  return '';
}

function asNum(val: unknown, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

const TARGET_CLASSES = new Set([
  'IFCBEAM',
  'IFCBEAMSTANDARDCASE',
  'IFCCOLUMN',
  'IFCCOLUMNSTANDARDCASE',
  'IFCMEMBER',
  'IFCMEMBERSTANDARDCASE',
  'IFCPLATE',
  'IFCPLATESTANDARDCASE',
  'IFCFASTENER',
  'IFCMECHANICALFASTENER',
  'IFCWELD',
  'IFCELEMENTASSEMBLY',
  'IFCELEMENTCOMPONENT',
  'IFCDISCRETEACCESSORY',
  'IFCBUILDINGELEMENTPROXY',
  'IFCBUILDINGELEMENTPART',
  'IFCPROXY',
  'IFCCOVERING',
  'IFCSURFACEFEATURE',
  'IFCSTRUCTURALCURVEMEMBER',
  'IFCFOOTING',
  'IFCPILE',
  'IFCSLAB',
  'IFCSLABSTANDARDCASE',
  'IFCWALL',
  'IFCWALLSTANDARDCASE',
  'IFCSTAIR',
  'IFCSTAIRFLIGHT',
  'IFCRAMP',
  'IFCRAMPFLIGHT',
  'IFCRAILING',
]);

const OTHER_BUILDING_CLASSES = new Set([
  'IFCSTRUCTURALCURVEMEMBERVARYING',
  'IFCREINFORCINGBAR',
  'IFCREINFORCINGMESH',
  'IFCTENDON',
  'IFCTENDONANCHOR',
  'IFCCURTAINWALL',
  'IFCOPENINGELEMENT',
  'IFCDOOR',
  'IFCWINDOW',
  'IFCROOF',
  'IFCFURNISHINGELEMENT',
  'IFCFLOWSEGMENT',
  'IFCFLOWFITTING',
  'IFCPIPEFITTING',
  'IFCPIPESEGMENT',
  'IFCDUCTFITTING',
  'IFCDUCTSEGMENT',
]);

const CACHEABLE_TYPES = new Set([
  'IFCLOCALPLACEMENT',
  'IFCAXIS2PLACEMENT3D',
  'IFCAXIS2PLACEMENT2D',
  'IFCREPRESENTATIONMAP',
  'IFCCARTESIANTRANSFORMATIONOPERATOR3D',
  'IFCMATERIAL',
  'IFCMATERIALLAYERSETUSAGE',
  'IFCMATERIALLAYERSET',
  'IFCMATERIALPROFILESETUSAGE',
  'IFCMATERIALPROFILESET',
  'IFCPROPERTYSET',
  'IFCPROPERTYSINGLEVALUE',
  'IFCPROPERTYENUMERATEDVALUE',
  'IFCPROPERTYBOUNDEDVALUE',
  'IFCELEMENTQUANTITY',
  'IFCQUANTITYLENGTH',
  'IFCQUANTITYWEIGHT',
  'IFCQUANTITYVOLUME',
  'IFCQUANTITYAREA',
  'IFCBUILDINGSTOREY',
  'IFCGROUP',
  'IFCSYSTEM',
  'IFCZONE',
  'IFCUNITASSIGNMENT',
  'IFCISHAPEPROFILEDEF',
  'IFCRECTANGLEHOLLOWPROFILEDEF',
  'IFCCIRCLEHOLLOWPROFILEDEF',
  'IFCCIRCLEPROFILEDEF',
  'IFCLSHAPEPROFILEDEF',
  'IFCCSHAPEPROFILEDEF',
  'IFCUSHAPEPROFILEDEF',
  'IFCTSHAPEPROFILEDEF',
  'IFCZSHAPEPROFILEDEF',
  'IFCASYMMETRICISHAPEPROFILEDEF',
  'IFCCENTERLINEPROFILEDEF',
  'IFCRECTANGLEPROFILEDEF',
  'IFCARBITRARYCLOSEDPROFILEDEF',
  'IFCARBITRARYOPENPROFILEDEF',
  'IFCARBITRARYPROFILEDEFWITHVOIDS',
  'IFCDERIVEDPROFILEDEF',
  'IFCMIRROREDPROFILEDEF',
  'IFCCOMPOSITECURVE',
  'IFCCOMPOSITECURVESEGMENT',
  'IFCBEAMTYPE',
  'IFCCOLUMNTYPE',
  'IFCMEMBERTYPE',
  'IFCPLATETYPE',
  'IFCDISCRETEACCESSORYTYPE',
  'IFCFASTENERTYPE',
  'IFCMECHANICALFASTENERTYPE',
  'IFCBUILDINGELEMENTPROXYTYPE',
]);

export interface ParseIfcOptions {
  onProgress?: (pct: number, detail: string) => void;
}

export function parseIfcStepFile(
  content: string,
  fileName: string,
  options?: ParseIfcOptions
): ParsedIfcModel {
  const warnings: string[] = [];
  const schemaMatch = content.slice(0, 4096).match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i);
  const schema = schemaMatch ? schemaMatch[1] : 'IFC2X3 / IFC4';
  const onProgress = options?.onProgress;

  // Compact typed-array index avoids allocating millions of StepEntity objects & string slices on 96MB+ files
  let cap = Math.max(4096, Math.min(262144, Math.floor(content.length / 80)));
  let count = 0;
  let entIds = new Int32Array(cap);
  let entTypeCodes = new Uint16Array(cap);
  let entArgStart = new Int32Array(cap);
  let entArgEnd = new Int32Array(cap);

  const typeToCode = new Map<string, number>();
  const codeToType: string[] = [];

  const DIRECT_LOOKUP_LIMIT = 6_000_000;
  let directCap = Math.min(DIRECT_LOOKUP_LIMIT, Math.max(16384, cap * 2));
  let idToIdxDirect = new Int32Array(directCap).fill(-1);
  const idToIdxOverflow = new Map<number, number>();

  const unitAssignIdxs: number[] = [];
  const unitIdxs: number[] = [];
  const relTypeIdxs: number[] = [];
  const relMatIdxs: number[] = [];
  const relPropsIdxs: number[] = [];
  const relAggIdxs: number[] = [];
  const relContainIdxs: number[] = [];
  const relGroupIdxs: number[] = [];
  const gridIdxs: number[] = [];
  const productIdxs: number[] = [];
  const skippedClassCounts: Record<string, number> = {};

  function growEntityArrays() {
    const newCap = cap * 2;
    const nIds = new Int32Array(newCap);
    const nTypes = new Uint16Array(newCap);
    const nStart = new Int32Array(newCap);
    const nEnd = new Int32Array(newCap);
    nIds.set(entIds);
    nTypes.set(entTypeCodes);
    nStart.set(entArgStart);
    nEnd.set(entArgEnd);
    entIds = nIds;
    entTypeCodes = nTypes;
    entArgStart = nStart;
    entArgEnd = nEnd;
    cap = newCap;
  }

  function ensureDirectCapacity(id: number) {
    let newCap = directCap;
    while (newCap <= id && newCap < DIRECT_LOOKUP_LIMIT) {
      newCap = Math.min(DIRECT_LOOKUP_LIMIT, newCap * 2);
    }
    if (newCap > directCap) {
      const next = new Int32Array(newCap).fill(-1);
      next.set(idToIdxDirect);
      idToIdxDirect = next;
      directCap = newCap;
    }
  }

  function lookupIdx(id: number): number {
    if (id >= 0 && id < directCap) return idToIdxDirect[id];
    return idToIdxOverflow.get(id) ?? -1;
  }

  // Locate DATA; section without copying the entire file
  const dataMatch = content.slice(0, Math.min(content.length, 65536)).match(/\bDATA\s*;/i);
  let idx = dataMatch && dataMatch.index !== undefined ? dataMatch.index + dataMatch[0].length : 0;
  const len = content.length;
  let nextProgressReport = Math.floor(len * 0.08);

  while (idx < len) {
    if (onProgress && idx >= nextProgressReport) {
      const pct = Math.min(60, Math.round((idx / len) * 60));
      onProgress(pct, `Indexing STEP entities (${count.toLocaleString()} parsed)...`);
      nextProgressReport = idx + Math.max(262144, Math.floor(len * 0.06));
    }

    // Skip whitespace & STEP comments outside strings
    while (idx < len) {
      const ch = content[idx];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        idx++;
      } else if (ch === '/' && idx + 1 < len && content[idx + 1] === '*') {
        const endC = content.indexOf('*/', idx + 2);
        if (endC === -1) {
          idx = len;
          break;
        }
        idx = endC + 2;
      } else {
        break;
      }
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

    // Parse entity #id and type directly via offsets without allocating statement substrings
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
      } else {
        break;
      }
    }
    if (!hasDigits) continue;

    const rawType = content.slice(eqPos + 1, openParen).trim().toUpperCase();
    if (!rawType) continue;

    let typeCode = typeToCode.get(rawType);
    if (typeCode === undefined) {
      typeCode = codeToType.length;
      typeToCode.set(rawType, typeCode);
      codeToType.push(rawType);
    }

    if (count >= cap) growEntityArrays();
    const entIdx = count++;
    entIds[entIdx] = id;
    entTypeCodes[entIdx] = typeCode;
    entArgStart[entIdx] = openParen + 1;
    entArgEnd[entIdx] = lastCloseParen;

    if (id >= 0 && id < DIRECT_LOOKUP_LIMIT) {
      if (id >= directCap) ensureDirectCapacity(id);
      idToIdxDirect[id] = entIdx;
    } else {
      idToIdxOverflow.set(id, entIdx);
    }

    if (rawType === 'IFCUNITASSIGNMENT') {
      unitAssignIdxs.push(entIdx);
    } else if (rawType === 'IFCCONVERSIONBASEDUNIT' || rawType === 'IFCSIUNIT') {
      unitIdxs.push(entIdx);
    } else if (rawType === 'IFCRELDEFINESBYTYPE') {
      relTypeIdxs.push(entIdx);
    } else if (rawType === 'IFCRELASSOCIATESMATERIAL') {
      relMatIdxs.push(entIdx);
    } else if (rawType === 'IFCRELDEFINESBYPROPERTIES') {
      relPropsIdxs.push(entIdx);
    } else if (rawType === 'IFCRELAGGREGATES') {
      relAggIdxs.push(entIdx);
    } else if (rawType === 'IFCRELCONTAINEDINSPATIALSTRUCTURE') {
      relContainIdxs.push(entIdx);
    } else if (rawType === 'IFCRELASSIGNSTOGROUP') {
      relGroupIdxs.push(entIdx);
    } else if (rawType === 'IFCGRID') {
      gridIdxs.push(entIdx);
    } else if (TARGET_CLASSES.has(rawType)) {
      productIdxs.push(entIdx);
    } else if (OTHER_BUILDING_CLASSES.has(rawType)) {
      skippedClassCounts[rawType] = (skippedClassCounts[rawType] || 0) + 1;
    }
  }

  onProgress?.(65, `Extracting ${productIdxs.length.toLocaleString()} structural elements...`);

  const argsCache = new Map<number, unknown[]>();
  function getTypeByIdx(eIdx: number): string {
    return codeToType[entTypeCodes[eIdx]];
  }
  function getArgsByIdx(eIdx: number, maxListItems = Infinity): unknown[] {
    if (maxListItems === Infinity) {
      const cached = argsCache.get(eIdx);
      if (cached) return cached;
    }
    const start = entArgStart[eIdx];
    const end = entArgEnd[eIdx];
    const parsed = end > start ? parseStepArgs(content, start, end, maxListItems) : [];
    if (maxListItems === Infinity && CACHEABLE_TYPES.has(codeToType[entTypeCodes[eIdx]])) {
      argsCache.set(eIdx, parsed);
    }
    return parsed;
  }

  // 1. Detect Length & Mass Units (strictly filter by .LENGTHUNIT. / .MASSUNIT. so AREAUNIT 'SQUARE FOOT' never overwrites length scale!)
  let lengthUnit: 'ft' | 'in' | 'mm' | 'm' = 'mm';
  let unitScaleToFeet = 1 / 304.8; // default mm -> ft
  let massScaleToLb = 2.20462262; // default kg -> lb
  let foundExplicitUnit = false;

  const assignedUnitIdxs: number[] = [];
  for (const uaIdx of unitAssignIdxs) {
    const uList = getArgsByIdx(uaIdx)[0];
    if (Array.isArray(uList)) {
      for (const uRef of uList) {
        const uid = getRef(uRef);
        const uIdx = uid ? lookupIdx(uid) : -1;
        if (uIdx !== -1) assignedUnitIdxs.push(uIdx);
      }
    }
  }
  const candidateUnitIdxs = assignedUnitIdxs.length > 0 ? assignedUnitIdxs : unitIdxs;

  const resolveSiLengthToFeet = (prefixRaw: string, nameRaw: string): { unit: 'ft' | 'in' | 'mm' | 'm'; scale: number } | null => {
    const prefix = prefixRaw.toUpperCase();
    const name = nameRaw.toUpperCase();
    if (!name.includes('METRE') && !name.includes('METER')) return null;
    if (prefix.includes('MILLI')) return { unit: 'mm', scale: 1 / 304.8 };
    if (prefix.includes('CENTI')) return { unit: 'mm', scale: 1 / 30.48 };
    if (prefix.includes('DECI')) return { unit: 'm', scale: 0.3280839895 };
    if (prefix.includes('KILO')) return { unit: 'm', scale: 3280.839895 };
    return { unit: 'm', scale: 3.280839895 };
  };

  const resolveConversionFactorToFeet = (convRef: unknown, unitNameUpper: string): { unit: 'ft' | 'in' | 'mm' | 'm'; scale: number } | null => {
    const mId = getRef(convRef);
    const mIdx = mId ? lookupIdx(mId) : -1;
    if (mIdx !== -1 && getTypeByIdx(mIdx) === 'IFCMEASUREWITHUNIT') {
      const mArgs = getArgsByIdx(mIdx);
      const val = asNum(mArgs[0], NaN);
      const baseRef = getRef(mArgs[1]);
      const baseIdx = baseRef ? lookupIdx(baseRef) : -1;
      if (Number.isFinite(val) && val > 0 && baseIdx !== -1 && getTypeByIdx(baseIdx) === 'IFCSIUNIT') {
        const bArgs = getArgsByIdx(baseIdx);
        const siRes = resolveSiLengthToFeet(asStr(bArgs[2]), asStr(bArgs[3]));
        if (siRes) {
          const scale = val * siRes.scale;
          if (Math.abs(scale - 1) < 0.02) return { unit: 'ft', scale };
          if (Math.abs(scale - 1 / 12) < 0.01) return { unit: 'in', scale };
          return { unit: unitNameUpper.includes('INCH') ? 'in' : 'ft', scale };
        }
      }
    }
    if (unitNameUpper.includes('FOOT') || unitNameUpper.includes('FEET') || unitNameUpper === 'FT') return { unit: 'ft', scale: 1 };
    if (unitNameUpper.includes('INCH') || unitNameUpper === 'IN') return { unit: 'in', scale: 1 / 12 };
    if (unitNameUpper.includes('YARD') || unitNameUpper === 'YD') return { unit: 'ft', scale: 3 };
    return null;
  };

  const parseLengthFromUnitList = (list: number[]) => {
    for (const uIdx of list) {
      const uType = getTypeByIdx(uIdx);
      const args = getArgsByIdx(uIdx);
      if (uType === 'IFCCONVERSIONBASEDUNIT') {
        const unitType = asStr(args[1]).toUpperCase();
        if (!unitType.includes('LENGTHUNIT')) continue;
        const unitName = asStr(args[2]).toUpperCase();
        const resolved = resolveConversionFactorToFeet(args[3], unitName);
        if (resolved) {
          lengthUnit = resolved.unit;
          unitScaleToFeet = resolved.scale;
          foundExplicitUnit = true;
          break;
        }
      } else if (uType === 'IFCSIUNIT') {
        const unitType = asStr(args[1]).toUpperCase();
        if (!unitType.includes('LENGTHUNIT')) continue;
        const resolved = resolveSiLengthToFeet(asStr(args[2]), asStr(args[3]));
        if (resolved) {
          lengthUnit = resolved.unit;
          unitScaleToFeet = resolved.scale;
          foundExplicitUnit = true;
          break;
        }
      }
    }
  };

  parseLengthFromUnitList(candidateUnitIdxs);
  if (!foundExplicitUnit && assignedUnitIdxs.length > 0) {
    parseLengthFromUnitList(unitIdxs);
  }

  for (const uIdx of candidateUnitIdxs) {
    const uType = getTypeByIdx(uIdx);
    const args = getArgsByIdx(uIdx);
    if (uType === 'IFCCONVERSIONBASEDUNIT') {
      const unitType = asStr(args[1]).toUpperCase();
      const unitName = asStr(args[2]).toUpperCase();
      if (unitType.includes('MASSUNIT') && (unitName.includes('POUND') || unitName.includes('LBM'))) {
        massScaleToLb = 1;
      }
    } else if (uType === 'IFCSIUNIT') {
      const unitType = asStr(args[1]).toUpperCase();
      const prefix = asStr(args[2]).toUpperCase();
      const name = asStr(args[3]).toUpperCase();
      if (unitType.includes('MASSUNIT') && name.includes('GRAM')) {
        massScaleToLb = prefix.includes('KILO') ? 2.20462262 : 0.00220462;
      }
    }
  }

  // 2. Helper resolvers for geometry
  const placementCache = new Map<number, Mat4>();

  function resolvePoint(refVal: unknown): Vec3 {
    const id = getRef(refVal);
    if (!id) return { x: 0, y: 0, z: 0 };
    const eIdx = lookupIdx(id);
    if (eIdx === -1 || getTypeByIdx(eIdx) !== 'IFCCARTESIANPOINT') return { x: 0, y: 0, z: 0 };
    const coords = getArgsByIdx(eIdx)[0];
    if (!Array.isArray(coords)) return { x: 0, y: 0, z: 0 };
    return {
      x: asNum(coords[0]) * unitScaleToFeet,
      y: asNum(coords[1]) * unitScaleToFeet,
      z: asNum(coords[2]) * unitScaleToFeet,
    };
  }

  function resolveDirection(refVal: unknown, fallback: Vec3): Vec3 {
    const id = getRef(refVal);
    if (!id) return fallback;
    const eIdx = lookupIdx(id);
    if (eIdx === -1 || getTypeByIdx(eIdx) !== 'IFCDIRECTION') return fallback;
    const ratios = getArgsByIdx(eIdx)[0];
    if (!Array.isArray(ratios) || ratios.length < 2) return fallback;
    return normalize({
      x: asNum(ratios[0], fallback.x),
      y: asNum(ratios[1], fallback.y),
      z: ratios.length >= 3 ? asNum(ratios[2], 0) : 0,
    });
  }

  function invertRigidMat4(m: Mat4): Mat4 {
    const tx = m[3];
    const ty = m[7];
    const tz = m[11];
    return [
      m[0], m[4], m[8], -(m[0] * tx + m[4] * ty + m[8] * tz),
      m[1], m[5], m[9], -(m[1] * tx + m[5] * ty + m[9] * tz),
      m[2], m[6], m[10], -(m[2] * tx + m[6] * ty + m[10] * tz),
      0, 0, 0, 1,
    ];
  }

  function resolveAxis2Placement3D(refVal: unknown): Mat4 {
    const id = getRef(refVal);
    if (!id) return identityMat4();
    const eIdx = lookupIdx(id);
    if (eIdx === -1) return identityMat4();
    const args = getArgsByIdx(eIdx);
    const loc = resolvePoint(args[0]);

    if (getTypeByIdx(eIdx) === 'IFCAXIS2PLACEMENT2D') {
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
    let xAxis: Vec3 = {
      x: refX.x - d * zAxis.x,
      y: refX.y - d * zAxis.y,
      z: refX.z - d * zAxis.z,
    };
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
  }

  function resolveTransformOperator(refVal: unknown): Mat4 {
    const id = getRef(refVal);
    if (!id) return identityMat4();
    const eIdx = lookupIdx(id);
    if (eIdx === -1) return identityMat4();
    const args = getArgsByIdx(eIdx);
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
        if (Math.hypot(axis2.x, axis2.y, axis2.z) < 1e-6) {
          axis2 = Math.abs(axis1.z) < 0.9
            ? normalize(cross({ x: 0, y: 0, z: 1 }, axis1))
            : normalize(cross({ x: 0, y: 1, z: 0 }, axis1));
        }
      } else {
        const rawAxis2 = resolveDirection(
          args[1],
          Math.abs(axis1.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 }
        );
        const d12 = dot(rawAxis2, axis1);
        axis2 = {
          x: rawAxis2.x - d12 * axis1.x,
          y: rawAxis2.y - d12 * axis1.y,
          z: rawAxis2.z - d12 * axis1.z,
        };
        if (Math.hypot(axis2.x, axis2.y, axis2.z) < 1e-6) {
          axis2 = Math.abs(axis1.z) < 0.9
            ? normalize(cross({ x: 0, y: 0, z: 1 }, axis1))
            : normalize(cross({ x: 0, y: 1, z: 0 }, axis1));
        } else {
          axis2 = normalize(axis2);
        }
        axis3 = resolveDirection(args[4], normalize(cross(axis1, axis2)));
      }
    }

    const origin = resolvePoint(args[2]);
    const scale1 = asNum(args[3], 1);
    const scale2 = asNum(args[5], scale1);
    const scale3 = asNum(args[6], scale1);
    return [
      axis1.x * scale1, axis2.x * scale2, axis3.x * scale3, origin.x,
      axis1.y * scale1, axis2.y * scale2, axis3.y * scale3, origin.y,
      axis1.z * scale1, axis2.z * scale2, axis3.z * scale3, origin.z,
      0, 0, 0, 1,
    ];
  }

  function resolveLocalPlacement(refVal: unknown, depth = 0, visited = new Set<number>()): Mat4 {
    const id = getRef(refVal);
    if (!id || depth > 24 || visited.has(id)) return identityMat4();
    const cached = placementCache.get(id);
    if (cached) return cached;
    const eIdx = lookupIdx(id);
    if (eIdx === -1 || getTypeByIdx(eIdx) !== 'IFCLOCALPLACEMENT') return identityMat4();
    visited.add(id);
    const args = getArgsByIdx(eIdx);
    const parentMat = resolveLocalPlacement(args[0], depth + 1, visited);
    const relMat = resolveAxis2Placement3D(args[1]);
    const combined = mulMat4(parentMat, relMat);
    placementCache.set(id, combined);
    return combined;
  }

  // 3. Build Material & Property lookup maps
  const materialByProduct = new Map<number, string>();
  const propsByProduct = new Map<number, Record<string, string | number | boolean>>();

  function resolveMaterialName(matId: number, depth = 0): string {
    if (depth > 8) return '';
    const eIdx = lookupIdx(matId);
    if (eIdx === -1) return '';
    const type = getTypeByIdx(eIdx);
    const args = getArgsByIdx(eIdx);
    if (type === 'IFCMATERIAL') return asStr(args[0]);
    if (type === 'IFCMATERIALLAYERSETUSAGE') {
      const lsId = getRef(args[0]);
      return lsId ? resolveMaterialName(lsId, depth + 1) : '';
    }
    if (type === 'IFCMATERIALLAYERSET') {
      const layers = args[0];
      if (Array.isArray(layers)) {
        return layers.map((l) => {
          const lid = getRef(l);
          const lIdx = lid ? lookupIdx(lid) : -1;
          if (lIdx === -1) return '';
          const mId = getRef(getArgsByIdx(lIdx)[0]);
          return mId ? resolveMaterialName(mId, depth + 1) : '';
        }).filter(Boolean).join(' / ');
      }
    }
    if (type === 'IFCMATERIALPROFILESETUSAGE') {
      const psId = getRef(args[0]);
      return psId ? resolveMaterialName(psId, depth + 1) : '';
    }
    if (type === 'IFCMATERIALPROFILESET') {
      const profs = args[0];
      if (Array.isArray(profs)) {
        return profs.map((p) => {
          const pid = getRef(p);
          const pIdx = pid ? lookupIdx(pid) : -1;
          if (pIdx === -1) return '';
          const mId = getRef(getArgsByIdx(pIdx)[1]);
          return mId ? resolveMaterialName(mId, depth + 1) : '';
        }).filter(Boolean).join(' / ');
      }
    }
    return '';
  }

  interface QuantityInfo {
    lengthFt?: number;
    weightLb?: number;
    areaIn2?: number;
  }

  const typeNameByProduct = new Map<number, string>();
  const typeDescByProduct = new Map<number, string>();
  const typePredefinedByProduct = new Map<number, string>();
  const typeIdByProduct = new Map<number, number>();
  const aggParentTypeByChild = new Map<number, string>();
  const aggParentIdByChild = new Map<number, number>();
  const aggParentNameByChild = new Map<number, string>();
  const aggParentHasGeomByChild = new Map<number, boolean>();
  const levelByProduct = new Map<number, string>();
  const groupByProduct = new Map<number, string>();
  const quantitiesByProduct = new Map<number, QuantityInfo>();

  const SPATIAL_TYPES = new Set(['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY']);

  function extractPsetValues(psetRef: number): { props: Record<string, string | number | boolean>; qty: QuantityInfo } {
    const props: Record<string, string | number | boolean> = {};
    const qty: QuantityInfo = {};
    const psetIdx = lookupIdx(psetRef);
    if (psetIdx === -1) return { props, qty };
    const psetType = getTypeByIdx(psetIdx);
    const psetArgs = getArgsByIdx(psetIdx);

    if (psetType === 'IFCPROPERTYSET') {
      const psetName = asStr(psetArgs[2]);
      const propList = psetArgs[4];
      if (Array.isArray(propList)) {
        for (const pRef of propList) {
          const pid = getRef(pRef);
          const peIdx = pid ? lookupIdx(pid) : -1;
          if (peIdx === -1) continue;
          const pt = getTypeByIdx(peIdx);
          const pa = getArgsByIdx(peIdx);
          const key = asStr(pa[0]);
          if (!key) continue;
          if (pt === 'IFCPROPERTYSINGLEVALUE') {
            const val = pa[2];
            if (val !== null && val !== undefined) {
              props[key] = typeof val === 'number' || typeof val === 'boolean' ? val : asStr(val);
            }
          } else if (pt === 'IFCPROPERTYENUMERATEDVALUE') {
            const vals = pa[2];
            if (Array.isArray(vals) && vals.length > 0) {
              props[key] = vals.map((v) => asStr(v)).filter(Boolean).join(', ');
            }
          } else if (pt === 'IFCPROPERTYBOUNDEDVALUE') {
            const val = pa[2] ?? pa[3];
            if (val !== null && val !== undefined) {
              props[key] = typeof val === 'number' ? val : asStr(val);
            }
          }
        }
      }
      if (psetName && Object.keys(props).length > 0 && !props._pset) {
        props._pset = psetName;
      }
    } else if (psetType === 'IFCELEMENTQUANTITY') {
      const qList = psetArgs[5];
      if (Array.isArray(qList)) {
        for (const qRef of qList) {
          const qid = getRef(qRef);
          const qeIdx = qid ? lookupIdx(qid) : -1;
          if (qeIdx === -1) continue;
          const qt = getTypeByIdx(qeIdx);
          const qa = getArgsByIdx(qeIdx);
          const qName = asStr(qa[0]).toUpperCase();
          const qVal = asNum(qa[3], NaN);
          if (!Number.isFinite(qVal)) continue;
          if (qt === 'IFCQUANTITYLENGTH') {
            const lenFt = qVal * unitScaleToFeet;
            if (qName === 'LENGTH' || qName === 'HEIGHT' || qName === 'GROSSLENGTH' || qName === 'NETLENGTH') {
              qty.lengthFt = Math.max(qty.lengthFt || 0, lenFt);
            }
            props[`Qty.${asStr(qa[0])}`] = `${Math.round(lenFt * 100) / 100} ft`;
          } else if (qt === 'IFCQUANTITYWEIGHT') {
            const wtLb = qVal * massScaleToLb;
            if (qName.includes('WEIGHT') && wtLb > 0) {
              qty.weightLb = qty.weightLb ? Math.min(qty.weightLb, wtLb) : wtLb;
            }
            props[`Qty.${asStr(qa[0])}`] = `${Math.round(wtLb * 10) / 10} lb`;
          } else if (qt === 'IFCQUANTITYAREA') {
            const areaIn2 = qVal * unitScaleToFeet * unitScaleToFeet * 144;
            if (qName.includes('CROSSSECTION') || qName === 'AREA') {
              qty.areaIn2 = areaIn2;
            }
          }
        }
      }
    }
    return { props, qty };
  }

  for (const aIdx of relAggIdxs) {
    const args = getArgsByIdx(aIdx);
    const parentId = getRef(args[4]);
    const related = args[5];
    if (parentId && Array.isArray(related)) {
      const pIdx = lookupIdx(parentId);
      const parentType = pIdx !== -1 ? getTypeByIdx(pIdx) : 'PARENT';
      if (SPATIAL_TYPES.has(parentType)) continue;
      const pArgs = pIdx !== -1 ? getArgsByIdx(pIdx) : [];
      const parentName = asStr(pArgs[2]) || asStr(pArgs[4]);
      const parentHasGeom = Boolean(getRef(pArgs[6]));
      for (const r of related) {
        const cid = getRef(r);
        if (cid) {
          aggParentTypeByChild.set(cid, parentType);
          aggParentIdByChild.set(cid, parentId);
          if (parentName) aggParentNameByChild.set(cid, parentName);
          aggParentHasGeomByChild.set(cid, parentHasGeom);
        }
      }
    }
  }

  const cleanStoreyName = (raw: string): string => {
    const t = raw.trim();
    if (!t) return '';
    const u = t.toUpperCase();
    if (u === 'UNDEFINED' || u === 'NULL' || u === 'NONE' || u === '<UNNAMED>' || u === '$' || u === 'N/A') {
      return '';
    }
    return t;
  };

  for (const cIdx of relContainIdxs) {
    const args = getArgsByIdx(cIdx);
    const related = args[4];
    const structId = getRef(args[5]);
    if (Array.isArray(related) && structId) {
      const sIdx = lookupIdx(structId);
      if (sIdx !== -1 && getTypeByIdx(sIdx) === 'IFCBUILDINGSTOREY') {
        const sa = getArgsByIdx(sIdx);
        const rawLevel = cleanStoreyName(asStr(sa[2])) || cleanStoreyName(asStr(sa[7]));
        const elevVal = asNum(sa[9], NaN);
        const levelName =
          rawLevel ||
          (Number.isFinite(elevVal)
            ? `Elevation ${(elevVal * unitScaleToFeet).toFixed(1)} ft`
            : '');
        if (levelName) {
          for (const r of related) {
            const rid = getRef(r);
            if (rid) levelByProduct.set(rid, levelName);
          }
        }
      }
    }
  }

  // Propagate parent storey down through IFCRELAGGREGATES hierarchies (bolts/plates inside assemblies/beams/columns)
  for (let hop = 0; hop < 4; hop++) {
    let changed = false;
    for (const [childId, parentId] of aggParentIdByChild.entries()) {
      if (!levelByProduct.has(childId) && levelByProduct.has(parentId)) {
        levelByProduct.set(childId, levelByProduct.get(parentId)!);
        changed = true;
      }
    }
    if (!changed) break;
  }

  for (const gIdx of relGroupIdxs) {
    const args = getArgsByIdx(gIdx);
    const related = args[4];
    const grpId = getRef(args[6]);
    if (Array.isArray(related) && grpId) {
      const gEntIdx = lookupIdx(grpId);
      if (gEntIdx !== -1) {
        const grpName = asStr(getArgsByIdx(gEntIdx)[2]);
        if (grpName) {
          for (const r of related) {
            const rid = getRef(r);
            if (rid) groupByProduct.set(rid, grpName);
          }
        }
      }
    }
  }

  const typePropsCache = new Map<number, Record<string, string | number | boolean>>();
  for (const tIdx of relTypeIdxs) {
    const args = getArgsByIdx(tIdx);
    const related = args[4];
    const typeRef = getRef(args[5]);
    if (Array.isArray(related) && typeRef) {
      const teIdx = lookupIdx(typeRef);
      const tArgs = teIdx !== -1 ? getArgsByIdx(teIdx) : [];
      const typeName = asStr(tArgs[2]);
      const typeDesc = asStr(tArgs[3]);
      const typePredef = asStr(tArgs[tArgs.length - 1]);
      let typeHasProps = typePropsCache.get(typeRef);
      if (!typeHasProps) {
        typeHasProps = {};
        const hasPsets = tArgs[5];
        if (Array.isArray(hasPsets)) {
          for (const psRef of hasPsets) {
            const psId = getRef(psRef);
            if (psId) {
              const { props } = extractPsetValues(psId);
              Object.assign(typeHasProps, props);
            }
          }
        }
        typePropsCache.set(typeRef, typeHasProps);
      }

      for (const r of related) {
        const rid = getRef(r);
        if (rid) {
          typeIdByProduct.set(rid, typeRef);
          if (typeName) typeNameByProduct.set(rid, typeName);
          if (typeDesc) typeDescByProduct.set(rid, typeDesc);
          if (typePredef && typePredef.startsWith('.')) typePredefinedByProduct.set(rid, typePredef);
          if (Object.keys(typeHasProps).length > 0) {
            const prev = propsByProduct.get(rid);
            if (prev) Object.assign(prev, typeHasProps);
            else propsByProduct.set(rid, { ...typeHasProps });
          }
        }
      }
    }
  }

  for (const mIdx of relMatIdxs) {
    const args = getArgsByIdx(mIdx);
    const related = args[4];
    const matRef = getRef(args[5]);
    if (Array.isArray(related) && matRef) {
      const matName = resolveMaterialName(matRef);
      if (matName) {
        for (const r of related) {
          const rid = getRef(r);
          if (rid) materialByProduct.set(rid, matName);
        }
      }
    }
  }

  for (const pIdx of relPropsIdxs) {
    const args = getArgsByIdx(pIdx);
    const related = args[4];
    const psetRef = getRef(args[5]);
    if (Array.isArray(related) && psetRef) {
      const { props: extracted, qty } = extractPsetValues(psetRef);
      const hasProps = Object.keys(extracted).length > 0;
      const hasQty = qty.lengthFt !== undefined || qty.weightLb !== undefined || qty.areaIn2 !== undefined;
      if (!hasProps && !hasQty) continue;

      for (const r of related) {
        const rid = getRef(r);
        if (!rid) continue;
        if (hasProps) {
          const existing = propsByProduct.get(rid);
          if (existing) Object.assign(existing, extracted);
          else propsByProduct.set(rid, { ...extracted });
        }
        if (hasQty) {
          const prevQ = quantitiesByProduct.get(rid) || {};
          if (qty.lengthFt !== undefined) prevQ.lengthFt = Math.max(prevQ.lengthFt || 0, qty.lengthFt);
          if (qty.weightLb !== undefined) prevQ.weightLb = qty.weightLb;
          if (qty.areaIn2 !== undefined) prevQ.areaIn2 = qty.areaIn2;
          quantitiesByProduct.set(rid, prevQ);
        }
      }
    }
  }

  for (const [prodId, typeId] of typeIdByProduct.entries()) {
    if (!materialByProduct.has(prodId) && materialByProduct.has(typeId)) {
      materialByProduct.set(prodId, materialByProduct.get(typeId)!);
    }
    if (propsByProduct.has(typeId)) {
      const tp = propsByProduct.get(typeId)!;
      const prev = propsByProduct.get(prodId);
      if (prev) {
        for (const k in tp) {
          if (!(k in prev)) prev[k] = tp[k];
        }
      } else {
        propsByProduct.set(prodId, { ...tp });
      }
    }
  }

  // 4. Parse Profile & Solid Geometry
  interface ProfileInfo {
    profileName: string;
    profileType: ParsedIfcElement['profileType'];
    depthIn: number;
    widthIn: number;
    centerXFt?: number;
    centerYFt?: number;
    localXDir?: { x: number; y: number };
    localYDir?: { x: number; y: number };
    outer?: [number, number][];
    holes?: [number, number][][];
  }

  function extract2DCurveLoop(curveRef: unknown, depth = 0): [number, number][] {
    if (depth > 8) return [];
    const curveId = getRef(curveRef);
    const cIdx = curveId ? lookupIdx(curveId) : -1;
    if (cIdx === -1) return [];
    const cType = getTypeByIdx(cIdx);
    const ca = getArgsByIdx(cIdx);
    const out: [number, number][] = [];
    if (cType === 'IFCPOLYLINE') {
      const pts = ca[0];
      if (Array.isArray(pts)) {
        for (const pRef of pts.slice(0, 192)) {
          const p = resolvePoint(pRef);
          out.push([p.x, p.y]);
        }
      }
    } else if (cType === 'IFCINDEXEDPOLYCURVE') {
      const ptsListId = getRef(ca[0]);
      const ptsIdx = ptsListId ? lookupIdx(ptsListId) : -1;
      const coordList = ptsIdx !== -1 ? getArgsByIdx(ptsIdx)[0] : null;
      if (Array.isArray(coordList)) {
        for (const c of coordList.slice(0, 192)) {
          if (Array.isArray(c)) {
            out.push([asNum(c[0]) * unitScaleToFeet, asNum(c[1]) * unitScaleToFeet]);
          }
        }
      }
    } else if (cType === 'IFCCOMPOSITECURVE' && Array.isArray(ca[0])) {
      for (const segRef of ca[0].slice(0, 128)) {
        const sid = getRef(segRef);
        const sIdx = sid ? lookupIdx(sid) : -1;
        if (sIdx === -1) continue;
        const sa = getArgsByIdx(sIdx);
        const sub = extract2DCurveLoop(sa[2], depth + 1);
        for (const pt of sub) out.push(pt);
      }
    } else if (cType === 'IFCTRIMMEDCURVE') {
      const basisId = getRef(ca[0]);
      const bIdx = basisId ? lookupIdx(basisId) : -1;
      if (bIdx !== -1 && getTypeByIdx(bIdx) === 'IFCCIRCLE') {
        const ba = getArgsByIdx(bIdx);
        const pos = resolveAxis2Placement3D(ba[0]);
        const r = asNum(ba[1]) * unitScaleToFeet;
        const cx = pos[3];
        const cy = pos[7];
        const p1Ref = Array.isArray(ca[1]) ? ca[1].find((x) => isRef(x)) : null;
        const p2Ref = Array.isArray(ca[2]) ? ca[2].find((x) => isRef(x)) : null;
        const t1Num = Array.isArray(ca[1]) ? (ca[1].find((x) => typeof x === 'number') as number | undefined) : undefined;
        const t2Num = Array.isArray(ca[2]) ? (ca[2].find((x) => typeof x === 'number') as number | undefined) : undefined;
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
        const segs = 10;
        for (let k = 0; k <= segs; k++) {
          const ang = a1 + ((a2 - a1) * k) / segs;
          out.push([cx + Math.cos(ang) * r, cy + Math.sin(ang) * r]);
        }
      } else if (basisId) {
        return extract2DCurveLoop(ca[0], depth + 1);
      }
    } else if (cType === 'IFCCIRCLE') {
      const pos = resolveAxis2Placement3D(ca[0]);
      const r = asNum(ca[1]) * unitScaleToFeet;
      const cx = pos[3];
      const cy = pos[7];
      for (let k = 0; k < 20; k++) {
        const ang = (k / 20) * Math.PI * 2;
        out.push([cx + Math.cos(ang) * r, cy + Math.sin(ang) * r]);
      }
    }
    if (out.length >= 2) {
      const first = out[0];
      const last = out[out.length - 1];
      if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-5) {
        out.pop();
      }
    }
    return out;
  }

  function compute2DPolygonOBB(pts: [number, number][]): {
    widthIn: number;
    depthIn: number;
    centerXFt: number;
    centerYFt: number;
    localXDir: { x: number; y: number };
    localYDir: { x: number; y: number };
  } {
    let minAX = Infinity, minAY = Infinity, maxAX = -Infinity, maxAY = -Infinity;
    for (const [x, y] of pts) {
      if (x < minAX) minAX = x;
      if (y < minAY) minAY = y;
      if (x > maxAX) maxAX = x;
      if (y > maxAY) maxAY = y;
    }
    const axSpanX = maxAX - minAX;
    const axSpanY = maxAY - minAY;
    // Compute 2x2 covariance to catch skewed gussets/plates
    let mx = 0, my = 0;
    for (const [x, y] of pts) {
      mx += x;
      my += y;
    }
    mx /= pts.length;
    my /= pts.length;
    let cxx = 0, cyy = 0, cxy = 0;
    for (const [x, y] of pts) {
      const dx = x - mx;
      const dy = y - my;
      cxx += dx * dx;
      cyy += dy * dy;
      cxy += dx * dy;
    }
    const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const vx = -uy;
    const vy = ux;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, y] of pts) {
      const pu = x * ux + y * uy;
      const pv = x * vx + y * vy;
      if (pu < minU) minU = pu;
      if (pu > maxU) maxU = pu;
      if (pv < minV) minV = pv;
      if (pv > maxV) maxV = pv;
    }
    const spanU = maxU - minU;
    const spanV = maxV - minV;
    const obbArea = spanU * spanV;
    const aaArea = axSpanX * axSpanY;
    if (obbArea <= aaArea * 0.96 || Math.abs(Math.sin(angle * 2)) > 0.15) {
      // Orient X along shorter span and Y along longer span
      const cu = (minU + maxU) * 0.5;
      const cv = (minV + maxV) * 0.5;
      const cx = cu * ux + cv * vx;
      const cy = cu * uy + cv * vy;
      if (spanU <= spanV) {
        return {
          widthIn: spanU * 12,
          depthIn: spanV * 12,
          centerXFt: cx,
          centerYFt: cy,
          localXDir: { x: ux, y: uy },
          localYDir: { x: vx, y: vy },
        };
      }
      return {
        widthIn: spanV * 12,
        depthIn: spanU * 12,
        centerXFt: cx,
        centerYFt: cy,
        localXDir: { x: -vx, y: -vy },
        localYDir: { x: ux, y: uy },
      };
    }
    return {
      widthIn: axSpanX * 12,
      depthIn: axSpanY * 12,
      centerXFt: (minAX + maxAX) * 0.5,
      centerYFt: (minAY + maxAY) * 0.5,
      localXDir: { x: 1, y: 0 },
      localYDir: { x: 0, y: 1 },
    };
  }

  function resolveProfile(refVal: unknown, depth = 0): ProfileInfo {
    if (depth > 4) return { profileName: 'UNSPECIFIED', profileType: 'Other', depthIn: 0, widthIn: 0 };
    const id = getRef(refVal);
    if (!id) return { profileName: 'UNSPECIFIED', profileType: 'Other', depthIn: 0, widthIn: 0 };
    const eIdx = lookupIdx(id);
    if (eIdx === -1) return { profileName: 'UNSPECIFIED', profileType: 'Other', depthIn: 0, widthIn: 0 };
    const type = getTypeByIdx(eIdx);
    const args = getArgsByIdx(eIdx);
    const name = asStr(args[1]) || 'UNSPECIFIED';
    const scaleToIn = unitScaleToFeet * 12;

    const extractParamPosTransform = (): {
      centerXFt?: number;
      centerYFt?: number;
      localXDir?: { x: number; y: number };
      localYDir?: { x: number; y: number };
    } => {
      const posRef = getRef(args[2]);
      if (!posRef) return {};
      const posMat = resolveAxis2Placement3D(args[2]);
      const cx = posMat[3];
      const cy = posMat[7];
      const lx = { x: posMat[0], y: posMat[4] };
      const ly = { x: posMat[1], y: posMat[5] };
      const hasRot = Math.abs(lx.x - 1) > 1e-4 || Math.abs(lx.y) > 1e-4;
      const hasOffset = Math.abs(cx) > 1e-4 || Math.abs(cy) > 1e-4;
      return {
        ...(hasOffset ? { centerXFt: cx, centerYFt: cy } : {}),
        ...(hasRot ? { localXDir: lx, localYDir: ly } : {}),
      };
    };

    switch (type) {
      case 'IFCDERIVEDPROFILEDEF':
      case 'IFCMIRROREDPROFILEDEF': {
        const parent = resolveProfile(args[2], depth + 1);
        return {
          ...parent,
          profileName: name !== 'UNSPECIFIED' ? name : parent.profileName,
        };
      }
      case 'IFCISHAPEPROFILEDEF': {
        const w = asNum(args[3]) * scaleToIn;
        const d = asNum(args[4]) * scaleToIn;
        return { profileName: name, profileType: 'I-Shape', depthIn: d, widthIn: w, ...extractParamPosTransform() };
      }
      case 'IFCASYMMETRICISHAPEPROFILEDEF': {
        const bw = asNum(args[3]) * scaleToIn;
        const d = asNum(args[4]) * scaleToIn;
        const twW = asNum(args[8], bw) * scaleToIn;
        return {
          profileName: name,
          profileType: 'I-Shape',
          depthIn: d,
          widthIn: Math.max(bw, twW),
          ...extractParamPosTransform(),
        };
      }
      case 'IFCRECTANGLEHOLLOWPROFILEDEF': {
        const w = asNum(args[3]) * scaleToIn;
        const d = asNum(args[4]) * scaleToIn;
        return { profileName: name, profileType: 'HSS-Rect', depthIn: d, widthIn: w, ...extractParamPosTransform() };
      }
      case 'IFCCIRCLEHOLLOWPROFILEDEF': {
        const r = asNum(args[3]) * scaleToIn;
        return { profileName: name, profileType: 'HSS-Round', depthIn: r * 2, widthIn: r * 2, ...extractParamPosTransform() };
      }
      case 'IFCCIRCLEPROFILEDEF': {
        const r = asNum(args[3]) * scaleToIn;
        return { profileName: name, profileType: 'Round-Bar', depthIn: r * 2, widthIn: r * 2, ...extractParamPosTransform() };
      }
      case 'IFCLSHAPEPROFILEDEF': {
        const d = asNum(args[3]) * scaleToIn;
        const w = asNum(args[4] ?? args[3]) * scaleToIn;
        return { profileName: name, profileType: 'L-Angle', depthIn: d, widthIn: w, ...extractParamPosTransform() };
      }
      case 'IFCCSHAPEPROFILEDEF':
      case 'IFCUSHAPEPROFILEDEF': {
        const d = asNum(args[3]) * scaleToIn;
        const w = asNum(args[4]) * scaleToIn;
        return { profileName: name, profileType: 'C-Channel', depthIn: d, widthIn: w, ...extractParamPosTransform() };
      }
      case 'IFCZSHAPEPROFILEDEF': {
        const d = asNum(args[3]) * scaleToIn;
        const fw = asNum(args[4]) * scaleToIn;
        const t = Math.max(0.125, asNum(args[6], asNum(args[5], 0.25 / scaleToIn)) * scaleToIn);
        const totalW = Math.max(fw, fw * 2 - t);
        return {
          profileName: name,
          profileType: t <= 1.25 ? 'Plate' : 'C-Channel',
          depthIn: d,
          widthIn: totalW,
          ...extractParamPosTransform(),
        };
      }
      case 'IFCTSHAPEPROFILEDEF': {
        const d = asNum(args[3]) * scaleToIn;
        const w = asNum(args[4]) * scaleToIn;
        return { profileName: name, profileType: 'T-Shape', depthIn: d, widthIn: w, ...extractParamPosTransform() };
      }
      case 'IFCRECTANGLEPROFILEDEF': {
        // Keep exact local X (widthIn) and local Y (depthIn) so rotated 2D plate profiles are never swapped 90°
        const xDim = asNum(args[3]) * scaleToIn;
        const yDim = asNum(args[4]) * scaleToIn;
        return {
          profileName: name,
          profileType: 'Plate',
          depthIn: yDim,
          widthIn: xDim,
          ...extractParamPosTransform(),
        };
      }
      case 'IFCCENTERLINEPROFILEDEF':
      case 'IFCARBITRARYOPENPROFILEDEF': {
        const clPts = extract2DCurveLoop(args[type === 'IFCCENTERLINEPROFILEDEF' ? 3 : 2]);
        const thkFt =
          type === 'IFCCENTERLINEPROFILEDEF'
            ? Math.max(0.01, asNum(args[4], 0.25 / 12 / unitScaleToFeet) * unitScaleToFeet)
            : 0.25 / 12;
        if (clPts.length >= 2) {
          const obb = compute2DPolygonOBB(clPts);
          const halfThkIn = (thkFt * 12) * 0.5;
          const wIn = Math.max(thkFt * 12, obb.widthIn + halfThkIn);
          const dIn = Math.max(thkFt * 12, obb.depthIn + halfThkIn);
          // Thicken centerline polyline into closed polygon strip for exact bent pour-stop rendering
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
          return {
            profileName: name,
            profileType: 'Plate',
            depthIn: dIn,
            widthIn: wIn,
            centerXFt: Math.abs(obb.centerXFt) > 1e-4 ? obb.centerXFt : undefined,
            centerYFt: Math.abs(obb.centerYFt) > 1e-4 ? obb.centerYFt : undefined,
            localXDir: obb.localXDir,
            localYDir: obb.localYDir,
            outer: outer.length >= 4 ? outer : undefined,
          };
        }
        return { profileName: name, profileType: 'Plate', depthIn: thkFt * 12, widthIn: thkFt * 12 };
      }
      case 'IFCARBITRARYCLOSEDPROFILEDEF':
      case 'IFCARBITRARYPROFILEDEFWITHVOIDS': {
        const outer = extract2DCurveLoop(args[2]);
        let holes: [number, number][][] | undefined;
        if (type === 'IFCARBITRARYPROFILEDEFWITHVOIDS' && Array.isArray(args[3])) {
          const hList: [number, number][][] = [];
          for (const hRef of args[3].slice(0, 16)) {
            const hPts = extract2DCurveLoop(hRef);
            if (hPts.length >= 3) hList.push(hPts);
          }
          if (hList.length > 0) holes = hList;
        }
        if (outer.length >= 2) {
          const obb = compute2DPolygonOBB(outer);
          const maxD = Math.max(obb.widthIn, obb.depthIn);
          const minD = Math.min(obb.widthIn, obb.depthIn);
          const isFlatPlate = minD > 0 && minD <= 1.75 && maxD / minD >= 3.0;
          return {
            profileName: name,
            profileType: isFlatPlate ? 'Plate' : 'Other',
            depthIn: obb.depthIn,
            widthIn: obb.widthIn,
            centerXFt: Math.abs(obb.centerXFt) > 1e-4 ? obb.centerXFt : undefined,
            centerYFt: Math.abs(obb.centerYFt) > 1e-4 ? obb.centerYFt : undefined,
            localXDir: obb.localXDir,
            localYDir: obb.localYDir,
            outer: outer.length >= 3 ? outer : undefined,
            holes,
          };
        }
        return { profileName: name, profileType: 'Other', depthIn: 0, widthIn: 0 };
      }
      default:
        return { profileName: name, profileType: 'Other', depthIn: 0, widthIn: 0 };
    }
  }

  function scanCartesianPointList3D(coordIdx: number): Vec3[] {
    const start = entArgStart[coordIdx];
    const end = entArgEnd[coordIdx];
    const pts: Vec3[] = [];
    // Fast-parse ((x,y,z),(x,y,z),...) directly from slice without allocating nested arrays
    let i = start;
    let tupleVals: number[] = [];
    let numStart = -1;
    let inInner = false;
    let outerDepth = 0;

    while (i < end) {
      const ch = content.charCodeAt(i);
      if (ch === 40) { // '('
        outerDepth++;
        if (outerDepth === 2) {
          inInner = true;
          tupleVals = [];
          numStart = -1;
        }
      } else if (ch === 41) { // ')'
        if (inInner) {
          if (numStart !== -1) {
            const v = parseFloat(content.slice(numStart, i));
            if (Number.isFinite(v)) tupleVals.push(v);
            numStart = -1;
          }
          if (tupleVals.length >= 2) {
            pts.push({
              x: (tupleVals[0] || 0) * unitScaleToFeet,
              y: (tupleVals[1] || 0) * unitScaleToFeet,
              z: (tupleVals[2] || 0) * unitScaleToFeet,
            });
          }
          inInner = false;
        }
        outerDepth--;
      } else if (inInner) {
        if (ch === 44) { // ','
          if (numStart !== -1) {
            const v = parseFloat(content.slice(numStart, i));
            if (Number.isFinite(v)) tupleVals.push(v);
            numStart = -1;
          }
        } else if (ch !== 32 && ch !== 9 && ch !== 10 && ch !== 13) {
          if (numStart === -1) numStart = i;
        }
      }
      i++;
    }
    return pts;
  }

  function computePointsOBB(worldPts: Vec3[]): {
    start: Vec3;
    end: Vec3;
    lengthFt: number;
    webVector: Vec3;
    widthIn: number;
    depthIn: number;
    localMinDimIn: number;
    localMidDimIn: number;
  } | null {
    if (worldPts.length < 2) return null;

    // Deduplicate quantized points so tessellated holes or dense circles don't bias PCA axes
    const uniquePts: Vec3[] = [];
    const seenKeys = new Set<string>();
    for (const p of worldPts) {
      const k = `${Math.round(p.x * 2000)}_${Math.round(p.y * 2000)}_${Math.round(p.z * 2000)}`;
      if (!seenKeys.has(k)) {
        seenKeys.add(k);
        uniquePts.push(p);
      }
    }
    const pcaPts = uniquePts.length >= 3 ? uniquePts : worldPts;

    let mx = 0, my = 0, mz = 0;
    for (const p of pcaPts) {
      mx += p.x;
      my += p.y;
      mz += p.z;
    }
    mx /= pcaPts.length;
    my /= pcaPts.length;
    mz /= pcaPts.length;

    let cxx = 0, cyy = 0, czz = 0, cxy = 0, cxz = 0, cyz = 0;
    for (const p of pcaPts) {
      const dx = p.x - mx;
      const dy = p.y - my;
      const dz = p.z - mz;
      cxx += dx * dx;
      cyy += dy * dy;
      czz += dz * dz;
      cxy += dx * dy;
      cxz += dx * dz;
      cyz += dy * dz;
    }

    // 3x3 symmetric Jacobi eigensolver -> orthonormal eigenvectors V (columns 0,1,2)
    const A = [
      [cxx, cxy, cxz],
      [cxy, cyy, cyz],
      [cxz, cyz, czz],
    ];
    const V = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    for (let iter = 0; iter < 15; iter++) {
      let p = 0, q = 1;
      let maxOff = Math.abs(A[0][1]);
      if (Math.abs(A[0][2]) > maxOff) { p = 0; q = 2; maxOff = Math.abs(A[0][2]); }
      if (Math.abs(A[1][2]) > maxOff) { p = 1; q = 2; maxOff = Math.abs(A[1][2]); }
      if (maxOff < 1e-12) break;

      const app = A[p][p];
      const aqq = A[q][q];
      const apq = A[p][q];
      const tau = (aqq - app) / (2 * apq);
      const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
      const c = 1 / Math.sqrt(1 + t * t);
      const s = t * c;

      A[p][p] = app - t * apq;
      A[q][q] = aqq + t * apq;
      A[p][q] = 0;
      A[q][p] = 0;
      const r = 3 - p - q;
      const arp = A[r][p];
      const arq = A[r][q];
      A[r][p] = A[p][r] = c * arp - s * arq;
      A[r][q] = A[q][r] = s * arp + c * arq;

      for (let i = 0; i < 3; i++) {
        const vip = V[i][p];
        const viq = V[i][q];
        V[i][p] = c * vip - s * viq;
        V[i][q] = s * vip + c * viq;
      }
    }

    const axes: { axis: Vec3; min: number; max: number; span: number; mid: number }[] = [];
    for (let col = 0; col < 3; col++) {
      const axis = normalize({ x: V[0][col], y: V[1][col], z: V[2][col] });
      let minP = Infinity;
      let maxP = -Infinity;
      for (const wp of worldPts) {
        const proj = wp.x * axis.x + wp.y * axis.y + wp.z * axis.z;
        if (proj < minP) minP = proj;
        if (proj > maxP) maxP = proj;
      }
      axes.push({ axis, min: minP, max: maxP, span: Math.max(0, maxP - minP), mid: (minP + maxP) * 0.5 });
    }
    axes.sort((a, b) => a.span - b.span);

    const a0 = axes[0]; // shortest (thickness)
    const a1 = axes[1]; // medium (width / depth)
    const a2 = axes[2]; // longest (length)

    // Orient a2 consistently (+Z, +X, or +Y positive) for deterministic start->end ordering
    let dir = a2.axis;
    if (Math.abs(dir.z) > 0.7 ? dir.z < 0 : Math.abs(dir.x) > 0.7 ? dir.x < 0 : dir.y < 0) {
      dir = { x: -dir.x, y: -dir.y, z: -dir.z };
    }

    const center: Vec3 = {
      x: a0.axis.x * a0.mid + a1.axis.x * a1.mid + a2.axis.x * a2.mid,
      y: a0.axis.y * a0.mid + a1.axis.y * a1.mid + a2.axis.y * a2.mid,
      z: a0.axis.z * a0.mid + a1.axis.z * a1.mid + a2.axis.z * a2.mid,
    };
    const halfLen = a2.span * 0.5;
    const start: Vec3 = {
      x: center.x - dir.x * halfLen,
      y: center.y - dir.y * halfLen,
      z: center.z - dir.z * halfLen,
    };
    const end: Vec3 = {
      x: center.x + dir.x * halfLen,
      y: center.y + dir.y * halfLen,
      z: center.z + dir.z * halfLen,
    };

    const widthIn = Math.round(a0.span * 1200) / 100;
    const depthIn = Math.round(a1.span * 1200) / 100;
    return {
      start,
      end,
      lengthFt: a2.span,
      webVector: a1.axis,
      widthIn,
      depthIn,
      localMinDimIn: widthIn,
      localMidDimIn: depthIn,
    };
  }

  function extractBrepBounds(
    geomId: number,
    worldMat: Mat4,
    fastHardware = false
  ): {
    start: Vec3;
    end: Vec3;
    lengthFt: number;
    webVector: Vec3;
    widthIn: number;
    depthIn: number;
    localMinDimIn: number;
    localMidDimIn: number;
    worldPtsSample: Vec3[];
  } | null {
    const geomIdx = lookupIdx(geomId);
    if (geomIdx === -1) return null;
    const geomType = getTypeByIdx(geomIdx);
    const localPts: Vec3[] = [];
    const maxFaces = fastHardware ? 36 : 72;
    const maxFaceList = fastHardware ? 512 : 2048;
    const maxCoordPts = fastHardware ? 160 : 400;

    if (
      geomType === 'IFCFACETEDBREP' ||
      geomType === 'IFCFACETEDBREPWITHVOIDS' ||
      geomType === 'IFCADVANCEDBREP' ||
      geomType === 'IFCFACEBASEDSURFACEMODEL' ||
      geomType === 'IFCSHELLBASEDSURFACEMODEL'
    ) {
      let shellIds: number[] = [];
      if (
        geomType === 'IFCFACETEDBREP' ||
        geomType === 'IFCFACETEDBREPWITHVOIDS' ||
        geomType === 'IFCADVANCEDBREP'
      ) {
        const sId = getRef(getArgsByIdx(geomIdx, 4)[0]);
        if (sId) shellIds = [sId];
      } else {
        const sList = getArgsByIdx(geomIdx, 16)[0];
        if (Array.isArray(sList)) {
          shellIds = sList.map(getRef).filter((v): v is number => v !== null).slice(0, fastHardware ? 4 : 8);
        }
      }
      for (const shellId of shellIds) {
        const shellIdx = lookupIdx(shellId);
        const faces = shellIdx !== -1 ? getArgsByIdx(shellIdx, maxFaceList)[0] : null;
        if (Array.isArray(faces) && faces.length > 0) {
          const faceStep = Math.max(1, Math.floor(faces.length / maxFaces));
          for (let fi = 0; fi < faces.length; fi += faceStep) {
            const fId = getRef(faces[fi]);
            const fIdx = fId ? lookupIdx(fId) : -1;
            const bounds = fIdx !== -1 ? getArgsByIdx(fIdx, 4)[0] : null;
            if (!Array.isArray(bounds)) continue;
            for (const bRef of bounds.slice(0, 2)) {
              const bId = getRef(bRef);
              const bIdx = bId ? lookupIdx(bId) : -1;
              const loopId = bIdx !== -1 ? getRef(getArgsByIdx(bIdx, 2)[0]) : null;
              const loopIdx = loopId ? lookupIdx(loopId) : -1;
              const polyPts = loopIdx !== -1 ? getArgsByIdx(loopIdx, 24)[0] : null;
              if (Array.isArray(polyPts)) {
                for (const pRef of polyPts) {
                  localPts.push(resolvePoint(pRef));
                }
              }
            }
          }
        }
      }
    } else if (geomType === 'IFCTRIANGULATEDFACESET' || geomType === 'IFCPOLYGONALFACESET') {
      const coordListId = getRef(getArgsByIdx(geomIdx, 4)[0]);
      const coordIdx = coordListId ? lookupIdx(coordListId) : -1;
      if (coordIdx !== -1) {
        const allPts = scanCartesianPointList3D(coordIdx);
        if (allPts.length > 0) {
          const step = Math.max(1, Math.floor(allPts.length / maxCoordPts));
          for (let k = 0; k < allPts.length; k += step) {
            localPts.push(allPts[k]);
          }
          if (allPts.length > 1) localPts.push(allPts[allPts.length - 1]);
        }
      }
    }

    if (localPts.length < 2) return null;
    const worldPts = localPts.map((lp) => transformPoint(worldMat, lp));
    const obb = computePointsOBB(worldPts);
    if (!obb) return null;
    return {
      ...obb,
      worldPtsSample: worldPts.slice(0, 64),
    };
  }

  function extractCurveEndpoints(curveId: number, worldMat: Mat4): { start: Vec3; end: Vec3; lengthFt: number } | null {
    const cIdx = lookupIdx(curveId);
    if (cIdx === -1) return null;
    const cType = getTypeByIdx(cIdx);
    const ca = getArgsByIdx(cIdx);

    if (cType === 'IFCPOLYLINE') {
      const pts = ca[0];
      if (Array.isArray(pts) && pts.length >= 2) {
        const p0 = transformPoint(worldMat, resolvePoint(pts[0]));
        const p1 = transformPoint(worldMat, resolvePoint(pts[pts.length - 1]));
        const lengthFt = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
        return { start: p0, end: p1, lengthFt };
      }
    } else if (cType === 'IFCTRIMMEDCURVE') {
      const basisId = getRef(ca[0]);
      const trim1 = Array.isArray(ca[1]) ? ca[1] : [];
      const trim2 = Array.isArray(ca[2]) ? ca[2] : [];
      const pRef1 = trim1.find((v) => isRef(v));
      const pRef2 = trim2.find((v) => isRef(v));
      if (pRef1 && pRef2) {
        const p0 = transformPoint(worldMat, resolvePoint(pRef1));
        const p1 = transformPoint(worldMat, resolvePoint(pRef2));
        return { start: p0, end: p1, lengthFt: Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z) };
      }
      const t1 = trim1.find((v) => typeof v === 'number' && Number.isFinite(v)) as number | undefined;
      const t2 = trim2.find((v) => typeof v === 'number' && Number.isFinite(v)) as number | undefined;
      if (basisId) {
        const bIdx = lookupIdx(basisId);
        if (bIdx !== -1 && getTypeByIdx(bIdx) === 'IFCLINE' && t1 !== undefined && t2 !== undefined) {
          const la = getArgsByIdx(bIdx);
          const originPt = transformPoint(worldMat, resolvePoint(la[0]));
          const vecId = getRef(la[1]);
          const vecIdx = vecId ? lookupIdx(vecId) : -1;
          if (vecIdx !== -1 && getTypeByIdx(vecIdx) === 'IFCVECTOR') {
            const va = getArgsByIdx(vecIdx);
            const dir = transformDir(worldMat, resolveDirection(va[0], { x: 1, y: 0, z: 0 }));
            const vecMagFt = asNum(va[1], 1) * unitScaleToFeet;
            const d1 = t1 * vecMagFt;
            const d2 = t2 * vecMagFt;
            const p0 = { x: originPt.x + dir.x * d1, y: originPt.y + dir.y * d1, z: originPt.z + dir.z * d1 };
            const p1 = { x: originPt.x + dir.x * d2, y: originPt.y + dir.y * d2, z: originPt.z + dir.z * d2 };
            return { start: p0, end: p1, lengthFt: Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z) };
          }
        }
        return extractCurveEndpoints(basisId, worldMat);
      }
    } else if (cType === 'IFCLINE') {
      const p0 = transformPoint(worldMat, resolvePoint(ca[0]));
      const vecId = getRef(ca[1]);
      const vecIdx = vecId ? lookupIdx(vecId) : -1;
      if (vecIdx !== -1 && getTypeByIdx(vecIdx) === 'IFCVECTOR') {
        const va = getArgsByIdx(vecIdx);
        const dir = transformDir(worldMat, resolveDirection(va[0], { x: 1, y: 0, z: 0 }));
        const mag = asNum(va[1], 1) * unitScaleToFeet;
        const p1 = { x: p0.x + dir.x * mag, y: p0.y + dir.y * mag, z: p0.z + dir.z * mag };
        return { start: p0, end: p1, lengthFt: Math.abs(mag) };
      }
    } else if (cType === 'IFCINDEXEDPOLYCURVE') {
      const ptsListId = getRef(ca[0]);
      const ptsIdx = ptsListId ? lookupIdx(ptsListId) : -1;
      const coordList = ptsIdx !== -1 ? getArgsByIdx(ptsIdx)[0] : null;
      if (Array.isArray(coordList) && coordList.length >= 2) {
        const first = coordList[0];
        const last = coordList[coordList.length - 1];
        if (Array.isArray(first) && Array.isArray(last)) {
          const p0 = transformPoint(worldMat, {
            x: asNum(first[0]) * unitScaleToFeet,
            y: asNum(first[1]) * unitScaleToFeet,
            z: asNum(first[2]) * unitScaleToFeet,
          });
          const p1 = transformPoint(worldMat, {
            x: asNum(last[0]) * unitScaleToFeet,
            y: asNum(last[1]) * unitScaleToFeet,
            z: asNum(last[2]) * unitScaleToFeet,
          });
          return { start: p0, end: p1, lengthFt: Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z) };
        }
      }
    }
    return null;
  }

  type RepExtract = {
    start: Vec3;
    end: Vec3;
    lengthFt: number;
    profile: ProfileInfo;
    webVector: Vec3;
    hasSolidOrientation: boolean;
    localMinDimIn?: number;
    localMidDimIn?: number;
    preciseParts?: PreciseShapePart[];
    samplePts?: Vec3[];
  };

  function collectBoxCornerPoints(
    start: Vec3,
    end: Vec3,
    webVec: Vec3,
    wFt: number,
    dFt: number
  ): Vec3[] {
    const dir = normalize({ x: end.x - start.x, y: end.y - start.y, z: end.z - start.z });
    const wDot = dot(webVec, dir);
    let yAx = { x: webVec.x - wDot * dir.x, y: webVec.y - wDot * dir.y, z: webVec.z - wDot * dir.z };
    if (Math.hypot(yAx.x, yAx.y, yAx.z) < 1e-4) {
      yAx = Math.abs(dir.z) < 0.9 ? cross({ x: 0, y: 0, z: 1 }, dir) : cross({ x: 1, y: 0, z: 0 }, dir);
    }
    yAx = normalize(yAx);
    const xAx = normalize(cross(yAx, dir));
    const hw = wFt * 0.5;
    const hd = dFt * 0.5;
    const pts: Vec3[] = [];
    for (const base of [start, end]) {
      for (const sx of [-hw, hw]) {
        for (const sy of [-hd, hd]) {
          pts.push({
            x: base.x + xAx.x * sx + yAx.x * sy,
            y: base.y + xAx.y * sx + yAx.y * sy,
            z: base.z + xAx.z * sx + yAx.z * sy,
          });
        }
      }
    }
    return pts;
  }

  function extractFromRepItems(
    items: unknown[],
    worldMat: Mat4,
    depth = 0,
    fastHardware = false
  ): RepExtract | null {
    if (depth > 4) return null;

    const candidates: RepExtract[] = [];
    const collectedParts: PreciseShapePart[] = [];
    const maxItemsToScan = Math.min(items.length, 128);

    const recordCandidate = (cand: RepExtract | null) => {
      if (!cand) return;
      candidates.push(cand);
      if (cand.preciseParts && collectedParts.length < 128) {
        for (const pt of cand.preciseParts) {
          if (collectedParts.length < 128) collectedParts.push(pt);
        }
      }
    };

    for (let itemIdx = 0; itemIdx < maxItemsToScan; itemIdx++) {
      const itemRef = items[itemIdx];
      let curId = getRef(itemRef);
      let depthGuard = 0;
      while (curId && depthGuard < 64) {
        depthGuard++;
        const geomIdx = lookupIdx(curId);
        if (geomIdx === -1) break;
        const geomType = getTypeByIdx(geomIdx);

        if (geomType === 'IFCBOOLEANCLIPPINGRESULT' || geomType === 'IFCBOOLEANRESULT') {
          curId = getRef(getArgsByIdx(geomIdx)[1]);
          continue;
        }

        if (geomType === 'IFCCSGSOLID') {
          curId = getRef(getArgsByIdx(geomIdx)[0]);
          continue;
        }

        if (geomType === 'IFCMAPPEDITEM') {
          const ma = getArgsByIdx(geomIdx);
          const mapId = getRef(ma[0]);
          const mapIdx = mapId ? lookupIdx(mapId) : -1;
          if (mapIdx !== -1) {
            const mapArgs = getArgsByIdx(mapIdx);
            const mapOriginMat = resolveAxis2Placement3D(mapArgs[0]);
            const targetMat = resolveTransformOperator(ma[1]);
            const mappedWorld = mulMat4(worldMat, mulMat4(targetMat, invertRigidMat4(mapOriginMat)));
            const repId = getRef(mapArgs[1]);
            const repIdx = repId ? lookupIdx(repId) : -1;
            const subItems = repIdx !== -1 ? getArgsByIdx(repIdx)[3] : null;
            if (Array.isArray(subItems)) {
              const found = extractFromRepItems(subItems, mappedWorld, depth + 1, fastHardware);
              if (found) {
                recordCandidate(found);
                if (items.length === 1) return found;
              }
            }
          }
          break;
        }

        if (geomType === 'IFCEXTRUDEDAREASOLID' || geomType === 'IFCEXTRUDEDAREASOLIDTAPERED') {
          const ga = getArgsByIdx(geomIdx);
          const profile = resolveProfile(ga[0]);
          const solidMat = ga[1] ? resolveAxis2Placement3D(ga[1]) : identityMat4();
          const combined = mulMat4(worldMat, solidMat);
          const extDirLocal = resolveDirection(ga[2], { x: 0, y: 0, z: 1 });
          const depthFt = asNum(ga[3]) * unitScaleToFeet;

          const p0 = transformPoint(combined, {
            x: profile.centerXFt || 0,
            y: profile.centerYFt || 0,
            z: 0,
          });
          const extDirWorld = transformDir(combined, extDirLocal);
          const p1: Vec3 = {
            x: p0.x + extDirWorld.x * depthFt,
            y: p0.y + extDirWorld.y * depthFt,
            z: p0.z + extDirWorld.z * depthFt,
          };
          const rawWeb = transformDir(combined, {
            x: profile.localYDir?.x ?? 0,
            y: profile.localYDir?.y ?? 1,
            z: 0,
          });
          const wDot = dot(rawWeb, extDirWorld);
          const orthoWeb = {
            x: rawWeb.x - wDot * extDirWorld.x,
            y: rawWeb.y - wDot * extDirWorld.y,
            z: rawWeb.z - wDot * extDirWorld.z,
          };
          const webVector =
            Math.hypot(orthoWeb.x, orthoWeb.y, orthoWeb.z) > 1e-4
              ? normalize(orthoWeb)
              : transformDir(combined, { x: 0, y: 1, z: 0 });
          const minD = profile.widthIn > 0 && profile.depthIn > 0 ? Math.min(profile.widthIn, profile.depthIn) : 0;
          const midD = profile.widthIn > 0 && profile.depthIn > 0 ? Math.max(profile.widthIn, profile.depthIn) : 0;

          let preciseParts: PreciseShapePart[] | undefined;
          if (profile.outer && profile.outer.length >= 3 && depthFt > 0) {
            const baseStart = transformPoint(combined, { x: 0, y: 0, z: 0 });
            const baseEnd: Vec3 = {
              x: baseStart.x + extDirWorld.x * depthFt,
              y: baseStart.y + extDirWorld.y * depthFt,
              z: baseStart.z + extDirWorld.z * depthFt,
            };
            preciseParts = [
              {
                kind: 'extruded_polygon',
                outer: profile.outer,
                holes: profile.holes,
                start: baseStart,
                end: baseEnd,
                xAxis: transformDir(combined, { x: 1, y: 0, z: 0 }),
                yAxis: transformDir(combined, { x: 0, y: 1, z: 0 }),
              },
            ];
          } else if (profile.profileType === 'Round-Bar' && profile.depthIn > 0 && depthFt > 0) {
            preciseParts = [{ kind: 'cylinder', start: p0, end: p1, radiusFt: profile.depthIn / 24 }];
          } else if (profile.widthIn > 0 && profile.depthIn > 0 && depthFt > 0) {
            const xAxis = normalize(cross(webVector, extDirWorld));
            const midCenter: Vec3 = {
              x: (p0.x + p1.x) * 0.5,
              y: (p0.y + p1.y) * 0.5,
              z: (p0.z + p1.z) * 0.5,
            };
            preciseParts = [
              {
                kind: 'oriented_box',
                center: midCenter,
                xAxis,
                yAxis: webVector,
                zAxis: extDirWorld,
                sizeXFt: profile.widthIn / 12,
                sizeYFt: profile.depthIn / 12,
                sizeZFt: depthFt,
              },
            ];
          }

          recordCandidate({
            start: p0,
            end: p1,
            lengthFt: depthFt,
            profile,
            webVector,
            hasSolidOrientation: true,
            localMinDimIn: minD > 0 ? Math.round(minD * 100) / 100 : undefined,
            localMidDimIn: midD > 0 ? Math.round(midD * 100) / 100 : undefined,
            preciseParts,
          });
          if (items.length === 1) return candidates[0];
          break;
        }

        if (geomType === 'IFCFIXEDREFERENCESWEPTAREASOLID' || geomType === 'IFCSURFACECURVESWEPTAREASOLID') {
          const sa = getArgsByIdx(geomIdx);
          const profile = resolveProfile(sa[0]);
          const solidMat = sa[1] ? resolveAxis2Placement3D(sa[1]) : identityMat4();
          const combined = mulMat4(worldMat, solidMat);
          const dirId = getRef(sa[2]);
          const curve = dirId ? extractCurveEndpoints(dirId, combined) : null;
          if (curve) {
            const minD = profile.widthIn > 0 && profile.depthIn > 0 ? Math.min(profile.widthIn, profile.depthIn) : 0;
            const midD = profile.widthIn > 0 && profile.depthIn > 0 ? Math.max(profile.widthIn, profile.depthIn) : 0;
            const webVector = transformDir(combined, {
              x: profile.localYDir?.x ?? 0,
              y: profile.localYDir?.y ?? 1,
              z: 0,
            });
            recordCandidate({
              ...curve,
              profile,
              webVector,
              hasSolidOrientation: true,
              localMinDimIn: minD > 0 ? Math.round(minD * 100) / 100 : undefined,
              localMidDimIn: midD > 0 ? Math.round(midD * 100) / 100 : undefined,
            });
            if (items.length === 1) return candidates[0];
          }
          break;
        }

        if (geomType === 'IFCSWEPTDISKSOLID') {
          const sa = getArgsByIdx(geomIdx);
          const dirId = getRef(sa[0]);
          const rIn = asNum(sa[1]) * unitScaleToFeet * 12;
          const curve = dirId ? extractCurveEndpoints(dirId, worldMat) : null;
          if (curve) {
            recordCandidate({
              ...curve,
              profile: { profileName: 'UNSPECIFIED', profileType: 'Round-Bar', depthIn: rIn * 2, widthIn: rIn * 2 },
              webVector: transformDir(worldMat, { x: 0, y: 1, z: 0 }),
              hasSolidOrientation: false,
              localMinDimIn: Math.round(rIn * 200) / 100,
              localMidDimIn: Math.round(rIn * 200) / 100,
              preciseParts: [{ kind: 'cylinder', start: curve.start, end: curve.end, radiusFt: rIn / 12 }],
            });
            if (items.length === 1) return candidates[0];
          }
          break;
        }

        if (geomType === 'IFCRIGHTCIRCULARCYLINDER' || geomType === 'IFCBLOCK') {
          const pa = getArgsByIdx(geomIdx);
          const primMat = pa[0] ? resolveAxis2Placement3D(pa[0]) : identityMat4();
          const combined = mulMat4(worldMat, primMat);
          if (geomType === 'IFCRIGHTCIRCULARCYLINDER') {
            const hFt = asNum(pa[1]) * unitScaleToFeet;
            const rFt = asNum(pa[2]) * unitScaleToFeet;
            const dIn = rFt * 2 * 12;
            const p0 = transformPoint(combined, { x: 0, y: 0, z: 0 });
            const dir = transformDir(combined, { x: 0, y: 0, z: 1 });
            const p1 = { x: p0.x + dir.x * hFt, y: p0.y + dir.y * hFt, z: p0.z + dir.z * hFt };
            recordCandidate({
              start: p0,
              end: p1,
              lengthFt: hFt,
              profile: { profileName: 'UNSPECIFIED', profileType: 'Round-Bar', depthIn: dIn, widthIn: dIn },
              webVector: transformDir(combined, { x: 0, y: 1, z: 0 }),
              hasSolidOrientation: false,
              localMinDimIn: Math.round(dIn * 100) / 100,
              localMidDimIn: Math.round(dIn * 100) / 100,
              preciseParts: [{ kind: 'cylinder', start: p0, end: p1, radiusFt: rFt }],
            });
            if (items.length === 1) return candidates[0];
            break;
          }
          const xFt = asNum(pa[1]) * unitScaleToFeet;
          const yFt = asNum(pa[2]) * unitScaleToFeet;
          const zFt = asNum(pa[3]) * unitScaleToFeet;
          const cx = xFt * 0.5;
          const cy = yFt * 0.5;
          const cz = zFt * 0.5;
          const centerW = transformPoint(combined, { x: cx, y: cy, z: cz });
          const xAxisW = transformDir(combined, { x: 1, y: 0, z: 0 });
          const yAxisW = transformDir(combined, { x: 0, y: 1, z: 0 });
          const zAxisW = transformDir(combined, { x: 0, y: 0, z: 1 });
          const boxDims = [
            { spanFt: xFt, axis: xAxisW },
            { spanFt: yFt, axis: yAxisW },
            { spanFt: zFt, axis: zAxisW },
          ].sort((a, b) => a.spanFt - b.spanFt);
          const s0 = boxDims[0];
          const s1 = boxDims[1];
          const s2 = boxDims[2];
          const p0 = {
            x: centerW.x - s2.axis.x * (s2.spanFt * 0.5),
            y: centerW.y - s2.axis.y * (s2.spanFt * 0.5),
            z: centerW.z - s2.axis.z * (s2.spanFt * 0.5),
          };
          const p1 = {
            x: centerW.x + s2.axis.x * (s2.spanFt * 0.5),
            y: centerW.y + s2.axis.y * (s2.spanFt * 0.5),
            z: centerW.z + s2.axis.z * (s2.spanFt * 0.5),
          };
          const wIn = Math.round(s0.spanFt * 1200) / 100;
          const dIn = Math.round(s1.spanFt * 1200) / 100;
          const isFlat = wIn > 0 && wIn <= 1.75 && dIn / wIn >= 3.0;
          recordCandidate({
            start: p0,
            end: p1,
            lengthFt: s2.spanFt,
            profile: { profileName: 'UNSPECIFIED', profileType: isFlat ? 'Plate' : 'Other', depthIn: dIn, widthIn: wIn },
            webVector: s1.axis,
            hasSolidOrientation: true,
            localMinDimIn: wIn,
            localMidDimIn: dIn,
            preciseParts: [
              {
                kind: 'oriented_box',
                center: centerW,
                xAxis: xAxisW,
                yAxis: yAxisW,
                zAxis: zAxisW,
                sizeXFt: xFt,
                sizeYFt: yFt,
                sizeZFt: zFt,
              },
            ],
          });
          if (items.length === 1) return candidates[0];
          break;
        }

        if (geomType === 'IFCREVOLVEDAREASOLID') {
          const ra = getArgsByIdx(geomIdx);
          const profile = resolveProfile(ra[0]);
          const solidMat = ra[1] ? resolveAxis2Placement3D(ra[1]) : identityMat4();
          const combined = mulMat4(worldMat, solidMat);
          const p0 = transformPoint(combined, { x: profile.centerXFt || 0, y: profile.centerYFt || 0, z: 0 });
          const spanFt = Math.max(0.15, ((profile.depthIn || profile.widthIn || 2) / 12));
          const axisDir = transformDir(combined, { x: 0, y: 0, z: 1 });
          const p1: Vec3 = {
            x: p0.x + axisDir.x * spanFt,
            y: p0.y + axisDir.y * spanFt,
            z: p0.z + axisDir.z * spanFt,
          };
          const dIn = Math.round(Math.max(profile.depthIn, profile.widthIn, 1.5) * 100) / 100;
          recordCandidate({
            start: p0,
            end: p1,
            lengthFt: spanFt,
            profile: { ...profile, profileType: 'Round-Bar', depthIn: dIn, widthIn: dIn },
            webVector: transformDir(combined, { x: 0, y: 1, z: 0 }),
            hasSolidOrientation: false,
            localMinDimIn: dIn,
            localMidDimIn: dIn,
            preciseParts: [{ kind: 'cylinder', start: p0, end: p1, radiusFt: dIn / 24 }],
          });
          if (items.length === 1) return candidates[0];
          break;
        }

        if (
          geomType === 'IFCFACETEDBREP' ||
          geomType === 'IFCFACETEDBREPWITHVOIDS' ||
          geomType === 'IFCADVANCEDBREP' ||
          geomType === 'IFCTRIANGULATEDFACESET' ||
          geomType === 'IFCPOLYGONALFACESET' ||
          geomType === 'IFCFACEBASEDSURFACEMODEL' ||
          geomType === 'IFCSHELLBASEDSURFACEMODEL'
        ) {
          const bounds = extractBrepBounds(curId, worldMat, fastHardware);
          if (bounds) {
            const isFlatPlate =
              bounds.widthIn > 0 &&
              bounds.widthIn <= 1.75 &&
              bounds.depthIn / bounds.widthIn >= 3.0;
            // For multi-item BREP representations (e.g. bolt groups or bent pour stops), capture compact OBB/cylinder sub-parts
            let brepSubParts: PreciseShapePart[] | undefined;
            if (items.length > 1 || depth > 0) {
              const dir = normalize({
                x: bounds.end.x - bounds.start.x,
                y: bounds.end.y - bounds.start.y,
                z: bounds.end.z - bounds.start.z,
              });
              const xAxis = normalize(cross(bounds.webVector, dir));
              const center: Vec3 = {
                x: (bounds.start.x + bounds.end.x) * 0.5,
                y: (bounds.start.y + bounds.end.y) * 0.5,
                z: (bounds.start.z + bounds.end.z) * 0.5,
              };
              const ratio = bounds.widthIn > 0 ? bounds.depthIn / bounds.widthIn : 1;
              if (fastHardware && ratio >= 0.8 && ratio <= 1.25 && bounds.lengthFt < 1.5 && bounds.depthIn <= 3.0) {
                brepSubParts = [
                  {
                    kind: 'cylinder',
                    start: bounds.start,
                    end: bounds.end,
                    radiusFt: Math.max(bounds.widthIn, bounds.depthIn) / 24,
                  },
                ];
              } else {
                brepSubParts = [
                  {
                    kind: 'oriented_box',
                    center,
                    xAxis,
                    yAxis: bounds.webVector,
                    zAxis: dir,
                    sizeXFt: Math.max(0.02, bounds.widthIn / 12),
                    sizeYFt: Math.max(0.02, bounds.depthIn / 12),
                    sizeZFt: Math.max(0.02, bounds.lengthFt),
                  },
                ];
              }
            }
            recordCandidate({
              start: bounds.start,
              end: bounds.end,
              lengthFt: bounds.lengthFt,
              profile: {
                profileName: 'UNSPECIFIED',
                profileType: isFlatPlate ? 'Plate' : 'Other',
                depthIn: bounds.depthIn,
                widthIn: bounds.widthIn,
              },
              webVector: bounds.webVector,
              hasSolidOrientation: true,
              localMinDimIn: bounds.localMinDimIn,
              localMidDimIn: bounds.localMidDimIn,
              samplePts: bounds.worldPtsSample,
              preciseParts: brepSubParts,
            });
            if (items.length === 1) return candidates[0];
          }
          break;
        }

        if (geomType === 'IFCBOUNDINGBOX') {
          const ba = getArgsByIdx(geomIdx);
          const corner = resolvePoint(ba[0]);
          const xDim = asNum(ba[1]) * unitScaleToFeet;
          const yDim = asNum(ba[2]) * unitScaleToFeet;
          const zDim = asNum(ba[3]) * unitScaleToFeet;
          const cx = corner.x + xDim * 0.5;
          const cy = corner.y + yDim * 0.5;
          const cz = corner.z + zDim * 0.5;
          const centerW = transformPoint(worldMat, { x: cx, y: cy, z: cz });
          const xAxisW = transformDir(worldMat, { x: 1, y: 0, z: 0 });
          const yAxisW = transformDir(worldMat, { x: 0, y: 1, z: 0 });
          const zAxisW = transformDir(worldMat, { x: 0, y: 0, z: 1 });
          const boxDims = [
            { spanFt: xDim, axis: xAxisW },
            { spanFt: yDim, axis: yAxisW },
            { spanFt: zDim, axis: zAxisW },
          ].sort((a, b) => a.spanFt - b.spanFt);
          const wp0 = {
            x: centerW.x - boxDims[2].axis.x * (boxDims[2].spanFt * 0.5),
            y: centerW.y - boxDims[2].axis.y * (boxDims[2].spanFt * 0.5),
            z: centerW.z - boxDims[2].axis.z * (boxDims[2].spanFt * 0.5),
          };
          const wp1 = {
            x: centerW.x + boxDims[2].axis.x * (boxDims[2].spanFt * 0.5),
            y: centerW.y + boxDims[2].axis.y * (boxDims[2].spanFt * 0.5),
            z: centerW.z + boxDims[2].axis.z * (boxDims[2].spanFt * 0.5),
          };
          const wIn = Math.round(boxDims[0].spanFt * 1200) / 100;
          const dIn = Math.round(boxDims[1].spanFt * 1200) / 100;
          const isFlat = wIn > 0 && wIn <= 1.75 && dIn / wIn >= 3.0;
          recordCandidate({
            start: wp0,
            end: wp1,
            lengthFt: boxDims[2].spanFt,
            profile: { profileName: 'UNSPECIFIED', profileType: isFlat ? 'Plate' : 'Other', depthIn: dIn, widthIn: wIn },
            webVector: boxDims[1].axis,
            hasSolidOrientation: true,
            localMinDimIn: wIn,
            localMidDimIn: dIn,
          });
          if (items.length === 1) return candidates[0];
          break;
        }

        if (
          geomType === 'IFCPOLYLINE' ||
          geomType === 'IFCTRIMMEDCURVE' ||
          geomType === 'IFCLINE' ||
          geomType === 'IFCINDEXEDPOLYCURVE'
        ) {
          const curve = extractCurveEndpoints(curId, worldMat);
          if (curve) {
            recordCandidate({
              ...curve,
              profile: { profileName: 'UNSPECIFIED', profileType: 'Other', depthIn: 0, widthIn: 0 },
              webVector: transformDir(worldMat, { x: 0, y: 1, z: 0 }),
              hasSolidOrientation: false,
            });
            if (items.length === 1) return candidates[0];
          }
          break;
        }

        if (geomType === 'IFCGEOMETRICCURVESET' || geomType === 'IFCGEOMETRICSET') {
          const sub = getArgsByIdx(geomIdx)[0];
          if (Array.isArray(sub)) {
            const found = extractFromRepItems(sub, worldMat, depth + 1, fastHardware);
            if (found) {
              recordCandidate(found);
              if (items.length === 1) return found;
            }
          }
        }
        break;
      }
    }

    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];

    // Pick longest primary candidate first
    let primary = candidates[0];
    for (let i = 1; i < candidates.length; i++) {
      if (candidates[i].lengthFt > primary.lengthFt + 0.05) {
        primary = candidates[i];
      }
    }

    // For compact multi-item elements (bolts = head+washer+shank+nut, plate assemblies), merge into compound OBB
    if (fastHardware || primary.lengthFt < 8.0) {
      const mergedPts: Vec3[] = [];
      for (const c of candidates) {
        if (c.samplePts && c.samplePts.length > 0) {
          for (const sp of c.samplePts) mergedPts.push(sp);
        } else {
          const cw = (c.profile.widthIn || 2) / 12;
          const cd = (c.profile.depthIn || 2) / 12;
          const corners = collectBoxCornerPoints(c.start, c.end, c.webVector, cw, cd);
          for (const cp of corners) mergedPts.push(cp);
        }
      }
      const compound = computePointsOBB(mergedPts);
      if (compound) {
        const isNamedProf = primary.profile.profileName && primary.profile.profileName !== 'UNSPECIFIED';
        const isFlat =
          compound.widthIn > 0 && compound.widthIn <= 1.75 && compound.depthIn / compound.widthIn >= 3.0;
        return {
          start: compound.start,
          end: compound.end,
          lengthFt: compound.lengthFt,
          profile: isNamedProf
            ? primary.profile
            : {
                profileName: 'UNSPECIFIED',
                profileType:
                  primary.profile.profileType === 'Round-Bar'
                    ? 'Round-Bar'
                    : isFlat
                    ? 'Plate'
                    : primary.profile.profileType,
                depthIn: compound.depthIn,
                widthIn: compound.widthIn,
              },
          webVector: compound.webVector,
          hasSolidOrientation: true,
          localMinDimIn: compound.localMinDimIn,
          localMidDimIn: compound.localMidDimIn,
          preciseParts: collectedParts.length > 0 ? collectedParts : undefined,
        };
      }
    }

    return {
      ...primary,
      preciseParts: collectedParts.length > 0 ? collectedParts : primary.preciseParts,
    };
  }

  function extractExtrusion(repRef: unknown, worldMat: Mat4, fastHardware = false): RepExtract | null {
    const prodDefId = getRef(repRef);
    if (!prodDefId) return null;
    const prodIdx = lookupIdx(prodDefId);
    if (prodIdx === -1) return null;
    const reps = getArgsByIdx(prodIdx)[2];
    if (!Array.isArray(reps)) return null;

    // Prefer Body / SweptSolid / Tessellation representation over Box / FootPrint / Axis
    let bestResult: RepExtract | null = null;
    let bestPriority = -1;
    for (const r of reps) {
      const repId = getRef(r);
      const repIdx = repId ? lookupIdx(repId) : -1;
      if (repIdx === -1) continue;
      const repArgs = getArgsByIdx(repIdx);
      const repIdStr = asStr(repArgs[1]).toUpperCase();
      const repTypeStr = asStr(repArgs[2]).toUpperCase();
      const items = repArgs[3];
      if (!Array.isArray(items)) continue;
      const priority =
        repIdStr === 'BODY' ||
        repTypeStr.includes('SWEPTSOLID') ||
        repTypeStr.includes('BREP') ||
        repTypeStr.includes('TESSELLATION') ||
        repTypeStr.includes('SURFACEMODEL') ||
        repTypeStr.includes('CSG')
          ? 3
          : repIdStr === 'AXIS' || repIdStr === 'FOOTPRINT'
          ? 1
          : repIdStr === 'BOX'
          ? 0
          : 2;
      if (priority <= bestPriority) continue;
      const found = extractFromRepItems(items, worldMat, 0, fastHardware);
      if (found) {
        bestResult = found;
        bestPriority = priority;
        if (priority === 3) return found;
      }
    }
    return bestResult;
  }

  // 5. Parse Grids if present
  const gridAxes: { label: string; axis: 'U' | 'V'; coordFt: number }[] = [];
  for (const gIdx of gridIdxs) {
    const ga = getArgsByIdx(gIdx);
    const gridMat = resolveLocalPlacement(ga[5]);
    const parseAxisList = (list: unknown, axisType: 'U' | 'V') => {
      if (!Array.isArray(list)) return;
      for (const aRef of list) {
        const aid = getRef(aRef);
        const aIdx = aid ? lookupIdx(aid) : -1;
        if (aIdx === -1) continue;
        const aa = getArgsByIdx(aIdx);
        const label = asStr(aa[0]);
        const curveId = getRef(aa[1]);
        const cIdx = curveId ? lookupIdx(curveId) : -1;
        if (cIdx !== -1 && getTypeByIdx(cIdx) === 'IFCPOLYLINE') {
          const pts = getArgsByIdx(cIdx)[0];
          if (Array.isArray(pts) && pts.length > 0) {
            const p = transformPoint(gridMat, resolvePoint(pts[0]));
            gridAxes.push({ label, axis: axisType, coordFt: axisType === 'U' ? p.x : p.y });
          }
        }
      }
    };
    parseAxisList(ga[7], 'U');
    parseAxisList(ga[8], 'V');
  }

  // 6. Classify and extract structural elements
  const countsByRole: Record<ElementRole, number> = {
    steel_beam: 0,
    steel_column: 0,
    steel_brace: 0,
    steel_plate: 0,
    secondary_steel: 0,
    connection_fastener: 0,
    connection_weld: 0,
    connection_assembly: 0,
    concrete_pier: 0,
    concrete_footing: 0,
    concrete_pedestal: 0,
    concrete_grade_beam: 0,
    concrete_slab: 0,
    concrete_wall: 0,
  };

  // Propagate parent material from IFCRELAGGREGATES if child lacks direct material
  for (const [childId, parentId] of aggParentIdByChild.entries()) {
    if (!materialByProduct.has(childId) && materialByProduct.has(parentId)) {
      materialByProduct.set(childId, materialByProduct.get(parentId)!);
    }
  }

  const elements: ParsedIfcElement[] = [];
  const rawClassCounts: Record<string, number> = {};
  const beamFamilyCounts = new Map<string, number>();
  const colFamilyCounts = new Map<string, number>();
  const rawBeamStats = {
    rawCount: 0,
    keptPrimaryCount: 0,
    reclassifiedConnectionOrPlate: 0,
    reclassifiedSecondary: 0,
    reclassifiedConcrete: 0,
    shortUnder4Ft: 0,
    aggregateSubParts: 0,
  };
  const rawColStats = {
    rawCount: 0,
    keptPrimaryCount: 0,
    reclassifiedConnectionOrPlate: 0,
    reclassifiedSecondary: 0,
    reclassifiedConcrete: 0,
    shortUnder4Ft: 0,
    aggregateSubParts: 0,
  };

  const pTotal = productIdxs.length;
  const stepReport = Math.max(250, Math.floor(pTotal / 8));
  const SECTION_RE = /\b(W\d+[xX]\d+(?:\.\d+)?|WT\d+[xX]\d+(?:\.\d+)?|HP\d+[xX]\d+|S\d+[xX]\d+(?:\.\d+)?|M\d+[xX]\d+(?:\.\d+)?|HSS\d+(?:\.\d+)?[xX]\d+(?:\.\d+)?[xX][\d/\.]+|PIPE[\s_-]*\d+[\w\.]*|2?L\d+(?:\.\d+)?[xX]\d+(?:\.\d+)?[xX][\d/\.]+|MC\d+[xX]\d+(?:\.\d+)?|C\d+[xX]\d+(?:\.\d+)?|UB\d+[xX]\d+[xX]\d+|UC\d+[xX]\d+[xX]\d+|HE[ABM]\d+|IPE\d+|RHS\d+[xX]\d+|SHS\d+[xX]\d+|CHS\d+)\b/i;
  const PRIMARY_STEEL_SECTION_RE = /\b(W\d+[xX]\d+|WT\d+[xX]\d+|HP\d+[xX]\d+|S\d+[xX]\d+|HSS\d+[xX]\d+|PIPE\s*\d+|UB\d+[xX]\d+|UC\d+[xX]\d+|HE[ABM]\d+|IPE\d+|RHS\d+|SHS\d+|CHS\d+)\b/i;
  const CFS_STUD_RE = /\b(\d{3}[STF]\d{3}(?:-\d+)?|C-?STUD|CFS|METAL\s*STUD)\b/i;
  const HARDWARE_KW_RE = /\b(STUD|SHEAR\s*CONNECTOR|NELSON|ANCHOR|BOLT|NUT|WASHER|THREADED\s*ROD|ALLTHREAD|ROD|DOWEL|PIN|SHIM|LEVELING|LEVELER|COUPLER|INSERT|REBAR|REINFORC|SLEEVE|GROUT\s*PAD|SPACER)\b/i;
  const COL_POST_SECONDARY_KW_RE = /\b(BOLLARD|MULLION|CURTAIN\s*WALL|CURTAINWALL|COLD\s*FORMED|METAL\s*STUD|LIGHT\s*GAUGE|BALUSTER|PICKET|NEWEL|HANDRAIL|GUARDRAIL|STAIR|LADDER|POST|STANCHION|HANGER|WRAP|CLADDING|ENCASEMENT|FIREPROOF|DUMMY|SHORING|SCAFFOLD|TEMP|SIGN\s*POST|FENCE|DAVIT)\b/i;
  const PLATE_KW_RE = /\b(PLATE|STIFFENER|CLIP|SHEAR\s*TAB|GUSSET|KNIFE\s*PLATE|END\s*PLATE|BASE\s*PLATE|BASEPLATE|SPLICE\s*PLATE|CAP\s*PLATE|DOUBLER|SHIM|WASHER|HAUNCH|SEAT|CORBEL|EMBED)\b/i;
  const POUR_STOP_KW_RE = /\b(POUR\s*STOP|POURSTOP|SLAB\s*EDGE|EDGE\s*ANGLE|DECK\s*CLOSURE|CLOSURE\s*ANGLE|\bEOS\b)\b/i;
  const BEAM_SECONDARY_KW_RE = /\b(KICKER|BRIDGING|STAIR|RAILING|TREAD|STRINGER|GIRT|PURLIN|LINTEL|POUR\s*STOP|POURSTOP|MULLION|HANGER|CURTAIN\s*WALL|HANDRAIL|GUARDRAIL|GRATING|CATWALK|COLD\s*FORMED|METAL\s*STUD|CFS)\b/i;

  let zeroGeomCount = 0;
  for (let pi = 0; pi < pTotal; pi++) {
    if (onProgress && pi > 0 && pi % stepReport === 0) {
      const pct = 65 + Math.round((pi / pTotal) * 30);
      onProgress(pct, `Resolving metadata & placements (${pi.toLocaleString()}/${pTotal.toLocaleString()})...`);
    }

    const eIdx = productIdxs[pi];
    const entId = entIds[eIdx];
    const entType = getTypeByIdx(eIdx);
    rawClassCounts[entType] = (rawClassCounts[entType] || 0) + 1;
    const args = getArgsByIdx(eIdx);
    const globalId = asStr(args[0]);
    const name = asStr(args[2]);
    const description = asStr(args[3]);
    const objType = asStr(args[4]);
    const tag = asStr(args[7]);
    const rawPredefined = asStr(args[8]);
    const predefinedType = (rawPredefined.startsWith('.') ? rawPredefined : typePredefinedByProduct.get(entId) || '')
      .replace(/\./g, '')
      .toUpperCase();

    const matDirect = materialByProduct.get(entId) || '';
    const typeName = typeNameByProduct.get(entId) || '';
    const typeDesc = typeDescByProduct.get(entId) || '';
    let levelName = levelByProduct.get(entId) || '';
    const groupName = groupByProduct.get(entId) || '';
    const aggParentType = aggParentTypeByChild.get(entId) || '';
    const aggParentName = aggParentNameByChild.get(entId) || '';
    const aggParentHasGeom = aggParentHasGeomByChild.get(entId) || false;
    const qty = quantitiesByProduct.get(entId);
    const rawProps = propsByProduct.get(entId) || {};

    // Collect key engineering metadata strings, marks, IDs & flags from PropertySets
    let propMat = '';
    let propProfile = '';
    let propMetaText = '';
    let propMark = '';
    let propExternalId = '';
    let loadBearing: ParsedIfcElement['loadBearing'] = 'UNSPECIFIED';
    const compactProps: Record<string, string | number | boolean> = {};
    let keptPropCount = 0;

    for (const k in rawProps) {
      if (k === '_pset') continue;
      const val = rawProps[k];
      const ku = k.toUpperCase();
      const vs = typeof val === 'boolean' ? (val ? 'TRUE' : 'FALSE') : asStr(val);
      const vu = vs.toUpperCase();

      if (!levelName && (ku === 'LEVEL' || ku === 'REFERENCE LEVEL' || ku === 'SCHEDULE LEVEL' || ku === 'STOREY' || ku === 'BUILDING STOREY' || ku === 'FLOOR')) {
        levelName = cleanStoreyName(vs);
      }

      if (ku === 'LOADBEARING' || ku.includes('LOAD BEARING') || ku.includes('LOAD-BEARING')) {
        if (vu === 'TRUE' || vu === '.T.' || vu === 'YES' || vu === '1') loadBearing = 'TRUE';
        else if (vu === 'FALSE' || vu === '.F.' || vu === 'NO' || vu === '0') loadBearing = 'FALSE';
      }
      if (!propMat && (ku === 'MATERIAL' || ku === 'STRUCTURAL MATERIAL' || ku.includes('MAT_'))) {
        propMat = vs;
      }
      if (!propProfile && (ku === 'PROFILE' || ku === 'SECTION' || ku === 'SIZE' || ku === 'PART_PROFILE')) {
        propProfile = vs;
      }
      if (
        !propMark &&
        vs &&
        (ku === 'MARK' ||
          ku === 'PIECE MARK' ||
          ku === 'PIECEMARK' ||
          ku === 'ASSEMBLY_POS' ||
          ku === 'PART_POS' ||
          ku === 'MEMBER MARK' ||
          ku === 'GRID' ||
          ku === 'GRID LINE' ||
          ku === 'REFERENCE')
      ) {
        propMark = vs;
      }
      if (
        !propExternalId &&
        vs &&
        (ku === 'ELEMENT ID' ||
          ku === 'ELEMENTID' ||
          ku === 'REVIT ID' ||
          ku === 'BATID' ||
          ku === 'TEKLA_GUID' ||
          ku === 'IFCGUID' ||
          ku === 'GUID' ||
          ku === 'SYNC_ID' ||
          ku === 'STICK_ID' ||
          ku === 'EXTERNAL ID')
      ) {
        propExternalId = vs;
      }
      if (
        ku.includes('CATEGORY') ||
        ku.includes('FAMILY') ||
        ku.includes('TYPE') ||
        ku.includes('USAGE') ||
        ku.includes('CLASS') ||
        ku.includes('PHASE') ||
        ku.includes('PART') ||
        ku.includes('ASSEMBLY') ||
        ku.includes('REFERENCE') ||
        ku.includes('COMMENT') ||
        ku.includes('MARK') ||
        ku.includes('PREFIX') ||
        ku.includes('DESCRIPTION') ||
        ku.includes('SYSTEM') ||
        ku.includes('WORKSET')
      ) {
        propMetaText += ` ${vs}`;
      }
      if (keptPropCount < 24) {
        compactProps[k] = val;
        keptPropCount++;
      }
    }

    if (!propExternalId && name) {
      const revitIdMatch = name.match(/:(\d{4,10})\s*$/);
      if (revitIdMatch) propExternalId = revitIdMatch[1];
    }
    const resolvedMark = propMark || (tag && tag.length <= 24 ? tag : '');

    const matLabel = matDirect || propMat;
    const combinedText = `${name} ${description} ${objType} ${typeName} ${typeDesc} ${tag} ${matLabel} ${groupName} ${aggParentName} ${propProfile} ${propMetaText}`.toUpperCase();
    const matUpper = matLabel.toUpperCase();
    const hasSteelSection = SECTION_RE.test(combinedText);
    const hasPrimaryColSection = PRIMARY_STEEL_SECTION_RE.test(combinedText);
    const isCfsStudSection = CFS_STUD_RE.test(combinedText);
    const explicitSteelMat = /\b(STEEL|A992|A500|A36|A572|A53|ASTM A|S275|S355|SS400)\b/.test(matUpper);
    const explicitConcMat = /\b(CONCRETE|PRECAST|CAST-IN-PLACE|CIP|GROUT|MASONRY|CMU)\b/.test(matUpper);

    const canonicalType = entType.endsWith('STANDARDCASE')
      ? entType.slice(0, -'STANDARDCASE'.length)
      : entType;

    let material: ParsedIfcElement['material'] = 'steel';
    if (canonicalType === 'IFCFOOTING' || canonicalType === 'IFCPILE' || canonicalType === 'IFCSLAB') {
      material = combinedText.includes('DECK') || combinedText.includes('COMPOSITE') ? 'composite' : 'concrete';
    } else if (explicitConcMat && !explicitSteelMat && !hasSteelSection) {
      material = 'concrete';
    } else if (
      !hasSteelSection &&
      !explicitSteelMat &&
      (combinedText.includes('CONCRETE') ||
        combinedText.includes('GRADE BEAM') ||
        combinedText.includes('PIER CAP') ||
        combinedText.includes('DRILLED PIER') ||
        combinedText.includes('PEDESTAL') ||
        combinedText.includes('FOOTING') ||
        /\b(DP\d+|PC\d+|GB\d+)\b/.test(combinedText))
    ) {
      material = 'concrete';
    } else if (combinedText.includes('CMU') || combinedText.includes('MASONRY') || combinedText.includes('ICF')) {
      material = 'masonry';
    } else if (!hasSteelSection && (combinedText.includes('DECK') || combinedText.includes('COMPOSITE'))) {
      material = 'composite';
    }

    const isColHardwareKeyword = HARDWARE_KW_RE.test(combinedText) || predefinedType === 'STUD' || predefinedType === 'ANCHOR';
    const isColPostKeyword =
      COL_POST_SECONDARY_KW_RE.test(combinedText) ||
      isCfsStudSection ||
      predefinedType === 'MULLION' ||
      predefinedType === 'RAILING' ||
      predefinedType === 'PILASTER' ||
      predefinedType === 'POST';
    const isBeamPlateKeyword = PLATE_KW_RE.test(combinedText);
    const isBeamSecondaryKeyword =
      BEAM_SECONDARY_KW_RE.test(combinedText) ||
      predefinedType === 'PURLIN' ||
      predefinedType === 'GIRT' ||
      predefinedType === 'LINTEL' ||
      predefinedType === 'STRINGER' ||
      predefinedType === 'MULLION';

    const isTinyConnector =
      canonicalType === 'IFCFASTENER' ||
      canonicalType === 'IFCMECHANICALFASTENER' ||
      canonicalType === 'IFCWELD' ||
      (canonicalType === 'IFCCOLUMN' && material !== 'concrete' && isColHardwareKeyword && !hasPrimaryColSection);

    const isLightweightComplex =
      isTinyConnector ||
      canonicalType === 'IFCDISCRETEACCESSORY' ||
      canonicalType === 'IFCBUILDINGELEMENTPROXY' ||
      canonicalType === 'IFCBUILDINGELEMENTPART' ||
      canonicalType === 'IFCPROXY' ||
      canonicalType === 'IFCELEMENTASSEMBLY' ||
      canonicalType === 'IFCELEMENTCOMPONENT' ||
      canonicalType === 'IFCCOVERING' ||
      canonicalType === 'IFCSURFACEFEATURE';

    // Skip architectural non-steel coverings (drywall/carpet/finish/fireproofing) so only steel pour-stops/closures/flashing enter
    if (canonicalType === 'IFCCOVERING') {
      const isSteelCovering =
        POUR_STOP_KW_RE.test(combinedText) ||
        /\b(STEEL|METAL|DECK|PLATE|ANGLE|FLASH|COPING|TRIM|GALV)\b/.test(combinedText) ||
        explicitSteelMat ||
        hasSteelSection;
      if (!isSteelCovering) {
        skippedClassCounts[entType] = (skippedClassCounts[entType] || 0) + 1;
        continue;
      }
    }

    // Always resolve real world placement and lightweight geometry bounds so bolts/welds/complex parts map to true 3D coordinates
    const worldMat = resolveLocalPlacement(args[5]);
    const origin = transformPoint(worldMat, { x: 0, y: 0, z: 0 });
    let ext = extractExtrusion(args[6], worldMat, isLightweightComplex);
    if (!ext && typeIdByProduct.has(entId)) {
      const tIdx = lookupIdx(typeIdByProduct.get(entId)!);
      const tMaps = tIdx !== -1 ? getArgsByIdx(tIdx)[6] : null;
      if (Array.isArray(tMaps) && tMaps.length > 0) {
        for (const rmRef of tMaps) {
          const rmId = getRef(rmRef);
          const rmIdx = rmId ? lookupIdx(rmId) : -1;
          const repId = rmIdx !== -1 ? getRef(getArgsByIdx(rmIdx)[1]) : null;
          const repIdx = repId ? lookupIdx(repId) : -1;
          const items = repIdx !== -1 ? getArgsByIdx(repIdx)[3] : null;
          if (Array.isArray(items)) {
            ext = extractFromRepItems(items, worldMat, 0, isLightweightComplex);
            if (ext) break;
          }
        }
      }
    }
    if (!ext && !isTinyConnector && canonicalType !== 'IFCELEMENTASSEMBLY') {
      zeroGeomCount++;
    }

    let start = ext ? ext.start : origin;
    let end = ext ? ext.end : origin;
    let lengthFt = (ext && ext.lengthFt > 0 ? ext.lengthFt : qty?.lengthFt) || 0;

    if (isTinyConnector && Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z) < 0.01) {
      const boltAxis = transformDir(worldMat, { x: 0, y: 0, z: 1 });
      const stubHalf = 0.12;
      start = {
        x: origin.x - boltAxis.x * stubHalf,
        y: origin.y - boltAxis.y * stubHalf,
        z: origin.z - boltAxis.z * stubHalf,
      };
      end = {
        x: origin.x + boltAxis.x * stubHalf,
        y: origin.y + boltAxis.y * stubHalf,
        z: origin.z + boltAxis.z * stubHalf,
      };
      if (lengthFt <= 0) lengthFt = 0.24;
    }

    const midpoint: Vec3 = {
      x: (start.x + end.x) / 2,
      y: (start.y + end.y) / 2,
      z: (start.z + end.z) / 2,
    };
    const weightLb = qty?.weightLb;

    let profileName = ext?.profile.profileName && ext.profile.profileName !== 'UNSPECIFIED'
      ? ext.profile.profileName
      : propProfile;
    if (!profileName) {
      const profMatch = `${name} ${description} ${objType} ${typeName}`.match(SECTION_RE)
        || `${name} ${objType} ${typeName}`.match(/\b(PL[\d/\.xX]+|DP\d+|PC\d+|GB\d+)\b/i);
      profileName = profMatch ? profMatch[1].toUpperCase() : (typeName || objType || name || entType);
    }

    const profDepthIn = ext?.profile.depthIn || 0;
    const profWidthIn = ext?.profile.widthIn || 0;
    const profType = ext?.profile.profileType || 'Other';
    const localMinDimIn = ext?.localMinDimIn ?? (profWidthIn > 0 && profDepthIn > 0 ? Math.min(profWidthIn, profDepthIn) : 0);
    const localMidDimIn = ext?.localMidDimIn ?? (profWidthIn > 0 && profDepthIn > 0 ? Math.max(profWidthIn, profDepthIn) : 0);

    let role: ElementRole = 'steel_beam';
    let classificationReason = 'Default structural assignment';

    if (canonicalType === 'IFCFASTENER' || canonicalType === 'IFCMECHANICALFASTENER') {
      role = 'connection_fastener';
      material = 'steel';
      classificationReason = `IFC fastener/bolt (${entType})`;
    } else if (canonicalType === 'IFCWELD') {
      role = 'connection_weld';
      material = 'steel';
      classificationReason = `IFC weld (${entType})`;
    } else if (canonicalType === 'IFCELEMENTASSEMBLY') {
      role = 'connection_assembly';
      material = 'steel';
      classificationReason = `IFC assembly / complex group (${entType})`;
    } else if (
      canonicalType === 'IFCDISCRETEACCESSORY' ||
      canonicalType === 'IFCBUILDINGELEMENTPROXY' ||
      canonicalType === 'IFCBUILDINGELEMENTPART' ||
      canonicalType === 'IFCELEMENTCOMPONENT' ||
      canonicalType === 'IFCCOVERING' ||
      canonicalType === 'IFCSURFACEFEATURE' ||
      canonicalType === 'IFCPROXY'
    ) {
      if (material === 'concrete' || material === 'masonry') {
        role = combinedText.includes('PIER') ? 'concrete_pier' : 'concrete_pedestal';
        classificationReason = `Concrete proxy/accessory (${matLabel || material})`;
      } else if (HARDWARE_KW_RE.test(combinedText)) {
        role = 'connection_fastener';
        material = 'steel';
        classificationReason = `Connection hardware accessory/proxy (${entType})`;
      } else if (POUR_STOP_KW_RE.test(combinedText) || BEAM_SECONDARY_KW_RE.test(combinedText)) {
        role = 'secondary_steel';
        material = 'steel';
        classificationReason = `Secondary steel / pour-stop accessory/proxy (${entType})`;
      } else if (PLATE_KW_RE.test(combinedText)) {
        role = 'steel_plate';
        material = 'steel';
        classificationReason = `Plate/baseplate/bracket accessory (${entType})`;
      } else if (/\bWELD\b/.test(combinedText)) {
        role = 'connection_weld';
        material = 'steel';
        classificationReason = `Weld accessory/proxy (${entType})`;
      } else {
        role = 'connection_assembly';
        material = 'steel';
        classificationReason = `Complex connection / accessory part (${entType})`;
      }
    } else if (canonicalType === 'IFCPLATE') {
      if (POUR_STOP_KW_RE.test(combinedText)) {
        role = 'secondary_steel';
        material = 'steel';
        classificationReason = `Pour stop / bent slab-edge closure (${entType})`;
      } else {
        role = 'steel_plate';
        material = 'steel';
        classificationReason = `IFC plate class (${entType})`;
      }
    } else if (canonicalType === 'IFCSTAIR' || canonicalType === 'IFCSTAIRFLIGHT' || canonicalType === 'IFCRAMP' || canonicalType === 'IFCRAMPFLIGHT' || canonicalType === 'IFCRAILING') {
      role = 'secondary_steel';
      material = 'steel';
      classificationReason = `Delegated stair/ramp/railing (${entType})`;
    } else if (canonicalType === 'IFCPILE') {
      role = 'concrete_pier';
      material = 'concrete';
      classificationReason = `Foundation pile (${entType})`;
    } else if (canonicalType === 'IFCFOOTING') {
      role = combinedText.includes('PIER') ? 'concrete_pier' : 'concrete_footing';
      material = 'concrete';
      classificationReason = `Foundation footing/pier (${entType})`;
    } else if (canonicalType === 'IFCSLAB') {
      role = 'concrete_slab';
      material = combinedText.includes('DECK') ? 'composite' : 'concrete';
      classificationReason = `Slab / composite deck (${entType})`;
    } else if (canonicalType === 'IFCWALL') {
      role = 'concrete_wall';
      if (material === 'steel') material = 'concrete';
      classificationReason = `Wall (${entType})`;
    } else if (canonicalType === 'IFCCOLUMN') {
      const isFlatPlateSection =
        (profType === 'Plate' && !hasPrimaryColSection) ||
        (localMinDimIn > 0 && localMinDimIn <= 1.75 && localMidDimIn > 0 && localMidDimIn / localMinDimIn >= 3.0 && !hasPrimaryColSection);

      if (material === 'concrete' || material === 'masonry') {
        role = combinedText.includes('PIER') ? 'concrete_pier' : 'concrete_pedestal';
        classificationReason = `Material/metadata indicates ${matLabel || material}`;
      } else if (aggParentType === 'IFCCOLUMN' && aggParentHasGeom && !hasPrimaryColSection) {
        role = isFlatPlateSection ? 'steel_plate' : 'secondary_steel';
        classificationReason = `Sub-part aggregated inside parent IFCCOLUMN (${aggParentName || 'column'})`;
      } else if (isColHardwareKeyword && !hasPrimaryColSection) {
        role = 'connection_fastener';
        classificationReason = 'Metadata matches stud/anchor/bolt/shim hardware';
      } else if (
        (profType === 'Round-Bar' || profType === 'HSS-Round') &&
        profDepthIn > 0 &&
        profDepthIn <= 2.5 &&
        !hasPrimaryColSection
      ) {
        role = 'connection_fastener';
        classificationReason = `Small round rod/stud cross-section (${profDepthIn.toFixed(2)}" dia <= 2.5")`;
      } else if (PLATE_KW_RE.test(combinedText) && !hasPrimaryColSection) {
        role = 'steel_plate';
        classificationReason = 'Metadata matches baseplate/stiffener/splice/clip plate';
      } else if (isFlatPlateSection) {
        role = 'steel_plate';
        classificationReason = `Flat plate cross-section (${localMinDimIn.toFixed(2)}" × ${localMidDimIn.toFixed(1)}")`;
      } else if (isColPostKeyword && !hasPrimaryColSection) {
        role = 'secondary_steel';
        classificationReason = 'Metadata matches secondary post/mullion/bollard/CFS stud';
      } else if (loadBearing === 'FALSE') {
        role = 'secondary_steel';
        classificationReason = 'IFC LoadBearing=FALSE (non-structural wrap/post)';
      } else if (localMidDimIn > 0 && localMidDimIn < 2.25 && !hasPrimaryColSection) {
        role = lengthFt > 0 && lengthFt < 2.0 ? 'connection_fastener' : 'secondary_steel';
        classificationReason = `Small non-column cross-section (${localMinDimIn.toFixed(2)}" × ${localMidDimIn.toFixed(2)}")`;
      } else if (weightLb !== undefined && weightLb > 0 && weightLb < 25 && !hasPrimaryColSection) {
        role = lengthFt > 0 && lengthFt < 1.5 ? 'connection_fastener' : 'secondary_steel';
        classificationReason = `Lightweight sub-part (${weightLb.toFixed(1)} lb < 25 lb)`;
      } else if (lengthFt > 0 && lengthFt < 2.0 && !hasPrimaryColSection) {
        role = lengthFt < 1.0 ? 'connection_fastener' : 'secondary_steel';
        classificationReason = `Short vertical stub (${lengthFt.toFixed(2)} ft < 2.0 ft, non-W/HSS)`;
      } else {
        role = 'steel_column';
        classificationReason = hasPrimaryColSection
          ? `Primary structural column (${profileName})`
          : `Structural IFCCOLUMN (${profileName}${lengthFt > 0 ? `, ${lengthFt.toFixed(1)} ft` : ''})`;
      }
    } else if (canonicalType === 'IFCBEAM') {
      const isFlatPlateProfile =
        !hasSteelSection &&
        (profType === 'Plate' ||
          /\b(?:PL|PLT|FB|FLAT\s*BAR)\s*[\d/\.]+[xX×][\d/\.]+/i.test(combinedText) ||
          (localMinDimIn > 0 && localMinDimIn <= 1.75 && localMidDimIn > 0 && localMidDimIn / localMinDimIn >= 3.2));
      const isFlatPlateSection =
        (isFlatPlateProfile && (lengthFt < 4.5 || profType === 'Plate' || (localMinDimIn > 0 && localMinDimIn <= 1.5 && localMidDimIn / localMinDimIn >= 3.5)));

      if (material === 'concrete') {
        role = 'concrete_grade_beam';
        classificationReason = `Concrete beam/grade beam (${matLabel || material})`;
      } else if (aggParentType === 'IFCBEAM' && aggParentHasGeom && !hasPrimaryColSection) {
        role = isFlatPlateProfile ? 'steel_plate' : 'secondary_steel';
        classificationReason = `Sub-part aggregated inside parent IFCBEAM (${aggParentName || 'beam'})`;
      } else if (HARDWARE_KW_RE.test(combinedText) && !hasPrimaryColSection) {
        role = 'connection_fastener';
        classificationReason = 'Metadata matches stud/bolt/rod/shim hardware';
      } else if (POUR_STOP_KW_RE.test(combinedText)) {
        role = 'secondary_steel';
        classificationReason = 'Pour stop / slab-edge bent closure (IFCBEAM)';
      } else if (isBeamPlateKeyword || isFlatPlateSection) {
        role = 'steel_plate';
        classificationReason = isBeamPlateKeyword
          ? 'Metadata matches stiffener/clip/shear tab/gusset/plate'
          : `Flat plate cross-section exported as IFCBEAM (${localMinDimIn.toFixed(2)}" × ${localMidDimIn.toFixed(1)}")`;
      } else if (isBeamSecondaryKeyword || (loadBearing === 'FALSE' && !hasPrimaryColSection) || (lengthFt > 0 && lengthFt < 1.5 && !hasPrimaryColSection)) {
        role = 'secondary_steel';
        classificationReason = isBeamSecondaryKeyword
          ? 'Metadata matches purlin/girt/bridging/kicker/stair/pour-stop'
          : `Short/non-bearing beam stub (${lengthFt.toFixed(2)} ft)`;
      } else {
        role = 'steel_beam';
        classificationReason = `Primary framing beam (${profileName})`;
      }
    } else if (canonicalType === 'IFCMEMBER' || canonicalType === 'IFCSTRUCTURALCURVEMEMBER') {
      if (
        isBeamSecondaryKeyword ||
        POUR_STOP_KW_RE.test(combinedText) ||
        combinedText.includes('X-BRIDGING') ||
        combinedText.includes('GUIDE') ||
        predefinedType === 'PURLIN' ||
        predefinedType === 'GIRT' ||
        predefinedType === 'MULLION' ||
        predefinedType === 'STUD' ||
        predefinedType === 'STRINGER' ||
        loadBearing === 'FALSE'
      ) {
        role = 'secondary_steel';
        classificationReason = `Secondary ${canonicalType} (${predefinedType || 'bridging/purlin/kicker/pour-stop'})`;
      } else {
        role = 'steel_brace';
        classificationReason = `Primary brace/member (${profileName})`;
      }
    }

    const familyLabel = (typeName || objType || profileName || name || entType).slice(0, 48);
    const metadataGroupKey = `${entType}||${familyLabel}||${profileName}||${role}`;
    const isAggChild = aggParentTypeByChild.has(entId);
    if (canonicalType === 'IFCBEAM') {
      rawBeamStats.rawCount++;
      if (lengthFt > 0 && lengthFt < 4.0) rawBeamStats.shortUnder4Ft++;
      if (isAggChild) rawBeamStats.aggregateSubParts++;
      if (role === 'steel_beam') rawBeamStats.keptPrimaryCount++;
      else if (role === 'steel_plate' || role === 'connection_fastener') rawBeamStats.reclassifiedConnectionOrPlate++;
      else if (role === 'secondary_steel') rawBeamStats.reclassifiedSecondary++;
      else if (role === 'concrete_grade_beam') rawBeamStats.reclassifiedConcrete++;
      beamFamilyCounts.set(familyLabel, (beamFamilyCounts.get(familyLabel) || 0) + 1);
    } else if (canonicalType === 'IFCCOLUMN') {
      rawColStats.rawCount++;
      if (lengthFt > 0 && lengthFt < 4.0) rawColStats.shortUnder4Ft++;
      if (isAggChild) rawColStats.aggregateSubParts++;
      if (role === 'steel_column') rawColStats.keptPrimaryCount++;
      else if (role === 'connection_fastener' || role === 'steel_plate') rawColStats.reclassifiedConnectionOrPlate++;
      else if (role === 'secondary_steel') rawColStats.reclassifiedSecondary++;
      else if (role === 'concrete_pier' || role === 'concrete_pedestal') rawColStats.reclassifiedConcrete++;
      colFamilyCounts.set(familyLabel, (colFamilyCounts.get(familyLabel) || 0) + 1);
    }

    countsByRole[role] += 1;

    const webVec = ext ? ext.webVector : transformDir(worldMat, { x: 0, y: 1, z: 0 });
    const hasSolidOrientation = ext ? ext.hasSolidOrientation : (role === 'steel_column');
    let betaAngleDeg = 0;
    if (role !== 'steel_column' && Math.abs(webVec.z) > 0.985) {
      betaAngleDeg = 0;
    } else {
      betaAngleDeg = (Math.atan2(webVec.y, webVec.x) * 180) / Math.PI;
      if (betaAngleDeg < 0) betaAngleDeg += 360;
      betaAngleDeg = Math.round(betaAngleDeg * 10) / 10;
    }

    let llvOrLlh: ParsedIfcElement['llvOrLlh'] = 'N/A';
    if (profileName.startsWith('L') || profType === 'L-Angle') {
      if (combinedText.includes('LLV')) llvOrLlh = 'LLV';
      else if (combinedText.includes('LLH')) llvOrLlh = 'LLH';
      else llvOrLlh = Math.abs(webVec.z) > 0.7 ? 'LLV' : 'LLH';
    }

    let datumType: ParsedIfcElement['datumType'] = 'UNKNOWN';
    if (combinedText.includes('T/PIER')) datumType = 'T/PIER';
    else if (combinedText.includes('BOD')) datumType = 'BOD';
    else if (combinedText.includes('TOS')) datumType = 'TOS';
    else if (combinedText.includes('TOC')) datumType = 'TOC';

    elements.push({
      id: entId,
      globalId,
      ifcClass: entType,
      role,
      name: name || tag || `${entType}#${entId}`,
      tag: tag || globalId.slice(0, 8),
      material,
      materialLabel: matLabel || material,
      profileName,
      profileType: profType,
      profileDepthIn: profDepthIn,
      profileWidthIn: profWidthIn,
      start,
      end,
      midpoint,
      lengthFt,
      betaAngleDeg,
      webVector: webVec,
      hasSolidOrientation,
      llvOrLlh,
      levelName: levelName || undefined,
      datumType,
      predefinedType: predefinedType || undefined,
      description: description || undefined,
      objectType: objType || undefined,
      typeName: typeName || undefined,
      groupName: groupName || undefined,
      aggregateParentType: aggParentType || undefined,
      aggregateParentName: aggParentName || undefined,
      localMinDimIn: localMinDimIn || undefined,
      localMidDimIn: localMidDimIn || undefined,
      weightLb,
      classificationReason,
      metadataGroupKey,
      loadBearing,
      mark: resolvedMark || undefined,
      externalId: propExternalId || undefined,
      preciseParts: ext?.preciseParts,
      properties: compactProps,
    });
  }

  if (elements.length === 0) {
    warnings.push('No IFC structural entities (IFCBEAM, IFCCOLUMN, IFCMEMBER, IFCFOOTING, IFCFASTENER) were detected in this STEP file.');
  }

  const topFamilies = (map: Map<string, number>) =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([label, c]) => ({ label, count: c }));

  onProgress?.(98, `Finished parsing ${elements.length.toLocaleString()} structural entities.`);

  return {
    fileName,
    schema,
    lengthUnit,
    unitScaleToFeet,
    entityCount: count,
    gridAxes,
    elements,
    countsByRole,
    rawClassCounts,
    skippedClassCounts,
    zeroGeomCount,
    rawBeamAudit: { ...rawBeamStats, topFamilies: topFamilies(beamFamilyCounts) },
    rawColumnAudit: { ...rawColStats, topFamilies: topFamilies(colFamilyCounts) },
    parseWarnings: warnings,
  };
}
