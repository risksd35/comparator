import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  Box,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Eye,
  Grid3X3,
  Layers,
  Maximize2,
  Minimize2,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type { PreciseShapePart, ViewerMember } from '../types/ifcReview';
import {
  classifySteelSubCategory,
  getSubCategoryShortLabel,
  type SteelSubCategory,
} from '../engine/steelTaxonomy';
import { hasProjectIfcSource, loadProjectIfcText } from '../engine/ifcFileRegistry';
import { extractPreciseElementShape, type AppliedShiftTransform } from '../engine/ifcPreciseGeometry';

export type IsolationMode = 'missing_only' | 'missing_plus_ghost' | 'full_overlay' | 'final_vs_stick_overlay';
export type CameraPreset = 'iso' | 'plan' | 'front' | 'side';
export type ProfileShapeMode = 'boxes' | 'profiles';
export type ProfileShapeKind =
  | 'box'
  | 'i_shape'
  | 'hss_rect'
  | 'round'
  | 'angle'
  | 'channel'
  | 'tee'
  | 'bolt_hex';

export interface RoleVisibility {
  columns: boolean;
  beams: boolean;
  braces: boolean;
  secondary: boolean;
  plates: boolean;
  fasteners: boolean;
  welds: boolean;
  assemblies: boolean;
  concrete: boolean;
}

export interface OverlayVisibility {
  matchedFinal: boolean;
  matchedStick: boolean;
  missingFinal: boolean;
  extraStick: boolean;
}

interface IfcMissingViewer3DProps {
  projectId?: string;
  appliedShift?: AppliedShiftTransform;
  comparisonMode?: 'stick_vs_3d' | 'model_vs_model';
  members: ViewerMember[];
  gridAxes: { label: string; axis: 'U' | 'V'; coordFt: number }[];
  isolationMode: IsolationMode;
  roleVisibility: RoleVisibility;
  selectedSubCategories?: Set<SteelSubCategory>;
  overlayVisibility?: OverlayVisibility;
  shapeMode?: ProfileShapeMode;
  onShapeModeChange?: (mode: ProfileShapeMode) => void;
  preciseSelected?: boolean;
  onPreciseSelectedChange?: (precise: boolean) => void;
  onPreciseStatsChange?: (stats: { partCount: number; source: 'native_ifc' | 'parsed_cache' | 'envelope'; loading: boolean } | null) => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  selectedMemberId: string | null;
  onSelectMember: (member: ViewerMember | null) => void;
  focusRequestTick: number;
}

// Color palette engineered for unmistakable framing vs connection differentiation on dark drafting background
const COLORS = {
  missingColumn: 0x06b6d4, // Electric Cyan — Extra Columns in Final 3D
  missingBeam: 0xf43f5e, // Crimson Coral — Extra Beams in Final 3D
  missingBrace: 0xa855f7, // Vivid Violet — Extra Braces
  missingSecondary: 0xfb923c, // Warm Orange — Secondary / Kickers / Bridging
  missingPlate: 0x10b981, // Emerald — Plates / Gussets / Baseplates
  missingFastener: 0xfbbf24, // Luminous Amber-Yellow — Bolts / Studs / Fasteners
  missingWeld: 0xec4899, // Magenta — Welds
  missingAssembly: 0x6366f1, // Electric Indigo — Complex Parts / Discrete Accessories / Assemblies
  matchedFinalGhost: 0x64748b, // Muted Slate — Matched Final 3D context
  matchedStick: 0xf59e0b, // Amber — Stick Model
  extraInStick: 0x84cc16, // Lime — Unmatched Stick members
  concrete: 0x475569, // Deep Slate — Concrete Piers / Slabs
  selected: 0xfacc15, // High-visibility Gold selection highlight
} as const;

// Reusable module-scope math objects (Zero GC in build/render paths)
const _pStart = new THREE.Vector3();
const _pEnd = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _upY = new THREE.Vector3(0, 1, 0);
const _axisX = new THREE.Vector3(1, 0, 0);
const _orthoX = new THREE.Vector3();
const _orthoZ = new THREE.Vector3();
const _rotMat = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _twistQuat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();
const _camGoalUp = new THREE.Vector3(0, 1, 0);

function inferMemberShapeKind(m: ViewerMember): ProfileShapeKind {
  if (m.role === 'connection_fastener') return 'bolt_hex';
  if (
    m.role === 'steel_plate' ||
    m.role === 'connection_weld' ||
    m.role === 'connection_assembly' ||
    m.role.startsWith('concrete_')
  ) {
    return 'box';
  }

  if (m.profileType) {
    switch (m.profileType) {
      case 'I-Shape':
        return 'i_shape';
      case 'HSS-Rect':
        return 'hss_rect';
      case 'HSS-Round':
      case 'Round-Bar':
        return 'round';
      case 'L-Angle':
        return 'angle';
      case 'C-Channel':
        return 'channel';
      case 'T-Shape':
        return 'tee';
      case 'Plate':
        return 'box';
      default:
        break;
    }
  }

  const raw = (m.profileName || '').trim().toUpperCase();
  const label = `${m.name || ''} ${m.ifcClass || ''} ${m.objectType || ''} ${m.typeName || ''}`.toUpperCase();

  if (/^(PL|PLATE|PLT|FB|FLT|SHEET)\b/i.test(raw) || m.ifcClass === 'IFCPLATE') return 'box';
  if (/BOLT|ANCHOR|STUD|SCREW|WASHER|NUT/.test(label)) return 'bolt_hex';
  if (/PLATE|BASEPLATE|GUSSET|STIFFENER|SHEAR\s*TAB|FLAT\s*BAR/.test(label)) return 'box';
  if (/^(WT|MT|ST)\s*\d/i.test(raw)) return 'tee';
  if (
    /^(PIPE|CHS|OD|ROUND|ROD|BAR\s*Ø)/i.test(raw) ||
    /^HSS\s*\d+(\.\d+)?\s*[X×]\s*(0?\.\d+|\d+\/\d+)$/i.test(raw)
  ) {
    return 'round';
  }
  if (/^(HSS|RHS|SHS|TS)\s*\d/i.test(raw)) return 'hss_rect';
  if (/^(2L|L)\s*\d/i.test(raw)) return 'angle';
  if (/^(MC|C|PFC|UPN|UPE)\s*\d/i.test(raw)) return 'channel';
  if (/^(W|HP|S|M|IPE|HEA|HEB|HEM|UB|UC|HD|HL)\s*\d/i.test(raw)) return 'i_shape';

  if (/PIPE|ROUND|CHS/.test(label)) return 'round';
  if (/HSS|TUBE/.test(label)) return 'hss_rect';
  if (/ANGLE/.test(label)) return 'angle';
  if (/CHANNEL/.test(label)) return 'channel';

  if (m.profileWidthIn > 0 && m.profileWidthIn <= 1.75 && m.profileDepthIn / m.profileWidthIn >= 3.2) {
    return 'box';
  }
  if (m.role === 'steel_column' || m.role === 'steel_beam') return 'i_shape';
  if (m.role === 'steel_brace') return 'hss_rect';
  if (m.role === 'secondary_steel') return 'channel';
  return 'box';
}

