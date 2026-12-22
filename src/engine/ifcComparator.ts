import type {
  CompletionBreakdown,
  ConcreteInterfaceMetrics,
  ConnectionMetrics,
  ElementDiffRecord,
  ElementRole,
  ExtractionReconciliation,
  GeometryPlacementMetrics,
  MatchMethod,
  MetadataGroupSummary,
  MissingElementsSummary,
  OrientationMetrics,
  ParsedIfcElement,
  ParsedIfcModel,
  ProjectComparisonReport,
  RfiDoubtItem,
  SteelCountMetrics,
  Vec3,
  ViewerMatchStatus,
  ViewerMember,
} from '../types/ifcReview';
import { classifySteelSubCategory } from './steelTaxonomy';

function dist3(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function dist2XY(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function angleDiffDeg(a: number, b: number): number {
  let d = Math.abs(a - b) % 180;
  if (d > 90) d = 180 - d;
  return Math.round(d * 10) / 10;
}

function computeElementBetaDiff(
  stickEl: ParsedIfcElement,
  finalEl: ParsedIfcElement,
  rotDeg = 0
): { betaDeltaDeg: number; comparable: boolean } {
  if (stickEl.hasSolidOrientation === false || finalEl.hasSolidOrientation === false) {
    // Axis-only polyline or BRep fallback cannot reliably confirm web roll unless both have solid/column orientation
    if (stickEl.role !== 'steel_column' && finalEl.role !== 'steel_column') {
      return { betaDeltaDeg: 0, comparable: false };
    }
  }
  const sa = stickEl.webVector;
  const fa = finalEl.webVector;
  let sx = sa.x;
  let sy = sa.y;
  const sz = sa.z;
  if (Math.abs(rotDeg) > 1e-4) {
    const rad = (rotDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    sx = sa.x * c - sa.y * s;
    sy = sa.x * s + sa.y * c;
  }
  const sLen = Math.hypot(sx, sy, sz);
  const fLen = Math.hypot(fa.x, fa.y, fa.z);
  if (sLen > 1e-5 && fLen > 1e-5) {
    const dotVal = Math.abs((sx * fa.x + sy * fa.y + sz * fa.z) / (sLen * fLen));
    const clamped = Math.min(1, Math.max(0, dotVal));
    const deg = (Math.acos(clamped) * 180) / Math.PI;
    return { betaDeltaDeg: Math.round(deg * 10) / 10, comparable: true };
  }
  return { betaDeltaDeg: angleDiffDeg(stickEl.betaAngleDeg + rotDeg, finalEl.betaAngleDeg), comparable: true };
}

function normalizeProfile(p: string): string {
  return p.toUpperCase().replace(/\s+/g, '').replace(/[×*]/g, 'X');
}

function isPrimarySteelRole(role: ParsedIfcElement['role']): boolean {
  return role === 'steel_beam' || role === 'steel_column' || role === 'steel_brace';
}

function isConnectionRole(role: ParsedIfcElement['role']): boolean {
  return (
    role === 'connection_fastener' ||
    role === 'connection_weld' ||
    role === 'connection_assembly' ||
    role === 'steel_plate'
  );
}

function isConcreteRole(role: ParsedIfcElement['role']): boolean {
  return (
    role === 'concrete_pier' ||
    role === 'concrete_footing' ||
    role === 'concrete_pedestal' ||
    role === 'concrete_grade_beam' ||
    role === 'concrete_slab' ||
    role === 'concrete_wall'
  );
}

export interface CompareOptions {
  projectName: string;
  projectCode: string;
  notes?: string;
  pdfSheetNames?: string[];
  extraRfis?: RfiDoubtItem[];
  sourceType?: 'uploaded_ifc' | 'benchmark_baseline';
  comparisonMode?: 'auto' | 'stick_vs_3d' | 'model_vs_model';
  onProgress?: (pct: number, detail: string) => void;
}

export function compareIfcModels(
  stick: ParsedIfcModel,
  finalModel: ParsedIfcModel,
  options: CompareOptions
): ProjectComparisonReport {
  const reportProgress = (pct: number, detail: string) => {
    options.onProgress?.(pct, detail);
  };
  reportProgress(91, 'Indexing framing entities & metadata keys...');
  // 1. Metric 1: Steel Element Counts
  const beams = { stick: stick.countsByRole.steel_beam, final: finalModel.countsByRole.steel_beam };
  const columns = { stick: stick.countsByRole.steel_column, final: finalModel.countsByRole.steel_column };
  const bracesAndMembers = { stick: stick.countsByRole.steel_brace, final: finalModel.countsByRole.steel_brace };
  const plates = { stick: stick.countsByRole.steel_plate, final: finalModel.countsByRole.steel_plate };
  const secondarySteel = { stick: stick.countsByRole.secondary_steel, final: finalModel.countsByRole.secondary_steel };

  const totalPrimaryStick = beams.stick + columns.stick + bracesAndMembers.stick;
  const totalPrimaryFinal = beams.final + columns.final + bracesAndMembers.final;
  const totalAllStick = totalPrimaryStick + plates.stick + secondarySteel.stick;
  const totalAllFinal = totalPrimaryFinal + plates.final + secondarySteel.final;

  const primaryRecallPct = totalPrimaryFinal > 0
    ? Math.min(100, Math.round((totalPrimaryStick / totalPrimaryFinal) * 1000) / 10)
    : 100;
  const allSteelRecallPct = totalAllFinal > 0
    ? Math.min(100, Math.round((totalAllStick / totalAllFinal) * 1000) / 10)
    : 100;

  const stickBeamsList = stick.elements.filter((e) => e.role === 'steel_beam');
  const finalBeamsList = finalModel.elements.filter((e) => e.role === 'steel_beam');
  const stickShortUnder4Ft = stickBeamsList.filter((e) => e.lengthFt > 0 && e.lengthFt < 4).length;
  const finalShortUnder4Ft = finalBeamsList.filter((e) => e.lengthFt > 0 && e.lengthFt < 4).length;

  // Spatial-hash O(N) duplicate beam detection (2 ft cells)
  let stickDuplicateBeams = 0;
  const dupGrid = new Map<string, ParsedIfcElement[]>();
  for (const sb of stickBeamsList) {
    const cx = Math.floor(sb.midpoint.x / 2);
    const cy = Math.floor(sb.midpoint.y / 2);
    const cz = Math.floor(sb.midpoint.z / 2);
    let isDup = false;
    for (let dx = -1; dx <= 1 && !isDup; dx++) {
      for (let dy = -1; dy <= 1 && !isDup; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const cell = dupGrid.get(`${cx + dx}_${cy + dy}_${cz + dz}`);
          if (!cell) continue;
          for (const other of cell) {
            if (dist3(sb.midpoint, other.midpoint) < 0.75 && Math.abs(sb.lengthFt - other.lengthFt) < 1.0) {
              isDup = true;
              break;
            }
          }
          if (isDup) break;
        }
      }
    }
    if (isDup) {
      stickDuplicateBeams++;
    } else {
      const key = `${cx}_${cy}_${cz}`;
      const bucket = dupGrid.get(key);
      if (bucket) bucket.push(sb);
      else dupGrid.set(key, [sb]);
    }
  }

  // Spatial-hash O(N) continuous multi-span stick beam detection (25 ft XY cells)
  let stickMultiSpanContinuous = 0;
  const multiGrid = new Map<string, ParsedIfcElement[]>();
  for (const fb of finalBeamsList) {
    if (fb.lengthFt <= 0) continue;
    const key = `${Math.floor(fb.midpoint.x / 25)}_${Math.floor(fb.midpoint.y / 25)}`;
    const bucket = multiGrid.get(key);
    if (bucket) bucket.push(fb);
    else multiGrid.set(key, [fb]);
  }
  for (const sb of stickBeamsList) {
    if (sb.lengthFt < 24) continue;
    const rad = sb.lengthFt * 0.55;
    const cellSpan = Math.min(4, Math.ceil(rad / 25));
    const cx = Math.floor(sb.midpoint.x / 25);
    const cy = Math.floor(sb.midpoint.y / 25);
    let coveredFinal = 0;
    for (let dx = -cellSpan; dx <= cellSpan && coveredFinal < 2; dx++) {
      for (let dy = -cellSpan; dy <= cellSpan && coveredFinal < 2; dy++) {
        const cell = multiGrid.get(`${cx + dx}_${cy + dy}`);
        if (!cell) continue;
        for (const fb of cell) {
          if (sb.lengthFt >= fb.lengthFt * 1.6 && dist3(sb.midpoint, fb.midpoint) < rad) {
            coveredFinal++;
            if (coveredFinal >= 2) break;
          }
        }
      }
    }
    if (coveredFinal >= 2) stickMultiSpanContinuous++;
  }

  const stickRawIfcBeam =
    stick.rawBeamAudit?.rawCount ??
    ((stick.rawClassCounts?.IFCBEAM ?? 0) + (stick.rawClassCounts?.IFCBEAMSTANDARDCASE ?? 0) || beams.stick);
  const finalRawIfcBeam =
    finalModel.rawBeamAudit?.rawCount ??
    ((finalModel.rawClassCounts?.IFCBEAM ?? 0) + (finalModel.rawClassCounts?.IFCBEAMSTANDARDCASE ?? 0) || beams.final);
  const stickRawIfcColumn =
    stick.rawColumnAudit?.rawCount ??
    ((stick.rawClassCounts?.IFCCOLUMN ?? 0) + (stick.rawClassCounts?.IFCCOLUMNSTANDARDCASE ?? 0) || columns.stick);
  const finalRawIfcColumn =
    finalModel.rawColumnAudit?.rawCount ??
    ((finalModel.rawClassCounts?.IFCCOLUMN ?? 0) + (finalModel.rawClassCounts?.IFCCOLUMNSTANDARDCASE ?? 0) || columns.final);

  const stickColsList = stick.elements.filter((e) => e.role === 'steel_column');
  const finalColsList = finalModel.elements.filter((e) => e.role === 'steel_column');
  const stickColShortUnder4Ft = stickColsList.filter((e) => e.lengthFt > 0 && e.lengthFt < 4).length;
  const finalColShortUnder4Ft = finalColsList.filter((e) => e.lengthFt > 0 && e.lengthFt < 4).length;

  // O(N) spatial-hash unique (X, Y) column lines (0.6 ft cells) & co-located overlapping duplicate columns
  const analyzeColumnStacks = (cols: ParsedIfcElement[]) => {
    const xyGrid = new Map<string, Array<{ x: number; y: number }>>();
    const dup3dGrid = new Map<string, ParsedIfcElement[]>();
    let uniqueLines = 0;
    let coLocatedDuplicates = 0;

    for (const c of cols) {
      const cx = Math.floor(c.midpoint.x / 0.6);
      const cy = Math.floor(c.midpoint.y / 0.6);
      let foundLine = false;
      for (let dx = -1; dx <= 1 && !foundLine; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const cell = xyGrid.get(`${cx + dx}_${cy + dy}`);
          if (!cell) continue;
          for (const pt of cell) {
            if (Math.hypot(c.midpoint.x - pt.x, c.midpoint.y - pt.y) < 0.55) {
              foundLine = true;
              break;
            }
          }
          if (foundLine) break;
        }
      }
      if (!foundLine) {
        uniqueLines++;
        const k = `${cx}_${cy}`;
        const b = xyGrid.get(k);
        if (b) b.push({ x: c.midpoint.x, y: c.midpoint.y });
        else xyGrid.set(k, [{ x: c.midpoint.x, y: c.midpoint.y }]);
      }

      const cz = Math.floor(c.midpoint.z / 0.6);
      let isDup = false;
      for (let dx = -1; dx <= 1 && !isDup; dx++) {
        for (let dy = -1; dy <= 1 && !isDup; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const cell = dup3dGrid.get(`${cx + dx}_${cy + dy}_${cz + dz}`);
            if (!cell) continue;
            for (const other of cell) {
              if (dist3(c.midpoint, other.midpoint) < 0.35 && Math.abs(c.lengthFt - other.lengthFt) < 0.6) {
                isDup = true;
                break;
              }
            }
            if (isDup) break;
          }
        }
      }
      if (isDup) {
        coLocatedDuplicates++;
      } else {
        const dk = `${cx}_${cy}_${cz}`;
        const db = dup3dGrid.get(dk);
        if (db) db.push(c);
        else dup3dGrid.set(dk, [c]);
      }
    }

    const stackedMultiTierSegments = Math.max(0, cols.length - uniqueLines - coLocatedDuplicates);
    return { uniqueLines, coLocatedDuplicates, stackedMultiTierSegments };
  };

  const stickColStacks = analyzeColumnStacks(stickColsList);
  const finalColStacks = analyzeColumnStacks(finalColsList);

  const steelCounts: SteelCountMetrics = {
    beams,
    columns,
    bracesAndMembers,
    plates,
    secondarySteel,
    totalPrimarySteel: { stick: totalPrimaryStick, final: totalPrimaryFinal },
    totalAllSteel: { stick: totalAllStick, final: totalAllFinal },
    primaryRecallPct,
    allSteelRecallPct,
    beamDiagnostics: {
      stickRawIfcBeam,
      finalRawIfcBeam,
      stickShortUnder4Ft,
      finalShortUnder4Ft,
      stickDuplicateBeams,
      stickMultiSpanContinuous,
      finalReclassifiedToPlateOrSecondary:
        (finalModel.rawBeamAudit?.reclassifiedConnectionOrPlate ?? 0) +
        (finalModel.rawBeamAudit?.reclassifiedSecondary ?? 0),
      finalAggregateSubParts: finalModel.rawBeamAudit?.aggregateSubParts ?? 0,
      finalTopFamilies: finalModel.rawBeamAudit?.topFamilies ?? [],
    },
    columnDiagnostics: {
      stickRawIfcColumn,
      finalRawIfcColumn,
      stickShortUnder4Ft: stickColShortUnder4Ft,
      finalShortUnder4Ft: finalColShortUnder4Ft,
      finalReclassifiedHardwareOrSecondary:
        (finalModel.rawColumnAudit?.reclassifiedConnectionOrPlate ?? 0) +
        (finalModel.rawColumnAudit?.reclassifiedSecondary ?? 0),
      finalAggregateSubParts: finalModel.rawColumnAudit?.aggregateSubParts ?? 0,
      stickUniqueColumnLines: stickColStacks.uniqueLines,
      finalUniqueColumnLines: finalColStacks.uniqueLines,
      finalStackedMultiTierSegments: finalColStacks.stackedMultiTierSegments,
      finalCoLocatedDuplicates: finalColStacks.coLocatedDuplicates,
      finalTopFamilies: finalModel.rawColumnAudit?.topFamilies ?? [],
    },
  };

  // 2. Metric 2: Connections & Comparison Mode Detection
  const stickConnCount =
    stick.countsByRole.connection_fastener +
    stick.countsByRole.connection_weld +
    stick.countsByRole.connection_assembly +
    stick.countsByRole.steel_plate;

  const detectedComparisonMode: 'stick_vs_3d' | 'model_vs_model' =
    options.comparisonMode === 'model_vs_model'
      ? 'model_vs_model'
      : options.comparisonMode === 'stick_vs_3d'
      ? 'stick_vs_3d'
      : stick.countsByRole.connection_fastener > 0 ||
        stick.countsByRole.connection_weld > 0 ||
        stickConnCount >= 8
      ? 'model_vs_model'
      : 'stick_vs_3d';

  const finalFastenersAndBolts = finalModel.countsByRole.connection_fastener;
  const finalWelds = finalModel.countsByRole.connection_weld;
  const finalGussetsAndPlates = finalModel.countsByRole.steel_plate;
  const finalAssemblies = finalModel.countsByRole.connection_assembly;
  const totalFinalConnections =
    finalFastenersAndBolts + finalWelds + finalGussetsAndPlates + finalAssemblies;

  let connectionsMissingCount = Math.max(0, totalFinalConnections - stickConnCount);

  let shearStudsDetected = 0;
  let momentFlagsDetected = 0;
  const checkFlags = (els: ParsedIfcElement[]) => {
    for (const el of els) {
      const upperName = el.name.toUpperCase();
      let hasStud = upperName.includes('STUD');
      let hasMoment = upperName.includes('MF');
      if (!hasStud || !hasMoment) {
        for (const k in el.properties) {
          const kv = `${k} ${el.properties[k]}`.toUpperCase();
          if (!hasStud && kv.includes('STUD')) hasStud = true;
          if (!hasMoment && kv.includes('MOMENT')) hasMoment = true;
          if (hasStud && hasMoment) break;
        }
      }
      if (hasStud) shearStudsDetected++;
      if (hasMoment) momentFlagsDetected++;
    }
  };
  checkFlags(stick.elements);
  checkFlags(finalModel.elements);

  let connectionReadinessPct =
    totalFinalConnections === 0
      ? 100
      : Math.round(
          ((stickConnCount === 0 ? 35 : 20) +
            Math.min(40, primaryRecallPct * 0.4) +
            (momentFlagsDetected > 0 || shearStudsDetected > 0 ? 25 : 5)) *
            10
        ) / 10;

  const connections: ConnectionMetrics = {
    stickConnectionsCount: stickConnCount,
    stickZeroBaselinePass: stickConnCount === 0,
    finalFastenersAndBolts,
    finalWelds,
    finalGussetsAndPlates,
    finalAssemblies,
    totalFinalConnections,
    connectionsMissingCount,
    matchedConnectionsCount: 0,
    extraConnectionsCount: 0,
    shearStudsDetected,
    momentFlagsDetected,
    connectionReadinessPct: Math.min(100, connectionReadinessPct),
  };

  // 3. Match primary & secondary steel elements between Stick and Final 3D
  // Multi-tier matcher:
  //   Tier 1: Exact GlobalId / ExternalId / Tag / Mark / Distinctive Name (role-matched)
  //   Tier 2: Tight Spatial + Profile (<= 12 ft)
  //   Tier 3: Tolerant Geometry (<= 25 ft XY / relaxed Z / column XY overlap)
  //   Tier 4: Continuous Stick Span & Multi-Tier Column Splice Coverage (many Final -> 1 continuous Stick)
  //   Tier 5: Name / Mark fallback across any position
  const stickSteel = stick.elements.filter((e) => isPrimarySteelRole(e.role) || e.role === 'secondary_steel');
  const finalSteel = finalModel.elements.filter((e) => isPrimarySteelRole(e.role) || e.role === 'secondary_steel');

  const computeCentroid = (els: ParsedIfcElement[]) => {
    if (els.length === 0) return { x: 0, y: 0, z: 0 };
    let sx = 0, sy = 0, sz = 0;
    for (const e of els) {
      sx += e.midpoint.x;
      sy += e.midpoint.y;
      sz += e.midpoint.z;
    }
    return { x: sx / els.length, y: sy / els.length, z: sz / els.length };
  };

  const stickNormProf = new Map<number, string>();
  for (const sEl of stickSteel) stickNormProf.set(sEl.id, normalizeProfile(sEl.profileName));
  const finalNormProf = new Map<number, string>();
  for (const fEl of finalSteel) finalNormProf.set(fEl.id, normalizeProfile(fEl.profileName));

  const normIdKey = (s?: string): string => {
    if (!s) return '';
    const cleaned = s.trim().toUpperCase();
    if (!cleaned || cleaned === 'UNSPECIFIED' || cleaned === '0' || /^0+$/.test(cleaned) || cleaned === 'N/A' || cleaned === '$') {
      return '';
    }
    return cleaned;
  };

  const normNameKey = (s?: string): string => {
    if (!s) return '';
    return s.trim().toUpperCase().replace(/\s+/g, ' ');
  };

  const isDistinctiveName = (el: ParsedIfcElement, nName: string): boolean => {
    if (!nName || nName.length < 2) return false;
    if (nName === el.ifcClass.toUpperCase()) return false;
    const pNorm = normalizeProfile(el.profileName);
    const nCompact = normalizeProfile(nName);
    if (pNorm && nCompact === pNorm) return false;
    if (el.typeName && normNameKey(el.typeName) === nName) return false;
    return true;
  };

  const elementDir = (el: ParsedIfcElement): Vec3 => {
    const dx = el.end.x - el.start.x;
    const dy = el.end.y - el.start.y;
    const dz = el.end.z - el.start.z;
    const l = Math.hypot(dx, dy, dz);
    if (l < 1e-4) return el.role === 'steel_column' ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
    return { x: dx / l, y: dy / l, z: dz / l };
  };

  const stickDirs = new Map<number, Vec3>();
  for (const sEl of stickSteel) stickDirs.set(sEl.id, elementDir(sEl));
  const finalDirs = new Map<number, Vec3>();
  for (const fEl of finalSteel) finalDirs.set(fEl.id, elementDir(fEl));

  // Build metadata / ID lookup indexes on Stick elements
  const stickByGlobalId = new Map<string, ParsedIfcElement[]>();
  const stickByExtId = new Map<string, ParsedIfcElement[]>();
  const stickByMarkOrTag = new Map<string, ParsedIfcElement[]>();
  const stickByName = new Map<string, ParsedIfcElement[]>();

  const pushMap = (map: Map<string, ParsedIfcElement[]>, key: string, el: ParsedIfcElement) => {
    if (!key) return;
    const arr = map.get(key);
    if (arr) arr.push(el);
    else map.set(key, [el]);
  };

  for (const sEl of stickSteel) {
    const gid = normIdKey(sEl.globalId);
    if (gid.length >= 8 && !gid.startsWith('COL-') && !gid.startsWith('BM-')) {
      pushMap(stickByGlobalId, gid, sEl);
    } else if (gid.length >= 2) {
      pushMap(stickByGlobalId, gid, sEl);
    }
    const eid = normIdKey(sEl.externalId);
    if (eid) pushMap(stickByExtId, eid, sEl);

    const mk = normIdKey(sEl.mark);
    if (mk && mk !== normalizeProfile(sEl.profileName)) pushMap(stickByMarkOrTag, mk, sEl);
    const tg = normIdKey(sEl.tag);
    if (tg && tg !== mk && tg !== normalizeProfile(sEl.profileName)) pushMap(stickByMarkOrTag, tg, sEl);

    const nm = normNameKey(sEl.name);
    if (isDistinctiveName(sEl, nm)) pushMap(stickByName, nm, sEl);
  }

  interface Transform2DPlusZ {
    x: number;
    y: number;
    z: number;
    rotDeg: number;
  }

  const applyTransform = (pt: Vec3, tf: Transform2DPlusZ): Vec3 => {
    const r = ((tf.rotDeg % 360) + 360) % 360;
    let rx = pt.x;
    let ry = pt.y;
    if (Math.abs(r - 90) < 1e-4) {
      rx = -pt.y;
      ry = pt.x;
    } else if (Math.abs(r - 180) < 1e-4) {
      rx = -pt.x;
      ry = -pt.y;
    } else if (Math.abs(r - 270) < 1e-4) {
      rx = pt.y;
      ry = -pt.x;
    } else if (r > 1e-4 && Math.abs(r - 360) > 1e-4) {
      const rad = (r * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      rx = pt.x * c - pt.y * s;
      ry = pt.x * s + pt.y * c;
    }
    return { x: rx + tf.x, y: ry + tf.y, z: pt.z + tf.z };
  };

  const applyDirTransform = (d: Vec3, rotDeg: number): Vec3 => {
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
  };

  const isVerticalDir = (el: ParsedIfcElement, d: Vec3) => el.role === 'steel_column' || Math.abs(d.z) >= 0.80;

  const isCompatibleRole = (a: ElementRole, b: ElementRole, allowCross: boolean) => {
    if (a === b) return true;
    if (!allowCross) return false;
    const horizontalRoles = new Set<ElementRole>(['steel_beam', 'steel_brace', 'secondary_steel']);
    if (horizontalRoles.has(a) && horizontalRoles.has(b)) return true;
    return (a === 'steel_column' && (b === 'steel_brace' || b === 'secondary_steel')) ||
      (b === 'steel_column' && (a === 'steel_brace' || a === 'secondary_steel'));
  };

  const stickSingleTierPerLine =
    stickColStacks.uniqueLines > 0 && stickColsList.length <= stickColStacks.uniqueLines * 1.25;

  const pointToSegmentDist3D = (p: Vec3, a: Vec3, b: Vec3): { dist3d: number; distXY: number; distZ: number; t: number } => {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abz = b.z - a.z;
    const lenSq = abx * abx + aby * aby + abz * abz;
    if (lenSq < 1e-6) {
      const dx = p.x - a.x;
      const dy = p.y - a.y;
      const dz = p.z - a.z;
      return { dist3d: Math.hypot(dx, dy, dz), distXY: Math.hypot(dx, dy), distZ: Math.abs(dz), t: 0 };
    }
    const tRaw = ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq;
    const len = Math.sqrt(lenSq);
    const ext = Math.min(0.25, 1.5 / len); // allow up to 1.5 ft end setback extension
    const t = Math.max(-ext, Math.min(1 + ext, tRaw));
    const px = a.x + t * abx;
    const py = a.y + t * aby;
    const pz = a.z + t * abz;
    const dx = p.x - px;
    const dy = p.y - py;
    const dz = p.z - pz;
    return { dist3d: Math.hypot(dx, dy, dz), distXY: Math.hypot(dx, dy), distZ: Math.abs(dz), t };
  };

  interface MatchPair {
    finalEl: ParsedIfcElement;
    stickEl: ParsedIfcElement;
    method: MatchMethod;
  }

  const runMatching = (tf: Transform2DPlusZ) => {
    const usedStick = new Set<number>();
    const matchedFinalIds = new Set<number>();
    const pairs: MatchPair[] = [];

    const shiftedMidCache = new Map<number, Vec3>();
    const shiftedStartCache = new Map<number, Vec3>();
    const shiftedEndCache = new Map<number, Vec3>();
    for (const sEl of stickSteel) {
      shiftedMidCache.set(sEl.id, applyTransform(sEl.midpoint, tf));
      shiftedStartCache.set(sEl.id, applyTransform(sEl.start, tf));
      shiftedEndCache.set(sEl.id, applyTransform(sEl.end, tf));
    }

    const pickBestCandidate = (
      fEl: ParsedIfcElement,
      candidates: ParsedIfcElement[] | undefined,
      allowCross: boolean,
      maxCandidatesAllowed: number,
      allowUsed: boolean,
      maxDistFt = Infinity,
      checkOrientation = true
    ): ParsedIfcElement | undefined => {
      if (!candidates || candidates.length === 0 || candidates.length > maxCandidatesAllowed) return undefined;
      const fProf = finalNormProf.get(fEl.id) || '';
      const fDir = finalDirs.get(fEl.id)!;
      const fVert = isVerticalDir(fEl, fDir);
      let best: ParsedIfcElement | undefined;
      let bestScore = Infinity;

      for (const sEl of candidates) {
        if (!allowUsed && usedStick.has(sEl.id)) continue;
        if (!isCompatibleRole(sEl.role, fEl.role, allowCross)) continue;
        const sDir = applyDirTransform(stickDirs.get(sEl.id)!, tf.rotDeg);
        const sVert = isVerticalDir(sEl, sDir);
        if (sEl.role !== fEl.role && (fEl.role === 'steel_column' || sEl.role === 'steel_column')) {
          if (!sVert || !fVert) continue;
        }
        if (checkOrientation) {
          if (sVert !== fVert) continue;
          if (!fVert) {
            const dirDot = Math.abs(sDir.x * fDir.x + sDir.y * fDir.y + sDir.z * fDir.z);
            if (dirDot < 0.85) continue;
          }
        }
        const sm = shiftedMidCache.get(sEl.id)!;
        const d = Math.hypot(sm.x - fEl.midpoint.x, sm.y - fEl.midpoint.y, sm.z - fEl.midpoint.z);
        if (d > maxDistFt) continue;
        const profBonus = stickNormProf.get(sEl.id) === fProf ? -4.0 : 0;
        const lvlBonus =
          fEl.levelName && sEl.levelName && fEl.levelName.toUpperCase() === sEl.levelName.toUpperCase() ? -5.0 : 0;
        const roleBonus = sEl.role === fEl.role ? -2.0 : 0;
        const score = d + profBonus + lvlBonus + roleBonus;
        if (score < bestScore) {
          bestScore = score;
          best = sEl;
        }
      }
      return best;
    };

    // Tier 1: GlobalId -> ExternalId -> Mark/Tag -> Distinctive Name (same role first)
    // Non-GUID keys (mark/tag/name) require tight spatial + orientation coherence (<= 12 ft) so nearby missing beams are never swallowed
    const remainingAfterTier1: ParsedIfcElement[] = [];
    for (const fEl of finalSteel) {
      const fGid = normIdKey(fEl.globalId);
      const fEid = normIdKey(fEl.externalId);
      const fMk = normIdKey(fEl.mark);
      const fTg = normIdKey(fEl.tag);
      const fNm = normNameKey(fEl.name);

      let match =
        (fGid ? pickBestCandidate(fEl, stickByGlobalId.get(fGid), false, 3, false, Infinity, false) : undefined) ||
        (fEid ? pickBestCandidate(fEl, stickByExtId.get(fEid), false, 3, false, Infinity, false) : undefined) ||
        (fMk ? pickBestCandidate(fEl, stickByMarkOrTag.get(fMk), false, 12, false, 12.0, true) : undefined) ||
        (fTg ? pickBestCandidate(fEl, stickByMarkOrTag.get(fTg), false, 12, false, 12.0, true) : undefined) ||
        (isDistinctiveName(fEl, fNm) ? pickBestCandidate(fEl, stickByName.get(fNm), false, 12, false, 12.0, true) : undefined);

      if (!match) {
        match =
          (fGid ? pickBestCandidate(fEl, stickByGlobalId.get(fGid), true, 3, false, Infinity, false) : undefined) ||
          (fEid ? pickBestCandidate(fEl, stickByExtId.get(fEid), true, 3, false, Infinity, false) : undefined) ||
          (fMk ? pickBestCandidate(fEl, stickByMarkOrTag.get(fMk), true, 8, false, 8.0, true) : undefined);
      }

      if (match) {
        usedStick.add(match.id);
        matchedFinalIds.add(fEl.id);
        pairs.push({ finalEl: fEl, stickEl: match, method: 'id_or_name' });
      } else {
        remainingAfterTier1.push(fEl);
      }
    }

    // Build Spatial Grids for remaining Stick items
    const tightCellSize = 12.0;
    const tightGrid = new Map<string, ParsedIfcElement[]>();
    const tolXYCellSize = 25.0;
    const tolXYGrid = new Map<string, ParsedIfcElement[]>();

    for (const sEl of stickSteel) {
      if (usedStick.has(sEl.id)) continue;
      const sm = shiftedMidCache.get(sEl.id)!;
      const tk = `${Math.floor(sm.x / tightCellSize)}_${Math.floor(sm.y / tightCellSize)}_${Math.floor(sm.z / tightCellSize)}`;
      const tb = tightGrid.get(tk);
      if (tb) tb.push(sEl);
      else tightGrid.set(tk, [sEl]);

      const xk = `${Math.floor(sm.x / tolXYCellSize)}_${Math.floor(sm.y / tolXYCellSize)}`;
      const xb = tolXYGrid.get(xk);
      if (xb) xb.push(sEl);
      else tolXYGrid.set(xk, [sEl]);
    }

    // Tier 2: High-precision Spatial + Orientation + Length Match
    const findTightSpatial = (fEl: ParsedIfcElement, allowCross: boolean): ParsedIfcElement | undefined => {
      let best: ParsedIfcElement | undefined;
      let bestScore = Infinity;
      const fProf = finalNormProf.get(fEl.id) || '';
      const fDir = finalDirs.get(fEl.id)!;
      const fVert = isVerticalDir(fEl, fDir);
      const fcx = Math.floor(fEl.midpoint.x / tightCellSize);
      const fcy = Math.floor(fEl.midpoint.y / tightCellSize);
      const fcz = Math.floor(fEl.midpoint.z / tightCellSize);

      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const cell = tightGrid.get(`${fcx + dx}_${fcy + dy}_${fcz + dz}`);
            if (!cell) continue;
            for (const sEl of cell) {
              if (usedStick.has(sEl.id)) continue;
              if (!isCompatibleRole(sEl.role, fEl.role, allowCross)) continue;
              const sDir = applyDirTransform(stickDirs.get(sEl.id)!, tf.rotDeg);
              const sVert = isVerticalDir(sEl, sDir);
              if (sVert !== fVert) continue;

              const sm = shiftedMidCache.get(sEl.id)!;
              const dXY = Math.hypot(sm.x - fEl.midpoint.x, sm.y - fEl.midpoint.y);
              const dZ = Math.abs(sm.z - fEl.midpoint.z);
              if (fVert) {
                if (dXY > 3.5 || dZ > 12.0) continue;
              } else {
                const dirDot = Math.abs(sDir.x * fDir.x + sDir.y * fDir.y + sDir.z * fDir.z);
                if (dirDot < 0.90) continue;
                if (dXY > 6.0 || dZ > 3.5) continue;
                const maxLen = Math.max(sEl.lengthFt, fEl.lengthFt, 1.0);
                if (Math.abs(sEl.lengthFt - fEl.lengthFt) > Math.max(4.0, maxLen * 0.45)) continue;
              }

              const d = Math.hypot(sm.x - fEl.midpoint.x, sm.y - fEl.midpoint.y, sm.z - fEl.midpoint.z);
              if (d <= 10.0) {
                const profBonus = stickNormProf.get(sEl.id) === fProf ? -1.5 : 0;
                const score = d + profBonus;
                if (score < bestScore) {
                  bestScore = score;
                  best = sEl;
                }
              }
            }
          }
        }
      }
      return best;
    };

    const remainingAfterTightSame: ParsedIfcElement[] = [];
    for (const fEl of remainingAfterTier1) {
      const m = findTightSpatial(fEl, false);
      if (m) {
        usedStick.add(m.id);
        matchedFinalIds.add(fEl.id);
        pairs.push({ finalEl: fEl, stickEl: m, method: 'spatial_exact' });
      } else {
        remainingAfterTightSame.push(fEl);
      }
    }

    const remainingAfterTightCross: ParsedIfcElement[] = [];
    for (const fEl of remainingAfterTightSame) {
      const m = findTightSpatial(fEl, true);
      if (m) {
        usedStick.add(m.id);
        matchedFinalIds.add(fEl.id);
        pairs.push({ finalEl: fEl, stickEl: m, method: 'spatial_exact' });
      } else {
        remainingAfterTightCross.push(fEl);
      }
    }

    // Tier 3: Tight Tolerant Geometry & Splice-Relaxed Match
    // Columns: XY <= 4 ft with Z overlap; Beams/Braces: Z <= 4 ft, dirDot >= 0.90, same-length XY <= 6 ft or collinear segment XY <= 2.5 ft
    const findTolerantSpatial = (fEl: ParsedIfcElement, allowCross: boolean): ParsedIfcElement | undefined => {
      let best: ParsedIfcElement | undefined;
      let bestScore = Infinity;
      const fProf = finalNormProf.get(fEl.id) || '';
      const fDir = finalDirs.get(fEl.id)!;
      const fMinZ = Math.min(fEl.start.z, fEl.end.z);
      const fMaxZ = Math.max(fEl.start.z, fEl.end.z);
      const fIsVert = isVerticalDir(fEl, fDir);

      const fcx = Math.floor(fEl.midpoint.x / tolXYCellSize);
      const fcy = Math.floor(fEl.midpoint.y / tolXYCellSize);

      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const cell = tolXYGrid.get(`${fcx + dx}_${fcy + dy}`);
          if (!cell) continue;
          for (const sEl of cell) {
            if (usedStick.has(sEl.id)) continue;
            if (!isCompatibleRole(sEl.role, fEl.role, allowCross)) continue;
            const sm = shiftedMidCache.get(sEl.id)!;
            const dXY = Math.hypot(sm.x - fEl.midpoint.x, sm.y - fEl.midpoint.y);
            const dZ = Math.abs(sm.z - fEl.midpoint.z);
            const sDir = applyDirTransform(stickDirs.get(sEl.id)!, tf.rotDeg);
            const sIsVert = isVerticalDir(sEl, sDir);

            if (fEl.role === 'steel_column' && sIsVert) {
              if (dXY > 4.0) continue;
              const sStart = shiftedStartCache.get(sEl.id)!;
              const sEnd = shiftedEndCache.get(sEl.id)!;
              const sMinZ = Math.min(sStart.z, sEnd.z);
              const sMaxZ = Math.max(sStart.z, sEnd.z);
              const sSpanZ = sMaxZ - sMinZ;
              const zOverlaps = Math.max(sMinZ, fMinZ) <= Math.min(sMaxZ, fMaxZ) + 6.0;
              if (!zOverlaps && dZ > 16.0 && sSpanZ > 2.5 && !stickSingleTierPerLine) continue;
              const profBonus = stickNormProf.get(sEl.id) === fProf ? -2.0 : 0;
              const rolePenalty = sEl.role === 'steel_column' ? 0 : 4.0;
              const score = dXY * 2.5 + (zOverlaps ? 0 : dZ * 0.25) + profBonus + rolePenalty;
              if (score < bestScore) {
                bestScore = score;
                best = sEl;
              }
            } else if (!fIsVert && !sIsVert) {
              if (dZ > 4.0) continue;
              const dirDot = Math.abs(sDir.x * fDir.x + sDir.y * fDir.y + sDir.z * fDir.z);
              const sameProf = stickNormProf.get(sEl.id) === fProf;
              if (dirDot < 0.90) continue;
              const sameLen = Math.abs(sEl.lengthFt - fEl.lengthFt) <= 4.0;
              if (sEl.role !== fEl.role && !sameLen) continue;
              const sStart = shiftedStartCache.get(sEl.id)!;
              const sEnd = shiftedEndCache.get(sEl.id)!;
              const segXY = Math.min(
                pointToSegmentDist3D(fEl.midpoint, sStart, sEnd).distXY,
                pointToSegmentDist3D(sm, fEl.start, fEl.end).distXY
              );
              if (sameLen ? dXY > 6.0 : segXY > 2.5 || dXY > 14.0) continue;
              const profBonus = sameProf ? -3.0 : 0;
              const score = (sameLen ? dXY : segXY) + dZ * 1.2 + (1 - dirDot) * 10 + profBonus;
              if (score < bestScore) {
                bestScore = score;
                best = sEl;
              }
            }
          }
        }
      }
      return best;
    };

    const remainingAfterTolerant: ParsedIfcElement[] = [];
    for (const fEl of remainingAfterTightCross) {
      const m = findTolerantSpatial(fEl, false) || findTolerantSpatial(fEl, true);
      if (m) {
        usedStick.add(m.id);
        matchedFinalIds.add(fEl.id);
        pairs.push({ finalEl: fEl, stickEl: m, method: 'spatial_tolerant' });
      } else {
        remainingAfterTolerant.push(fEl);
      }
    }

    // Tier 4: Continuous Stick Span & Multi-Tier Column Splice Coverage (Many-to-One)
    // A continuous Stick column covering Z=0..45 matches all 3 spliced Final 3D column tiers on that XY grid line;
    // A continuous Stick girder covering X=0..90 matches all split Final 3D beam spans along that line.
    const allStickCellSize = 30.0;
    const allStickXYGrid = new Map<string, ParsedIfcElement[]>();
    for (const sEl of stickSteel) {
      const sStart = shiftedStartCache.get(sEl.id)!;
      const sEnd = shiftedEndCache.get(sEl.id)!;
      const minXCell = Math.floor(Math.min(sStart.x, sEnd.x) / allStickCellSize);
      const maxXCell = Math.floor(Math.max(sStart.x, sEnd.x) / allStickCellSize);
      const minYCell = Math.floor(Math.min(sStart.y, sEnd.y) / allStickCellSize);
      const maxYCell = Math.floor(Math.max(sStart.y, sEnd.y) / allStickCellSize);
      // Guard against runaway cell iteration on malformed huge coordinates
      if (maxXCell - minXCell > 25 || maxYCell - minYCell > 25) {
        const sm = shiftedMidCache.get(sEl.id)!;
        const k = `${Math.floor(sm.x / allStickCellSize)}_${Math.floor(sm.y / allStickCellSize)}`;
        const b = allStickXYGrid.get(k);
        if (b) b.push(sEl);
        else allStickXYGrid.set(k, [sEl]);
        continue;
      }
      for (let cx = minXCell; cx <= maxXCell; cx++) {
        for (let cy = minYCell; cy <= maxYCell; cy++) {
          const k = `${cx}_${cy}`;
          const b = allStickXYGrid.get(k);
          if (b) b.push(sEl);
          else allStickXYGrid.set(k, [sEl]);
        }
      }
    }

    const remainingAfterContinuous: ParsedIfcElement[] = [];
    for (const fEl of remainingAfterTolerant) {
      const fDir = finalDirs.get(fEl.id)!;
      const fMinZ = Math.min(fEl.start.z, fEl.end.z);
      const fMaxZ = Math.max(fEl.start.z, fEl.end.z);
      const fcx = Math.floor(fEl.midpoint.x / allStickCellSize);
      const fcy = Math.floor(fEl.midpoint.y / allStickCellSize);

      let bestCont: ParsedIfcElement | undefined;
      let bestScore = Infinity;

      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const cell = allStickXYGrid.get(`${fcx + dx}_${fcy + dy}`);
          if (!cell) continue;
          for (const sEl of cell) {
            const sStart = shiftedStartCache.get(sEl.id)!;
            const sEnd = shiftedEndCache.get(sEl.id)!;

            if (fEl.role === 'steel_column' && sEl.role === 'steel_column') {
              const sDir = applyDirTransform(stickDirs.get(sEl.id)!, tf.rotDeg);
              if (!isVerticalDir(sEl, sDir)) continue;
              const sm = shiftedMidCache.get(sEl.id)!;
              const dXY = Math.hypot(sm.x - fEl.midpoint.x, sm.y - fEl.midpoint.y);
              if (dXY > 2.5) continue;
              const sMinZ = Math.min(sStart.z, sEnd.z);
              const sMaxZ = Math.max(sStart.z, sEnd.z);
              const sSpanZ = sMaxZ - sMinZ;
              const zOverlaps = Math.max(sMinZ - 4.0, fMinZ) <= Math.min(sMaxZ + 4.0, fMaxZ);
              if (zOverlaps || sSpanZ <= 2.5 || stickSingleTierPerLine) {
                if (dXY < bestScore) {
                  bestScore = dXY;
                  bestCont = sEl;
                }
              }
            } else if (
              fEl.role === 'steel_beam' &&
              sEl.role === 'steel_beam' &&
              sEl.lengthFt >= fEl.lengthFt * 1.15
            ) {
              const sDir = applyDirTransform(stickDirs.get(sEl.id)!, tf.rotDeg);
              const dirDot = Math.abs(sDir.x * fDir.x + sDir.y * fDir.y + sDir.z * fDir.z);
              if (dirDot < 0.96) continue;
              const seg = pointToSegmentDist3D(fEl.midpoint, sStart, sEnd);
              if (seg.distXY <= 1.75 && seg.distZ <= 1.75) {
                if (seg.dist3d < bestScore) {
                  bestScore = seg.dist3d;
                  bestCont = sEl;
                }
              }
            }
          }
        }
      }

      if (bestCont) {
        usedStick.add(bestCont.id);
        matchedFinalIds.add(fEl.id);
        pairs.push({ finalEl: fEl, stickEl: bestCont, method: 'continuous_span' });
      } else {
        remainingAfterContinuous.push(fEl);
      }
    }

    // Final-Covers-Stick post-pass:
    // If 1 continuous Final 3D girder/column covers 2+ shorter Stick segments, claim remaining covered Stick segments
    // so they render as matched Stick overlay shells instead of false Extra in Stick.
    const extraStickLinks = new Map<number, { diffId: string; method: MatchMethod }>();
    const allFinalCellSize = 30.0;
    const allFinalXYGrid = new Map<string, ParsedIfcElement[]>();
    for (const fEl of finalSteel) {
      const minXCell = Math.floor(Math.min(fEl.start.x, fEl.end.x) / allFinalCellSize);
      const maxXCell = Math.floor(Math.max(fEl.start.x, fEl.end.x) / allFinalCellSize);
      const minYCell = Math.floor(Math.min(fEl.start.y, fEl.end.y) / allFinalCellSize);
      const maxYCell = Math.floor(Math.max(fEl.start.y, fEl.end.y) / allFinalCellSize);
      if (maxXCell - minXCell > 25 || maxYCell - minYCell > 25) {
        const k = `${Math.floor(fEl.midpoint.x / allFinalCellSize)}_${Math.floor(fEl.midpoint.y / allFinalCellSize)}`;
        const b = allFinalXYGrid.get(k);
        if (b) b.push(fEl);
        else allFinalXYGrid.set(k, [fEl]);
        continue;
      }
      for (let cx = minXCell; cx <= maxXCell; cx++) {
        for (let cy = minYCell; cy <= maxYCell; cy++) {
          const k = `${cx}_${cy}`;
          const b = allFinalXYGrid.get(k);
          if (b) b.push(fEl);
          else allFinalXYGrid.set(k, [fEl]);
        }
      }
    }

    for (const sEl of stickSteel) {
      if (usedStick.has(sEl.id)) continue;
      const sm = shiftedMidCache.get(sEl.id)!;
      const sStart = shiftedStartCache.get(sEl.id)!;
      const sEnd = shiftedEndCache.get(sEl.id)!;
      const sDir = applyDirTransform(stickDirs.get(sEl.id)!, tf.rotDeg);
      const sIsVert = isVerticalDir(sEl, sDir);
      const scx = Math.floor(sm.x / allFinalCellSize);
      const scy = Math.floor(sm.y / allFinalCellSize);

      let coveringFinal: ParsedIfcElement | undefined;
      let bestCovScore = Infinity;

      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const cell = allFinalXYGrid.get(`${scx + dx}_${scy + dy}`);
          if (!cell) continue;
          for (const fEl of cell) {
            const fDir = finalDirs.get(fEl.id)!;
            if (sEl.role === 'steel_column' && fEl.role === 'steel_column' && isVerticalDir(fEl, fDir)) {
              const dXY = Math.hypot(sm.x - fEl.midpoint.x, sm.y - fEl.midpoint.y);
              if (dXY > 2.5) continue;
              const sMinZ = Math.min(sStart.z, sEnd.z);
              const sMaxZ = Math.max(sStart.z, sEnd.z);
              const fMinZ = Math.min(fEl.start.z, fEl.end.z);
              const fMaxZ = Math.max(fEl.start.z, fEl.end.z);
              const zOverlaps = Math.max(sMinZ - 4.0, fMinZ) <= Math.min(sMaxZ + 4.0, fMaxZ);
              if (zOverlaps || fMaxZ - fMinZ <= 2.5) {
                if (dXY < bestCovScore) {
                  bestCovScore = dXY;
                  coveringFinal = fEl;
                }
              }
            } else if (!sIsVert && sEl.role === 'steel_beam' && fEl.role === 'steel_beam' && fEl.lengthFt >= sEl.lengthFt * 1.15) {
              const dirDot = Math.abs(sDir.x * fDir.x + sDir.y * fDir.y + sDir.z * fDir.z);
              if (dirDot < 0.96) continue;
              const seg = pointToSegmentDist3D(sm, fEl.start, fEl.end);
              if (seg.distXY <= 1.75 && seg.distZ <= 1.75) {
                if (seg.dist3d < bestCovScore) {
                  bestCovScore = seg.dist3d;
                  coveringFinal = fEl;
                }
              }
            }
          }
        }
      }

      if (coveringFinal) {
        usedStick.add(sEl.id);
        extraStickLinks.set(sEl.id, { diffId: `diff-${coveringFinal.id}`, method: 'continuous_span' });
      }
    }

    // Tier 5: Strictly 1-to-1 Name / Mark fallback capped at 20 ft with orientation check
    const unmatchedFinal: ParsedIfcElement[] = [];
    for (const fEl of remainingAfterContinuous) {
      const fMk = normIdKey(fEl.mark);
      const fTg = normIdKey(fEl.tag);
      const fNm = normNameKey(fEl.name);
      const fallback =
        (fMk ? pickBestCandidate(fEl, stickByMarkOrTag.get(fMk), false, 16, false, 20.0, true) : undefined) ||
        (fTg ? pickBestCandidate(fEl, stickByMarkOrTag.get(fTg), false, 16, false, 20.0, true) : undefined) ||
        (isDistinctiveName(fEl, fNm) ? pickBestCandidate(fEl, stickByName.get(fNm), false, 16, false, 20.0, true) : undefined);

      if (fallback) {
        usedStick.add(fallback.id);
        matchedFinalIds.add(fEl.id);
        pairs.push({ finalEl: fEl, stickEl: fallback, method: 'name_fallback' });
      } else {
        unmatchedFinal.push(fEl);
      }
    }

    return { used: usedStick, pairs, unmatchedFinal, extraStickLinks };
  };

  const computeZBounds = (els: ParsedIfcElement[]) => {
    if (els.length === 0) return { minZ: 0, maxZ: 0 };
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const e of els) {
      const eMin = Math.min(e.start.z, e.end.z, e.midpoint.z);
      const eMax = Math.max(e.start.z, e.end.z, e.midpoint.z);
      if (eMin < minZ) minZ = eMin;
      if (eMax > maxZ) maxZ = eMax;
    }
    return {
      minZ: Number.isFinite(minZ) ? Math.round(minZ * 100) / 100 : 0,
      maxZ: Number.isFinite(maxZ) ? Math.round(maxZ * 100) / 100 : 0,
    };
  };

  const stickZBounds = computeZBounds(stickSteel.length > 0 ? stickSteel : stick.elements);
  const finalZBounds = computeZBounds(finalSteel.length > 0 ? finalSteel : finalModel.elements);

  const countAlignmentStats = (res: ReturnType<typeof runMatching>, tf: Transform2DPlusZ) => {
    const beamMatched = res.pairs.filter((p) => p.finalEl.role === 'steel_beam').length;
    let zAlignedBeams = 0;
    let tightAlignedBeams = 0;
    let colMatched = 0;
    let colZOverlapping = 0;
    let tightCols = 0;
    let profMatches = 0;
    let colBetaAligned = 0;
    let beamZErrSum = 0;
    for (const p of res.pairs) {
      if (stickNormProf.get(p.stickEl.id) === finalNormProf.get(p.finalEl.id)) profMatches++;
      if (p.finalEl.role === 'steel_beam') {
        const sm = applyTransform(p.stickEl.midpoint, tf);
        const dz = Math.abs(sm.z - p.finalEl.midpoint.z);
        if (dz <= 2.0) {
          zAlignedBeams++;
          beamZErrSum += dz;
          const dXY = Math.hypot(sm.x - p.finalEl.midpoint.x, sm.y - p.finalEl.midpoint.y);
          const sDir = applyDirTransform(stickDirs.get(p.stickEl.id)!, tf.rotDeg);
          const fDir = finalDirs.get(p.finalEl.id)!;
          const dirDot = Math.abs(sDir.x * fDir.x + sDir.y * fDir.y + sDir.z * fDir.z);
          const sameLen = Math.abs(p.stickEl.lengthFt - p.finalEl.lengthFt) <= 4.0;
          const onLineDist = pointToSegmentDist3D(sm, p.finalEl.start, p.finalEl.end).distXY;
          if (dirDot >= 0.96 && ((sameLen && dXY <= 2.0) || (!sameLen && onLineDist <= 1.5))) {
            tightAlignedBeams++;
          }
        }
      } else if (p.finalEl.role === 'steel_column') {
        colMatched++;
        const sStart = applyTransform(p.stickEl.start, tf);
        const sEnd = applyTransform(p.stickEl.end, tf);
        const sm = applyTransform(p.stickEl.midpoint, tf);
        const dXY = Math.hypot(sm.x - p.finalEl.midpoint.x, sm.y - p.finalEl.midpoint.y);
        const sMinZ = Math.min(sStart.z, sEnd.z);
        const sMaxZ = Math.max(sStart.z, sEnd.z);
        const fMinZ = Math.min(p.finalEl.start.z, p.finalEl.end.z);
        const fMaxZ = Math.max(p.finalEl.start.z, p.finalEl.end.z);
        if (Math.max(sMinZ, fMinZ) <= Math.min(sMaxZ, fMaxZ) + 4.0) {
          colZOverlapping++;
          if (dXY <= 2.0) {
            tightCols++;
            const beta = computeElementBetaDiff(p.stickEl, p.finalEl, tf.rotDeg);
            if (beta.comparable && beta.betaDeltaDeg <= 10.0) colBetaAligned++;
          }
        }
      }
    }
    const minBeam = Math.min(stickBeamsList.length, finalBeamsList.length);
    const beamRate = minBeam > 0 ? beamMatched / minBeam : 1;
    const zAlignedFrac = res.pairs.length > 0 ? (zAlignedBeams + colZOverlapping) / res.pairs.length : 0;
    const tightFrac = beamMatched > 0 ? tightAlignedBeams / beamMatched : 1;
    const tightColFrac = colMatched > 0 ? tightCols / colMatched : 1;
    const avgBeamZErr = zAlignedBeams > 0 ? beamZErrSum / zAlignedBeams : 2.0;
    const baseZPenalty = Math.abs(stickZBounds.minZ + tf.z - finalZBounds.minZ) * 0.05;
    const shiftNormPenalty = Math.min(0.4, Math.hypot(tf.x, tf.y, tf.z) * 0.0001);
    const rAbs = ((tf.rotDeg % 360) + 360) % 360;
    const rotPenalty = Math.min(rAbs, 360 - rAbs) * 0.002;
    const weightedScore =
      tightCols * 3.0 +
      tightAlignedBeams * 2.5 +
      profMatches * 1.2 +
      colBetaAligned * 1.0 +
      zAlignedBeams * 1.8 +
      beamMatched * 1.0 +
      colZOverlapping * 1.0 +
      colMatched * 0.3 +
      res.pairs.length * 0.1 -
      avgBeamZErr * 0.3 -
      baseZPenalty -
      shiftNormPenalty -
      rotPenalty;
    return {
      beamRate,
      zAlignedFrac,
      tightFrac,
      tightColFrac,
      tightCols,
      tightAlignedBeams,
      zAlignedBeams,
      colZOverlapping,
      weightedScore,
    };
  };

  reportProgress(92, 'Running initial ID & spatial pass...');
  let appliedTransform: Transform2DPlusZ = { x: 0, y: 0, z: 0, rotDeg: 0 };
  let matchResult = runMatching(appliedTransform);
  const baselineStats = countAlignmentStats(matchResult, appliedTransform);
  let bestStats = baselineStats;

  const minCount = Math.min(stickSteel.length, finalSteel.length);
  const needsGlobalAlignment =
    minCount > 0 &&
    (matchResult.pairs.length / minCount < 0.72 ||
      bestStats.beamRate < 0.75 ||
      bestStats.zAlignedFrac < 0.75 ||
      bestStats.tightFrac < 0.78 ||
      bestStats.tightColFrac < 0.78);

  if (needsGlobalAlignment) {
    reportProgress(93, 'Detecting horizontal XY shift, elevation & rotation...');
    const candidates: Transform2DPlusZ[] = [];
    const cStick = computeCentroid(stickSteel);
    const cFinal = computeCentroid(finalSteel);
    const cZDiff = cFinal.z - cStick.z;
    candidates.push({
      x: cFinal.x - cStick.x,
      y: cFinal.y - cStick.y,
      z: Math.abs(cZDiff) > 1.0 ? cZDiff : 0,
      rotDeg: 0,
    });

    if (stickBeamsList.length > 0 && finalBeamsList.length > 0) {
      const bcStick = computeCentroid(stickBeamsList);
      const bcFinal = computeCentroid(finalBeamsList);
      const bcZDiff = bcFinal.z - bcStick.z;
      candidates.push({
        x: bcFinal.x - bcStick.x,
        y: bcFinal.y - bcStick.y,
        z: Math.abs(bcZDiff) > 1.0 ? bcZDiff : 0,
        rotDeg: 0,
      });
    }

    // If Tier 1 globalId/externalId/unique pairs matched >= 3 elements, use median shift
    const idPairs = matchResult.pairs.filter((p) => p.method === 'id_or_name');
    if (idPairs.length >= 3) {
      const dxs = idPairs.map((p) => p.finalEl.midpoint.x - p.stickEl.midpoint.x).sort((a, b) => a - b);
      const dys = idPairs.map((p) => p.finalEl.midpoint.y - p.stickEl.midpoint.y).sort((a, b) => a - b);
      const dzs = idPairs.map((p) => p.finalEl.midpoint.z - p.stickEl.midpoint.z).sort((a, b) => a - b);
      const midIdx = Math.floor(idPairs.length / 2);
      const medZ = dzs[midIdx];
      candidates.push({
        x: dxs[midIdx],
        y: dys[midIdx],
        z: Math.abs(medZ) > 1.0 ? medZ : 0,
        rotDeg: 0,
      });
    }

    const stratifiedSample = <T,>(arr: T[], maxItems: number): T[] => {
      if (arr.length <= maxItems) return arr;
      const step = arr.length / maxItems;
      const out: T[] = [];
      for (let i = 0; i < maxItems; i++) out.push(arr[Math.floor(i * step)]);
      return out;
    };

    const dedupeUniqueXYPoints = (cols: ParsedIfcElement[], maxItems: number): Vec3[] => {
      const seen = new Set<string>();
      const out: Vec3[] = [];
      for (const c of cols) {
        const k = `${Math.round(c.midpoint.x / 1.5)}_${Math.round(c.midpoint.y / 1.5)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(c.midpoint);
      }
      return stratifiedSample(out, maxItems);
    };

    const stickUniqueColPts = dedupeUniqueXYPoints(stickColsList, 180);
    const finalUniqueColPts = dedupeUniqueXYPoints(finalColsList, 280);
    const stickColsSample = stratifiedSample(stickColsList, 180);
    const stickBeamsSample = stratifiedSample(stickBeamsList, 250);
    const finalColsSample = stratifiedSample(finalColsList, 500);
    const finalBeamsSample = stratifiedSample(finalBeamsList, 700);

    // Build XY grid on Final horizontal beams (covering full span) for fast 1D elevation (ΔZ) voting
    const finalBeamXYGrid = new Map<string, ParsedIfcElement[]>();
    const zGridCell = 15.0;
    for (const fb of finalBeamsList) {
      const minX = Math.floor(Math.min(fb.start.x, fb.end.x) / zGridCell);
      const maxX = Math.floor(Math.max(fb.start.x, fb.end.x) / zGridCell);
      const minY = Math.floor(Math.min(fb.start.y, fb.end.y) / zGridCell);
      const maxY = Math.floor(Math.max(fb.start.y, fb.end.y) / zGridCell);
      if (maxX - minX > 20 || maxY - minY > 20) {
        const k = `${Math.floor(fb.midpoint.x / zGridCell)}_${Math.floor(fb.midpoint.y / zGridCell)}`;
        const bucket = finalBeamXYGrid.get(k);
        if (bucket) bucket.push(fb);
        else finalBeamXYGrid.set(k, [fb]);
        continue;
      }
      for (let cx = minX; cx <= maxX; cx++) {
        for (let cy = minY; cy <= maxY; cy++) {
          const k = `${cx}_${cy}`;
          const bucket = finalBeamXYGrid.get(k);
          if (bucket) bucket.push(fb);
          else finalBeamXYGrid.set(k, [fb]);
        }
      }
    }

    const addZModesForXY = (tx: number, ty: number, rotDeg: number, dest: Transform2DPlusZ[] = candidates) => {
      if (stickBeamsList.length === 0 || finalBeamsList.length === 0) return;
      const zBins = new Map<number, { count: number; sz: number }>();
      const beamProbe = stratifiedSample(stickBeamsList, 500);
      for (const sb of beamProbe) {
        const rs = applyTransform(sb.midpoint, { x: tx, y: ty, z: 0, rotDeg });
        const sDir = applyDirTransform(stickDirs.get(sb.id)!, rotDeg);
        const cx = Math.floor(rs.x / zGridCell);
        const cy = Math.floor(rs.y / zGridCell);
        for (let dxCell = -1; dxCell <= 1; dxCell++) {
          for (let dyCell = -1; dyCell <= 1; dyCell++) {
            const cell = finalBeamXYGrid.get(`${cx + dxCell}_${cy + dyCell}`);
            if (!cell) continue;
            for (const fb of cell) {
              const fDir = finalDirs.get(fb.id)!;
              if (Math.abs(sDir.x * fDir.x + sDir.y * fDir.y + sDir.z * fDir.z) < 0.85) continue;
              // Check XY proximity to either midpoint OR horizontal line segment (supports split-vs-continuous spans)
              const segXY = Math.hypot(
                rs.x - fb.midpoint.x,
                rs.y - fb.midpoint.y
              );
              let onLine = segXY <= 6.0;
              if (!onLine) {
                const abx = fb.end.x - fb.start.x;
                const aby = fb.end.y - fb.start.y;
                const lenSq = abx * abx + aby * aby;
                if (lenSq > 1e-4) {
                  const t = Math.max(0, Math.min(1, ((rs.x - fb.start.x) * abx + (rs.y - fb.start.y) * aby) / lenSq));
                  const px = fb.start.x + t * abx;
                  const py = fb.start.y + t * aby;
                  onLine = Math.hypot(rs.x - px, rs.y - py) <= 6.0;
                }
              }
              if (!onLine) continue;
              const dz = fb.midpoint.z - sb.midpoint.z;
              const bin = Math.round(dz * 2) / 2;
              const prev = zBins.get(bin);
              if (prev) {
                prev.count++;
                prev.sz += dz;
              } else {
                zBins.set(bin, { count: 1, sz: dz });
              }
            }
          }
        }
      }
      const topZModes = [...zBins.values()].sort((a, b) => b.count - a.count).slice(0, 2);
      for (const m of topZModes) {
        const avgZ = m.sz / m.count;
        dest.push({ x: tx, y: ty, z: Math.abs(avgZ) > 1.0 ? avgZ : 0, rotDeg });
      }
    };

    // Always probe pure 1D ΔZ histogram at baseline XY=(0,0, rot=0) first
    addZModesForXY(0, 0, 0);

    // Precompute fast O(1) 2D spatial grid on Final columns for sub-millisecond candidate scoring
    const fastColCell = 6.0;
    const fastFinalColGrid = new Map<string, ParsedIfcElement[]>();
    for (const fc of finalColsList) {
      const k = `${Math.floor(fc.midpoint.x / fastColCell)}_${Math.floor(fc.midpoint.y / fastColCell)}`;
      const bucket = fastFinalColGrid.get(k);
      if (bucket) bucket.push(fc);
      else fastFinalColGrid.set(k, [fc]);
    }
    const fastStickCols = stratifiedSample(stickColsList, 140);
    const fastStickBeams = stratifiedSample(stickBeamsList, 200);

    const scoreCandidateFast = (cand: Transform2DPlusZ): number => {
      let tightCols = 0;
      let colZOver = 0;
      let profCols = 0;
      let colBetaAligned = 0;
      for (const sc of fastStickCols) {
        const sm = applyTransform(sc.midpoint, cand);
        const sStart = applyTransform(sc.start, cand);
        const sEnd = applyTransform(sc.end, cand);
        const sMinZ = Math.min(sStart.z, sEnd.z);
        const sMaxZ = Math.max(sStart.z, sEnd.z);
        const cx = Math.floor(sm.x / fastColCell);
        const cy = Math.floor(sm.y / fastColCell);
        let bestCol: ParsedIfcElement | undefined;
        let bestD = 8.0;
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const cell = fastFinalColGrid.get(`${cx + dx}_${cy + dy}`);
            if (!cell) continue;
            for (const fc of cell) {
              const dXY = Math.hypot(sm.x - fc.midpoint.x, sm.y - fc.midpoint.y);
              if (dXY > bestD) continue;
              const fMinZ = Math.min(fc.start.z, fc.end.z);
              const fMaxZ = Math.max(fc.start.z, fc.end.z);
              if (Math.max(sMinZ, fMinZ) <= Math.min(sMaxZ, fMaxZ) + 4.0) {
                bestD = dXY;
                bestCol = fc;
              }
            }
          }
        }
        if (bestCol) {
          colZOver++;
          if (bestD <= 2.5) {
            tightCols++;
            if (stickNormProf.get(sc.id) === finalNormProf.get(bestCol.id)) profCols++;
            const beta = computeElementBetaDiff(sc, bestCol, cand.rotDeg);
            if (beta.comparable && beta.betaDeltaDeg <= 10.0) colBetaAligned++;
          }
        }
      }

      let tightBeams = 0;
      let zAlignedBeams = 0;
      let profBeams = 0;
      let matchedBeams = 0;
      for (const sb of fastStickBeams) {
        const sm = applyTransform(sb.midpoint, cand);
        const sDir = applyDirTransform(stickDirs.get(sb.id)!, cand.rotDeg);
        const cx = Math.floor(sm.x / zGridCell);
        const cy = Math.floor(sm.y / zGridCell);
        let bestFb: ParsedIfcElement | undefined;
        let bestDist = 8.0;
        let bestTight = false;
        let bestZOk = false;
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const cell = finalBeamXYGrid.get(`${cx + dx}_${cy + dy}`);
            if (!cell) continue;
            for (const fb of cell) {
              const dz = Math.abs(sm.z - fb.midpoint.z);
              if (dz > 6.0) continue;
              const fDir = finalDirs.get(fb.id)!;
              const dirDot = Math.abs(sDir.x * fDir.x + sDir.y * fDir.y + sDir.z * fDir.z);
              if (dirDot < 0.85) continue;
              const dXY = Math.hypot(sm.x - fb.midpoint.x, sm.y - fb.midpoint.y);
              const sameLen = Math.abs(sb.lengthFt - fb.lengthFt) <= 4.0;
              let dist = dXY;
              if (!sameLen) {
                const abx = fb.end.x - fb.start.x;
                const aby = fb.end.y - fb.start.y;
                const lenSq = abx * abx + aby * aby;
                if (lenSq > 1e-4) {
                  const t = Math.max(0, Math.min(1, ((sm.x - fb.start.x) * abx + (sm.y - fb.start.y) * aby) / lenSq));
                  dist = Math.hypot(sm.x - (fb.start.x + t * abx), sm.y - (fb.start.y + t * aby));
                }
              }
              if (dist < bestDist) {
                bestDist = dist;
                bestFb = fb;
                bestZOk = dz <= 2.0;
                bestTight = bestZOk && dirDot >= 0.96 && (sameLen ? dist <= 2.2 : dist <= 1.8);
              }
            }
          }
        }
        if (bestFb) {
          matchedBeams++;
          if (bestZOk) zAlignedBeams++;
          if (bestTight) {
            tightBeams++;
            if (stickNormProf.get(sb.id) === finalNormProf.get(bestFb.id)) profBeams++;
          }
        }
      }

      const baseZErr = Math.abs(stickZBounds.minZ + cand.z - finalZBounds.minZ);
      const shiftNorm = Math.hypot(cand.x, cand.y, cand.z);
      const rAbs = ((cand.rotDeg % 360) + 360) % 360;
      const rotPenalty = Math.min(rAbs, 360 - rAbs) * 0.002;
      return (
        tightCols * 3.0 +
        tightBeams * 2.5 +
        profCols * 1.2 +
        profBeams * 1.2 +
        colBetaAligned * 1.0 +
        zAlignedBeams * 1.8 +
        matchedBeams * 1.0 +
        colZOver * 1.0 -
        baseZErr * 0.08 -
        Math.min(0.8, shiftNorm * 0.0001) -
        rotPenalty
      );
    };

    // 2D Unique Column-Grid XY Voting: columns never split horizontally along girder bays,
    // so (ΔX, ΔY) peak on unique XY column lines resolves pure horizontal shifts cleanly even when beams split.
    const voteColumnsXY = (rotDeg: number): Transform2DPlusZ[] => {
      if (stickUniqueColPts.length < 3 || finalUniqueColPts.length < 3) return [];
      const xyBuckets = new Map<string, { weight: number; sx: number; sy: number; sz: number }>();
      for (const sc of stickUniqueColPts) {
        const rs = applyTransform(sc, { x: 0, y: 0, z: 0, rotDeg });
        for (const fc of finalUniqueColPts) {
          const dx = fc.x - rs.x;
          const dy = fc.y - rs.y;
          const dz = fc.z - rs.z;
          const key = `${Math.round(dx / 2.5) * 2.5}_${Math.round(dy / 2.5) * 2.5}`;
          const prev = xyBuckets.get(key);
          if (prev) {
            prev.weight++;
            prev.sx += dx;
            prev.sy += dy;
            prev.sz += dz;
          } else {
            xyBuckets.set(key, { weight: 1, sx: dx, sy: dy, sz: dz });
          }
        }
      }
      const out: Transform2DPlusZ[] = [];
      const topXY = [...xyBuckets.values()].sort((a, b) => b.weight - a.weight).slice(0, 3);
      for (const b of topXY) {
        const tx = b.sx / b.weight;
        const ty = b.sy / b.weight;
        const tz = b.sz / b.weight;
        out.push({ x: tx, y: ty, z: Math.abs(tz) > 1.0 ? tz : 0, rotDeg });
        out.push({ x: tx, y: ty, z: 0, rotDeg });
        addZModesForXY(tx, ty, rotDeg, out);
      }
      return out;
    };

    const voteRotation3D = (rotDeg: number, skipBeamVotingIfColsAvailable = false): Transform2DPlusZ[] => {
      const out = voteColumnsXY(rotDeg);
      if (skipBeamVotingIfColsAvailable && out.length >= 2) return out;
      const buckets = new Map<string, { weight: number; sx: number; sy: number; sz: number }>();
      // Horizontal beam pairs (weight 2, parallel axis & compatible length filter)
      for (const sb of stickBeamsSample) {
        const rs = applyTransform(sb.midpoint, { x: 0, y: 0, z: 0, rotDeg });
        const sDir = applyDirTransform(stickDirs.get(sb.id)!, rotDeg);
        for (const fb of finalBeamsSample) {
          if (Math.abs(sb.lengthFt - fb.lengthFt) > Math.max(8.0, Math.min(sb.lengthFt, fb.lengthFt) * 0.45)) continue;
          const fDir = finalDirs.get(fb.id)!;
          if (Math.abs(sDir.x * fDir.x + sDir.y * fDir.y + sDir.z * fDir.z) < 0.88) continue;
          const dx = fb.midpoint.x - rs.x;
          const dy = fb.midpoint.y - rs.y;
          const dz = fb.midpoint.z - rs.z;
          const key = `${Math.round(dx / 3) * 3}_${Math.round(dy / 3) * 3}_${Math.round(dz / 3) * 3}`;
          const prev = buckets.get(key);
          if (prev) {
            prev.weight += 2;
            prev.sx += dx * 2;
            prev.sy += dy * 2;
            prev.sz += dz * 2;
          } else {
            buckets.set(key, { weight: 2, sx: dx * 2, sy: dy * 2, sz: dz * 2 });
          }
        }
      }
      // Column pairs (weight 1)
      for (const sc of stickColsSample) {
        const rs = applyTransform(sc.midpoint, { x: 0, y: 0, z: 0, rotDeg });
        for (const fc of finalColsSample) {
          const dx = fc.midpoint.x - rs.x;
          const dy = fc.midpoint.y - rs.y;
          const dz = fc.midpoint.z - rs.z;
          const key = `${Math.round(dx / 3) * 3}_${Math.round(dy / 3) * 3}_${Math.round(dz / 3) * 3}`;
          const prev = buckets.get(key);
          if (prev) {
            prev.weight += 1;
            prev.sx += dx;
            prev.sy += dy;
            prev.sz += dz;
          } else {
            buckets.set(key, { weight: 1, sx: dx, sy: dy, sz: dz });
          }
        }
      }

      const topBuckets = [...buckets.values()].sort((a, b) => b.weight - a.weight).slice(0, 3);
      for (const b of topBuckets) {
        const tx = b.sx / b.weight;
        const ty = b.sy / b.weight;
        const tz = b.sz / b.weight;
        out.push({
          x: tx,
          y: ty,
          z: Math.abs(tz) > 1.0 ? tz : 0,
          rotDeg,
        });
        const dupXY = out.some((prev) => prev.rotDeg === rotDeg && Math.hypot(prev.x - tx, prev.y - ty) < 2.0);
        if (!dupXY) addZModesForXY(tx, ty, rotDeg, out);
      }
      return out;
    };

    // 2D Kabsch Rigid Refinement + Outlier-Proof Median (ΔX, ΔY, ΔZ)
    const refineTransformKabsch = (
      seedTf: Transform2DPlusZ,
      seedRes: ReturnType<typeof runMatching>,
      allowAngleUpdate: boolean
    ): { tf: Transform2DPlusZ; res: ReturnType<typeof runMatching>; stats: ReturnType<typeof countAlignmentStats> } => {
      let curTf = { ...seedTf };
      let curRes = seedRes;
      let curStats = countAlignmentStats(curRes, curTf);

      for (let iter = 0; iter < 2; iter++) {
        const anchors = curRes.pairs.filter(
          (p) =>
            p.method !== 'continuous_span' &&
            p.method !== 'name_fallback' &&
            (p.finalEl.role === 'steel_column' ||
              (p.finalEl.role === 'steel_beam' && Math.abs(p.stickEl.lengthFt - p.finalEl.lengthFt) <= 4.0))
        );
        if (anchors.length < 3) break;

        // Trimmed XY residual filter (keep closest 75% up to max(4 ft, 2.5 * medianDist))
        const withDist = anchors.map((p) => {
          const sm = applyTransform(p.stickEl.midpoint, curTf);
          return {
            p,
            sm,
            dXY: Math.hypot(p.finalEl.midpoint.x - sm.x, p.finalEl.midpoint.y - sm.y),
          };
        });
        withDist.sort((a, b) => a.dXY - b.dXY);
        const medD = withDist[Math.floor(withDist.length / 2)].dXY;
        const maxKeep = Math.max(4.0, Math.min(20.0, medD * 2.5));
        const inliers = withDist.slice(0, Math.max(3, Math.ceil(withDist.length * 0.75))).filter((w) => w.dXY <= maxKeep);
        if (inliers.length < 3) break;

        let newRot = curTf.rotDeg;
        if (allowAngleUpdate) {
          let csx = 0, csy = 0, cfx = 0, cfy = 0;
          for (const w of inliers) {
            csx += w.sm.x;
            csy += w.sm.y;
            cfx += w.p.finalEl.midpoint.x;
            cfy += w.p.finalEl.midpoint.y;
          }
          csx /= inliers.length;
          csy /= inliers.length;
          cfx /= inliers.length;
          cfy /= inliers.length;

          let sXY = 0, sXX = 0;
          for (const w of inliers) {
            const xs = w.sm.x - csx;
            const ys = w.sm.y - csy;
            const xf = w.p.finalEl.midpoint.x - cfx;
            const yf = w.p.finalEl.midpoint.y - cfy;
            sXY += xs * yf - ys * xf;
            sXX += xs * xf + ys * yf;
          }
          if (sXX * sXX + sXY * sXY > 1e-4) {
            const dDeg = (Math.atan2(sXY, sXX) * 180) / Math.PI;
            if (Math.abs(dDeg) <= 15.0) {
              newRot = ((curTf.rotDeg + dDeg) % 360 + 360) % 360;
              if (Math.abs(newRot - 360) < 0.05 || newRot < 0.05) newRot = 0;
            }
          }
        }

        // Median XY translation over all XY inliers after rotation update
        const rxList: number[] = [];
        const ryList: number[] = [];
        const rzList: number[] = [];
        for (const w of inliers) {
          const qs = applyTransform(w.p.stickEl.midpoint, { x: 0, y: 0, z: 0, rotDeg: newRot });
          rxList.push(w.p.finalEl.midpoint.x - qs.x);
          ryList.push(w.p.finalEl.midpoint.y - qs.y);
          if (w.p.finalEl.role === 'steel_beam' || Math.abs(w.p.stickEl.lengthFt - w.p.finalEl.lengthFt) <= 2.0) {
            rzList.push(w.p.finalEl.midpoint.z - qs.z);
          }
        }
        rxList.sort((a, b) => a - b);
        ryList.sort((a, b) => a - b);
        const midXY = Math.floor(rxList.length / 2);
        let newZ = curTf.z;
        if (rzList.length >= 3) {
          rzList.sort((a, b) => a - b);
          const medZ = rzList[Math.floor(rzList.length / 2)];
          newZ = Math.abs(medZ) > 1.0 ? medZ : 0;
        }
        const candTf: Transform2DPlusZ = {
          x: rxList[midXY],
          y: ryList[midXY],
          z: newZ,
          rotDeg: newRot,
        };
        if (
          Math.hypot(candTf.x - curTf.x, candTf.y - curTf.y) < 0.01 &&
          Math.abs(candTf.z - curTf.z) < 0.01 &&
          Math.abs(candTf.rotDeg - curTf.rotDeg) < 0.01
        ) {
          break;
        }
        const candRes = runMatching(candTf);
        const candStats = countAlignmentStats(candRes, candTf);
        if (candStats.weightedScore >= curStats.weightedScore - 0.1 && candStats.tightFrac >= curStats.tightFrac - 0.01) {
          curTf = candTf;
          curRes = candRes;
          curStats = candStats;
        } else {
          break;
        }
      }
      return { tf: curTf, res: curRes, stats: curStats };
    };

    // Evaluate 0-degree (translation + Z elevation) candidates FIRST so XY-aligned models never spin on symmetric grids
    candidates.push(...voteRotation3D(0));

    const seenCands: Transform2DPlusZ[] = [];
    const evalCandidateList = (list: Transform2DPlusZ[], allowKabschAngle: boolean, maxFullEval = 3) => {
      const scored: { cand: Transform2DPlusZ; fast: number }[] = [];
      for (const cand of list) {
        const rNorm = ((cand.rotDeg % 360) + 360) % 360;
        if (rNorm === 0 && Math.hypot(cand.x, cand.y) <= 0.5 && Math.abs(cand.z) <= 1.0) continue;
        const dup = seenCands.some(
          (s) =>
            Math.abs(((s.rotDeg % 360) + 360) % 360 - rNorm) < 0.3 &&
            Math.hypot(s.x - cand.x, s.y - cand.y) < 0.8 &&
            Math.abs(s.z - cand.z) < 0.8
        );
        if (dup) continue;
        seenCands.push(cand);
        scored.push({ cand, fast: scoreCandidateFast(cand) });
      }
      if (scored.length === 0) return;
      scored.sort((a, b) => b.fast - a.fast);
      const topToVerify = scored.slice(0, maxFullEval);

      for (const { cand } of topToVerify) {
        const shiftedResult = runMatching(cand);
        const candStats = countAlignmentStats(shiftedResult, cand);
        const finalCand =
          candStats.beamRate >= 0.45 || candStats.zAlignedFrac >= 0.45
            ? refineTransformKabsch(cand, shiftedResult, allowKabschAngle)
            : { tf: cand, res: shiftedResult, stats: candStats };

        if (finalCand.stats.weightedScore > bestStats.weightedScore + Math.max(0.5, bestStats.weightedScore * 0.005)) {
          appliedTransform = finalCand.tf;
          matchResult = finalCand.res;
          bestStats = finalCand.stats;
        }
      }
    };

    evalCandidateList(candidates, true, 3);

    // Only try 90/180/270 cardinal rotations if rot=0 (plus Kabsch refinement) failed tight XY & Z alignment
    if (
      bestStats.beamRate < 0.72 ||
      bestStats.tightFrac < 0.72 ||
      bestStats.tightColFrac < 0.72 ||
      bestStats.zAlignedFrac < 0.72
    ) {
      reportProgress(94, 'Probing cardinal 90°/180°/270° grid rotations...');
      const rotCands: Transform2DPlusZ[] = [];
      for (const rotDeg of [90, 180, 270]) {
        rotCands.push(...voteRotation3D(rotDeg, true));
      }
      evalCandidateList(rotCands, true, 2);
    }

    // If cardinal rotations still leave poor beam match or tight XY alignment, probe sub-degree 0.2° mod 90° non-cardinal Project North rotation angle
    if (
      (bestStats.beamRate < 0.70 || bestStats.tightFrac < 0.65 || bestStats.tightColFrac < 0.65) &&
      stickBeamsSample.length >= 5 &&
      finalBeamsSample.length >= 5
    ) {
      reportProgress(95, 'Solving sub-degree Project North rotation...');
      const topAnglesMod90 = (beams: ParsedIfcElement[]): number[] => {
        const bins = 450; // 0.2° resolution across 0..90°
        const angleHist = new Array<number>(bins).fill(0);
        for (const b of beams) {
          const d = elementDir(b);
          if (Math.hypot(d.x, d.y) < 0.3) continue;
          let deg = ((Math.atan2(d.y, d.x) * 180) / Math.PI) % 90;
          if (deg < 0) deg += 90;
          const idx = Math.min(bins - 1, Math.floor(deg / 0.2));
          angleHist[idx] += Math.max(1, b.lengthFt);
        }
        const sorted = angleHist
          .map((w, idx) => ({ deg: idx * 0.2 + 0.1, w }))
          .sort((a, b) => b.w - a.w);
        const peaks: number[] = [];
        for (const item of sorted) {
          if (peaks.every((p) => Math.abs(p - item.deg) > 3.0 && Math.abs(Math.abs(p - item.deg) - 90) > 3.0)) {
            peaks.push(item.deg);
            if (peaks.length >= 2) break;
          }
        }
        return peaks;
      };
      const stickPeaks = topAnglesMod90(stickBeamsSample);
      const finalPeaks = topAnglesMod90(finalBeamsSample);
      const customCands: Transform2DPlusZ[] = [];
      const triedAngles = new Set<number>();
      for (const fp of finalPeaks) {
        for (const sp of stickPeaks) {
          const baseDelta = fp - sp;
          for (const k of [0, 90, 180, 270]) {
            const r = Math.round(((baseDelta + k) % 360 + 360) % 360 * 5) / 5;
            const nearCardinal = [0, 90, 180, 270, 360].some((c) => Math.abs(r - c) <= 1.5);
            if (!nearCardinal && !triedAngles.has(r)) {
              triedAngles.add(r);
              customCands.push(...voteRotation3D(r, true));
            }
          }
        }
      }
      evalCandidateList(customCands, true, 3);
    }

    // Final rigid Kabsch polish pass if a transform was selected
    const isShiftedNow =
      Math.abs(appliedTransform.rotDeg) > 0.2 ||
      Math.hypot(appliedTransform.x, appliedTransform.y) > 0.5 ||
      Math.abs(appliedTransform.z) > 1.0;

    if (isShiftedNow) {
      const polished = refineTransformKabsch(appliedTransform, matchResult, true);
      if (polished.stats.weightedScore >= bestStats.weightedScore - 0.1) {
        appliedTransform = polished.tf;
        matchResult = polished.res;
        bestStats = polished.stats;
      }
    }
  }

  reportProgress(96, 'Computing placement, setback & beta orientation metrics...');
  const appliedOriginShift = { x: appliedTransform.x, y: appliedTransform.y, z: appliedTransform.z };
  const originShiftApplied =
    Math.abs(appliedTransform.rotDeg) > 0.2 ||
    Math.hypot(appliedOriginShift.x, appliedOriginShift.y) > 0.5 ||
    Math.abs(appliedOriginShift.z) > 1.0;
  const usedStickIds = matchResult.used;
  const elementDiffs: ElementDiffRecord[] = [];

  for (const { finalEl: fEl, stickEl: bestMatch, method } of matchResult.pairs) {
    const shiftedStickMid = applyTransform(bestMatch.midpoint, appliedTransform);
    const shiftedStickStart = applyTransform(bestMatch.start, appliedTransform);
    const shiftedStickEnd = applyTransform(bestMatch.end, appliedTransform);

    let xyDeltaIn = Math.round(dist2XY(shiftedStickMid, fEl.midpoint) * 12 * 100) / 100;
    let zDeltaIn = Math.round(Math.abs(shiftedStickMid.z - fEl.midpoint.z) * 12 * 100) / 100;
    let lengthDeltaIn = Math.round(Math.abs(bestMatch.lengthFt - fEl.lengthFt) * 12 * 100) / 100;

    if (method === 'continuous_span') {
      if (fEl.role === 'steel_column') {
        zDeltaIn = 0;
        lengthDeltaIn = 0;
      } else {
        const seg = pointToSegmentDist3D(fEl.midpoint, shiftedStickStart, shiftedStickEnd);
        xyDeltaIn = Math.round(seg.distXY * 12 * 100) / 100;
        zDeltaIn = Math.round(seg.distZ * 12 * 100) / 100;
        lengthDeltaIn = 0;
      }
    }

    const { betaDeltaDeg, comparable } = computeElementBetaDiff(
      bestMatch,
      fEl,
      originShiftApplied ? appliedTransform.rotDeg : 0
    );
    const profileMatch = normalizeProfile(bestMatch.profileName) === normalizeProfile(fEl.profileName);

    let orientationStatus: ElementDiffRecord['orientationStatus'] = comparable ? 'aligned' : 'na';
    if (comparable) {
      if (betaDeltaDeg >= 80 && betaDeltaDeg <= 100) {
        orientationStatus = 'rotated_90';
      } else if (betaDeltaDeg > 5) {
        orientationStatus = 'angular_drift';
      }
    }

    const issueFlags: string[] = [];
    if (method === 'id_or_name') issueFlags.push('Matched by ID/Name');
    else if (method === 'continuous_span') issueFlags.push('Continuous stick span / splice match');
    else if (method === 'name_fallback') issueFlags.push('Matched by Name/Mark (large shift)');
    if (xyDeltaIn > 1.5) issueFlags.push(`XY drift ${xyDeltaIn.toFixed(1)}"`);
    if (zDeltaIn > 0.5) issueFlags.push(`Z offset ${zDeltaIn.toFixed(1)}"`);
    if (lengthDeltaIn > 0.75 && method !== 'continuous_span') issueFlags.push(`Setback/cope Δ ${lengthDeltaIn.toFixed(1)}"`);
    if (!profileMatch) issueFlags.push(`Profile ${bestMatch.profileName} → ${fEl.profileName}`);
    if (orientationStatus === 'rotated_90') issueFlags.push('90° strong/weak axis flip');
    else if (orientationStatus === 'angular_drift') issueFlags.push(`β drift ${betaDeltaDeg}°`);

    elementDiffs.push({
      id: `diff-${fEl.id}`,
      stickElement: bestMatch,
      finalElement: fEl,
      matchStatus: 'matched',
      matchMethod: method,
      role: fEl.role,
      label: fEl.name,
      profileStick: bestMatch.profileName,
      profileFinal: fEl.profileName,
      profileMatch,
      xyDeltaIn,
      zDeltaIn,
      lengthDeltaIn,
      betaDeltaDeg,
      orientationStatus,
      issueFlags,
    });
  }

  for (const fEl of matchResult.unmatchedFinal) {
    elementDiffs.push({
      id: `diff-miss-${fEl.id}`,
      finalElement: fEl,
      matchStatus: 'missing_in_stick',
      role: fEl.role,
      label: fEl.name,
      profileStick: '—',
      profileFinal: fEl.profileName,
      profileMatch: false,
      xyDeltaIn: 0,
      zDeltaIn: 0,
      lengthDeltaIn: Math.round(fEl.lengthFt * 12 * 10) / 10,
      betaDeltaDeg: 0,
      orientationStatus: 'na',
      issueFlags: ['Missing from stick model'],
    });
  }

  for (const sEl of stickSteel) {
    if (!usedStickIds.has(sEl.id)) {
      elementDiffs.push({
        id: `diff-extra-${sEl.id}`,
        stickElement: sEl,
        matchStatus: 'extra_in_stick',
        role: sEl.role,
        label: sEl.name,
        profileStick: sEl.profileName,
        profileFinal: '—',
        profileMatch: false,
        xyDeltaIn: 0,
        zDeltaIn: 0,
        lengthDeltaIn: Math.round(sEl.lengthFt * 12 * 10) / 10,
        betaDeltaDeg: 0,
        orientationStatus: 'na',
        issueFlags: ['Unmatched in final 3D (possible crop bleed or extra)'],
      });
    }
  }

  // 4. Metric 4: Geometry & Placement Correctness
  const matched = elementDiffs.filter((d) => d.matchStatus === 'matched');
  const nMatched = matched.length;
  const geomMatched = matched.filter((d) => d.matchMethod !== 'name_fallback');
  const rmsPool = geomMatched.length > 0 ? geomMatched : matched;
  const nRms = rmsPool.length;

  const xyRmsIn = nRms > 0
    ? Math.sqrt(rmsPool.reduce((acc, d) => acc + d.xyDeltaIn * d.xyDeltaIn, 0) / nRms)
    : 0;
  const xyMaxDriftIn = rmsPool.reduce((m, d) => Math.max(m, d.xyDeltaIn), 0);
  const zRmsIn = nRms > 0
    ? Math.sqrt(rmsPool.reduce((acc, d) => acc + d.zDeltaIn * d.zDeltaIn, 0) / nRms)
    : 0;
  const zMaxErrorIn = rmsPool.reduce((m, d) => Math.max(m, d.zDeltaIn), 0);
  const avgLengthSetbackIn = nRms > 0
    ? rmsPool.reduce((acc, d) => acc + d.lengthDeltaIn, 0) / nRms
    : 0;
  const copesAndWorkPointsPending = rmsPool.filter((d) => d.lengthDeltaIn > 0.75).length;
  const profileExactMatchPct = nMatched > 0
    ? (matched.filter((d) => d.profileMatch).length / nMatched) * 100
    : 0;

  // Score placement: 100% if XY RMS <= 0.25" and Z RMS <= 0.25", penalize gracefully for drift
  const xyPenalty = Math.min(45, Math.max(0, (xyRmsIn - 0.25) * 3.2));
  const zPenalty = Math.min(35, Math.max(0, (zRmsIn - 0.25) * 5.0));
  const profPenalty = Math.max(0, (100 - profileExactMatchPct) * 0.35);
  const placementScorePct = nMatched > 0
    ? Math.max(15, Math.round((100 - xyPenalty - zPenalty - profPenalty) * 10) / 10)
    : 0;

  const geometry: GeometryPlacementMetrics = {
    matchedPairsCount: nMatched,
    xyRmsFt: Math.round((xyRmsIn / 12) * 1000) / 1000,
    xyRmsIn: Math.round(xyRmsIn * 100) / 100,
    xyMaxDriftIn: Math.round(xyMaxDriftIn * 100) / 100,
    zRmsFt: Math.round((zRmsIn / 12) * 1000) / 1000,
    zRmsIn: Math.round(zRmsIn * 100) / 100,
    zMaxErrorIn: Math.round(zMaxErrorIn * 100) / 100,
    avgLengthSetbackIn: Math.round(avgLengthSetbackIn * 100) / 100,
    copesAndWorkPointsPending,
    profileExactMatchPct: Math.round(profileExactMatchPct * 10) / 10,
    placementScorePct,
  };

  // 5. Metric 5: Orientation Correctness
  const orientable = matched.filter((d) => d.orientationStatus !== 'na');
  const matchedBeams = orientable.filter((d) => d.role === 'steel_beam');
  const matchedCols = matched.filter((d) => d.role === 'steel_column');
  const orientableCols = matchedCols.filter((d) => d.orientationStatus !== 'na');
  const matchedAngles = orientable.filter((d) => d.profileFinal.startsWith('L'));

  const exactAlignedCount = orientable.filter((d) => d.orientationStatus === 'aligned').length;
  const columnRotated90Count = orientableCols.filter((d) => d.orientationStatus === 'rotated_90').length;
  const columnRadialDriftCount = orientableCols.filter((d) => d.orientationStatus === 'angular_drift').length;

  const beamOrientationCorrectPct = matchedBeams.length > 0
    ? Math.round((matchedBeams.filter((d) => d.orientationStatus === 'aligned').length / matchedBeams.length) * 1000) / 10
    : 100;
  const columnBetaAngleCorrectPct = orientableCols.length > 0
    ? Math.round((orientableCols.filter((d) => d.orientationStatus === 'aligned').length / orientableCols.length) * 1000) / 10
    : 100;
  const angleLlvLlhCorrectPct = matchedAngles.length > 0
    ? Math.round((matchedAngles.filter((d) => d.orientationStatus === 'aligned').length / matchedAngles.length) * 1000) / 10
    : 100;
  const overallOrientationPct = orientable.length > 0
    ? Math.round((exactAlignedCount / orientable.length) * 1000) / 10
    : (nMatched > 0 ? 100 : 0);

  const orientation: OrientationMetrics = {
    totalChecked: orientable.length,
    exactAlignedCount,
    columnRotated90Count,
    columnRadialDriftCount,
    beamOrientationCorrectPct,
    columnBetaAngleCorrectPct,
    angleLlvLlhCorrectPct,
    overallOrientationPct,
  };

  // 6. Metric 3: Concrete & Concrete-to-Steel Interface
  const stickConcreteCount = stick.elements.filter((e) => isConcreteRole(e.role)).length;
  const finalConcreteCount = finalModel.elements.filter((e) => isConcreteRole(e.role)).length;
  const baseplatesDetected = finalModel.elements.filter(
    (e) => e.role === 'steel_plate' && (e.name.toUpperCase().includes('BP') || e.name.toUpperCase().includes('BASE'))
  ).length;

  let colBaseMatches = 0;
  let baseOffsetSum = 0;
  let checkedBaseCols = 0;
  // For multi-tier continuous Stick columns matched to several upper floor segments, compare only the lowest Final base segment
  const baseColByStickId = new Map<number, { errIn: number; fMinZ: number }>();
  for (const colDiff of matchedCols) {
    const sEl = colDiff.stickElement!;
    const fEl = colDiff.finalElement!;
    const sStartZ = applyTransform(sEl.start, appliedTransform).z;
    const sEndZ = applyTransform(sEl.end, appliedTransform).z;
    const sMinZ = Math.min(sStartZ, sEndZ);
    const fMinZ = Math.min(fEl.start.z, fEl.end.z);
    const errIn = Math.abs(sMinZ - fMinZ) * 12;
    const prev = baseColByStickId.get(sEl.id);
    if (!prev || fMinZ < prev.fMinZ) {
      baseColByStickId.set(sEl.id, { errIn, fMinZ });
    }
  }
  for (const { errIn } of baseColByStickId.values()) {
    checkedBaseCols++;
    baseOffsetSum += errIn;
    if (errIn <= 0.5) colBaseMatches++;
  }
  const avgBaseOffsetErrorIn = checkedBaseCols > 0 ? Math.round((baseOffsetSum / checkedBaseCols) * 100) / 100 : 0;

  const concreteCoverage = finalConcreteCount > 0
    ? Math.min(100, (stickConcreteCount / finalConcreteCount) * 100)
    : (stickConcreteCount > 0 ? 100 : 0);
  const baseAlignmentScore = checkedBaseCols > 0
    ? (colBaseMatches / checkedBaseCols) * 100
    : 0;
  const concreteInterfaceScorePct =
    finalConcreteCount === 0 && stickConcreteCount === 0 && checkedBaseCols === 0
      ? 0
      : Math.round((concreteCoverage * 0.45 + baseAlignmentScore * 0.55) * 10) / 10;

  const concreteInterface: ConcreteInterfaceMetrics = {
    stickConcreteCount,
    finalConcreteCount,
    drilledPiersCount: finalModel.countsByRole.concrete_pier,
    pierCapsAndFootingsCount: finalModel.countsByRole.concrete_footing,
    pedestalsAndGradeBeamsCount:
      finalModel.countsByRole.concrete_pedestal + finalModel.countsByRole.concrete_grade_beam,
    concreteWallsCount: finalModel.countsByRole.concrete_wall,
    compositeSlabsCount: finalModel.countsByRole.concrete_slab,
    baseplatesDetected,
    columnBaseElevationMatches: colBaseMatches,
    columnBaseElevationTotal: checkedBaseCols,
    avgBaseOffsetErrorIn,
    pourStopOverhangCount: finalModel.elements.filter((e) =>
      e.name.toUpperCase().includes('POUR STOP') || e.name.toUpperCase().includes('EOS')
    ).length,
    concreteInterfaceScorePct,
  };

  // 7. Auto-generated Audit RFIs / Doubts from geometry diff
  const modelALabel = detectedComparisonMode === 'model_vs_model' ? 'Model A' : 'Stick';
  const modelBLabel = detectedComparisonMode === 'model_vs_model' ? 'Model B' : 'Final 3D';
  const autoRfis: RfiDoubtItem[] = [...(options.extraRfis || [])];
  if (Math.abs(beams.stick - beams.final) > Math.max(5, beams.final * 0.2) || finalRawIfcBeam > beams.final * 1.35) {
    const reasons: string[] = [];
    const beamReclass = steelCounts.beamDiagnostics?.finalReclassifiedToPlateOrSecondary ?? 0;
    const beamAgg = steelCounts.beamDiagnostics?.finalAggregateSubParts ?? 0;
    if (beamReclass > 0) reasons.push(`${beamReclass} ${modelBLabel} IFCBEAM parts reclassified as plates/clips/stiffeners/secondary (<1.5 ft)`);
    if (beamAgg > 0) reasons.push(`${beamAgg} IFCRELAGGREGATES assembly sub-parts`);
    if (finalShortUnder4Ft > 0) reasons.push(`${finalShortUnder4Ft} short framing/embed stubs (<4 ft) in ${modelBLabel}`);
    if (stickDuplicateBeams > 0) reasons.push(`${stickDuplicateBeams} overlapping duplicate beams in ${modelALabel}`);
    if (stickMultiSpanContinuous > 0 && detectedComparisonMode === 'stick_vs_3d') reasons.push(`${stickMultiSpanContinuous} continuous multi-span stick girders split in 3D`);
    autoRfis.push({
      id: `audit-beams-${Date.now()}`,
      category: 'CONNECTION_INPUT',
      sheetRef: 'Beam Framing Count',
      summary: `Framing beam count ${beams.stick} ${modelALabel} vs ${beams.final} ${modelBLabel} (Raw IFCBEAM: ${stickRawIfcBeam} vs ${finalRawIfcBeam}). ${reasons.length ? 'Detected: ' + reasons.join('; ') + '.' : 'Verify continuous-vs-segmented spans or IFCBEAM vs IFCMEMBER export mapping.'}`,
      impact: 'Medium',
      resolved: false,
      source: 'ifc_audit',
    });
  }
  if (Math.abs(columns.stick - columns.final) > Math.max(4, columns.final * 0.2) || finalRawIfcColumn > columns.final * 1.35) {
    const colReclass = steelCounts.columnDiagnostics?.finalReclassifiedHardwareOrSecondary ?? 0;
    const colAgg = steelCounts.columnDiagnostics?.finalAggregateSubParts ?? 0;
    const reasons: string[] = [];
    if (colReclass > 0) reasons.push(`${colReclass} ${modelBLabel} IFCCOLUMN items reclassified from metadata/section as studs/anchors/plates/secondary`);
    if (finalColStacks.coLocatedDuplicates > 0) reasons.push(`${finalColStacks.coLocatedDuplicates} co-located overlapping IFCCOLUMN duplicates/wraps`);
    if (finalColStacks.stackedMultiTierSegments > 0) reasons.push(`${finalColStacks.stackedMultiTierSegments} vertical multi-tier floor splices (${stickColStacks.uniqueLines} vs ${finalColStacks.uniqueLines} unique XY column lines)`);
    if (colAgg > 0) reasons.push(`${colAgg} IFCRELAGGREGATES assembly sub-parts`);
    autoRfis.push({
      id: `audit-cols-${Date.now()}`,
      category: 'CONNECTION_INPUT',
      sheetRef: 'Column Count & Metadata Audit',
      summary: `Structural columns ${columns.stick} ${modelALabel} vs ${columns.final} ${modelBLabel} (Unique XY column lines: ${stickColStacks.uniqueLines} vs ${finalColStacks.uniqueLines}; Raw IFCCOLUMN: ${stickRawIfcColumn} vs ${finalRawIfcColumn}). ${reasons.length ? 'Detected: ' + reasons.join('; ') + '.' : 'Inspect IFC Metadata table to verify non-column families.'}`,
      impact: 'Medium',
      resolved: false,
      source: 'ifc_audit',
    });
  }
  if (originShiftApplied) {
    autoRfis.push({
      id: `audit-origin-${Date.now()}`,
      category: 'GRID_DRIFT',
      sheetRef: 'Coordinate Origin / Survey Point',
      summary: `Global coordinate alignment applied (ΔX=${appliedOriginShift.x.toFixed(2)} ft, ΔY=${appliedOriginShift.y.toFixed(2)} ft, ΔZ=${appliedOriginShift.z.toFixed(2)} ft${appliedTransform.rotDeg ? `, Rot=${appliedTransform.rotDeg}°` : ''}).`,
      impact: 'High',
      resolved: false,
      source: 'ifc_audit',
    });
  }
  if (stickSteel.length > 0 && nMatched / stickSteel.length < 0.25) {
    autoRfis.push({
      id: `audit-lowmatch-${Date.now()}`,
      category: 'GRID_DRIFT',
      sheetRef: 'Spatial Alignment',
      summary: `Only ${nMatched} of ${stickSteel.length} ${modelALabel.toLowerCase()} members matched ${modelBLabel.toLowerCase()} elements within 10 ft (${stick.lengthUnit} vs ${finalModel.lengthUnit}). Check Project North rotation or unit scaling.`,
      impact: 'High',
      resolved: false,
      source: 'ifc_audit',
    });
  }
  if (xyRmsIn > 1.0) {
    autoRfis.push({
      id: `audit-xy-${Date.now()}`,
      category: 'GRID_DRIFT',
      sheetRef: 'Master Grid',
      summary: `2D XY RMS drift is ${xyRmsIn.toFixed(2)}" (max ${xyMaxDriftIn.toFixed(1)}"). Switch from bubble centroids to dimension-chain grid solver.`,
      impact: 'High',
      resolved: false,
      source: 'ifc_audit',
    });
  }
  if (columnRotated90Count > 0) {
    autoRfis.push({
      id: `audit-beta-${Date.now()}`,
      category: 'CONNECTION_INPUT',
      sheetRef: 'Column Schedule',
      summary: `${columnRotated90Count} wide-flange columns show 90° strong/weak axis rotation mismatch (breaks moment & baseplate orientation).`,
      impact: 'High',
      resolved: false,
      source: 'ifc_audit',
    });
  }
  if (avgBaseOffsetErrorIn > 0.75) {
    autoRfis.push({
      id: `audit-tpir-${Date.now()}`,
      category: 'DATUM_SHX',
      sheetRef: 'Foundation / T/PIER',
      summary: `Column base elevations differ by avg ${avgBaseOffsetErrorIn.toFixed(2)}" from ${modelBLabel} (verify T/PIER + 1.5" grout + baseplate vs 0'-0" FF).`,
      impact: 'High',
      resolved: false,
      source: 'ifc_audit',
    });
  }

  // Bidirectional Connection & Complex 3D Part Matching (supports both Stick vs 3D and 3D vs 3D models)
  reportProgress(97, 'Matching connection plates, fasteners, welds & assemblies...');
  const hasValidGeomOrPos = (e: ParsedIfcElement) =>
    e.lengthFt > 0.01 ||
    Math.abs(e.midpoint.x) > 1e-3 ||
    Math.abs(e.midpoint.y) > 1e-3 ||
    Math.abs(e.midpoint.z) > 1e-3;

  const stickConnEls = stick.elements.filter((e) => isConnectionRole(e.role) && hasValidGeomOrPos(e));
  const finalConnsValid = finalModel.elements.filter((e) => isConnectionRole(e.role) && hasValidGeomOrPos(e));

  const stickConnShiftedPos = new Map<number, Vec3>();
  const stickConnByGlobalId = new Map<string, ParsedIfcElement[]>();
  const connGrid = new Map<string, Array<{ el: ParsedIfcElement; pos: Vec3 }>>();
  const connCrossGrid = new Map<string, Array<{ el: ParsedIfcElement; pos: Vec3 }>>();
  const usedStickConnIds = new Set<number>();
  const connCellSize = 2.5;

  for (const sc of stickConnEls) {
    const p = originShiftApplied ? applyTransform(sc.midpoint, appliedTransform) : sc.midpoint;
    stickConnShiftedPos.set(sc.id, p);

    const gid = normIdKey(sc.globalId);
    if (gid.length >= 8) {
      const arr = stickConnByGlobalId.get(gid);
      if (arr) arr.push(sc);
      else stickConnByGlobalId.set(gid, [sc]);
    }

    const cx = Math.floor(p.x / connCellSize);
    const cy = Math.floor(p.y / connCellSize);
    const cz = Math.floor(p.z / connCellSize);
    const k = `${sc.role}_${cx}_${cy}_${cz}`;
    const bucket = connGrid.get(k);
    if (bucket) bucket.push({ el: sc, pos: p });
    else connGrid.set(k, [{ el: sc, pos: p }]);

    if (sc.role === 'steel_plate' || sc.role === 'connection_assembly') {
      const ck = `${cx}_${cy}_${cz}`;
      const cBucket = connCrossGrid.get(ck);
      if (cBucket) cBucket.push({ el: sc, pos: p });
      else connCrossGrid.set(ck, [{ el: sc, pos: p }]);
    }
  }

  const findMatchingStickConn = (fe: ParsedIfcElement): ParsedIfcElement | null => {
    if (stickConnEls.length === 0) return null;

    // 1. GlobalId match within 3.0 ft spatial tolerance
    const fGid = normIdKey(fe.globalId);
    if (fGid.length >= 8) {
      const candidates = stickConnByGlobalId.get(fGid);
      if (candidates) {
        let best: ParsedIfcElement | null = null;
        let bestD = 3.0;
        for (const sc of candidates) {
          if (usedStickConnIds.has(sc.id)) continue;
          if (sc.role !== fe.role) continue;
          const sp = stickConnShiftedPos.get(sc.id)!;
          const d = dist3(sp, fe.midpoint);
          if (d <= bestD) {
            bestD = d;
            best = sc;
          }
        }
        if (best) {
          usedStickConnIds.add(best.id);
          return best;
        }
      }
    }

    // 2. Spatial + Role + Size tolerance
    const cx = Math.floor(fe.midpoint.x / connCellSize);
    const cy = Math.floor(fe.midpoint.y / connCellSize);
    const cz = Math.floor(fe.midpoint.z / connCellSize);
    const maxConnDist = Math.min(2.5, Math.max(1.25, fe.lengthFt * 0.35));
    let best: ParsedIfcElement | null = null;
    let bestDist = maxConnDist;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const cell = connGrid.get(`${fe.role}_${cx + dx}_${cy + dy}_${cz + dz}`);
          if (!cell) continue;
          for (const entry of cell) {
            if (usedStickConnIds.has(entry.el.id)) continue;
            if (fe.lengthFt > 0.3 && entry.el.lengthFt > 0.3) {
              const ratio = Math.max(fe.lengthFt, entry.el.lengthFt) / Math.min(fe.lengthFt, entry.el.lengthFt);
              if (ratio > 2.5) continue;
            }
            const d = dist3(entry.pos, fe.midpoint);
            if (d <= bestDist) {
              bestDist = d;
              best = entry.el;
            }
          }
        }
      }
    }
    if (best) {
      usedStickConnIds.add(best.id);
      return best;
    }

    // 3. Tight cross-role tolerance between IFCPLATE and proxy/assembly across Tekla vs Revit exports
    if (fe.role === 'steel_plate' || fe.role === 'connection_assembly') {
      let bestCross: ParsedIfcElement | null = null;
      let bestCrossD = 0.45;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            const cell = connCrossGrid.get(`${cx + dx}_${cy + dy}_${cz + dz}`);
            if (!cell) continue;
            for (const entry of cell) {
              if (usedStickConnIds.has(entry.el.id)) continue;
              const d = dist3(entry.pos, fe.midpoint);
              if (d <= bestCrossD) {
                bestCrossD = d;
                bestCross = entry.el;
              }
            }
          }
        }
      }
      if (bestCross) {
        usedStickConnIds.add(bestCross.id);
        return bestCross;
      }
    }

    return null;
  };

  const missingPlatesAll: ParsedIfcElement[] = [];
  const missingFastenersAll: ParsedIfcElement[] = [];
  const missingWeldsAll: ParsedIfcElement[] = [];
  const missingAssembliesAll: ParsedIfcElement[] = [];
  const matchedConnsFinal: ParsedIfcElement[] = [];
  const matchedConnsStick: ParsedIfcElement[] = [];
  const matchedConnPairIdMap = new Map<number, string>();

  for (const fc of finalConnsValid) {
    const matchedStickConn = findMatchingStickConn(fc);
    if (matchedStickConn) {
      matchedConnsFinal.push(fc);
      matchedConnsStick.push(matchedStickConn);
      matchedConnPairIdMap.set(matchedStickConn.id, `conn-diff-${fc.id}`);
    } else if (fc.role === 'steel_plate') {
      missingPlatesAll.push(fc);
    } else if (fc.role === 'connection_fastener') {
      missingFastenersAll.push(fc);
    } else if (fc.role === 'connection_weld') {
      missingWeldsAll.push(fc);
    } else if (fc.role === 'connection_assembly') {
      missingAssembliesAll.push(fc);
    }
  }

  const extraConnsStick = stickConnEls.filter((sc) => !usedStickConnIds.has(sc.id));

  const missingConnsValidCount =
    missingPlatesAll.length +
    missingFastenersAll.length +
    missingWeldsAll.length +
    missingAssembliesAll.length;

  connections.matchedConnectionsCount = matchedConnsFinal.length;
  connections.extraConnectionsCount = extraConnsStick.length;
  if (detectedComparisonMode === 'model_vs_model') {
    connectionsMissingCount = missingConnsValidCount;
    const connDenom = Math.max(1, finalConnsValid.length);
    const connRecallPct =
      finalConnsValid.length > 0
        ? Math.min(100, (matchedConnsFinal.length / connDenom) * 100)
        : extraConnsStick.length > 0
        ? 0
        : 100;
    connectionReadinessPct = Math.round(connRecallPct * 10) / 10;
    connections.connectionsMissingCount = connectionsMissingCount;
    connections.connectionReadinessPct = connectionReadinessPct;
  }

  // 8. Completion Score Calculation
  const idealStickCeilingPct = detectedComparisonMode === 'model_vs_model' ? 100 : 96.5;
  const stickModelFidelityPct = Math.round(
    (primaryRecallPct * 0.30 +
      placementScorePct * 0.35 +
      overallOrientationPct * 0.25 +
      profileExactMatchPct * 0.10) *
      10
  ) / 10;

  // Overall 3D Fabrication / Alignment Completion (Framing + Connections + Concrete Interface + Secondary Steel)
  const connCompletion =
    detectedComparisonMode === 'model_vs_model'
      ? finalConnsValid.length > 0
        ? Math.min(100, (matchedConnsFinal.length / finalConnsValid.length) * 100)
        : extraConnsStick.length > 0
        ? 0
        : 100
      : totalFinalConnections > 0
      ? Math.min(100, (stickConnCount / totalFinalConnections) * 100)
      : 100;
  const overall3dCompletionPct = Math.round(
    (allSteelRecallPct * 0.24 +
      placementScorePct * 0.24 +
      overallOrientationPct * 0.16 +
      concreteInterfaceScorePct * 0.16 +
      connCompletion * 0.20) *
      10
  ) / 10;

  const completion: CompletionBreakdown = {
    stickModelFidelityPct,
    overall3dCompletionPct,
    idealStickCeilingPct,
    gapToIdealStickPct: Math.max(0, Math.round((idealStickCeilingPct - stickModelFidelityPct) * 10) / 10),
    gapToFinal3dPct: Math.max(0, Math.round((100 - overall3dCompletionPct) * 10) / 10),
    dimensionsAndPlacementWeightPct: placementScorePct,
    orientationWeightPct: overallOrientationPct,
    steelCountWeightPct: allSteelRecallPct,
    connectionsWeightPct: Math.round(connCompletion * 10) / 10,
    concreteInterfaceWeightPct: concreteInterfaceScorePct,
  };

  const pickCanvasSample = (els: ParsedIfcElement[], max = 450) => {
    const framing = els.filter(
      (e) =>
        isPrimarySteelRole(e.role) ||
        e.role === 'secondary_steel' ||
        e.role === 'concrete_pier' ||
        e.role === 'concrete_footing'
    );
    const chosen = framing.length > 0 ? framing : els;
    return chosen.slice(0, max);
  };

  const stickSampleRaw = pickCanvasSample(stick.elements, 450);
  const shiftedStickSample = originShiftApplied
    ? stickSampleRaw.map((el) => ({
        ...el,
        start: applyTransform(el.start, appliedTransform),
        end: applyTransform(el.end, appliedTransform),
        midpoint: applyTransform(el.midpoint, appliedTransform),
      }))
    : stickSampleRaw;

  // Keep all metrics exact over 100% of elements, and build balanced compactDiffs (up to 2,500 rows)
  // so missing columns, missing beams, orientation flips, and aligned pairs are all represented
  const compactDiffs = elementDiffs.length > 2500
    ? [
        ...elementDiffs.filter((d) => d.orientationStatus === 'rotated_90').slice(0, 300),
        ...elementDiffs.filter((d) => d.matchStatus === 'missing_in_stick' && d.role === 'steel_column').slice(0, 600),
        ...elementDiffs.filter((d) => d.matchStatus === 'missing_in_stick' && d.role === 'steel_beam').slice(0, 600),
        ...elementDiffs.filter((d) => d.matchStatus === 'missing_in_stick' && d.role !== 'steel_column' && d.role !== 'steel_beam').slice(0, 300),
        ...elementDiffs.filter((d) => d.matchStatus === 'matched' && d.issueFlags.length > 0 && d.orientationStatus !== 'rotated_90').slice(0, 350),
        ...elementDiffs.filter((d) => d.matchStatus === 'extra_in_stick').slice(0, 150),
        ...elementDiffs.filter((d) => d.matchStatus === 'matched' && d.issueFlags.length === 0 && d.orientationStatus !== 'rotated_90').slice(0, 200),
      ]
    : elementDiffs;

  reportProgress(98, 'Assembling 3D comparison viewer & IFC metadata inventory...');
  // Build dedicated 3D Viewer payload prioritizing Final 3D elements missing in Stick
  const missingColsAll = matchResult.unmatchedFinal.filter((e) => e.role === 'steel_column');
  const missingBeamsAll = matchResult.unmatchedFinal.filter((e) => e.role === 'steel_beam');
  const missingBracesAll = matchResult.unmatchedFinal.filter((e) => e.role === 'steel_brace');
  const missingSecondaryAll = matchResult.unmatchedFinal.filter((e) => e.role === 'secondary_steel');
  const extraStickAll = stickSteel.filter((sEl) => !usedStickIds.has(sEl.id));

  let matchedByIdOrName = 0;
  let matchedByTolerantGeom = 0;
  let matchedByContinuousSpan = 0;
  let coveredColumnSegments = 0;
  for (const p of matchResult.pairs) {
    if (p.method === 'id_or_name' || p.method === 'name_fallback') matchedByIdOrName++;
    else if (p.method === 'spatial_tolerant') matchedByTolerantGeom++;
    else if (p.method === 'continuous_span') {
      matchedByContinuousSpan++;
      if (p.finalEl.role === 'steel_column') coveredColumnSegments++;
    }
  }

  const matchedStickUnique = stickSteel.filter((sEl) => usedStickIds.has(sEl.id));

  const FRAMING_VIEWER_CAP = 100000;
  const EXTRA_STICK_CAP = 60000;
  const CONCRETE_VIEWER_CAP = 20000;
  const PLATES_VIEWER_CAP = 100000;
  const FASTENERS_VIEWER_CAP = 150000;
  const WELDS_VIEWER_CAP = 60000;
  const ASSEMBLIES_VIEWER_CAP = 60000;
  const MATCHED_CONNS_VIEWER_CAP = 100000;

  const finalConcreteAll = finalModel.elements.filter((e) => isConcreteRole(e.role));

  const viewerTotalFraming =
    missingColsAll.length +
    missingBeamsAll.length +
    missingBracesAll.length +
    missingSecondaryAll.length +
    matchResult.pairs.length +
    matchedStickUnique.length +
    extraStickAll.length;

  const strideSample = <T,>(items: T[], maxCount: number): T[] => {
    if (items.length <= maxCount) return items;
    const step = items.length / maxCount;
    const out: T[] = [];
    for (let i = 0; i < maxCount; i++) {
      out.push(items[Math.floor(i * step)]);
    }
    return out;
  };

  const toViewerMember = (
    el: ParsedIfcElement,
    matchStatus: ViewerMatchStatus,
    diffId?: string,
    applyShift = false,
    matchMethod?: MatchMethod
  ): ViewerMember => {
    const pStart = applyShift && originShiftApplied ? applyTransform(el.start, appliedTransform) : el.start;
    const pEnd = applyShift && originShiftApplied ? applyTransform(el.end, appliedTransform) : el.end;
    const betaAngleDeg =
      applyShift && originShiftApplied && el.role === 'steel_column' && Math.abs(appliedTransform.rotDeg) > 0.2
        ? (((el.betaAngleDeg + appliedTransform.rotDeg) % 360) + 360) % 360
        : el.betaAngleDeg;
    const subCategory = classifySteelSubCategory({
      role: el.role,
      ifcClass: el.ifcClass,
      name: el.name,
      profileName: el.profileName,
      profileType: el.profileType,
      predefinedType: el.predefinedType,
      objectType: el.objectType,
      typeName: el.typeName,
      classificationReason: el.classificationReason,
      lengthFt: el.lengthFt,
      start: pStart,
      end: pEnd,
    }) ?? undefined;
    const shiftedWebVec =
      applyShift && originShiftApplied && el.webVector
        ? applyDirTransform(el.webVector, appliedTransform.rotDeg)
        : el.webVector;
    const shiftedPreciseParts =
      el.preciseParts && (!applyShift || !originShiftApplied)
        ? el.preciseParts
        : el.preciseParts
        ? el.preciseParts.map((part) => {
            if (part.kind === 'cylinder') {
              return {
                ...part,
                start: applyTransform(part.start, appliedTransform),
                end: applyTransform(part.end, appliedTransform),
              };
            }
            if (part.kind === 'oriented_box') {
              return {
                ...part,
                center: applyTransform(part.center, appliedTransform),
                xAxis: applyDirTransform(part.xAxis, appliedTransform.rotDeg),
                yAxis: applyDirTransform(part.yAxis, appliedTransform.rotDeg),
                zAxis: applyDirTransform(part.zAxis, appliedTransform.rotDeg),
              };
            }
            if (part.kind === 'extruded_polygon') {
              return {
                ...part,
                start: applyTransform(part.start, appliedTransform),
                end: applyTransform(part.end, appliedTransform),
                xAxis: applyDirTransform(part.xAxis, appliedTransform.rotDeg),
                yAxis: applyDirTransform(part.yAxis, appliedTransform.rotDeg),
              };
            }
            const nextPos: number[] = [];
            for (let idx = 0; idx < part.positions.length; idx += 3) {
              const tp = applyTransform(
                { x: part.positions[idx], y: part.positions[idx + 1], z: part.positions[idx + 2] },
                appliedTransform
              );
              nextPos.push(tp.x, tp.y, tp.z);
            }
            return { ...part, positions: nextPos };
          })
        : undefined;
    return {
      id: `${matchStatus}-${el.id}`,
      ifcId: el.id,
      ifcClass: el.ifcClass,
      role: el.role,
      subCategory,
      name: el.name,
      profileName: el.profileName,
      profileType: el.profileType,
      profileDepthIn: el.profileDepthIn,
      profileWidthIn: el.profileWidthIn,
      levelName: el.levelName,
      predefinedType: el.predefinedType,
      objectType: el.objectType,
      typeName: el.typeName,
      start: pStart,
      end: pEnd,
      lengthFt: el.lengthFt,
      betaAngleDeg,
      webVector: shiftedWebVec,
      matchStatus,
      matchMethod,
      classificationReason: el.classificationReason,
      diffId,
      preciseParts: shiftedPreciseParts,
    };
  };

  const vmMissingCols = strideSample(missingColsAll, FRAMING_VIEWER_CAP).map((e) =>
    toViewerMember(e, 'missing_in_stick', `diff-miss-${e.id}`)
  );
  const vmMissingBeams = strideSample(missingBeamsAll, FRAMING_VIEWER_CAP).map((e) =>
    toViewerMember(e, 'missing_in_stick', `diff-miss-${e.id}`)
  );
  const vmMissingOtherFraming = strideSample(
    [...missingBracesAll, ...missingSecondaryAll],
    EXTRA_STICK_CAP
  ).map((e) => toViewerMember(e, 'missing_in_stick', `diff-miss-${e.id}`));
  const vmMatchedFinal = strideSample(matchResult.pairs, FRAMING_VIEWER_CAP).map((p) =>
    toViewerMember(p.finalEl, 'matched_final', `diff-${p.finalEl.id}`, false, p.method)
  );
  // Emit each matched Stick element once (avoid duplicating continuous Stick girders/columns)
  const stickToFinalDiffId = new Map<number, { diffId: string; method: MatchMethod }>(
    matchResult.extraStickLinks
  );
  for (const p of matchResult.pairs) {
    if (!stickToFinalDiffId.has(p.stickEl.id)) {
      stickToFinalDiffId.set(p.stickEl.id, { diffId: `diff-${p.finalEl.id}`, method: p.method });
    }
  }
  const vmMatchedStick = strideSample(matchedStickUnique, FRAMING_VIEWER_CAP).map((sEl) => {
    const link = stickToFinalDiffId.get(sEl.id);
    return toViewerMember(sEl, 'matched_stick', link?.diffId, true, link?.method);
  });
  const vmExtraStick = strideSample(extraStickAll, EXTRA_STICK_CAP).map((e) =>
    toViewerMember(e, 'extra_in_stick', `diff-extra-${e.id}`, true)
  );

  const viewerRenderedFraming =
    vmMissingCols.length +
    vmMissingBeams.length +
    vmMissingOtherFraming.length +
    vmMatchedFinal.length +
    vmMatchedStick.length +
    vmExtraStick.length;

  const missingSummary: MissingElementsSummary = {
    columns: missingColsAll.length,
    beams: missingBeamsAll.length,
    braces: missingBracesAll.length,
    secondarySteel: missingSecondaryAll.length,
    plates: missingPlatesAll.length,
    fasteners: missingFastenersAll.length,
    welds: missingWeldsAll.length,
    assembliesAndComplex: missingAssembliesAll.length,
    totalMissingFraming:
      missingColsAll.length + missingBeamsAll.length + missingBracesAll.length + missingSecondaryAll.length,
    totalMissingConnections:
      missingPlatesAll.length +
      missingFastenersAll.length +
      missingWeldsAll.length +
      missingAssembliesAll.length,
    matchedFraming: matchResult.pairs.length,
    matchedStickFraming: matchedStickUnique.length,
    extraInStick: extraStickAll.length,
    matchedConnections: matchedConnsFinal.length,
    extraConnections: extraConnsStick.length,
    viewerRenderedFraming,
    viewerTotalFraming,
    truncatedInViewer:
      viewerRenderedFraming < viewerTotalFraming ||
      missingPlatesAll.length > PLATES_VIEWER_CAP ||
      missingFastenersAll.length > FASTENERS_VIEWER_CAP ||
      missingWeldsAll.length > WELDS_VIEWER_CAP ||
      missingAssembliesAll.length > ASSEMBLIES_VIEWER_CAP ||
      matchedConnsStick.length > MATCHED_CONNS_VIEWER_CAP ||
      extraConnsStick.length > EXTRA_STICK_CAP,
    matchedByIdOrName,
    matchedByTolerantGeom,
    matchedByContinuousSpan,
    coveredColumnSegments,
  };

  const viewerMembers: ViewerMember[] = [
    ...vmMissingCols,
    ...vmMissingBeams,
    ...vmMissingOtherFraming,
    ...strideSample(missingPlatesAll, PLATES_VIEWER_CAP).map((e) => toViewerMember(e, 'missing_in_stick')),
    ...strideSample(missingFastenersAll, FASTENERS_VIEWER_CAP).map((e) => toViewerMember(e, 'missing_in_stick')),
    ...strideSample(missingWeldsAll, WELDS_VIEWER_CAP).map((e) => toViewerMember(e, 'missing_in_stick')),
    ...strideSample(missingAssembliesAll, ASSEMBLIES_VIEWER_CAP).map((e) => toViewerMember(e, 'missing_in_stick')),
    ...vmMatchedFinal,
    ...vmMatchedStick,
    ...strideSample(matchedConnsFinal, MATCHED_CONNS_VIEWER_CAP).map((e) =>
      toViewerMember(e, 'matched_final', `conn-diff-${e.id}`)
    ),
    ...strideSample(matchedConnsStick, MATCHED_CONNS_VIEWER_CAP).map((e) =>
      toViewerMember(e, 'matched_stick', matchedConnPairIdMap.get(e.id), true)
    ),
    ...vmExtraStick,
    ...strideSample(extraConnsStick, EXTRA_STICK_CAP).map((e) =>
      toViewerMember(e, 'extra_in_stick', `diff-extra-${e.id}`, true)
    ),
    ...strideSample(finalConcreteAll, CONCRETE_VIEWER_CAP).map((e) => toViewerMember(e, 'concrete_context')),
  ];

  const reconciliation: ExtractionReconciliation = {
    stickRawClassCounts: stick.rawClassCounts || {},
    finalRawClassCounts: finalModel.rawClassCounts || {},
    stickSkippedClassCounts: stick.skippedClassCounts || {},
    finalSkippedClassCounts: finalModel.skippedClassCounts || {},
    stickTotalParsed: stick.elements.length,
    finalTotalParsed: finalModel.elements.length,
    stickZeroGeomCount: stick.zeroGeomCount || 0,
    finalZeroGeomCount: finalModel.zeroGeomCount || 0,
    stickFramingTotal: stickSteel.length,
    stickFramingMatched: matchedStickUnique.length,
    stickFramingExtra: extraStickAll.length,
    finalFramingTotal: finalSteel.length,
    finalFramingMatched: matchResult.pairs.length,
    finalFramingMissing: matchResult.unmatchedFinal.length,
    finalConnectionsTotal: finalConnsValid.length,
    finalConnectionsMissing: missingSummary.totalMissingConnections,
    finalConcreteTotal: finalConcreteAll.length,
    stickMinZFt: stickZBounds.minZ,
    stickMaxZFt: stickZBounds.maxZ,
    finalMinZFt: finalZBounds.minZ,
    finalMaxZFt: finalZBounds.maxZ,
    appliedShiftXFt: Math.round(appliedOriginShift.x * 100) / 100,
    appliedShiftYFt: Math.round(appliedOriginShift.y * 100) / 100,
    appliedShiftZFt: Math.round(appliedOriginShift.z * 100) / 100,
    appliedRotDeg: Math.round(appliedTransform.rotDeg * 10) / 10,
  };

  // Aggregate IFC metadata inventory across 100% of elements for user inspection & live re-classification
  const groupAcc = new Map<
    string,
    {
      groupKey: string;
      ifcClass: string;
      familyLabel: string;
      profileName: string;
      predefinedType: string;
      materialLabel: string;
      lenSum: number;
      lenCount: number;
      crossSectionLabel: string;
      loadBearing: 'TRUE' | 'FALSE' | 'UNSPECIFIED';
      sampleMetadata: string;
      stickCount: number;
      finalCount: number;
      assignedRole: ElementRole;
      classificationReason: string;
    }
  >();

  const accumulateGroups = (els: ParsedIfcElement[], side: 'stick' | 'final') => {
    for (const el of els) {
      const familyLabel = (el.typeName || el.objectType || el.profileName || el.name || el.ifcClass).slice(0, 48);
      const key = el.metadataGroupKey || `${el.ifcClass}||${familyLabel}||${el.profileName}||${el.role}`;
      let rec = groupAcc.get(key);
      if (!rec) {
        const csLabel =
          el.localMinDimIn && el.localMidDimIn
            ? `${el.localMinDimIn.toFixed(1)}" × ${el.localMidDimIn.toFixed(1)}"`
            : el.profileWidthIn > 0 && el.profileDepthIn > 0
            ? `${el.profileWidthIn.toFixed(1)}" × ${el.profileDepthIn.toFixed(1)}"`
            : el.profileType;

        const metaSnippets: string[] = [];
        if (el.levelName) metaSnippets.push(`Level: ${el.levelName}`);
        if (el.aggregateParentType) metaSnippets.push(`Parent: ${el.aggregateParentType}${el.aggregateParentName ? `(${el.aggregateParentName})` : ''}`);
        if (el.groupName) metaSnippets.push(`Group: ${el.groupName}`);
        for (const pk of ['Category', 'Family', 'Structural Usage', 'Usage', 'Class', 'Phase', 'Reference']) {
          if (el.properties[pk] !== undefined) {
            metaSnippets.push(`${pk}: ${String(el.properties[pk]).slice(0, 24)}`);
          }
          if (metaSnippets.length >= 3) break;
        }

        rec = {
          groupKey: key,
          ifcClass: el.ifcClass,
          familyLabel,
          profileName: el.profileName,
          predefinedType: el.predefinedType || '—',
          materialLabel: el.materialLabel || el.material,
          lenSum: 0,
          lenCount: 0,
          crossSectionLabel: csLabel,
          loadBearing: el.loadBearing || 'UNSPECIFIED',
          sampleMetadata: metaSnippets.join(' · ') || el.description || el.objectType || '—',
          stickCount: 0,
          finalCount: 0,
          assignedRole: el.role,
          classificationReason: el.classificationReason || el.role,
        };
        groupAcc.set(key, rec);
      }
      if (side === 'stick') rec.stickCount++;
      else rec.finalCount++;
      if (el.lengthFt > 0) {
        rec.lenSum += el.lengthFt;
        rec.lenCount++;
      }
    }
  };

  accumulateGroups(stick.elements, 'stick');
  accumulateGroups(finalModel.elements, 'final');

  const metadataGroups: MetadataGroupSummary[] = [...groupAcc.values()]
    .sort((a, b) => b.stickCount + b.finalCount - (a.stickCount + a.finalCount))
    .slice(0, 300)
    .map((g) => ({
      groupKey: g.groupKey,
      ifcClass: g.ifcClass,
      familyLabel: g.familyLabel,
      profileName: g.profileName,
      predefinedType: g.predefinedType,
      materialLabel: g.materialLabel,
      avgLengthFt: g.lenCount > 0 ? Math.round((g.lenSum / g.lenCount) * 100) / 100 : 0,
      crossSectionLabel: g.crossSectionLabel,
      loadBearing: g.loadBearing,
      sampleMetadata: g.sampleMetadata,
      stickCount: g.stickCount,
      finalCount: g.finalCount,
      assignedRole: g.assignedRole,
      defaultRole: g.assignedRole,
      classificationReason: g.classificationReason,
    }));

  return {
    id: `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    projectName: options.projectName,
    projectCode: options.projectCode,
    createdAt: new Date().toISOString(),
    sourceType: options.sourceType || 'uploaded_ifc',
    comparisonMode: detectedComparisonMode,
    stickFileName: stick.fileName,
    finalFileName: finalModel.fileName,
    pdfSheetNames: options.pdfSheetNames || [],
    notes:
      options.notes ||
      (originShiftApplied
        ? `Auto-aligned global origin offset (ΔX=${appliedOriginShift.x.toFixed(1)}', ΔY=${appliedOriginShift.y.toFixed(1)}', ΔZ=${appliedOriginShift.z.toFixed(1)}') · ${nMatched} matched pairs.`
        : ''),
    steelCounts,
    connections,
    concreteInterface,
    geometry,
    orientation,
    completion,
    elementDiffs: compactDiffs,
    rfiDoubts: autoRfis,
    stickElementsSample: shiftedStickSample,
    finalElementsSample: pickCanvasSample(finalModel.elements, 450),
    gridAxes: finalModel.gridAxes.length > 0 ? finalModel.gridAxes : stick.gridAxes,
    metadataGroups,
    viewerMembers,
    missingSummary,
    reconciliation,
  };
}

