import type { SteelSubCategory } from '../engine/steelTaxonomy';

export type ElementRole =
  | 'steel_beam'
  | 'steel_column'
  | 'steel_brace'
  | 'steel_plate'
  | 'secondary_steel'
  | 'connection_fastener'
  | 'connection_weld'
  | 'connection_assembly'
  | 'concrete_pier'
  | 'concrete_footing'
  | 'concrete_pedestal'
  | 'concrete_grade_beam'
  | 'concrete_slab'
  | 'concrete_wall';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type PreciseShapePart =
  | {
      kind: 'extruded_polygon';
      outer: [number, number][];
      holes?: [number, number][][];
      start: Vec3;
      end: Vec3;
      xAxis: Vec3;
      yAxis: Vec3;
    }
  | {
      kind: 'cylinder';
      start: Vec3;
      end: Vec3;
      radiusFt: number;
    }
  | {
      kind: 'oriented_box';
      center: Vec3;
      xAxis: Vec3;
      yAxis: Vec3;
      zAxis: Vec3;
      sizeXFt: number;
      sizeYFt: number;
      sizeZFt: number;
    }
  | {
      kind: 'tri_mesh';
      positions: number[];
    };

export interface ParsedIfcElement {
  id: number;
  globalId: string;
  ifcClass: string;
  role: ElementRole;
  name: string;
  tag: string;
  material: 'steel' | 'concrete' | 'masonry' | 'composite' | 'unknown';
  materialLabel: string;
  profileName: string;
  profileType: 'I-Shape' | 'HSS-Rect' | 'HSS-Round' | 'Round-Bar' | 'L-Angle' | 'C-Channel' | 'T-Shape' | 'Plate' | 'Other';
  profileDepthIn: number;
  profileWidthIn: number;
  start: Vec3; // feet
  end: Vec3; // feet
  midpoint: Vec3; // feet
  lengthFt: number;
  betaAngleDeg: number; // local axis orientation in degrees [0, 360)
  webVector: Vec3;
  hasSolidOrientation?: boolean;
  llvOrLlh?: 'LLV' | 'LLH' | 'N/A';
  levelName?: string;
  datumType?: 'TOS' | 'BOD' | 'TOC' | 'T/PIER' | 'FF' | 'UNKNOWN';
  predefinedType?: string;
  description?: string;
  objectType?: string;
  typeName?: string;
  groupName?: string;
  aggregateParentType?: string;
  aggregateParentName?: string;
  localMinDimIn?: number;
  localMidDimIn?: number;
  weightLb?: number;
  classificationReason?: string;
  metadataGroupKey?: string;
  loadBearing?: 'TRUE' | 'FALSE' | 'UNSPECIFIED';
  mark?: string;
  externalId?: string;
  preciseParts?: PreciseShapePart[];
  properties: Record<string, string | number | boolean>;
}

export interface MetadataGroupSummary {
  groupKey: string;
  ifcClass: string;
  familyLabel: string;
  profileName: string;
  predefinedType: string;
  materialLabel: string;
  avgLengthFt: number;
  crossSectionLabel: string;
  loadBearing: 'TRUE' | 'FALSE' | 'UNSPECIFIED';
  sampleMetadata: string;
  stickCount: number;
  finalCount: number;
  assignedRole: ElementRole;
  defaultRole: ElementRole;
  classificationReason: string;
}

export interface RawClassBreakdown {
  rawCount: number;
  keptPrimaryCount: number;
  reclassifiedConnectionOrPlate: number;
  reclassifiedSecondary: number;
  reclassifiedConcrete: number;
  shortUnder4Ft: number;
  aggregateSubParts: number;
  topFamilies: Array<{ label: string; count: number }>;
}

export interface ParsedIfcModel {
  fileName: string;
  schema: string;
  lengthUnit: 'ft' | 'in' | 'mm' | 'm';
  unitScaleToFeet: number;
  entityCount: number;
  gridAxes: { label: string; axis: 'U' | 'V'; coordFt: number }[];
  elements: ParsedIfcElement[];
  countsByRole: Record<ElementRole, number>;
  rawClassCounts: Record<string, number>;
  skippedClassCounts?: Record<string, number>;
  zeroGeomCount?: number;
  rawBeamAudit?: RawClassBreakdown;
  rawColumnAudit?: RawClassBreakdown;
  parseWarnings: string[];
}

export type MatchMethod =
  | 'id_or_name'
  | 'spatial_exact'
  | 'spatial_tolerant'
  | 'continuous_span'
  | 'name_fallback';