function extrudeUnitProfile(shape: THREE.Shape): THREE.ExtrudeGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1,
    bevelEnabled: false,
    steps: 1,
    curveSegments: 4,
  });
  geo.translate(0, 0, -0.5);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function createSteelProfileGeometries(): Record<ProfileShapeKind, THREE.BufferGeometry> {
  const box = new THREE.BoxGeometry(1, 1, 1);

  // Wide-flange I-Shape (W / HP / IPE / HE) with crisp k-zone chamfers
  const tf = 0.1;
  const hw = 0.045; // half-web thickness
  const k = 0.035;
  const iShape = new THREE.Shape();
  iShape.moveTo(-0.5, -0.5);
  iShape.lineTo(0.5, -0.5);
  iShape.lineTo(0.5, -0.5 + tf);
  iShape.lineTo(hw + k, -0.5 + tf);
  iShape.lineTo(hw, -0.5 + tf + k);
  iShape.lineTo(hw, 0.5 - tf - k);
  iShape.lineTo(hw + k, 0.5 - tf);
  iShape.lineTo(0.5, 0.5 - tf);
  iShape.lineTo(0.5, 0.5);
  iShape.lineTo(-0.5, 0.5);
  iShape.lineTo(-0.5, 0.5 - tf);
  iShape.lineTo(-hw - k, 0.5 - tf);
  iShape.lineTo(-hw, 0.5 - tf - k);
  iShape.lineTo(-hw, -0.5 + tf + k);
  iShape.lineTo(-hw - k, -0.5 + tf);
  iShape.lineTo(-0.5, -0.5 + tf);
  iShape.closePath();
  const i_shape = extrudeUnitProfile(iShape);

  // Hollow Rectangular / Square Steel Tube (HSS-Rect)
  const hssWall = 0.14;
  const ih = 0.5 - hssWall;
  const hssOuter = new THREE.Shape();
  hssOuter.moveTo(-0.5, -0.5);
  hssOuter.lineTo(0.5, -0.5);
  hssOuter.lineTo(0.5, 0.5);
  hssOuter.lineTo(-0.5, 0.5);
  hssOuter.closePath();
  const hssHole = new THREE.Path();
  hssHole.moveTo(-ih, -ih);
  hssHole.lineTo(-ih, ih);
  hssHole.lineTo(ih, ih);
  hssHole.lineTo(ih, -ih);
  hssHole.closePath();
  hssOuter.holes.push(hssHole);
  const hss_rect = extrudeUnitProfile(hssOuter);

  // Round HSS / Pipe / Bar
  const round = new THREE.CylinderGeometry(0.5, 0.5, 1, 14, 1, false);

  // Structural L-Angle (bottom leg & left vertical leg)
  const lt = 0.17;
  const lc = 0.03;
  const angleShape = new THREE.Shape();
  angleShape.moveTo(-0.5, 0.5);
  angleShape.lineTo(0.5, 0.5);
  angleShape.lineTo(0.5, 0.5 - lt);
  angleShape.lineTo(-0.5 + lt + lc, 0.5 - lt);
  angleShape.lineTo(-0.5 + lt, 0.5 - lt - lc);
  angleShape.lineTo(-0.5 + lt, -0.5);
  angleShape.lineTo(-0.5, -0.5);
  angleShape.closePath();
  const angle = extrudeUnitProfile(angleShape);

  // Structural C / MC Channel
  const cw = 0.12;
  const ctf = 0.11;
  const cc = 0.03;
  const channelShape = new THREE.Shape();
  channelShape.moveTo(-0.5, -0.5);
  channelShape.lineTo(0.5, -0.5);
  channelShape.lineTo(0.5, -0.5 + ctf);
  channelShape.lineTo(-0.5 + cw + cc, -0.5 + ctf);
  channelShape.lineTo(-0.5 + cw, -0.5 + ctf + cc);
  channelShape.lineTo(-0.5 + cw, 0.5 - ctf - cc);
  channelShape.lineTo(-0.5 + cw + cc, 0.5 - ctf);
  channelShape.lineTo(0.5, 0.5 - ctf);
  channelShape.lineTo(0.5, 0.5);
  channelShape.lineTo(-0.5, 0.5);
  channelShape.closePath();
  const channel = extrudeUnitProfile(channelShape);

  // Structural WT / MT / ST Tee (top flange at z_new=+0.5 => y_2d=-0.5)
  const ttf = 0.11;
  const thw = 0.06;
  const tk = 0.03;
  const teeShape = new THREE.Shape();
  teeShape.moveTo(-0.5, -0.5);
  teeShape.lineTo(0.5, -0.5);
  teeShape.lineTo(0.5, -0.5 + ttf);
  teeShape.lineTo(thw + tk, -0.5 + ttf);
  teeShape.lineTo(thw, -0.5 + ttf + tk);
  teeShape.lineTo(thw, 0.5);
  teeShape.lineTo(-thw, 0.5);
  teeShape.lineTo(-thw, -0.5 + ttf + tk);
  teeShape.lineTo(-thw - tk, -0.5 + ttf);
  teeShape.lineTo(-0.5, -0.5 + ttf);
  teeShape.closePath();
  const tee = extrudeUnitProfile(teeShape);

  // 3D Hex-Head Bolt + Shank for fasteners / anchor bolts / shear studs
  const head = new THREE.CylinderGeometry(0.48, 0.48, 0.34, 6);
  head.translate(0, 0.33, 0);
  const shank = new THREE.CylinderGeometry(0.24, 0.24, 0.68, 10);
  shank.translate(0, -0.16, 0);
  const bolt_hex = mergeGeometries([head, shank], false) ?? head.clone();
  head.dispose();
  shank.dispose();

  return {
    box,
    i_shape,
    hss_rect,
    round,
    angle,
    channel,
    tee,
    bolt_hex,
  };
}

function detectSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  if (!gl) return false;
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    return /SwiftShader|llvmpipe|Software|Mesa OffScreen/i.test(renderer);
  } catch {
    return false;
  }
}

function computeMemberDimensionsFt(m: ViewerMember): { wFt: number; dFt: number; minLenFt: number } {
  const hasW = m.profileWidthIn > 0.05;
  const hasD = m.profileDepthIn > 0.05;

  if (m.role === 'steel_plate' || m.profileType === 'Plate') {
    return {
      wFt: hasW ? THREE.MathUtils.clamp(m.profileWidthIn / 12, 0.02, 48.0) : 0.05,
      dFt: hasD ? THREE.MathUtils.clamp(m.profileDepthIn / 12, 0.02, 48.0) : 0.75,
      minLenFt: 0.04,
    };
  }
  if (m.role === 'connection_fastener') {
    const wFt = hasW ? THREE.MathUtils.clamp(m.profileWidthIn / 12, 0.04, 1.0) : 0.09;
    return {
      wFt,
      dFt: hasD ? THREE.MathUtils.clamp(m.profileDepthIn / 12, 0.04, 1.0) : wFt,
      minLenFt: 0.08,
    };
  }
  if (m.role === 'connection_weld') {
    return {
      wFt: hasW ? THREE.MathUtils.clamp(m.profileWidthIn / 12, 0.03, 1.0) : 0.06,
      dFt: hasD ? THREE.MathUtils.clamp(m.profileDepthIn / 12, 0.03, 1.0) : 0.06,
      minLenFt: 0.08,
    };
  }
  if (m.role === 'connection_assembly') {
    return {
      wFt: hasW ? THREE.MathUtils.clamp(m.profileWidthIn / 12, 0.03, 24.0) : 0.4,
      dFt: hasD ? THREE.MathUtils.clamp(m.profileDepthIn / 12, 0.03, 24.0) : 0.5,
      minLenFt: 0.08,
    };
  }
  if (m.role === 'steel_column') {
    return {
      wFt: hasW ? THREE.MathUtils.clamp(m.profileWidthIn / 12, 0.12, 6.0) : 1.0,
      dFt: hasD ? THREE.MathUtils.clamp(m.profileDepthIn / 12, 0.12, 6.0) : 1.0,
      minLenFt: 0.25,
    };
  }
  if (m.role === 'steel_beam') {
    return {
      wFt: hasW ? THREE.MathUtils.clamp(m.profileWidthIn / 12, 0.03, 8.0) : 0.65,
      dFt: hasD ? THREE.MathUtils.clamp(m.profileDepthIn / 12, 0.08, 8.0) : 1.15,
      minLenFt: 0.2,
    };
  }
  if (m.role === 'steel_brace') {
    return {
      wFt: hasW ? THREE.MathUtils.clamp(m.profileWidthIn / 12, 0.06, 4.0) : 0.5,
      dFt: hasD ? THREE.MathUtils.clamp(m.profileDepthIn / 12, 0.06, 4.0) : 0.5,
      minLenFt: 0.25,
    };
  }
  if (m.role === 'secondary_steel') {
    return {
      wFt: hasW ? THREE.MathUtils.clamp(m.profileWidthIn / 12, 0.04, 4.0) : 0.35,
      dFt: hasD ? THREE.MathUtils.clamp(m.profileDepthIn / 12, 0.06, 4.0) : 0.5,
      minLenFt: 0.2,
    };
  }
  // Concrete
  return {
    wFt: hasW ? THREE.MathUtils.clamp(m.profileWidthIn / 12, 0.25, 48.0) : 2.0,
    dFt: hasD ? THREE.MathUtils.clamp(m.profileDepthIn / 12, 0.25, 48.0) : 2.0,
    minLenFt: 0.25,
  };
}

function composeMemberMatrix(
  m: ViewerMember,
  originOffset: { x: number; y: number; z: number },
  target: THREE.Matrix4,
  crossScale = 1.0,
  lenScale = 1.0
) {
  // Right-handed CAD-to-Three mapping: tx = x - ox, ty = z - oz, tz = -(y - oy)
  _pStart.set(
    m.start.x - originOffset.x,
    m.start.z - originOffset.z,
    -(m.start.y - originOffset.y)
  );
  _pEnd.set(
    m.end.x - originOffset.x,
    m.end.z - originOffset.z,
    -(m.end.y - originOffset.y)
  );

  _dir.subVectors(_pEnd, _pStart);
  let len = _dir.length();
  const dims = computeMemberDimensionsFt(m);

  if (len < 0.02 || !Number.isFinite(len)) {
    len = Math.max(dims.minLenFt, m.lengthFt || dims.minLenFt);
    _dir.set(0, 1, 0);
    _mid.copy(_pStart);
  } else {
    _dir.divideScalar(len);
    _mid.addVectors(_pStart, _pEnd).multiplyScalar(0.5);
  }

  const isVertical = Math.abs(_dir.y) >= 0.98;
  if (m.webVector && Math.hypot(m.webVector.x, m.webVector.y, m.webVector.z) > 1e-4) {
    _orthoZ.set(m.webVector.x, m.webVector.z, -m.webVector.y);
    _orthoZ.addScaledVector(_dir, -_orthoZ.dot(_dir));
    if (_orthoZ.lengthSq() > 1e-6) {
      _orthoZ.normalize();
    } else {
      _orthoZ.copy(isVertical ? _axisX : _upY);
      _orthoZ.addScaledVector(_dir, -_orthoZ.dot(_dir)).normalize();
    }
  } else if (isVertical) {
    const betaRad = THREE.MathUtils.degToRad(m.betaAngleDeg || 0);
    _orthoZ.set(Math.cos(betaRad), 0, -Math.sin(betaRad));
    _orthoZ.addScaledVector(_dir, -_orthoZ.dot(_dir)).normalize();
  } else {
    _orthoZ.copy(_upY);
    _orthoZ.addScaledVector(_dir, -_orthoZ.dot(_dir));
    if (_orthoZ.lengthSq() < 1e-6) {
      _orthoZ.set(0, 0, -1);
      _orthoZ.addScaledVector(_dir, -_orthoZ.dot(_dir));
    }
    _orthoZ.normalize();
  }

  _orthoX.crossVectors(_dir, _orthoZ);
  if (_orthoX.lengthSq() < 1e-6) {
    _orthoX.set(1, 0, 0);
  } else {
    _orthoX.normalize();
  }
  _orthoZ.crossVectors(_orthoX, _dir).normalize();
  _rotMat.makeBasis(_orthoX, _dir, _orthoZ);
  _quat.setFromRotationMatrix(_rotMat);

  _scale.set(
    dims.wFt * crossScale,
    Math.max(dims.minLenFt, len) * lenScale,
    dims.dFt * crossScale
  );
  target.compose(_mid, _quat, _scale);
}