export function recomputeReportWithMetadataOverrides(
  report: ProjectComparisonReport,
  metadataOverrides: Record<string, ElementRole>
): ProjectComparisonReport {
  if (!report.metadataGroups || report.metadataGroups.length === 0) return report;

  const updatedGroups = report.metadataGroups.map((g) => ({
    ...g,
    assignedRole: metadataOverrides[g.groupKey] || g.defaultRole,
  }));

  const zeroCounts = (): Record<ElementRole, number> => ({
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
  });

  const stickCounts = zeroCounts();
  const finalCounts = zeroCounts();
  for (const g of updatedGroups) {
    stickCounts[g.assignedRole] += g.stickCount;
    finalCounts[g.assignedRole] += g.finalCount;
  }

  const beams = { stick: stickCounts.steel_beam, final: finalCounts.steel_beam };
  const columns = { stick: stickCounts.steel_column, final: finalCounts.steel_column };
  const bracesAndMembers = { stick: stickCounts.steel_brace, final: finalCounts.steel_brace };
  const plates = { stick: stickCounts.steel_plate, final: finalCounts.steel_plate };
  const secondarySteel = { stick: stickCounts.secondary_steel, final: finalCounts.secondary_steel };

  const totalPrimaryStick = beams.stick + columns.stick + bracesAndMembers.stick;
  const totalPrimaryFinal = beams.final + columns.final + bracesAndMembers.final;
  const totalAllStick = totalPrimaryStick + plates.stick + secondarySteel.stick;
  const totalAllFinal = totalPrimaryFinal + plates.final + secondarySteel.final;

  const primaryRecallPct = totalPrimaryFinal > 0
    ? Math.min(100, Math.round((totalPrimaryStick / totalPrimaryFinal) * 1000) / 10)
    : 100;
  const allSteelRecallPct = totalAllFinal > 0
    ? Math.min(100, Math.round((totalAllStick / totalAllFinal) * 1000) / 10)
    : 100;

  const stickConnCount =
    stickCounts.connection_fastener +
    stickCounts.connection_weld +
    stickCounts.connection_assembly +
    stickCounts.steel_plate;
  const finalFastenersAndBolts = finalCounts.connection_fastener;
  const finalWelds = finalCounts.connection_weld;
  const finalGussetsAndPlates = finalCounts.steel_plate;
  const finalAssemblies = finalCounts.connection_assembly;
  const totalFinalConnections =
    finalFastenersAndBolts + finalWelds + finalGussetsAndPlates + finalAssemblies;
  const is3dVs3d = report.comparisonMode === 'model_vs_model';
  const connectionsMissingCount = is3dVs3d
    ? Math.max(0, totalFinalConnections - (report.connections.matchedConnectionsCount ?? 0))
    : Math.max(0, totalFinalConnections - stickConnCount);

  const connectionReadinessPct = is3dVs3d
    ? totalFinalConnections > 0
      ? Math.min(
          100,
          Math.round(((report.connections.matchedConnectionsCount ?? 0) / totalFinalConnections) * 1000) / 10
        )
      : 100
    : totalFinalConnections === 0
    ? 100
    : Math.min(
        100,
        Math.round(
          ((stickConnCount === 0 ? 35 : 20) +
            Math.min(40, primaryRecallPct * 0.4) +
            (report.connections.momentFlagsDetected > 0 || report.connections.shearStudsDetected > 0 ? 25 : 5)) *
            10
        ) / 10
      );

  const stickConcreteCount =
    stickCounts.concrete_pier +
    stickCounts.concrete_footing +
    stickCounts.concrete_pedestal +
    stickCounts.concrete_grade_beam +
    stickCounts.concrete_slab +
    stickCounts.concrete_wall;
  const finalConcreteCount =
    finalCounts.concrete_pier +
    finalCounts.concrete_footing +
    finalCounts.concrete_pedestal +
    finalCounts.concrete_grade_beam +
    finalCounts.concrete_slab +
    finalCounts.concrete_wall;

  const baseMatches = report.concreteInterface.columnBaseElevationMatches;
  const baseTotal = report.concreteInterface.columnBaseElevationTotal;
  const baseAlignmentScore = baseTotal > 0 ? (baseMatches / baseTotal) * 100 : 0;
  const concreteCoverage = finalConcreteCount > 0
    ? Math.min(100, (stickConcreteCount / finalConcreteCount) * 100)
    : (stickConcreteCount > 0 ? 100 : 0);
  const concreteInterfaceScorePct =
    finalConcreteCount === 0 && stickConcreteCount === 0 && baseTotal === 0
      ? 0
      : Math.round((concreteCoverage * 0.45 + baseAlignmentScore * 0.55) * 10) / 10;

  const stickModelFidelityPct = Math.round(
    (primaryRecallPct * 0.30 +
      report.geometry.placementScorePct * 0.35 +
      report.orientation.overallOrientationPct * 0.25 +
      report.geometry.profileExactMatchPct * 0.10) *
      10
  ) / 10;

  const connCompletion = is3dVs3d
    ? totalFinalConnections > 0
      ? Math.min(100, ((report.connections.matchedConnectionsCount ?? 0) / totalFinalConnections) * 100)
      : 100
    : totalFinalConnections > 0
    ? Math.min(100, (stickConnCount / totalFinalConnections) * 100)
    : 100;
  const overall3dCompletionPct = Math.round(
    (allSteelRecallPct * 0.24 +
      report.geometry.placementScorePct * 0.24 +
      report.orientation.overallOrientationPct * 0.16 +
      concreteInterfaceScorePct * 0.16 +
      connCompletion * 0.20) *
      10
  ) / 10;

  return {
    ...report,
    metadataOverrides,
    metadataGroups: updatedGroups,
    steelCounts: {
      ...report.steelCounts,
      beams,
      columns,
      bracesAndMembers,
      plates,
      secondarySteel,
      totalPrimarySteel: { stick: totalPrimaryStick, final: totalPrimaryFinal },
      totalAllSteel: { stick: totalAllStick, final: totalAllFinal },
      primaryRecallPct,
      allSteelRecallPct,
    },
    connections: {
      ...report.connections,
      stickConnectionsCount: stickConnCount,
      stickZeroBaselinePass: stickConnCount === 0,
      finalFastenersAndBolts,
      finalWelds,
      finalGussetsAndPlates,
      finalAssemblies,
      totalFinalConnections,
      connectionsMissingCount,
      connectionReadinessPct,
    },
    concreteInterface: {
      ...report.concreteInterface,
      stickConcreteCount,
      finalConcreteCount,
      drilledPiersCount: finalCounts.concrete_pier,
      pierCapsAndFootingsCount: finalCounts.concrete_footing,
      pedestalsAndGradeBeamsCount: finalCounts.concrete_pedestal + finalCounts.concrete_grade_beam,
      concreteWallsCount: finalCounts.concrete_wall,
      compositeSlabsCount: finalCounts.concrete_slab,
      concreteInterfaceScorePct,
    },
    completion: {
      ...report.completion,
      stickModelFidelityPct,
      overall3dCompletionPct,
      gapToIdealStickPct: Math.max(0, Math.round((report.completion.idealStickCeilingPct - stickModelFidelityPct) * 10) / 10),
      gapToFinal3dPct: Math.max(0, Math.round((100 - overall3dCompletionPct) * 10) / 10),
      steelCountWeightPct: allSteelRecallPct,
      connectionsWeightPct: Math.round(connCompletion * 10) / 10,
      concreteInterfaceWeightPct: concreteInterfaceScorePct,
    },
  };
}