export interface ElementDiffRecord {
  id: string;
  stickElement?: ParsedIfcElement;
  finalElement?: ParsedIfcElement;
  matchStatus: 'matched' | 'missing_in_stick' | 'extra_in_stick';
  matchMethod?: MatchMethod;
  role: ElementRole;
  label: string;
  profileStick: string;
  profileFinal: string;
  profileMatch: boolean;
  xyDeltaIn: number;
  zDeltaIn: number;
  lengthDeltaIn: number;
  betaDeltaDeg: number;
  orientationStatus: 'aligned' | 'rotated_90' | 'angular_drift' | 'na';
  issueFlags: string[];
}

export interface SteelCountMetrics {
  beams: { stick: number; final: number };
  columns: { stick: number; final: number };
  bracesAndMembers: { stick: number; final: number };
  plates: { stick: number; final: number };
  secondarySteel: { stick: number; final: number };
  totalPrimarySteel: { stick: number; final: number };
  totalAllSteel: { stick: number; final: number };
  primaryRecallPct: number;
  allSteelRecallPct: number;
  beamDiagnostics?: {
    stickRawIfcBeam: number;
    finalRawIfcBeam: number;
    stickShortUnder4Ft: number;
    finalShortUnder4Ft: number;
    stickDuplicateBeams: number;
    stickMultiSpanContinuous: number;
    finalReclassifiedToPlateOrSecondary?: number;
    finalAggregateSubParts?: number;
    finalTopFamilies?: Array<{ label: string; count: number }>;
  };
  columnDiagnostics?: {
    stickRawIfcColumn: number;
    finalRawIfcColumn: number;
    stickShortUnder4Ft: number;
    finalShortUnder4Ft: number;
    finalReclassifiedHardwareOrSecondary: number;
    finalAggregateSubParts: number;
    stickUniqueColumnLines?: number;
    finalUniqueColumnLines?: number;
    finalStackedMultiTierSegments?: number;
    finalCoLocatedDuplicates?: number;
    finalTopFamilies: Array<{ label: string; count: number }>;
  };
}

export interface ConnectionMetrics {
  stickConnectionsCount: number; // expected 0 in stick model
  stickZeroBaselinePass: boolean;
  finalFastenersAndBolts: number;
  finalWelds: number;
  finalGussetsAndPlates: number;
  finalAssemblies: number;
  totalFinalConnections: number;
  connectionsMissingCount: number;
  matchedConnectionsCount?: number;
  extraConnectionsCount?: number;
  shearStudsDetected: number;
  momentFlagsDetected: number;
  connectionReadinessPct: number;
}

export interface ConcreteInterfaceMetrics {
  stickConcreteCount: number;
  finalConcreteCount: number;
  drilledPiersCount: number;
  pierCapsAndFootingsCount: number;
  pedestalsAndGradeBeamsCount: number;
  concreteWallsCount: number;
  compositeSlabsCount: number;
  baseplatesDetected: number;
  columnBaseElevationMatches: number;
  columnBaseElevationTotal: number;
  avgBaseOffsetErrorIn: number; // e.g., T/PIER + 1.5" grout vs 0'-0" FF
  pourStopOverhangCount: number;
  concreteInterfaceScorePct: number;
}

export interface GeometryPlacementMetrics {
  matchedPairsCount: number;
  xyRmsFt: number;
  xyRmsIn: number;
  xyMaxDriftIn: number;
  zRmsFt: number;
  zRmsIn: number;
  zMaxErrorIn: number;
  avgLengthSetbackIn: number; // stick CL-to-CL vs coped/setback physical member
  copesAndWorkPointsPending: number;
  profileExactMatchPct: number;
  placementScorePct: number;
}

export interface OrientationMetrics {
  totalChecked: number;
  exactAlignedCount: number;
  columnRotated90Count: number; // critical W-column strong/weak axis 90 deg error
  columnRadialDriftCount: number;
  beamOrientationCorrectPct: number;
  columnBetaAngleCorrectPct: number;
  angleLlvLlhCorrectPct: number;
  overallOrientationPct: number;
}

export interface RfiDoubtItem {
  id: string;
  category: 'FV' | 'SEE_ARCH' | 'BY_VENDOR' | 'PROGRESS_75' | 'DATUM_SHX' | 'GRID_DRIFT' | 'CONNECTION_INPUT';
  sheetRef: string;
  summary: string;
  impact: 'High' | 'Medium' | 'Low';
  resolved: boolean;
  source: 'pdf_scan' | 'ifc_audit' | 'manual';
}