const _partX = new THREE.Vector3();
const _partY = new THREE.Vector3();
const _partZ = new THREE.Vector3();

function appendMultiPartInstances(
  m: ViewerMember,
  parts: PreciseShapePart[],
  originOffset: { x: number; y: number; z: number },
  cScale: number,
  lScale: number,
  outBuckets: Map<ProfileShapeKind, { matrix: THREE.Matrix4; member: ViewerMember }[]>
): boolean {
  let emitted = 0;
  const push = (kind: ProfileShapeKind, mat: THREE.Matrix4) => {
    let arr = outBuckets.get(kind);
    if (!arr) {
      arr = [];
      outBuckets.set(kind, arr);
    }
    arr.push({ matrix: mat, member: m });
    emitted++;
  };

  for (const part of parts) {
    if (part.kind === 'cylinder') {
      _pStart.set(part.start.x - originOffset.x, part.start.z - originOffset.z, -(part.start.y - originOffset.y));
      _pEnd.set(part.end.x - originOffset.x, part.end.z - originOffset.z, -(part.end.y - originOffset.y));
      _dir.subVectors(_pEnd, _pStart);
      const h = _dir.length();
      if (h < 1e-4 || part.radiusFt <= 0) continue;
      _dir.divideScalar(h);
      _mid.addVectors(_pStart, _pEnd).multiplyScalar(0.5);
      _quat.setFromUnitVectors(_upY, _dir);
      const diam = Math.max(0.03, part.radiusFt * 2) * cScale;
      _scale.set(diam, Math.max(0.04, h) * lScale, diam);
      const mat = new THREE.Matrix4();
      mat.compose(_mid, _quat, _scale);
      push('round', mat);
    } else if (part.kind === 'oriented_box') {
      if (part.sizeXFt <= 0 || part.sizeYFt <= 0 || part.sizeZFt <= 0) continue;
      _mid.set(part.center.x - originOffset.x, part.center.z - originOffset.z, -(part.center.y - originOffset.y));
      _partX.set(part.xAxis.x, part.xAxis.z, -part.xAxis.y).normalize();
      _partY.set(part.yAxis.x, part.yAxis.z, -part.yAxis.y).normalize();
      _partZ.set(part.zAxis.x, part.zAxis.z, -part.zAxis.y).normalize();
      if (_orthoX.crossVectors(_partX, _partY).dot(_partZ) < 0) {
        _partZ.negate();
      }
      _rotMat.makeBasis(_partX, _partY, _partZ);
      _quat.setFromRotationMatrix(_rotMat);
      _scale.set(
        Math.max(0.02, part.sizeXFt) * cScale,
        Math.max(0.02, part.sizeYFt) * cScale,
        Math.max(0.02, part.sizeZFt) * lScale
      );
      const mat = new THREE.Matrix4();
      mat.compose(_mid, _quat, _scale);
      push('box', mat);
    } else if (part.kind === 'extruded_polygon' && part.outer.length >= 3) {
      _pStart.set(part.start.x - originOffset.x, part.start.z - originOffset.z, -(part.start.y - originOffset.y));
      _pEnd.set(part.end.x - originOffset.x, part.end.z - originOffset.z, -(part.end.y - originOffset.y));
      _partZ.subVectors(_pEnd, _pStart);
      const depth = _partZ.length();
      if (depth < 1e-4) continue;
      _partZ.divideScalar(depth);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const [px, py] of part.outer) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      const cx2 = (minX + maxX) * 0.5;
      const cy2 = (minY + maxY) * 0.5;
      _partX.set(part.xAxis.x, part.xAxis.z, -part.xAxis.y).normalize();
      _partY.set(part.yAxis.x, part.yAxis.z, -part.yAxis.y).normalize();
      _mid.addVectors(_pStart, _pEnd).multiplyScalar(0.5);
      _mid.addScaledVector(_partX, cx2).addScaledVector(_partY, cy2);
      if (_orthoX.crossVectors(_partX, _partY).dot(_partZ) < 0) {
        _partZ.negate();
      }
      _rotMat.makeBasis(_partX, _partY, _partZ);
      _quat.setFromRotationMatrix(_rotMat);
      _scale.set(
        Math.max(0.02, maxX - minX) * cScale,
        Math.max(0.02, maxY - minY) * cScale,
        Math.max(0.02, depth) * lScale
      );
      const mat = new THREE.Matrix4();
      mat.compose(_mid, _quat, _scale);
      push('box', mat);
    }
  }
  return emitted > 0;
}

function populatePreciseGroup(
  group: THREE.Group,
  parts: PreciseShapePart[],
  originOffset: { x: number; y: number; z: number },
  meshMat: THREE.Material,
  edgeMat: THREE.LineBasicMaterial
) {
  const toThreePt = (v: { x: number; y: number; z: number }) =>
    new THREE.Vector3(v.x - originOffset.x, v.z - originOffset.z, -(v.y - originOffset.y));
  const toThreeDir = (v: { x: number; y: number; z: number }) =>
    new THREE.Vector3(v.x, v.z, -v.y).normalize();

  for (const part of parts) {
    if (part.kind === 'cylinder') {
      const p0 = toThreePt(part.start);
      const p1 = toThreePt(part.end);
      const dir = new THREE.Vector3().subVectors(p1, p0);
      const h = dir.length();
      if (h < 1e-4 || part.radiusFt <= 0) continue;
      dir.divideScalar(h);
      const geo = new THREE.CylinderGeometry(part.radiusFt, part.radiusFt, h, 20);
      const mesh = new THREE.Mesh(geo, meshMat);
      mesh.position.addVectors(p0, p1).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 24), edgeMat));
      group.add(mesh);
    } else if (part.kind === 'oriented_box') {
      if (part.sizeXFt <= 0 || part.sizeYFt <= 0 || part.sizeZFt <= 0) continue;
      const geo = new THREE.BoxGeometry(part.sizeXFt, part.sizeYFt, part.sizeZFt);
      const xAx = toThreeDir(part.xAxis);
      const yAx = toThreeDir(part.yAxis);
      let zAx = toThreeDir(part.zAxis);
      const c = new THREE.Vector3().crossVectors(xAx, yAx);
      if (c.dot(zAx) < 0) zAx = zAx.negate();
      const rot = new THREE.Matrix4().makeBasis(xAx, yAx, zAx);
      const mesh = new THREE.Mesh(geo, meshMat);
      mesh.position.copy(toThreePt(part.center));
      mesh.quaternion.setFromRotationMatrix(rot);
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 22), edgeMat));
      group.add(mesh);
    } else if (part.kind === 'extruded_polygon') {
      if (part.outer.length < 3) continue;
      const p0 = toThreePt(part.start);
      const p1 = toThreePt(part.end);
      const zAx = new THREE.Vector3().subVectors(p1, p0);
      const depth = zAx.length();
      if (depth < 1e-4) continue;
      zAx.divideScalar(depth);
      const xAx = toThreeDir(part.xAxis);
      const rawY = toThreeDir(part.yAxis);
      const yAx = new THREE.Vector3().crossVectors(zAx, xAx).normalize();
      const flipY = yAx.dot(rawY) < 0;

      const shape = new THREE.Shape();
      part.outer.forEach(([px, py], idx) => {
        const yVal = flipY ? -py : py;
        if (idx === 0) shape.moveTo(px, yVal);
        else shape.lineTo(px, yVal);
      });
      shape.closePath();

      if (part.holes) {
        for (const holePts of part.holes) {
          if (holePts.length < 3) continue;
          const path = new THREE.Path();
          holePts.forEach(([hx, hy], idx) => {
            const yVal = flipY ? -hy : hy;
            if (idx === 0) path.moveTo(hx, yVal);
            else path.lineTo(hx, yVal);
          });
          path.closePath();
          shape.holes.push(path);
        }
      }

      const geo = new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: false,
        steps: 1,
        curveSegments: 6,
      });
      const rot = new THREE.Matrix4().makeBasis(xAx, yAx, zAx);
      const mesh = new THREE.Mesh(geo, meshMat);
      mesh.position.copy(p0);
      mesh.quaternion.setFromRotationMatrix(rot);
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 22), edgeMat));
      group.add(mesh);
    } else if (part.kind === 'tri_mesh' && part.positions.length >= 9) {
      const converted = new Float32Array(part.positions.length);
      for (let i = 0; i < part.positions.length; i += 3) {
        converted[i] = part.positions[i] - originOffset.x;
        converted[i + 1] = part.positions[i + 2] - originOffset.z;
        converted[i + 2] = -(part.positions[i + 1] - originOffset.y);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(converted, 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, meshMat);
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), edgeMat));
      group.add(mesh);
    }
  }
}

interface BatchSpec {
  key: string;
  items: ViewerMember[];
  color: number;
  opacity: number;
  transparent: boolean;
  depthWrite?: boolean;
  wireframe?: boolean;
  crossScale?: number;
  lenScale?: number;
  pickable: boolean;
  roughness: number;
  metalness: number;
  emissive?: number;
  emissiveIntensity?: number;
}

export const IfcMissingViewer3D: React.FC<IfcMissingViewer3DProps> = ({
  projectId,
  appliedShift,
  comparisonMode = 'stick_vs_3d',
  members,
  gridAxes,
  isolationMode,
  roleVisibility,
  selectedSubCategories,
  overlayVisibility,
  shapeMode,
  onShapeModeChange,
  preciseSelected,
  onPreciseSelectedChange,
  onPreciseStatsChange,
  isExpanded = false,
  onToggleExpand,
  selectedMemberId,
  onSelectMember,
  focusRequestTick,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [hoveredMember, setHoveredMember] = useState<ViewerMember | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [controlsCollapsed, setControlsCollapsed] = useState(false);
  const [activePreset, setActivePreset] = useState<CameraPreset>('iso');
  const [internalShapeMode, setInternalShapeMode] = useState<ProfileShapeMode>('boxes');
  const [internalPreciseSelected, setInternalPreciseSelected] = useState<boolean>(true);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [fetchedPrecise, setFetchedPrecise] = useState<{
    memberId: string;
    parts: PreciseShapePart[];
  } | null>(null);

  const activeShapeMode = shapeMode ?? internalShapeMode;
  const toggleShapeMode = () => {
    const next: ProfileShapeMode = activeShapeMode === 'boxes' ? 'profiles' : 'boxes';
    if (onShapeModeChange) onShapeModeChange(next);
    else setInternalShapeMode(next);
  };

  const activePreciseSelected = preciseSelected ?? internalPreciseSelected;
  const togglePreciseSelected = () => {
    const next = !activePreciseSelected;
    if (onPreciseSelectedChange) onPreciseSelectedChange(next);
    else setInternalPreciseSelected(next);
  };

  const onSelectRef = useRef(onSelectMember);
  onSelectRef.current = onSelectMember;
  const onPreciseStatsRef = useRef(onPreciseStatsChange);
  onPreciseStatsRef.current = onPreciseStatsChange;

  // Compute outlier-resistant bounding box & center offset in double precision so State Plane coords never jitter
  const boundsInfo = useMemo(() => {
    if (members.length === 0) {
      return {
        offset: { x: 0, y: 0, z: 0 },
        minLocal: new THREE.Vector3(-40, 0, -40),
        maxLocal: new THREE.Vector3(40, 30, 40),
        centerLocal: new THREE.Vector3(0, 15, 0),
        radius: 65,
      };
    }

    const xs: number[] = [];
    const ys: number[] = [];
    const zs: number[] = [];

    for (const m of members) {
      for (const p of [m.start, m.end]) {
        if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) continue;
        xs.push(p.x);
        ys.push(p.y);
        zs.push(p.z);
      }
    }

    if (xs.length === 0) {
      return {
        offset: { x: 0, y: 0, z: 0 },
        minLocal: new THREE.Vector3(-40, 0, -40),
        maxLocal: new THREE.Vector3(40, 30, 40),
        centerLocal: new THREE.Vector3(0, 15, 0),
        radius: 65,
      };
    }

    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    zs.sort((a, b) => a - b);

    const loIdx = xs.length >= 40 ? Math.floor(xs.length * 0.01) : 0;
    const hiIdx = xs.length >= 40 ? Math.min(xs.length - 1, Math.ceil(xs.length * 0.99)) : xs.length - 1;

    const minX = xs[loIdx];
    const maxX = xs[hiIdx];
    const minY = ys[loIdx];
    const maxY = ys[hiIdx];
    const minZ = zs[loIdx];
    const maxZ = zs[hiIdx];

    const offset = {
      x: (minX + maxX) * 0.5,
      y: (minY + maxY) * 0.5,
      z: minZ,
    };

    const spanX = Math.max(20, maxX - minX);
    const spanY = Math.max(20, maxY - minY);
    const spanZ = Math.max(12, maxZ - minZ);

    const minLocal = new THREE.Vector3(-spanX * 0.5, 0, -spanY * 0.5);
    const maxLocal = new THREE.Vector3(spanX * 0.5, spanZ, spanY * 0.5);
    const centerLocal = new THREE.Vector3(0, spanZ * 0.45, 0);
    const radius = Math.max(30, Math.hypot(spanX, spanY, spanZ) * 0.6);

    return { offset, minLocal, maxLocal, centerLocal, radius };
  }, [members]);

  // Filter visible batches based on IsolationMode + RoleVisibility + precision SteelSubCategory selection
  const batches = useMemo<BatchSpec[]>(() => {
    const isRoleAllowed = (m: ViewerMember) => {
      if (m.role.startsWith('concrete_')) return roleVisibility.concrete;
      if (selectedSubCategories) {
        const sub = classifySteelSubCategory(m);
        if (sub) return selectedSubCategories.has(sub);
      }
      if (m.role === 'steel_column') return roleVisibility.columns;
      if (m.role === 'steel_beam') return roleVisibility.beams;
      if (m.role === 'steel_brace') return roleVisibility.braces;
      if (m.role === 'secondary_steel') return roleVisibility.secondary;
      if (m.role === 'steel_plate') return roleVisibility.plates;
      if (m.role === 'connection_fastener') return roleVisibility.fasteners;
      if (m.role === 'connection_weld') return roleVisibility.welds;
      if (m.role === 'connection_assembly') return roleVisibility.assemblies;
      return true;
    };

    const missingCols: ViewerMember[] = [];
    const missingBeams: ViewerMember[] = [];
    const missingBraces: ViewerMember[] = [];
    const missingSecondary: ViewerMember[] = [];
    const missingPlates: ViewerMember[] = [];
    const missingFasteners: ViewerMember[] = [];
    const missingWelds: ViewerMember[] = [];
    const missingAssemblies: ViewerMember[] = [];
    const matchedFinal: ViewerMember[] = [];
    const matchedStick: ViewerMember[] = [];
    const extraStick: ViewerMember[] = [];
    const concrete: ViewerMember[] = [];

    const ov = overlayVisibility || {
      matchedFinal: true,
      matchedStick: true,
      missingFinal: true,
      extraStick: true,
    };
    const isOverlayMode = isolationMode === 'full_overlay' || isolationMode === 'final_vs_stick_overlay';
    const isFinalVsStick = isolationMode === 'final_vs_stick_overlay';

    for (const m of members) {
      if (m.matchStatus === 'concrete_context') {
        if (roleVisibility.concrete) concrete.push(m);
        continue;
      }

      // In Missing + Ghost Context mode, keep matched primary steel framing visible as ghost reference
      // even when the user narrows missing selectors to specific plates/bolts/braces/posts.
      if (m.matchStatus === 'matched_final' && isolationMode === 'missing_plus_ghost') {
        if (!m.role.startsWith('concrete_')) {
          matchedFinal.push(m);
        }
        continue;
      }

      if (!isRoleAllowed(m)) continue;

      if (m.matchStatus === 'missing_in_stick') {
        if (isOverlayMode && !ov.missingFinal) continue;
        if (m.role === 'steel_column') missingCols.push(m);
        else if (m.role === 'steel_beam') missingBeams.push(m);
        else if (m.role === 'steel_brace') missingBraces.push(m);
        else if (m.role === 'secondary_steel') missingSecondary.push(m);
        else if (m.role === 'steel_plate') missingPlates.push(m);
        else if (m.role === 'connection_fastener') missingFasteners.push(m);
        else if (m.role === 'connection_weld') missingWelds.push(m);
        else if (m.role === 'connection_assembly') missingAssemblies.push(m);
      } else if (m.matchStatus === 'matched_final') {
        if (isOverlayMode && ov.matchedFinal) matchedFinal.push(m);
      } else if (m.matchStatus === 'matched_stick') {
        if (isOverlayMode && ov.matchedStick) matchedStick.push(m);
      } else if (m.matchStatus === 'extra_in_stick') {
        if (isOverlayMode && ov.extraStick) extraStick.push(m);
      }
    }

    const out: BatchSpec[] = [];

    // Context layers rendered first
    if (concrete.length > 0) {
      out.push({
        key: 'concrete',
        items: concrete,
        color: COLORS.concrete,
        opacity: 0.2,
        transparent: true,
        depthWrite: false,
        pickable: false,
        roughness: 0.9,
        metalness: 0.05,
      });
    }

    // Opaque core first:
    // - full_overlay (Model A vs Model B / Stick vs Final): Matched Final (Model B) is opaque thinner core (0.78x slate), Matched Stick (Model A) is translucent thicker amber shell (1.22x).
    // - final_vs_stick_overlay (Model B vs Model A / Final vs Stick): Inverted — Matched Stick (Model A) is opaque thinner slate core (0.78x), Matched Final (Model B) is translucent thicker amber shell (1.22x).
    if (matchedFinal.length > 0 && !isFinalVsStick) {
      out.push({
        key: 'matched_final',
        items: matchedFinal,
        color: COLORS.matchedFinalGhost,
        opacity: isolationMode === 'missing_plus_ghost' ? 0.16 : 1.0,
        transparent: isolationMode === 'missing_plus_ghost',
        depthWrite: isolationMode !== 'missing_plus_ghost',
        wireframe: isolationMode === 'missing_plus_ghost',
        crossScale: isolationMode === 'full_overlay' ? 0.78 : 1.0,
        lenScale: isolationMode === 'full_overlay' ? 0.996 : 1.0,
        pickable: isolationMode === 'full_overlay',
        roughness: 0.55,
        metalness: 0.3,
      });
    }

    if (matchedStick.length > 0 && isFinalVsStick) {
      out.push({
        key: 'matched_stick',
        items: matchedStick,
        color: COLORS.matchedFinalGhost,
        opacity: 1.0,
        transparent: false,
        depthWrite: true,
        crossScale: 0.78,
        lenScale: 0.996,
        pickable: true,
        roughness: 0.55,
        metalness: 0.3,
      });
    }

    if (extraStick.length > 0) {
      out.push({
        key: 'extra_stick',
        items: extraStick,
        color: COLORS.extraInStick,
        opacity: 0.98,
        transparent: false,
        depthWrite: true,
        crossScale: 1.05,
        lenScale: 1.0,
        pickable: true,
        roughness: 0.38,
        metalness: 0.35,
      });
    }

    // Highlighted Missing-in-Stick Connections & Complex 3D Parts
    if (missingFasteners.length > 0) {
      out.push({
        key: 'missing_fasteners',
        items: missingFasteners,
        color: COLORS.missingFastener,
        opacity: 0.96,
        transparent: false,
        pickable: true,
        roughness: 0.3,
        metalness: 0.55,
      });
    }

    if (missingWelds.length > 0) {
      out.push({
        key: 'missing_welds',
        items: missingWelds,
        color: COLORS.missingWeld,
        opacity: 0.96,
        transparent: false,
        pickable: true,
        roughness: 0.35,
        metalness: 0.45,
      });
    }

    if (missingAssemblies.length > 0) {
      out.push({
        key: 'missing_assemblies',
        items: missingAssemblies,
        color: COLORS.missingAssembly,
        opacity: 0.92,
        transparent: false,
        pickable: true,
        roughness: 0.36,
        metalness: 0.5,
      });
    }

    if (missingPlates.length > 0) {
      out.push({
        key: 'missing_plates',
        items: missingPlates,
        color: COLORS.missingPlate,
        opacity: 0.92,
        transparent: false,
        pickable: true,
        roughness: 0.38,
        metalness: 0.5,
      });
    }

    if (missingSecondary.length > 0) {
      out.push({
        key: 'missing_secondary',
        items: missingSecondary,
        color: COLORS.missingSecondary,
        opacity: 0.95,
        transparent: false,
        pickable: true,
        roughness: 0.38,
        metalness: 0.45,
      });
    }

    if (missingBraces.length > 0) {
      out.push({
        key: 'missing_braces',
        items: missingBraces,
        color: COLORS.missingBrace,
        opacity: 0.98,
        transparent: false,
        pickable: true,
        roughness: 0.35,
        metalness: 0.45,
      });
    }

    if (missingBeams.length > 0) {
      out.push({
        key: 'missing_beams',
        items: missingBeams,
        color: COLORS.missingBeam,
        opacity: 1.0,
        transparent: false,
        pickable: true,
        roughness: 0.34,
        metalness: 0.42,
        emissive: 0x3f0a17,
        emissiveIntensity: 0.35,
      });
    }

    if (missingCols.length > 0) {
      out.push({
        key: 'missing_cols',
        items: missingCols,
        color: COLORS.missingColumn,
        opacity: 1.0,
        transparent: false,
        pickable: true,
        roughness: 0.32,
        metalness: 0.45,
        emissive: 0x083344,
        emissiveIntensity: 0.35,
      });
    }

    // Translucent outer comparison shells rendered last over all opaque cores & missing highlights
    if (matchedStick.length > 0 && !isFinalVsStick) {
      out.push({
        key: 'matched_stick',
        items: matchedStick,
        color: COLORS.matchedStick,
        opacity: 0.42,
        transparent: true,
        depthWrite: false,
        crossScale: 1.22,
        lenScale: 1.005,
        pickable: true,
        roughness: 0.4,
        metalness: 0.25,
      });
    }

    if (matchedFinal.length > 0 && isFinalVsStick) {
      out.push({
        key: 'matched_final',
        items: matchedFinal,
        color: COLORS.matchedStick,
        opacity: 0.42,
        transparent: true,
        depthWrite: false,
        crossScale: 1.22,
        lenScale: 1.005,
        pickable: true,
        roughness: 0.4,
        metalness: 0.25,
      });
    }

    return out;
  }, [members, isolationMode, roleVisibility, selectedSubCategories, overlayVisibility]);

  // Persistent Three.js engine refs
  const engineRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    pmremTarget: THREE.WebGLRenderTarget;
    profileGeometries: Record<ProfileShapeKind, THREE.BufferGeometry>;
    batchesGroup: THREE.Group;
    gridGroup: THREE.Group;
    highlightMesh: THREE.Mesh;
    preciseGroup: THREE.Group;
    preciseMat: THREE.MeshStandardMaterial;
    preciseEdgeMat: THREE.LineBasicMaterial;
    pickableMeshes: THREE.InstancedMesh[];
    meshToBatchItems: Map<THREE.InstancedMesh, ViewerMember[]>;
    isSoftwareGl: boolean;
    camAnimating: boolean;
    requestRender: () => void;
    applyPreset: (preset: CameraPreset, immediate?: boolean) => void;
    focusOnMember: (m: ViewerMember) => void;
  } | null>(null);

  const boundsRef = useRef(boundsInfo);
  boundsRef.current = boundsInfo;

  // Initialize Scene, Renderer, Lights, RoomEnvironment, OrbitControls once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);

    let renderer: THREE.WebGLRenderer;
    try {
      const probeCanvas = document.createElement('canvas');
      const probeGl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
      const isSw = detectSoftwareGl(probeGl);

      renderer = new THREE.WebGLRenderer({
        antialias: !isSw,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(isSw ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      container.appendChild(renderer.domElement);

      const isSoftwareGl = isSw || detectSoftwareGl(renderer.getContext());

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0b1220);
      scene.fog = new THREE.FogExp2(0x0b1220, 0.00085);

      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      const pmremTarget = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = pmremTarget.texture;
      roomEnv.dispose();
      pmrem.dispose();

      // Balanced studio CAD lighting: warm key + cool sky/ground hemisphere + rim light
      const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.9);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.35);
      keyLight.position.set(140, 220, 120);
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.65);
      rimLight.position.set(-140, 100, -140);
      scene.add(rimLight);

      const camera = new THREE.PerspectiveCamera(42, width / height, 0.5, 6000);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.08;
      controls.screenSpacePanning = true;
      controls.maxDistance = 3500;
      controls.minDistance = 2;

      const profileGeometries = createSteelProfileGeometries();
      const batchesGroup = new THREE.Group();
      const gridGroup = new THREE.Group();
      scene.add(gridGroup);
      scene.add(batchesGroup);

      const highlightMat = new THREE.MeshStandardMaterial({
        color: COLORS.selected,
        emissive: 0x713f12,
        emissiveIntensity: 0.75,
        roughness: 0.25,
        metalness: 0.4,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const highlightMesh = new THREE.Mesh(profileGeometries.box, highlightMat);
      highlightMesh.visible = false;
      highlightMesh.matrixAutoUpdate = false;
      highlightMesh.frustumCulled = false;
      scene.add(highlightMesh);

      const preciseMat = new THREE.MeshStandardMaterial({
        color: COLORS.selected,
        emissive: 0x78350f,
        emissiveIntensity: 0.45,
        roughness: 0.28,
        metalness: 0.55,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1.5,
        polygonOffsetUnits: -1.5,
      });
      const preciseEdgeMat = new THREE.LineBasicMaterial({
        color: 0xfef9c3,
        transparent: true,
        opacity: 0.85,
      });
      const preciseGroup = new THREE.Group();
      preciseGroup.visible = false;
      scene.add(preciseGroup);

      let frameId = 0;
      let dirty = false;
      let disposed = false;
      let lastTime = performance.now();

      const afterDraw = (fn: () => void) => {
        if (!isSoftwareGl) {
          requestAnimationFrame(fn);
          return;
        }
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (typeof gl.fenceSync === 'function') {
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          if (sync) {
            gl.flush();
            const poll = () => {
              if (disposed) {
                gl.deleteSync(sync);
                return;
              }
              const s = gl.clientWaitSync(sync, 0, 0);
              if (s === gl.TIMEOUT_EXPIRED) setTimeout(poll, 4);
              else {
                gl.deleteSync(sync);
                fn();
              }
            };
            poll();
            return;
          }
        }
        requestAnimationFrame(fn);
      };

      const tick = (now = performance.now()) => {
        if (disposed) return;
        dirty = false;
        const delta = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        const eng = engineRef.current;
        let keepRendering = false;

        if (eng && eng.camAnimating) {
          const lambda = 10;
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoalPos.x, lambda, delta);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoalPos.y, lambda, delta);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoalPos.z, lambda, delta);

          controls.target.x = THREE.MathUtils.damp(controls.target.x, _camGoalTarget.x, lambda, delta);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _camGoalTarget.y, lambda, delta);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _camGoalTarget.z, lambda, delta);

          camera.up.lerp(_camGoalUp, 1 - Math.exp(-lambda * delta)).normalize();

          const distPos = camera.position.distanceTo(_camGoalPos);
          const distTgt = controls.target.distanceTo(_camGoalTarget);
          if (distPos < 0.08 && distTgt < 0.05) {
            camera.position.copy(_camGoalPos);
            controls.target.copy(_camGoalTarget);
            camera.up.copy(_camGoalUp);
            eng.camAnimating = false;
          } else {
            keepRendering = true;
          }
        }

        if (controls.update()) {
          if (controls.enableDamping) keepRendering = true;
        }

        renderer.render(scene, camera);

        if (keepRendering) {
          if (isSoftwareGl) {
            afterDraw(() => requestRender());
          } else {
            requestRender();
          }
        }
      };

      const requestRender = () => {
        if (disposed || dirty) return;
        dirty = true;
        frameId = requestAnimationFrame(tick);
      };

      const applyPreset = (preset: CameraPreset, immediate = false) => {
        const b = boundsRef.current;
        const c = b.centerLocal;
        const d = b.radius * 1.45;

        _camGoalTarget.copy(c);
        if (preset === 'plan') {
          _camGoalPos.set(c.x, c.y + d * 1.25, c.z + 0.01);
          _camGoalUp.set(0, 0, -1);
        } else if (preset === 'front') {
          _camGoalPos.set(c.x, c.y, c.z + d * 1.25);
          _camGoalUp.set(0, 1, 0);
        } else if (preset === 'side') {
          _camGoalPos.set(c.x + d * 1.25, c.y, c.z);
          _camGoalUp.set(0, 1, 0);
        } else {
          _camGoalPos.set(c.x + d * 0.85, c.y + d * 0.72, c.z + d * 0.92);
          _camGoalUp.set(0, 1, 0);
        }

        if (immediate || isSoftwareGl) {
          camera.position.copy(_camGoalPos);
          controls.target.copy(_camGoalTarget);
          camera.up.copy(_camGoalUp);
          controls.update();
          if (engineRef.current) engineRef.current.camAnimating = false;
          requestRender();
        } else {
          if (engineRef.current) engineRef.current.camAnimating = true;
          requestRender();
        }
      };

      const focusOnMember = (m: ViewerMember) => {
        const off = boundsRef.current.offset;
        const mx = (m.start.x + m.end.x) * 0.5 - off.x;
        const my = (m.start.z + m.end.z) * 0.5 - off.z;
        const mz = -((m.start.y + m.end.y) * 0.5 - off.y);

        _camGoalTarget.set(mx, my, mz);
        const span = Math.max(18, Math.min(48, (m.lengthFt || 12) * 1.8));
        _camGoalPos.set(mx + span * 0.9, my + span * 0.75, mz + span * 0.95);
        _camGoalUp.set(0, 1, 0);

        if (isSoftwareGl) {
          camera.position.copy(_camGoalPos);
          controls.target.copy(_camGoalTarget);
          camera.up.copy(_camGoalUp);
          controls.update();
          requestRender();
        } else {
          if (engineRef.current) engineRef.current.camAnimating = true;
          requestRender();
        }
      };

      controls.addEventListener('start', () => {
        if (engineRef.current) engineRef.current.camAnimating = false;
      });
      controls.addEventListener('change', () => requestRender());

      // Click & Hover Raycasting (distinguish click vs orbit drag via <5px pointer travel)
      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();
      let downX = 0;
      let downY = 0;
      let lastHoverCheck = 0;

      const pickMember = (clientX: number, clientY: number): ViewerMember | null => {
        const eng = engineRef.current;
        if (!eng || eng.pickableMeshes.length === 0) return null;
        const rect = renderer.domElement.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(eng.pickableMeshes, false);
        if (hits.length === 0) return null;
        const hit = hits[0];
        const inst = hit.object as THREE.InstancedMesh;
        const list = eng.meshToBatchItems.get(inst);
        if (!list || hit.instanceId === undefined) return null;
        return list[hit.instanceId] || null;
      };

      const onPointerDown = (e: PointerEvent) => {
        downX = e.clientX;
        downY = e.clientY;
      };

      const onPointerUp = (e: PointerEvent) => {
        if (e.button !== 0) return;
        const travel = Math.hypot(e.clientX - downX, e.clientY - downY);
        if (travel > 5) return; // User was orbiting/panning
        const picked = pickMember(e.clientX, e.clientY);
        onSelectRef.current(picked);
      };

      const onPointerMove = (e: PointerEvent) => {
        const now = performance.now();
        if (now - lastHoverCheck < 55) return;
        lastHoverCheck = now;
        if (e.buttons !== 0) return;
        const picked = pickMember(e.clientX, e.clientY);
        renderer.domElement.style.cursor = picked ? 'pointer' : 'grab';
        setHoveredMember(picked);
      };

      renderer.domElement.style.cursor = 'grab';
      renderer.domElement.addEventListener('pointerdown', onPointerDown);
      renderer.domElement.addEventListener('pointerup', onPointerUp);
      renderer.domElement.addEventListener('pointermove', onPointerMove);

      const resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.max(entry.contentRect.width, 200);
        const h = Math.max(entry.contentRect.height, 200);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      });
      resizeObserver.observe(container);

      engineRef.current = {
        scene,
        camera,
        renderer,
        controls,
        pmremTarget,
        profileGeometries,
        batchesGroup,
        gridGroup,
        highlightMesh,
        preciseGroup,
        preciseMat,
        preciseEdgeMat,
        pickableMeshes: [],
        meshToBatchItems: new Map(),
        isSoftwareGl,
        camAnimating: false,
        requestRender,
        applyPreset,
        focusOnMember,
      };

      applyPreset('iso', true);

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        resizeObserver.disconnect();
        renderer.domElement.removeEventListener('pointerdown', onPointerDown);
        renderer.domElement.removeEventListener('pointerup', onPointerUp);
        renderer.domElement.removeEventListener('pointermove', onPointerMove);
        controls.dispose();

        const disposedMats = new Set<THREE.Material>();
        batchesGroup.traverse((obj) => {
          if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
            if (Array.isArray(obj.material)) obj.material.forEach((m) => disposedMats.add(m));
            else disposedMats.add(obj.material);
          }
        });
        disposedMats.forEach((m) => m.dispose());

        preciseGroup.traverse((obj) => {
          if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
            obj.geometry.dispose();
          }
        });

        gridGroup.traverse((obj) => {
          if (obj instanceof THREE.LineSegments || obj instanceof THREE.GridHelper) {
            obj.geometry.dispose();
            if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
            else obj.material.dispose();
          }
        });
        Object.values(profileGeometries).forEach((g) => g.dispose());
        highlightMat.dispose();
        preciseMat.dispose();
        preciseEdgeMat.dispose();
        pmremTarget.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
        engineRef.current = null;
      };
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'Unable to initialize 3D WebGL context.');
    }
  }, []);

  // Re-frame camera & adapt clipping planes / fog density when project bounds change
  const prevOffsetKeyRef = useRef('');
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.camera.near = Math.max(0.25, boundsInfo.radius * 0.002);
    eng.camera.far = Math.max(8000, boundsInfo.radius * 14);
    eng.camera.updateProjectionMatrix();
    eng.controls.maxDistance = Math.max(3500, boundsInfo.radius * 6);
    if (eng.scene.fog instanceof THREE.FogExp2) {
      eng.scene.fog.density = Math.min(0.001, 0.22 / Math.max(180, boundsInfo.radius));
    }
    const key = `${boundsInfo.offset.x.toFixed(1)}_${boundsInfo.offset.y.toFixed(1)}_${boundsInfo.radius.toFixed(1)}`;
    if (prevOffsetKeyRef.current !== key) {
      prevOffsetKeyRef.current = key;
      eng.applyPreset(activePreset, true);
    }
  }, [boundsInfo, activePreset]);

  // Build InstancedMesh batches whenever batches, bounds, or shape mode change
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;

    // Clear old instanced meshes & dispose shared materials exactly once
    const disposedMats = new Set<THREE.Material>();
    while (eng.batchesGroup.children.length > 0) {
      const child = eng.batchesGroup.children[0];
      eng.batchesGroup.remove(child);
      if (child instanceof THREE.InstancedMesh) {
        if (Array.isArray(child.material)) child.material.forEach((m) => disposedMats.add(m));
        else disposedMats.add(child.material);
      }
    }
    disposedMats.forEach((m) => m.dispose());

    eng.pickableMeshes = [];
    eng.meshToBatchItems.clear();

    for (const batch of batches) {
      if (batch.items.length === 0) continue;

      const mat = new THREE.MeshStandardMaterial({
        color: batch.color,
        roughness: batch.roughness,
        metalness: batch.metalness,
        transparent: batch.transparent,
        opacity: batch.opacity,
        wireframe: Boolean(batch.wireframe),
        depthWrite: batch.depthWrite ?? !batch.transparent,
        emissive: batch.emissive ?? 0x000000,
        emissiveIntensity: batch.emissiveIntensity ?? 0,
      });

      const cScale = batch.crossScale ?? 1.0;
      const lScale = batch.lenScale ?? 1.0;

      if (activeShapeMode === 'boxes') {
        const boxMatrices: { matrix: THREE.Matrix4; member: ViewerMember }[] = [];
        const multiBuckets = new Map<ProfileShapeKind, { matrix: THREE.Matrix4; member: ViewerMember }[]>();

        for (let i = 0; i < batch.items.length; i++) {
          const item = batch.items[i];
          if (item.preciseParts && item.preciseParts.length > 1) {
            if (appendMultiPartInstances(item, item.preciseParts, boundsInfo.offset, cScale, lScale, multiBuckets)) {
              continue;
            }
          }
          const matCopy = new THREE.Matrix4();
          composeMemberMatrix(item, boundsInfo.offset, matCopy, cScale, lScale);
          boxMatrices.push({ matrix: matCopy, member: item });
        }

        if (boxMatrices.length > 0) {
          multiBuckets.set('box', [...(multiBuckets.get('box') ?? []), ...boxMatrices]);
        }

        for (const [kind, entries] of multiBuckets.entries()) {
          if (entries.length === 0) continue;
          const inst = new THREE.InstancedMesh(eng.profileGeometries[kind], mat, entries.length);
          inst.frustumCulled = false;
          const pickItems: ViewerMember[] = new Array(entries.length);
          for (let i = 0; i < entries.length; i++) {
            inst.setMatrixAt(i, entries[i].matrix);
            pickItems[i] = entries[i].member;
          }
          inst.instanceMatrix.needsUpdate = true;
          eng.batchesGroup.add(inst);
          if (batch.pickable) {
            eng.pickableMeshes.push(inst);
            eng.meshToBatchItems.set(inst, pickItems);
          }
        }
      } else {
        const groupedEntries = new Map<ProfileShapeKind, { matrix: THREE.Matrix4; member: ViewerMember }[]>();
        for (const item of batch.items) {
          if (item.preciseParts && item.preciseParts.length > 1) {
            if (appendMultiPartInstances(item, item.preciseParts, boundsInfo.offset, cScale, lScale, groupedEntries)) {
              continue;
            }
          }
          const kind = inferMemberShapeKind(item);
          let arr = groupedEntries.get(kind);
          if (!arr) {
            arr = [];
            groupedEntries.set(kind, arr);
          }
          const matCopy = new THREE.Matrix4();
          composeMemberMatrix(item, boundsInfo.offset, matCopy, cScale, lScale);
          arr.push({ matrix: matCopy, member: item });
        }

        for (const [kind, entries] of groupedEntries.entries()) {
          if (entries.length === 0) continue;
          const geo = eng.profileGeometries[kind];
          const inst = new THREE.InstancedMesh(geo, mat, entries.length);
          inst.frustumCulled = false;
          const pickItems: ViewerMember[] = new Array(entries.length);

          for (let i = 0; i < entries.length; i++) {
            inst.setMatrixAt(i, entries[i].matrix);
            pickItems[i] = entries[i].member;
          }
          inst.instanceMatrix.needsUpdate = true;

          eng.batchesGroup.add(inst);
          if (batch.pickable) {
            eng.pickableMeshes.push(inst);
            eng.meshToBatchItems.set(inst, pickItems);
          }
        }
      }
    }

    eng.requestRender();
  }, [batches, boundsInfo, activeShapeMode]);

  // Build Reference Grid & IFC Grid Axes
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;

    while (eng.gridGroup.children.length > 0) {
      const child = eng.gridGroup.children[0];
      eng.gridGroup.remove(child);
      if (child instanceof THREE.LineSegments || child instanceof THREE.GridHelper) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }

    if (showGrid) {
      const gridSize = Math.max(120, Math.ceil((boundsInfo.radius * 2.2) / 20) * 20);
      const divisions = Math.min(40, Math.max(12, Math.round(gridSize / 10)));
      const helper = new THREE.GridHelper(gridSize, divisions, 0x334155, 0x1e293b);
      helper.position.y = -0.05;
      eng.gridGroup.add(helper);

      if (gridAxes.length > 0) {
        const verts: number[] = [];
        const pad = 12;
        const minX = boundsInfo.minLocal.x - pad;
        const maxX = boundsInfo.maxLocal.x + pad;
        const minZ = boundsInfo.minLocal.z - pad;
        const maxZ = boundsInfo.maxLocal.z + pad;

        for (const g of gridAxes) {
          if (g.axis === 'U') {
            const x = g.coordFt - boundsInfo.offset.x;
            verts.push(x, 0.02, minZ, x, 0.02, maxZ);
          } else {
            const z = -(g.coordFt - boundsInfo.offset.y);
            verts.push(minX, 0.02, z, maxX, 0.02, z);
          }
        }
        if (verts.length > 0) {
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
          const mat = new THREE.LineBasicMaterial({
            color: 0x475569,
            transparent: true,
            opacity: 0.65,
          });
          eng.gridGroup.add(new THREE.LineSegments(geo, mat));
        }
      }
    }

    eng.requestRender();
  }, [showGrid, gridAxes, boundsInfo]);

  // Update Selected Member Gold Highlight Mesh
  const selectedMember = useMemo(
    () => (selectedMemberId ? members.find((m) => m.id === selectedMemberId || m.diffId === selectedMemberId) || null : null),
    [members, selectedMemberId]
  );

  // Fetch native full-detail IFC geometry on demand for the single selected member
  useEffect(() => {
    let cancelled = false;
    if (!selectedMember || !activePreciseSelected) {
      setFetchedPrecise(null);
      if (!selectedMember) onPreciseStatsRef.current?.(null);
      return;
    }

    const isStickSide =
      selectedMember.matchStatus === 'matched_stick' || selectedMember.matchStatus === 'extra_in_stick';
    const which: 'stick' | 'final' = isStickSide ? 'stick' : 'final';

    if (projectId && hasProjectIfcSource(projectId, which)) {
      onPreciseStatsRef.current?.({
        partCount: selectedMember.preciseParts?.length ?? 0,
        source: 'parsed_cache',
        loading: true,
      });
      loadProjectIfcText(projectId, which)
        .then((text) => {
          if (cancelled || !text) return;
          const tf = isStickSide ? appliedShift : undefined;
          const parts = extractPreciseElementShape(text, selectedMember.ifcId, tf);
          if (!cancelled) {
            setFetchedPrecise({ memberId: selectedMember.id, parts });
            onPreciseStatsRef.current?.({
              partCount: parts.length,
              source: parts.length > 0 ? 'native_ifc' : 'envelope',
              loading: false,
            });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setFetchedPrecise(null);
            onPreciseStatsRef.current?.({
              partCount: selectedMember.preciseParts?.length ?? 0,
              source: selectedMember.preciseParts?.length ? 'parsed_cache' : 'envelope',
              loading: false,
            });
          }
        });
    } else {
      setFetchedPrecise(null);
      const cachedCount = selectedMember.preciseParts?.length ?? 0;
      onPreciseStatsRef.current?.({
        partCount: cachedCount,
        source: cachedCount > 0 ? 'parsed_cache' : 'envelope',
        loading: false,
      });
    }

    return () => {
      cancelled = true;
    };
  }, [selectedMember, activePreciseSelected, projectId, appliedShift]);

  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;

    while (eng.preciseGroup.children.length > 0) {
      const child = eng.preciseGroup.children[0];
      eng.preciseGroup.remove(child);
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
        }
      });
    }

    if (!selectedMember) {
      eng.highlightMesh.visible = false;
      eng.preciseGroup.visible = false;
      eng.requestRender();
      return;
    }

    const activeParts =
      activePreciseSelected && fetchedPrecise?.memberId === selectedMember.id && fetchedPrecise.parts.length > 0
        ? fetchedPrecise.parts
        : activePreciseSelected && selectedMember.preciseParts && selectedMember.preciseParts.length > 0
        ? selectedMember.preciseParts
        : null;

    if (activeParts && activeParts.length > 0) {
      populatePreciseGroup(eng.preciseGroup, activeParts, boundsInfo.offset, eng.preciseMat, eng.preciseEdgeMat);
      if (eng.preciseGroup.children.length > 0) {
        eng.preciseGroup.visible = true;
        eng.highlightMesh.visible = false;
        eng.requestRender();
        return;
      }
    }

    eng.preciseGroup.visible = false;
    const shapeKind: ProfileShapeKind =
      activeShapeMode === 'profiles' ? inferMemberShapeKind(selectedMember) : 'box';
    if (eng.highlightMesh.geometry !== eng.profileGeometries[shapeKind]) {
      eng.highlightMesh.geometry = eng.profileGeometries[shapeKind];
    }

    composeMemberMatrix(selectedMember, boundsInfo.offset, eng.highlightMesh.matrix, 1.12, 1.01);
    eng.highlightMesh.matrixWorldNeedsUpdate = true;
    eng.highlightMesh.visible = true;
    eng.requestRender();
  }, [selectedMember, boundsInfo, activeShapeMode, activePreciseSelected, fetchedPrecise]);

  // Focus camera when triggered explicitly (e.g. clicking row in table or Focus Selected button)
  useEffect(() => {
    if (focusRequestTick === 0 || !selectedMember || !engineRef.current) return;
    engineRef.current.focusOnMember(selectedMember);
  }, [focusRequestTick, selectedMember]);

  const handlePresetClick = (preset: CameraPreset) => {
    setActivePreset(preset);
    engineRef.current?.applyPreset(preset, false);
  };

  if (webglError) {
    return (
      <div className="h-full min-h-[420px] flex items-center justify-center bg-slate-950 text-slate-300 text-xs p-6 text-center">
        <div>
          <p className="font-semibold text-white">3D WebGL Viewport Unavailable</p>
          <p className="text-slate-400 mt-1">{webglError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full min-h-[480px] bg-[#0b1220] select-none overflow-hidden">
      {/* Dedicated Empty WebGL Mount Container */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Top-Left Minimal Legend & Hover Readout (No backdrop-blur over WebGL) */}
      <div className="absolute top-3 left-3 pointer-events-none flex flex-col gap-1.5 max-w-[85%]">
        <div className="pointer-events-auto inline-flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-1.5 bg-[#0f172a]/95 border border-slate-700/80 rounded-md text-[11px] text-slate-200">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-cyan-500 inline-block rounded-[2px]" />
            Extra Columns
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-rose-500 inline-block rounded-[2px]" />
            Extra Beams
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-purple-500 inline-block rounded-[2px]" />
            Braces
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-orange-400 inline-block rounded-[2px]" />
            Secondary
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-emerald-500 inline-block rounded-[2px]" />
            Plates
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-amber-400 inline-block rounded-[2px]" />
            Bolts/Studs
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-pink-500 inline-block rounded-[2px]" />
            Welds
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-indigo-500 inline-block rounded-[2px]" />
            Complex Parts
          </span>
          {isolationMode === 'missing_plus_ghost' && (
            <span className="inline-flex items-center gap-1.5 text-slate-400">
              <span className="w-2.5 h-2.5 bg-slate-500/60 border border-slate-400 inline-block rounded-[2px]" />
              Matched Final Ghost
            </span>
          )}
          {isolationMode === 'full_overlay' && (
            <>
              <span className="inline-flex items-center gap-1.5 text-slate-200">
                <span className="w-2.5 h-2.5 bg-slate-500 border border-slate-300 inline-block rounded-[2px]" />
                {comparisonMode === 'model_vs_model' ? 'Model B Core (Thinner)' : 'Matched Final Core'}
              </span>
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                <span className="w-2.5 h-2.5 bg-amber-500/60 border border-amber-400 inline-block rounded-[2px]" />
                {comparisonMode === 'model_vs_model' ? 'Model A Shell (Thicker)' : 'Stick Overlay Shell'}
              </span>
              <span className="inline-flex items-center gap-1.5 text-lime-300">
                <span className="w-2.5 h-2.5 bg-lime-500 inline-block rounded-[2px]" />
                {comparisonMode === 'model_vs_model' ? 'Extra in Model A' : 'Extra in Stick'}
              </span>
            </>
          )}
          {isolationMode === 'final_vs_stick_overlay' && (
            <>
              <span className="inline-flex items-center gap-1.5 text-slate-200">
                <span className="w-2.5 h-2.5 bg-slate-500 border border-slate-300 inline-block rounded-[2px]" />
                {comparisonMode === 'model_vs_model' ? 'Model A Core (Thinner)' : 'Stick Core (Thinner)'}
              </span>
              <span className="inline-flex items-center gap-1.5 text-amber-300">
                <span className="w-2.5 h-2.5 bg-amber-500/60 border border-amber-400 inline-block rounded-[2px]" />
                {comparisonMode === 'model_vs_model' ? 'Model B Shell (Thicker)' : 'Final 3D Shell (Thicker)'}
              </span>
              <span className="inline-flex items-center gap-1.5 text-lime-300">
                <span className="w-2.5 h-2.5 bg-lime-500 inline-block rounded-[2px]" />
                {comparisonMode === 'model_vs_model' ? 'Extra in Model A' : 'Extra in Stick'}
              </span>
            </>
          )}
        </div>

        {hoveredMember && (
          <div className="inline-flex items-center gap-2 px-2.5 py-1 bg-[#0f172a]/95 border border-slate-700/80 rounded-md text-[11px] font-mono text-slate-100">
            <span
              className="w-2 h-2 rounded-[2px] shrink-0"
              style={{
                backgroundColor:
                  hoveredMember.role === 'steel_column'
                    ? '#06b6d4'
                    : hoveredMember.role === 'steel_beam'
                    ? '#f43f5e'
                    : hoveredMember.role === 'steel_brace'
                    ? '#a855f7'
                    : hoveredMember.role === 'steel_plate'
                    ? '#10b981'
                    : hoveredMember.role === 'connection_fastener'
                    ? '#fbbf24'
                    : hoveredMember.role === 'connection_weld'
                    ? '#ec4899'
                    : hoveredMember.role === 'connection_assembly'
                    ? '#6366f1'
                    : '#fb923c',
              }}
            />
            <span className="font-semibold truncate max-w-[200px]">{hoveredMember.name}</span>
            <span className="text-slate-300 font-sans">
              {getSubCategoryShortLabel(classifySteelSubCategory(hoveredMember))}
            </span>
            <span className="text-slate-400">{hoveredMember.profileName}</span>
            <span className="text-slate-300 tabular-nums">{hoveredMember.lengthFt.toFixed(2)} ft</span>
            {hoveredMember.levelName && (
              <span className="text-cyan-300">{hoveredMember.levelName}</span>
            )}
          </div>
        )}
      </div>

      {/* Collapsible Bottom Camera Dock (Zero Mid-Screen Occlusion) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center max-w-[96%]">
        <button
          type="button"
          onClick={() => setControlsCollapsed((v) => !v)}
          className="px-2.5 py-0.5 mb-1 bg-[#0f172a]/95 border border-slate-700/80 rounded text-[10px] font-medium text-slate-300 hover:text-white inline-flex items-center gap-1"
        >
          {controlsCollapsed ? (
            <>
              <ChevronUp className="w-3 h-3" /> Camera Controls
            </>
          ) : (
            <>
              <ChevronDown className="w-3 h-3" /> Hide Controls
            </>
          )}
        </button>

        {!controlsCollapsed && (
          <div className="px-2 py-1.5 bg-[#0f172a]/95 border border-slate-700/80 rounded-md flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
            {(
              [
                ['iso', '3D Iso'],
                ['plan', 'Top Plan (X-Y)'],
                ['front', 'Front (X-Z)'],
                ['side', 'Side (Y-Z)'],
              ] as const
            ).map(([preset, label]) => (
              <button
                key={preset}
                type="button"
                onClick={() => handlePresetClick(preset)}
                className={`px-2 py-1 rounded transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                  activePreset === preset
                    ? 'bg-slate-100 text-slate-900 font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
              >
                {preset === 'iso' && <Box className="w-3 h-3" />}
                {label}
              </button>
            ))}

            <div className="h-4 w-px bg-slate-700 mx-0.5" />

            <button
              type="button"
              onClick={() => handlePresetClick(activePreset)}
              title="Reset & Fit All"
              className="px-2 py-1 rounded text-slate-300 hover:text-white hover:bg-slate-800 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Maximize2 className="w-3 h-3" />
              Fit
            </button>

            {selectedMember && (
              <button
                type="button"
                onClick={() => engineRef.current?.focusOnMember(selectedMember)}
                title="Zoom to selected member"
                className="px-2 py-1 rounded bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 border border-amber-500/40 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Crosshair className="w-3 h-3" />
                Focus Selected
              </button>
            )}

            <button
              type="button"
              onClick={toggleShapeMode}
              title="Toggle between fast box solids and extruded Revit/Tekla steel profiles (I-Beams, HSS, Channels, Angles, Hex Bolts)"
              className={`px-2 py-1 rounded inline-flex items-center gap-1 whitespace-nowrap ${
                activeShapeMode === 'profiles'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/50 font-medium'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <Layers className="w-3 h-3" />
              {activeShapeMode === 'profiles' ? 'Real Profiles' : 'Box Solids'}
            </button>

            <button
              type="button"
              onClick={togglePreciseSelected}
              title="Render the exact native IFC CAD shape (holes, chamfers, polygon extrusions, multi-part bolts) for the currently selected element"
              className={`px-2 py-1 rounded inline-flex items-center gap-1 whitespace-nowrap ${
                activePreciseSelected
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-400/50 font-medium'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              Precise Selected
            </button>

            <button
              type="button"
              onClick={() => setShowGrid((g) => !g)}
              className={`px-2 py-1 rounded inline-flex items-center gap-1 whitespace-nowrap ${
                showGrid
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
            >
              <Grid3X3 className="w-3 h-3" />
              Grid
            </button>

            {onToggleExpand && (
              <button
                type="button"
                onClick={onToggleExpand}
                title={isExpanded ? 'Exit expanded 3D view (Esc)' : 'Expand 3D viewport to full screen'}
                className={`px-2 py-1 rounded inline-flex items-center gap-1 whitespace-nowrap ${
                  isExpanded
                    ? 'bg-slate-100 text-slate-900 font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800'
                }`}
              >
                {isExpanded ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                {isExpanded ? 'Exit Expand' : 'Expand'}
              </button>
            )}

            <span className="hidden md:inline-flex items-center gap-1 text-[10px] text-slate-400 pl-1 border-l border-slate-700">
              <Eye className="w-3 h-3" />
              Drag orbit · Right-drag pan · Scroll zoom · Click member
            </span>
          </div>
        )}
      </div>

      {batches.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="px-4 py-3 bg-[#0f172a]/95 border border-slate-700 rounded-md text-center text-xs text-slate-300">
            <RotateCcw className="w-4 h-4 mx-auto mb-1.5 text-slate-400" />
            <div>No members match the active Missing / Role / Level filters.</div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              Enable Beams/Columns or switch to Missing + Ghost Context.
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