export interface CompletionBreakdown {
  stickModelFidelityPct: number; // closeness to ideal 95-98% 3D stick model
  overall3dCompletionPct: number; // readiness vs final LOD 350/400 fabrication model
  idealStickCeilingPct: number; // e.g. 96.5% automated ceiling
  gapToIdealStickPct: number;
  gapToFinal3dPct: number;
  dimensionsAndPlacementWeightPct: number;
  orientationWeightPct: number;
  steelCountWeightPct: number;
  connectionsWeightPct: number;
  concreteInterfaceWeightPct: number;
}

export type ViewerMatchStatus =
  | 'missing_in_stick'
  | 'matched_final'
  | 'matched_stick'
  | 'extra_in_stick'
  | 'concrete_context';

export interface ViewerMember {
  id: string;
  ifcId: number;
  ifcClass: string;
  role: ElementRole;
  subCategory?: SteelSubCategory;
  name: string;
  profileName: string;
  profileType?: ParsedIfcElement['profileType'];
  profileDepthIn: number;
  profileWidthIn: number;
  levelName?: string;
  predefinedType?: string;
  objectType?: string;
  typeName?: string;
  start: Vec3;
  end: Vec3;
  lengthFt: number;
  betaAngleDeg: number;
  webVector?: Vec3;
  matchStatus: ViewerMatchStatus;
  matchMethod?: MatchMethod;
  classificationReason?: string;
  diffId?: string;
  preciseParts?: PreciseShapePart[];
}

export interface ExtractionReconciliation {
  stickRawClassCounts: Record<string, number>;
  finalRawClassCounts: Record<string, number>;
  stickSkippedClassCounts: Record<string, number>;
  finalSkippedClassCounts: Record<string, number>;
  stickTotalParsed: number;
  finalTotalParsed: number;
  stickZeroGeomCount: number;
  finalZeroGeomCount: number;
  stickFramingTotal: number;
  stickFramingMatched: number;
  stickFramingExtra: number;
  finalFramingTotal: number;
  finalFramingMatched: number;
  finalFramingMissing: number;
  finalConnectionsTotal: number;
  finalConnectionsMissing: number;
  finalConcreteTotal: number;
  stickMinZFt?: number;
  stickMaxZFt?: number;
  finalMinZFt?: number;
  finalMaxZFt?: number;
  appliedShiftXFt?: number;
  appliedShiftYFt?: number;
  appliedShiftZFt?: number;
  appliedRotDeg?: number;
}

export interface MissingElementsSummary {
  columns: number;
  beams: number;
  braces: number;
  secondarySteel: number;
  plates: number;
  fasteners: number;
  welds: number;
  assembliesAndComplex: number;
  totalMissingFraming: number;
  totalMissingConnections: number;
  matchedFraming: number;
  matchedStickFraming?: number;
  extraInStick: number;
  matchedConnections?: number;
  extraConnections?: number;
  truncatedInViewer: boolean;
  viewerRenderedFraming?: number;
  viewerTotalFraming?: number;
  matchedByIdOrName?: number;
  matchedByTolerantGeom?: number;
  matchedByContinuousSpan?: number;
  coveredColumnSegments?: number;
}

export interface ProjectComparisonReport {
  id: string;
  projectName: string;
  projectCode: string;
  createdAt: string;
  sourceType: 'uploaded_ifc' | 'benchmark_baseline';
  comparisonMode?: 'stick_vs_3d' | 'model_vs_model';
  stickFileName: string;
  finalFileName: string;
  pdfSheetNames: string[];
  notes: string;
  steelCounts: SteelCountMetrics;
  connections: ConnectionMetrics;
  concreteInterface: ConcreteInterfaceMetrics;
  geometry: GeometryPlacementMetrics;
  orientation: OrientationMetrics;
  completion: CompletionBreakdown;
  elementDiffs: ElementDiffRecord[];
  rfiDoubts: RfiDoubtItem[];
  stickElementsSample: ParsedIfcElement[];
  finalElementsSample: ParsedIfcElement[];
  gridAxes: { label: string; axis: 'U' | 'V'; coordFt: number }[];
  metadataGroups?: MetadataGroupSummary[];
  metadataOverrides?: Record<string, ElementRole>;
  viewerMembers?: ViewerMember[];
  missingSummary?: MissingElementsSummary;
  reconciliation?: ExtractionReconciliation;
}
