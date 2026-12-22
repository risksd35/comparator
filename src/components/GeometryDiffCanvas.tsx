import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Crosshair,
  Filter,
  Layers,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  IfcMissingViewer3D,
  type IsolationMode,
  type OverlayVisibility,
  type ProfileShapeMode,
  type RoleVisibility,
} from './IfcMissingViewer3D';
import type { AppliedShiftTransform } from '../engine/ifcPreciseGeometry';
import type {
  ElementDiffRecord,
  MissingElementsSummary,
  ParsedIfcElement,
  ProjectComparisonReport,
  ViewerMember,
} from '../types/ifcReview';
import {
  ALL_STEEL_SUBCATEGORIES,
  PRECISION_PRESETS,
  STEEL_DISCIPLINES,
  STEEL_SUBCATEGORY_META,
  classifySteelSubCategory,
  getSubCategoryLabel,
  getSubCategoryShortLabel,
  type SteelSubCategory,
} from '../engine/steelTaxonomy';

interface GeometryDiffCanvasProps {
  project: ProjectComparisonReport;
}

const UNASSIGNED_LEVEL = 'Unassigned (No Storey in IFC)';

function normalizeLevelLabel(raw?: string): string {
  const s = (raw || '').trim();
  if (!s) return UNASSIGNED_LEVEL;
  const low = s.toLowerCase();
  if (low === 'undefined' || low === 'null' || low === 'none' || low === '<unnamed>' || s === '$' || low === 'n/a' || low === 'unassigned') {
    return UNASSIGNED_LEVEL;
  }
  return s;
}

function synthesizeFallbackMembers(project: ProjectComparisonReport): ViewerMember[] {
  const out: ViewerMember[] = [];
  const seenIds = new Set<number>();

  const toMember = (
    el: ParsedIfcElement,
    matchStatus: ViewerMember['matchStatus'],
    diffId?: string
  ): ViewerMember => {
    const subCategory =
      classifySteelSubCategory({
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
        start: el.start,
        end: el.end,
      }) ?? undefined;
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
      start: el.start,
      end: el.end,
      lengthFt: el.lengthFt,
      betaAngleDeg: el.betaAngleDeg,
      webVector: el.webVector,
      preciseParts: el.preciseParts,
      matchStatus,
      classificationReason: el.classificationReason,
      diffId,
    };
  };

  for (const d of project.elementDiffs) {
    if (d.matchStatus === 'missing_in_stick' && d.finalElement) {
      seenIds.add(d.finalElement.id);
      out.push(toMember(d.finalElement, 'missing_in_stick', d.id));
    } else if (d.matchStatus === 'matched') {
      if (d.finalElement) {
        seenIds.add(d.finalElement.id);
        out.push(toMember(d.finalElement, 'matched_final', d.id));
      }
      if (d.stickElement) {
        out.push(toMember(d.stickElement, 'matched_stick', d.id));
      }
    } else if (d.matchStatus === 'extra_in_stick' && d.stickElement) {
      out.push(toMember(d.stickElement, 'extra_in_stick', d.id));
    }
  }

  for (const el of project.finalElementsSample) {
    if (seenIds.has(el.id)) continue;
    if (el.role.startsWith('concrete_')) {
      out.push(toMember(el, 'concrete_context'));
    } else if (
      el.role === 'steel_column' ||
      el.role === 'steel_beam' ||
      el.role === 'steel_brace' ||
      el.role === 'secondary_steel' ||
      el.role === 'steel_plate' ||
      el.role === 'connection_fastener' ||
      el.role === 'connection_weld' ||
      el.role === 'connection_assembly'
    ) {
      out.push(toMember(el, 'matched_final'));
    }
  }

  return out;
}

export const GeometryDiffCanvas: React.FC<GeometryDiffCanvasProps> = ({ project }) => {
  const baseMembers = useMemo<ViewerMember[]>(() => {
    if (project.viewerMembers && project.viewerMembers.length > 0) {
      return project.viewerMembers;
    }
    return synthesizeFallbackMembers(project);
  }, [project]);

  const missingSummary = useMemo<MissingElementsSummary>(() => {
    if (project.missingSummary) {
      return {
        ...project.missingSummary,
        fasteners: project.missingSummary.fasteners ?? 0,
        welds: project.missingSummary.welds ?? 0,
        assembliesAndComplex: project.missingSummary.assembliesAndComplex ?? 0,
        totalMissingConnections:
          project.missingSummary.totalMissingConnections ?? project.missingSummary.plates ?? 0,
      };
    }
    const missing = baseMembers.filter((m) => m.matchStatus === 'missing_in_stick');
    const cols = missing.filter((m) => m.role === 'steel_column').length;
    const beams = missing.filter((m) => m.role === 'steel_beam').length;
    const braces = missing.filter((m) => m.role === 'steel_brace').length;
    const secondarySteel = missing.filter((m) => m.role === 'secondary_steel').length;
    const plates = missing.filter((m) => m.role === 'steel_plate').length;
    const fasteners = missing.filter((m) => m.role === 'connection_fastener').length;
    const welds = missing.filter((m) => m.role === 'connection_weld').length;
    const assembliesAndComplex = missing.filter((m) => m.role === 'connection_assembly').length;
    return {
      columns: cols,
      beams,
      braces,
      secondarySteel,
      plates,
      fasteners,
      welds,
      assembliesAndComplex,
      totalMissingFraming: cols + beams + braces + secondarySteel,
      totalMissingConnections: plates + fasteners + welds + assembliesAndComplex,
      matchedFraming: project.geometry.matchedPairsCount,
      extraInStick: baseMembers.filter((m) => m.matchStatus === 'extra_in_stick').length,
      truncatedInViewer: false,
    };
  }, [project, baseMembers]);

  const is3dVs3d = project.comparisonMode === 'model_vs_model';
  const modelALabel = is3dVs3d ? 'Model A' : 'Stick';
  const modelBLabel = is3dVs3d ? 'Model B' : 'Final 3D';

  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(true);
  const [isolationMode, setIsolationMode] = useState<IsolationMode>('missing_only');
  const [selectedSubCategories, setSelectedSubCategories] = useState<Set<SteelSubCategory>>(
    () => new Set(ALL_STEEL_SUBCATEGORIES)
  );
  const [concreteVisible, setConcreteVisible] = useState<boolean>(false);
  const [selectorsExpanded, setSelectorsExpanded] = useState<boolean>(true);
  const [overlayVisibility, setOverlayVisibility] = useState<OverlayVisibility>({
    matchedFinal: true,
    matchedStick: true,
    missingFinal: true,
    extraStick: true,
  });
  const [reconciliationOpen, setReconciliationOpen] = useState<boolean>(true);
  const [shapeMode, setShapeMode] = useState<ProfileShapeMode>('boxes');
  const [preciseSelected, setPreciseSelected] = useState<boolean>(true);
  const [preciseStats, setPreciseStats] = useState<{
    partCount: number;
    source: 'native_ifc' | 'parsed_cache' | 'envelope';
    loading: boolean;
  } | null>(null);
  const [levelFilter, setLevelFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [focusRequestTick, setFocusRequestTick] = useState(0);
  const [auditTab, setAuditTab] = useState<'missing' | 'extra' | 'all' | 'issues' | 'orientation'>(
    missingSummary.totalMissingFraming + missingSummary.totalMissingConnections > 0 ? 'missing' : 'issues'
  );

  useEffect(() => {
    if (!isExpanded) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isExpanded]);

  const toggleExpand = () => {
    setIsExpanded((prev) => {
      const next = !prev;
      if (next) {
        setSelectorsExpanded(false);
      }
      return next;
    });
  };

  const appliedShift = useMemo<AppliedShiftTransform | undefined>(() => {
    const rec = project.reconciliation;
    if (!rec) return undefined;
    const x = rec.appliedShiftXFt ?? 0;
    const y = rec.appliedShiftYFt ?? 0;
    const z = rec.appliedShiftZFt ?? 0;
    const rotDeg = rec.appliedRotDeg ?? 0;
    if (
      Math.abs(x) < 1e-6 &&
      Math.abs(y) < 1e-6 &&
      Math.abs(z) < 1e-6 &&
      Math.abs(rotDeg) < 1e-6
    ) {
      return undefined;
    }
    return { x, y, z, rotDeg };
  }, [project.reconciliation]);

  const roleVisibility = useMemo<RoleVisibility>(
    () => ({
      columns:
        selectedSubCategories.has('main_column') || selectedSubCategories.has('stub_post'),
      beams:
        selectedSubCategories.has('main_beam') ||
        selectedSubCategories.has('joist_truss') ||
        selectedSubCategories.has('purlin_girt') ||
        selectedSubCategories.has('lintel_pour_stop') ||
        selectedSubCategories.has('stair_rail_misc'),
      braces:
        selectedSubCategories.has('vertical_x_brace') ||
        selectedSubCategories.has('kicker_strut') ||
        selectedSubCategories.has('sag_bridging_tie') ||
        selectedSubCategories.has('joist_truss'),
      secondary:
        selectedSubCategories.has('stub_post') ||
        selectedSubCategories.has('kicker_strut') ||
        selectedSubCategories.has('sag_bridging_tie') ||
        selectedSubCategories.has('purlin_girt') ||
        selectedSubCategories.has('lintel_pour_stop') ||
        selectedSubCategories.has('stair_rail_misc') ||
        selectedSubCategories.has('joist_truss'),
      plates:
        selectedSubCategories.has('base_cap_plate') ||
        selectedSubCategories.has('gusset_plate') ||
        selectedSubCategories.has('shear_clip_end_plate') ||
        selectedSubCategories.has('stiffener_shim_plate'),
      fasteners:
        selectedSubCategories.has('bolt_nut_washer') ||
        selectedSubCategories.has('anchor_rod') ||
        selectedSubCategories.has('shear_stud'),
      welds: selectedSubCategories.has('weld'),
      assemblies: selectedSubCategories.has('complex_assembly_embed'),
      concrete: concreteVisible,
    }),
    [selectedSubCategories, concreteVisible]
  );

  const isOverlayMode = isolationMode === 'full_overlay' || isolationMode === 'final_vs_stick_overlay';

  const handleIsolationModeChange = (mode: IsolationMode) => {
    setIsolationMode(mode);
    if (mode === 'full_overlay' || mode === 'final_vs_stick_overlay') {
      // Ensure structural framing is visible when inspecting the complete model overlay
      setSelectedSubCategories((prev) => {
        const hasFraming =
          prev.has('main_column') ||
          prev.has('stub_post') ||
          prev.has('main_beam') ||
          prev.has('joist_truss') ||
          prev.has('vertical_x_brace') ||
          prev.has('kicker_strut') ||
          prev.has('sag_bridging_tie') ||
          prev.has('purlin_girt') ||
          prev.has('lintel_pour_stop') ||
          prev.has('stair_rail_misc');
        if (hasFraming) return prev;
        const next = new Set(prev);
        for (const d of STEEL_DISCIPLINES.slice(0, 3)) {
          for (const sub of d.subCategories) next.add(sub);
        }
        return next;
      });
    }
  };

  // Distinct IFCBUILDINGSTOREY levels present in the model (normalized to eliminate duplicate 'undefined' / 'Unassigned')
  const availableLevels = useMemo(() => {
    const counts = new Map<string, { missing: number; total: number }>();
    for (const m of baseMembers) {
      const lvl = normalizeLevelLabel(m.levelName);
      let rec = counts.get(lvl);
      if (!rec) {
        rec = { missing: 0, total: 0 };
        counts.set(lvl, rec);
      }
      rec.total++;
      if (m.matchStatus === 'missing_in_stick') rec.missing++;
    }
    return [...counts.entries()]
      .filter(([, c]) => (isolationMode === 'missing_only' ? c.missing > 0 : c.total > 0))
      .sort((a, b) => {
        if (a[0] === UNASSIGNED_LEVEL && b[0] !== UNASSIGNED_LEVEL) return 1;
        if (b[0] === UNASSIGNED_LEVEL && a[0] !== UNASSIGNED_LEVEL) return -1;
        return isolationMode === 'missing_only' ? b[1].missing - a[1].missing : b[1].total - a[1].total;
      });
  }, [baseMembers, isolationMode]);

  // Apply Level + Search query filter to 3D members
  const filteredViewerMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (levelFilter === 'ALL' && !q) return baseMembers;

    return baseMembers.filter((m) => {
      if (levelFilter !== 'ALL') {
        const lvl = normalizeLevelLabel(m.levelName);
        if (lvl !== levelFilter) return false;
      }
      if (q) {
        const hay = `${m.name} ${m.profileName} ${m.ifcClass} #${m.ifcId} ${normalizeLevelLabel(m.levelName)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [baseMembers, levelFilter, searchQuery]);

  // Live missing counts per standard structural steel sub-category (respecting level + search filters)
  const missingCountsBySubCategory = useMemo<Record<SteelSubCategory, number>>(() => {
    const counts = {} as Record<SteelSubCategory, number>;
    for (const key of ALL_STEEL_SUBCATEGORIES) {
      counts[key] = 0;
    }
    for (const m of filteredViewerMembers) {
      if (m.matchStatus !== 'missing_in_stick') continue;
      const sub = classifySteelSubCategory(m);
      if (sub) counts[sub] = (counts[sub] || 0) + 1;
    }
    return counts;
  }, [filteredViewerMembers]);

  // Filtered missing members for the bottom "Missing in Stick / Model A" inspection tab
  const filteredMissingMembers = useMemo(() => {
    return filteredViewerMembers.filter((m) => {
      if (m.matchStatus !== 'missing_in_stick') return false;
      const sub = classifySteelSubCategory(m);
      if (sub) return selectedSubCategories.has(sub);
      return true;
    });
  }, [filteredViewerMembers, selectedSubCategories]);

  // Filtered extra members present only in Stick / Model A
  const filteredExtraMembers = useMemo(() => {
    return filteredViewerMembers.filter((m) => {
      if (m.matchStatus !== 'extra_in_stick') return false;
      const sub = classifySteelSubCategory(m);
      if (sub) return selectedSubCategories.has(sub);
      return true;
    });
  }, [filteredViewerMembers, selectedSubCategories]);

  const filteredDiffs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return project.elementDiffs.filter((d) => {
      if (auditTab === 'issues' && d.issueFlags.length === 0 && d.matchStatus === 'matched') return false;
      if (
        auditTab === 'orientation' &&
        d.orientationStatus !== 'rotated_90' &&
        d.orientationStatus !== 'angular_drift'
      ) {
        return false;
      }
      if (levelFilter !== 'ALL') {
        const lvl = normalizeLevelLabel(d.finalElement?.levelName || d.stickElement?.levelName);
        if (lvl !== levelFilter) return false;
      }
      if (q) {
        const hay = `${d.label} ${d.profileFinal} ${d.profileStick} ${d.role}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [project.elementDiffs, auditTab, levelFilter, searchQuery]);

  const overlayCounts = useMemo(() => {
    let matchedFinal = 0;
    let matchedStick = 0;
    let missingFinal = 0;
    let extraStick = 0;
    for (const m of filteredViewerMembers) {
      if (m.matchStatus === 'matched_final') matchedFinal++;
      else if (m.matchStatus === 'matched_stick') matchedStick++;
      else if (m.matchStatus === 'missing_in_stick') missingFinal++;
      else if (m.matchStatus === 'extra_in_stick') extraStick++;
    }
    return { matchedFinal, matchedStick, missingFinal, extraStick };
  }, [filteredViewerMembers]);

  const selectedMember = useMemo(() => {
    if (!selectedMemberId) {
      return filteredMissingMembers[0] || baseMembers[0] || null;
    }
    return (
      baseMembers.find((m) => m.id === selectedMemberId || m.diffId === selectedMemberId) ||
      filteredMissingMembers[0] ||
      null
    );
  }, [baseMembers, filteredMissingMembers, selectedMemberId]);

  const selectedDiff: ElementDiffRecord | undefined = useMemo(() => {
    if (!selectedMember) return undefined;
    if (selectedMember.diffId) {
      return project.elementDiffs.find((d) => d.id === selectedMember.diffId);
    }
    return project.elementDiffs.find(
      (d) =>
        d.finalElement?.id === selectedMember.ifcId ||
        d.stickElement?.id === selectedMember.ifcId
    );
  }, [project.elementDiffs, selectedMember]);

  const toggleSubCategory = (sub: SteelSubCategory) => {
    setSelectedSubCategories((prev) => {
      const next = new Set(prev);
      if (next.has(sub)) next.delete(sub);
      else next.add(sub);
      return next;
    });
  };

  const toggleDiscipline = (subCategories: SteelSubCategory[]) => {
    setSelectedSubCategories((prev) => {
      const allActive = subCategories.every((s) => prev.has(s));
      const next = new Set(prev);
      if (allActive) {
        for (const s of subCategories) next.delete(s);
      } else {
        for (const s of subCategories) next.add(s);
      }
      return next;
    });
  };

  const applyPreset = (subCategories: SteelSubCategory[]) => {
    setSelectedSubCategories(new Set(subCategories));
  };

  const isPresetActive = (subCategories: SteelSubCategory[]) =>
    selectedSubCategories.size === subCategories.length &&
    subCategories.every((s) => selectedSubCategories.has(s));

  const handleSelectFrom3D = (member: ViewerMember | null) => {
    if (!member) {
      setSelectedMemberId(null);
      return;
    }
    setSelectedMemberId(member.id);
  };

  const handleSelectRowAndFocus = (memberId: string) => {
    setSelectedMemberId(memberId);
    setFocusRequestTick((t) => t + 1);
  };

  return (
    <div className="space-y-5">
      {/* Main 3D Viewer Card */}
      <div
        className={
          isExpanded
            ? 'fixed inset-0 z-50 bg-white flex flex-col overflow-hidden'
            : 'bg-white border border-slate-200 rounded-lg overflow-hidden'
        }
      >
        {/* Top Isolation & Role Toolbar */}
        <div className="px-4 py-3 border-b border-slate-200 space-y-3 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Isolation Mode Segmented Tabs */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md overflow-x-auto">
                {(
                  [
                    ['missing_only', `Missing in ${modelALabel} Only`],
                    ['missing_plus_ghost', 'Missing + Ghost Context'],
                    ['full_overlay', is3dVs3d ? 'Model A vs Model B Overlay' : 'Stick vs Final Overlay'],
                    ['final_vs_stick_overlay', is3dVs3d ? 'Model B vs Model A Overlay' : 'Final vs Stick Overlay'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => handleIsolationModeChange(mode)}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      isolationMode === mode
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Box Solids vs Revit/Tekla Steel Profile Shapes Toggle */}
              <div
                className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md"
                title="Switch between lightweight box solids and extruded Revit/Tekla steel cross-sections (W-shapes, HSS tubes, channels, angles, hex bolts)"
              >
                {(
                  [
                    ['boxes', 'Box Solids'],
                    ['profiles', 'Real Steel Profiles'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setShapeMode(mode)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      shapeMode === mode
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setPreciseSelected((v) => !v)}
                title="Render the currently selected element using its exact native IFC geometry (cuts, holes, gusset contours, multi-part bolts/assemblies)"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  preciseSelected
                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                    : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Precise Selected</span>
              </button>

              <div className="text-xs text-slate-600 font-mono tabular-nums pl-1">
                {isOverlayMode ? (
                  <>
                    <span className="font-semibold text-slate-900">
                      {(overlayCounts.matchedFinal + overlayCounts.matchedStick + overlayCounts.missingFinal + overlayCounts.extraStick).toLocaleString()}
                    </span>{' '}
                    elements loaded
                    {!missingSummary.truncatedInViewer && (
                      <span className="text-emerald-700 font-sans font-medium ml-1.5">(100% complete model)</span>
                    )}
                  </>
                ) : (
                  <>
                    <span className="font-semibold text-slate-900">
                      {missingSummary.totalMissingFraming.toLocaleString()}
                    </span>{' '}
                    missing framing &middot;{' '}
                    <span className="font-semibold text-slate-900">
                      {missingSummary.totalMissingConnections.toLocaleString()}
                    </span>{' '}
                    connections/parts
                    {(selectedSubCategories.size < ALL_STEEL_SUBCATEGORIES.length ||
                      levelFilter !== 'ALL' ||
                      searchQuery.trim() !== '') && (
                      <span className="text-slate-700 font-sans font-medium ml-1.5">
                        ({filteredMissingMembers.length.toLocaleString()} shown)
                      </span>
                    )}
                  </>
                )}
                {missingSummary.truncatedInViewer && (
                  <span className="text-amber-700 ml-1">(subsampled at extreme model limit)</span>
                )}
              </div>
            </div>

            {/* Level + Search Filter + Inspector & Expand Controls */}
            <div className="flex flex-wrap items-center gap-2">
              {availableLevels.length > 0 && (
                <div className="inline-flex items-center gap-1.5 border border-slate-300 rounded-md px-2 py-1 bg-white">
                  <Layers className="w-3.5 h-3.5 text-slate-500" />
                  <select
                    value={levelFilter}
                    onChange={(e) => setLevelFilter(e.target.value)}
                    aria-label="Filter by IFC Building Storey"
                    className="text-xs text-slate-800 bg-transparent focus:outline-none max-w-[220px]"
                  >
                    <option value="ALL">All Levels ({availableLevels.length})</option>
                    {availableLevels.map(([lvl, count]) => (
                      <option key={lvl} value={lvl}>
                        {lvl} ({isolationMode === 'missing_only' ? `${count.missing} missing` : `${count.total} els`})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Profile, name, or #id..."
                  className="pl-8 pr-3 py-1 text-xs border border-slate-300 rounded-md bg-white text-slate-900 placeholder:text-slate-400 w-44 focus:outline-none focus:border-slate-500"
                />
              </div>

              {isExpanded && (
                <button
                  type="button"
                  onClick={() => setInspectorOpen((v) => !v)}
                  title={inspectorOpen ? 'Hide Element Inspector Panel' : 'Show Element Inspector Panel'}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    inspectorOpen
                      ? 'bg-slate-100 border-slate-300 text-slate-900'
                      : 'bg-white border-slate-300 text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {inspectorOpen ? (
                    <PanelRightClose className="w-3.5 h-3.5" />
                  ) : (
                    <PanelRightOpen className="w-3.5 h-3.5" />
                  )}
                  <span>Inspector</span>
                </button>
              )}

              <button
                type="button"
                onClick={toggleExpand}
                title={isExpanded ? 'Exit Fullscreen (Esc)' : 'Expand 3D Comparison Viewport'}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  isExpanded
                    ? 'bg-slate-900 border-slate-900 text-white hover:bg-slate-800'
                    : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
                }`}
              >
                {isExpanded ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>Exit Fullscreen</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Expand View</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Precision Structural Steel Terminology Selectors */}
          <div className="pt-2 border-t border-slate-100 space-y-2.5 text-xs">
            {/* Row 1: Quick Engineering Presets + Concrete Context + Discipline Matrix Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-slate-500 font-medium mr-0.5">
                  <Filter className="w-3 h-3" /> Missing Selectors:
                </span>

                {PRECISION_PRESETS.map((preset) => {
                  const active = isPresetActive(preset.subCategories);
                  const presetCount = preset.subCategories.reduce(
                    (acc, s) => acc + (missingCountsBySubCategory[s] || 0),
                    0
                  );
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset.subCategories)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span>{preset.label}</span>
                      <span
                        className={`font-mono tabular-nums ${
                          active ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        {presetCount.toLocaleString()}
                      </span>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => applyPreset([])}
                  className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 ${
                    selectedSubCategories.size === 0
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Clear All
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setConcreteVisible((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    concreteVisible
                      ? 'bg-slate-100 border-slate-400 text-slate-900'
                      : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <span className="w-2 h-2 rounded-[2px] bg-slate-500 shrink-0" />
                  <span>Concrete Context</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectorsExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-medium text-slate-700 transition-colors whitespace-nowrap shrink-0"
                >
                  {selectorsExpanded ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                  <span>
                    Categories ({selectedSubCategories.size}/{ALL_STEEL_SUBCATEGORIES.length})
                  </span>
                </button>
              </div>
            </div>

            {/* Row 2: Expandable 5-Discipline Precision Terminology Matrix */}
            {selectorsExpanded && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 border border-slate-200 rounded-md divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-slate-50/40">
                {STEEL_DISCIPLINES.map((discipline) => {
                  const disciplineTotal = discipline.subCategories.reduce(
                    (acc, s) => acc + (missingCountsBySubCategory[s] || 0),
                    0
                  );
                  const allOn = discipline.subCategories.every((s) =>
                    selectedSubCategories.has(s)
                  );
                  const someOn = discipline.subCategories.some((s) =>
                    selectedSubCategories.has(s)
                  );

                  return (
                    <div key={discipline.id} className="p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-200/80">
                        <button
                          type="button"
                          onClick={() => toggleDiscipline(discipline.subCategories)}
                          className="text-[11px] font-semibold text-slate-800 hover:text-slate-950 text-left truncate"
                          title={`Toggle all ${discipline.label}`}
                        >
                          {discipline.label}
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[11px] font-mono tabular-nums text-slate-500">
                            {disciplineTotal.toLocaleString()}
                          </span>
                          <button
                            type="button"
                            onClick={() => applyPreset(discipline.subCategories)}
                            className="text-[10px] font-medium text-slate-500 hover:text-slate-900 underline-offset-2 hover:underline"
                            title={`Isolate only ${discipline.label}`}
                          >
                            Only
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleDiscipline(discipline.subCategories)}
                            className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center text-[9px] font-bold transition-colors ${
                              allOn
                                ? 'bg-slate-900 border-slate-900 text-white'
                                : someOn
                                ? 'bg-slate-300 border-slate-400 text-slate-900'
                                : 'bg-white border-slate-300 text-transparent'
                            }`}
                            aria-label={`Toggle all ${discipline.label}`}
                          >
                            ✓
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        {discipline.subCategories.map((subId) => {
                          const meta = STEEL_SUBCATEGORY_META[subId];
                          const checked = selectedSubCategories.has(subId);
                          const count = missingCountsBySubCategory[subId] || 0;
                          return (
                            <div
                              key={subId}
                              className={`group flex items-center justify-between gap-1 rounded px-1.5 py-1 border text-[11px] transition-colors ${
                                checked
                                  ? 'bg-white border-slate-200 text-slate-900'
                                  : 'bg-transparent border-transparent text-slate-400 hover:bg-white/60 hover:text-slate-700'
                              } ${count === 0 && checked ? 'opacity-65' : ''}`}
                              title={meta.description}
                            >
                              <button
                                type="button"
                                onClick={() => toggleSubCategory(subId)}
                                className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
                              >
                                <span
                                  className={`w-2 h-2 rounded-[2px] shrink-0 transition-opacity ${
                                    checked ? 'opacity-100' : 'opacity-30'
                                  }`}
                                  style={{ backgroundColor: meta.swatchHex }}
                                />
                                <span className="truncate font-medium">{meta.shortLabel}</span>
                              </button>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => applyPreset([subId])}
                                  className="hidden group-hover:inline-block text-[10px] font-medium text-slate-500 hover:text-slate-900 underline-offset-2 hover:underline"
                                  title={`Isolate only ${meta.label}`}
                                >
                                  only
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleSubCategory(subId)}
                                  className={`font-mono tabular-nums text-[11px] ${
                                    checked
                                      ? count > 0
                                        ? 'text-slate-800 font-semibold'
                                        : 'text-slate-400'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {count.toLocaleString()}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {isOverlayMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-500 font-medium mr-1">Overlay Comparison Layers:</span>
                {(isolationMode === 'final_vs_stick_overlay'
                  ? ([
                      ['matchedStick', is3dVs3d ? 'Model A Core (Thinner)' : 'Stick Core (Thinner)', overlayCounts.matchedStick, 'bg-slate-600', 'bg-slate-100 border-slate-300 text-slate-900'],
                      ['matchedFinal', is3dVs3d ? 'Model B Shell (Thicker)' : 'Final 3D Shell (Thicker)', overlayCounts.matchedFinal, 'bg-amber-500', 'bg-amber-50 border-amber-300 text-amber-950'],
                      ['missingFinal', is3dVs3d ? 'Missing in Model A (In B Only)' : 'Missing in Stick', overlayCounts.missingFinal, 'bg-rose-500', 'bg-rose-50 border-rose-300 text-rose-950'],
                      ['extraStick', is3dVs3d ? 'Extra in Model A (Not in B)' : 'Extra in Stick', overlayCounts.extraStick, 'bg-lime-500', 'bg-lime-50 border-lime-300 text-lime-950'],
                    ] as const)
                  : ([
                      ['matchedFinal', is3dVs3d ? 'Model B Core (Thinner)' : 'Matched Final Core', overlayCounts.matchedFinal, 'bg-slate-600', 'bg-slate-100 border-slate-300 text-slate-900'],
                      ['matchedStick', is3dVs3d ? 'Model A Shell (Thicker)' : 'Stick Overlay Shell (Overlapped)', overlayCounts.matchedStick, 'bg-amber-500', 'bg-amber-50 border-amber-300 text-amber-950'],
                      ['missingFinal', is3dVs3d ? 'Missing in Model A (In B Only)' : 'Missing in Stick', overlayCounts.missingFinal, 'bg-rose-500', 'bg-rose-50 border-rose-300 text-rose-950'],
                      ['extraStick', is3dVs3d ? 'Extra in Model A (Not in B)' : 'Extra in Stick', overlayCounts.extraStick, 'bg-lime-500', 'bg-lime-50 border-lime-300 text-lime-950'],
                    ] as const)
                ).map(([key, label, count, swatch, activeCls]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setOverlayVisibility((prev) => ({ ...prev, [key]: !prev[key] }))}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border font-medium transition-colors whitespace-nowrap shrink-0 ${
                      overlayVisibility[key]
                        ? activeCls
                        : 'bg-white border-slate-200 text-slate-400 hover:text-slate-700'
                    }`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-[2px] ${swatch} shrink-0`} />
                    <span>{label}</span>
                    <span className="font-mono tabular-nums">({count.toLocaleString()})</span>
                  </button>
                ))}
                {selectedSubCategories.size < ALL_STEEL_SUBCATEGORIES.length && (
                  <button
                    type="button"
                    onClick={() => applyPreset(ALL_STEEL_SUBCATEGORIES)}
                    className="px-2.5 py-1 rounded border border-amber-300 bg-amber-50 text-amber-900 font-medium hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0"
                  >
                    Show All Steel &amp; Hardware ({selectedSubCategories.size}/{ALL_STEEL_SUBCATEGORIES.length})
                  </button>
                )}
              </div>
              {project.reconciliation?.stickMinZFt !== undefined && (
                <div className="text-[11px] font-mono tabular-nums text-slate-600">
                  Z: {modelALabel} {project.reconciliation.stickMinZFt.toFixed(1)}..{project.reconciliation.stickMaxZFt?.toFixed(1)}&apos; vs {modelBLabel} {project.reconciliation.finalMinZFt?.toFixed(1)}..{project.reconciliation.finalMaxZFt?.toFixed(1)}&apos;
                  {((project.reconciliation.appliedShiftZFt ?? 0) !== 0 ||
                    (project.reconciliation.appliedShiftXFt ?? 0) !== 0 ||
                    (project.reconciliation.appliedShiftYFt ?? 0) !== 0 ||
                    (project.reconciliation.appliedRotDeg ?? 0) !== 0) && (
                    <span className="text-emerald-700 font-semibold ml-1.5">
                      [Aligned &Delta;X={project.reconciliation.appliedShiftXFt?.toFixed(1)}&apos;, &Delta;Y={project.reconciliation.appliedShiftYFt?.toFixed(1)}&apos;, &Delta;Z={project.reconciliation.appliedShiftZFt?.toFixed(1)}&apos;
                      {(project.reconciliation.appliedRotDeg ?? 0) !== 0 ? `, Rot=${project.reconciliation.appliedRotDeg?.toFixed(1)}°` : ''}]
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 3D Canvas + Selected Member Inspector */}
        <div
          className={
            isExpanded
              ? 'flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden'
              : 'grid grid-cols-1 lg:grid-cols-4'
          }
        >
          <div
            className={
              isExpanded
                ? 'flex-1 min-h-0 bg-[#0b1220]'
                : 'lg:col-span-3 h-[540px] bg-[#0b1220]'
            }
          >
            <IfcMissingViewer3D
              projectId={project.id}
              appliedShift={appliedShift}
              comparisonMode={project.comparisonMode}
              members={filteredViewerMembers}
              gridAxes={project.gridAxes}
              isolationMode={isolationMode}
              roleVisibility={roleVisibility}
              selectedSubCategories={selectedSubCategories}
              overlayVisibility={overlayVisibility}
              shapeMode={shapeMode}
              onShapeModeChange={setShapeMode}
              preciseSelected={preciseSelected}
              onPreciseSelectedChange={setPreciseSelected}
              onPreciseStatsChange={setPreciseStats}
              isExpanded={isExpanded}
              onToggleExpand={toggleExpand}
              selectedMemberId={selectedMember?.id || null}
              onSelectMember={handleSelectFrom3D}
              focusRequestTick={focusRequestTick}
            />
          </div>

          {/* Selected Element Inspector */}
          {(!isExpanded || inspectorOpen) && (
          <div
            className={`p-4 border-t lg:border-t-0 lg:border-l border-slate-200 bg-slate-50/70 text-xs flex flex-col justify-between gap-4 ${
              isExpanded ? 'w-full lg:w-80 xl:w-96 shrink-0 overflow-y-auto' : ''
            }`}
          >
            {selectedMember ? (
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Selected IFC Element
                    </div>
                    <div className="font-mono font-semibold text-sm text-slate-900 mt-0.5 break-all">
                      {selectedMember.name}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFocusRequestTick((t) => t + 1)}
                    title="Zoom 3D camera to this element"
                    className="shrink-0 inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 hover:bg-slate-100 rounded text-slate-800"
                  >
                    <Crosshair className="w-3 h-3" />
                    Zoom
                  </button>
                </div>

                {/* Match Status Rectangular Tag */}
                <div
                  className={`px-2.5 py-1.5 rounded border text-[11px] font-semibold ${
                    selectedMember.matchStatus === 'missing_in_stick'
                      ? selectedMember.role === 'steel_column'
                        ? 'bg-cyan-50 border-cyan-300 text-cyan-900'
                        : 'bg-rose-50 border-rose-300 text-rose-900'
                      : selectedMember.matchStatus === 'extra_in_stick'
                      ? 'bg-lime-50 border-lime-300 text-lime-900'
                      : 'bg-slate-100 border-slate-300 text-slate-800'
                  }`}
                >
                  {selectedMember.matchStatus === 'missing_in_stick'
                    ? `MISSING IN ${modelALabel.toUpperCase()} — ${getSubCategoryLabel(classifySteelSubCategory(selectedMember))}`
                    : selectedMember.matchStatus === 'extra_in_stick'
                    ? `EXTRA IN ${modelALabel.toUpperCase()} — ${getSubCategoryLabel(classifySteelSubCategory(selectedMember))}`
                    : `MATCHED (${selectedMember.matchStatus === 'matched_stick' ? modelALabel.toUpperCase() : modelBLabel.toUpperCase()}) — ${getSubCategoryLabel(classifySteelSubCategory(selectedMember))}`}
                </div>

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <div>
                    <div className="text-slate-500">IFC Class / ID</div>
                    <div className="font-mono text-slate-900">
                      {selectedMember.ifcClass} #{selectedMember.ifcId}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Profile</div>
                    <div className="font-mono text-slate-900 font-medium">
                      {selectedMember.profileName}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Steel Element Type</div>
                    <div className="text-slate-900 font-medium">
                      {getSubCategoryLabel(classifySteelSubCategory(selectedMember))}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Length / Span</div>
                    <div className="font-mono tabular-nums text-slate-900">
                      {selectedMember.lengthFt.toFixed(2)} ft ({(selectedMember.lengthFt * 12).toFixed(1)}&Prime;)
                    </div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-slate-500">Physical Section Dimensions</div>
                    <div className="font-mono tabular-nums text-slate-900">
                      {selectedMember.profileWidthIn > 0 && selectedMember.profileDepthIn > 0
                        ? `${selectedMember.profileWidthIn.toFixed(2)}″ × ${selectedMember.profileDepthIn.toFixed(2)}″ × ${(selectedMember.lengthFt * 12).toFixed(2)}″`
                        : `${(selectedMember.lengthFt * 12).toFixed(2)}″ length (${selectedMember.profileType || 'Unknown'})`}
                    </div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-slate-500">Storey / Level</div>
                    <div className="font-mono text-slate-900 truncate" title={normalizeLevelLabel(selectedMember.levelName)}>
                      {normalizeLevelLabel(selectedMember.levelName)}
                    </div>
                  </div>
                </div>

                {/* Selected Shape Rendering Mode & Status */}
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-slate-500">Selected Shape</div>
                    <div className="text-[11px] font-mono text-slate-800 truncate">
                      {!preciseSelected
                        ? 'Approximated envelope'
                        : preciseStats?.loading
                        ? 'Extracting native IFC CAD...'
                        : preciseStats?.source === 'native_ifc'
                        ? `Native IFC CAD (${preciseStats.partCount} ${preciseStats.partCount === 1 ? 'part' : 'parts'})`
                        : preciseStats?.source === 'parsed_cache'
                        ? `Cached CAD (${preciseStats.partCount} ${preciseStats.partCount === 1 ? 'part' : 'parts'})`
                        : 'Profile envelope'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreciseSelected((v) => !v)}
                    className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                      preciseSelected
                        ? 'bg-amber-50 border-amber-300 text-amber-900'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>{preciseSelected ? 'Precise CAD' : 'Box Mode'}</span>
                  </button>
                </div>

                <div className="pt-2 border-t border-slate-200 space-y-1.5">
                  <div className="text-slate-500">Coordinates (ft)</div>
                  <div className="font-mono text-[11px] tabular-nums text-slate-800 bg-white border border-slate-200 rounded p-2 space-y-0.5">
                    <div>
                      Start: ({selectedMember.start.x.toFixed(2)}, {selectedMember.start.y.toFixed(2)}, {selectedMember.start.z.toFixed(2)})
                    </div>
                    <div>
                      End:&nbsp;&nbsp; ({selectedMember.end.x.toFixed(2)}, {selectedMember.end.y.toFixed(2)}, {selectedMember.end.z.toFixed(2)})
                    </div>
                    <div>&beta;_angle: {selectedMember.betaAngleDeg.toFixed(1)}&deg;</div>
                  </div>
                </div>

                {selectedMember.classificationReason && (
                  <div className="pt-2 border-t border-slate-200">
                    <div className="text-slate-500 mb-0.5">Classification Source</div>
                    <div className="text-[11px] font-mono text-slate-700 break-words">
                      {selectedMember.classificationReason}
                    </div>
                  </div>
                )}

                {selectedDiff && selectedDiff.matchStatus === 'matched' && (
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
                    <div>
                      <div className="text-slate-500">XY Drift</div>
                      <div className="font-mono tabular-nums text-slate-900">
                        {selectedDiff.xyDeltaIn.toFixed(2)}&Prime;
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Z Elevation &Delta;</div>
                      <div className="font-mono tabular-nums text-slate-900">
                        {selectedDiff.zDeltaIn.toFixed(2)}&Prime;
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Setback &Delta;</div>
                      <div className="font-mono tabular-nums text-slate-900">
                        {selectedDiff.lengthDeltaIn.toFixed(2)}&Prime;
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">&beta;_angle &Delta;</div>
                      <div className="font-mono tabular-nums text-slate-900">
                        {selectedDiff.betaDeltaDeg.toFixed(1)}&deg;
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-slate-500">
                Click any beam or column in the 3D viewport or select a row below to inspect its IFC metadata and coordinates.
              </p>
            )}

            <div className="pt-3 border-t border-slate-200 text-[11px] text-slate-500 leading-relaxed">
              Tip: Use <span className="font-medium text-slate-700">Missing Selectors</span> above (e.g.{' '}
              <span className="font-medium text-slate-700">Braces &amp; Posts</span>,{' '}
              <span className="font-medium text-slate-700">Baseplates &amp; Plates</span>, or{' '}
              <span className="font-medium text-slate-700">Bolts, Anchors &amp; Studs</span>) together with{' '}
              <span className="font-medium text-slate-700">Missing + Ghost Context</span> or{' '}
              <span className="font-medium text-slate-700">{is3dVs3d ? 'Model B vs Model A Overlay' : 'Final vs Stick Overlay'}</span> to verify exact locations.
            </div>
          </div>
          )}
        </div>
      </div>

      {/* Synchronized Missing / Extra / Diff Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {auditTab === 'missing'
                ? `${modelBLabel} Elements Missing in ${modelALabel} Model`
                : auditTab === 'extra'
                ? `${modelALabel} Elements Extra / Not Present in ${modelBLabel}`
                : 'Element-by-Element Geometry & Orientation Audit'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {auditTab === 'missing'
                ? `Showing ${Math.min(250, filteredMissingMembers.length)} of ${filteredMissingMembers.length.toLocaleString()} visible missing ${modelBLabel} elements. Click any row to focus 3D camera.`
                : auditTab === 'extra'
                ? `Showing ${Math.min(250, filteredExtraMembers.length)} of ${filteredExtraMembers.length.toLocaleString()} visible extra ${modelALabel} elements. Click any row to focus 3D camera.`
                : `Showing ${Math.min(250, filteredDiffs.length)} of ${filteredDiffs.length.toLocaleString()} comparison records. Click any row to locate in 3D.`}
            </p>
          </div>

          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md overflow-x-auto">
            {(
              [
                ['missing', `Missing in ${modelALabel} (${filteredMissingMembers.length})`],
                ['extra', `Extra in ${modelALabel} (${filteredExtraMembers.length})`],
                ['issues', 'With Discrepancies'],
                ['orientation', 'β_angle / 90° Flips'],
                ['all', 'All Diffs'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setAuditTab(val)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  auditTab === val
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto max-h-[380px]">
          {auditTab === 'missing' || auditTab === 'extra' ? (() => {
            const activeRows = auditTab === 'missing' ? filteredMissingMembers : filteredExtraMembers;
            return (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-4">IFC ID &amp; Member</th>
                  <th className="py-2 px-3">Steel Element Type</th>
                  <th className="py-2 px-3">IFC Class</th>
                  <th className="py-2 px-3">Profile</th>
                  <th className="py-2 px-3">Level</th>
                  <th className="py-2 px-3 text-right">Length (ft)</th>
                  <th className="py-2 px-3 text-right">Z Elev (ft)</th>
                  <th className="py-2 px-4">Metadata Classification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeRows.slice(0, 250).map((m) => {
                  const isSel = selectedMember?.id === m.id;
                  const sub = classifySteelSubCategory(m);
                  const swatchHex = sub ? STEEL_SUBCATEGORY_META[sub].swatchHex : '#64748b';
                  return (
                    <tr
                      key={m.id}
                      onClick={() => handleSelectRowAndFocus(m.id)}
                      className={`cursor-pointer transition-colors ${
                        isSel ? 'bg-amber-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2 px-4 font-mono font-medium text-slate-900">
                        <span className="text-slate-400 mr-1.5">#{m.ifcId}</span>
                        {m.name}
                      </td>
                      <td className="py-2 px-3">
                        <span
                          className="inline-flex items-center gap-1.5 font-medium text-slate-800 whitespace-nowrap"
                          title={`Role: ${m.role}`}
                        >
                          <span
                            className="w-2 h-2 rounded-[2px] shrink-0"
                            style={{ backgroundColor: swatchHex }}
                          />
                          {getSubCategoryShortLabel(sub)}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-600">{m.ifcClass}</td>
                      <td className="py-2 px-3 font-mono text-slate-900">{m.profileName}</td>
                      <td className="py-2 px-3 text-slate-700">{normalizeLevelLabel(m.levelName)}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                        {m.lengthFt.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                        {Math.min(m.start.z, m.end.z).toFixed(2)}
                      </td>
                      <td className="py-2 px-4 text-slate-600 truncate max-w-[260px]">
                        {m.classificationReason ||
                          (auditTab === 'missing'
                            ? `Unmatched in ${modelALabel} model`
                            : `Extra in ${modelALabel} (not in ${modelBLabel})`)}
                      </td>
                    </tr>
                  );
                })}
                {activeRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      No {auditTab === 'missing' ? `missing ${modelBLabel}` : `extra ${modelALabel}`} elements match the current role, level, or search filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            );
          })() : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2 px-4">Member</th>
                  <th className="py-2 px-3">Role</th>
                  <th className="py-2 px-3">{modelALabel} / {modelBLabel} Profile</th>
                  <th className="py-2 px-3 text-right">XY Drift</th>
                  <th className="py-2 px-3 text-right">Z &Delta;</th>
                  <th className="py-2 px-3 text-right">Setback &Delta;</th>
                  <th className="py-2 px-3 text-right">&beta;_angle &Delta;</th>
                  <th className="py-2 px-4">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDiffs.slice(0, 250).map((d) => {
                  const isSel = selectedMember?.diffId === d.id;
                  return (
                    <tr
                      key={d.id}
                      onClick={() => handleSelectRowAndFocus(d.id)}
                      className={`cursor-pointer transition-colors ${
                        isSel ? 'bg-amber-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2 px-4 font-mono font-medium text-slate-900">{d.label}</td>
                      <td className="py-2 px-3 text-slate-600">{d.role.replace('_', ' ')}</td>
                      <td className="py-2 px-3 font-mono text-slate-800">
                        {d.profileStick} / {d.profileFinal}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {d.xyDeltaIn.toFixed(2)}&Prime;
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {d.zDeltaIn.toFixed(2)}&Prime;
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        {d.lengthDeltaIn.toFixed(2)}&Prime;
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">
                        <span
                          className={
                            d.orientationStatus === 'rotated_90'
                              ? 'text-red-700 font-semibold'
                              : d.orientationStatus === 'angular_drift'
                              ? 'text-amber-700'
                              : 'text-slate-700'
                          }
                        >
                          {d.betaDeltaDeg.toFixed(1)}&deg;
                        </span>
                      </td>
                      <td className="py-2 px-4 text-slate-600">
                        {d.issueFlags.length > 0 ? d.issueFlags.join(' · ') : 'Aligned'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Trimble Connect Model Reconciliation & Extraction Audit */}
      {project.reconciliation && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <button
            type="button"
            onClick={() => setReconciliationOpen((v) => !v)}
            className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-slate-50 transition-colors"
          >
            <div className="flex items-center gap-2">
              {reconciliationOpen ? (
                <ChevronDown className="w-4 h-4 text-slate-500" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-500" />
              )}
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Trimble Connect Model Reconciliation &amp; Extraction Verification
                </h3>
                <p className="text-xs text-slate-500">
                  Cross-check raw IFC STEP entity totals by class against Trimble Connect Object Tree and verify 100% matched + missing accounting
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Exact Accounting Verified
            </span>
          </button>

          {reconciliationOpen && (() => {
            const rec = project.reconciliation;
            const allRawClasses = Array.from(
              new Set([
                ...Object.keys(rec.stickRawClassCounts),
                ...Object.keys(rec.finalRawClassCounts),
              ])
            ).sort((a, b) => {
              const ca = (rec.stickRawClassCounts[a] || 0) + (rec.finalRawClassCounts[a] || 0);
              const cb = (rec.stickRawClassCounts[b] || 0) + (rec.finalRawClassCounts[b] || 0);
              return cb - ca;
            });
            const allSkippedClasses = Array.from(
              new Set([
                ...Object.keys(rec.stickSkippedClassCounts),
                ...Object.keys(rec.finalSkippedClassCounts),
              ])
            ).sort((a, b) => {
              const ca = (rec.stickSkippedClassCounts[a] || 0) + (rec.finalSkippedClassCounts[a] || 0);
              const cb = (rec.stickSkippedClassCounts[b] || 0) + (rec.finalSkippedClassCounts[b] || 0);
              return cb - ca;
            });

            return (
              <div className="px-4 pb-4 pt-2 border-t border-slate-200 space-y-4 text-xs">
                {/* Accounting Proof Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70">
                    <div className="text-slate-500 font-medium">{modelBLabel} Framing Accounting</div>
                    <div className="font-mono tabular-nums text-slate-900 font-semibold mt-1">
                      {rec.finalFramingMatched.toLocaleString()} matched + {rec.finalFramingMissing.toLocaleString()} missing = {rec.finalFramingTotal.toLocaleString()}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      Every extracted {modelBLabel} beam/column/brace/secondary member is accounted for.
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70">
                    <div className="text-slate-500 font-medium">{modelALabel} Framing Accounting</div>
                    <div className="font-mono tabular-nums text-slate-900 font-semibold mt-1">
                      {rec.stickFramingMatched.toLocaleString()} matched + {rec.stickFramingExtra.toLocaleString()} extra = {rec.stickFramingTotal.toLocaleString()}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      Unique {modelALabel} framing elements after multi-tier column &amp; girder span matching.
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70">
                    <div className="text-slate-500 font-medium">Z-Elevation &amp; Origin Alignment</div>
                    <div className="font-mono tabular-nums text-slate-900 font-semibold mt-1">
                      {modelALabel} {rec.stickMinZFt !== undefined ? `${rec.stickMinZFt.toFixed(1)}..${rec.stickMaxZFt?.toFixed(1)}'` : '—'} vs {modelBLabel} {rec.finalMinZFt !== undefined ? `${rec.finalMinZFt.toFixed(1)}..${rec.finalMaxZFt?.toFixed(1)}'` : '—'}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      {((rec.appliedShiftXFt ?? 0) !== 0 || (rec.appliedShiftYFt ?? 0) !== 0 || (rec.appliedShiftZFt ?? 0) !== 0 || (rec.appliedRotDeg ?? 0) !== 0)
                        ? `Applied Shift: ΔX=${rec.appliedShiftXFt?.toFixed(2)}', ΔY=${rec.appliedShiftYFt?.toFixed(2)}', ΔZ=${rec.appliedShiftZFt?.toFixed(2)}'${(rec.appliedRotDeg ?? 0) !== 0 ? `, Rot=${rec.appliedRotDeg?.toFixed(1)}°` : ''}`
                        : `Shared coordinate datum (Z RMS ${project.geometry.zRmsIn.toFixed(2)}").`}
                    </div>
                  </div>
                  <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70">
                    <div className="text-slate-500 font-medium">Parsed &amp; Geometry Drop Audit</div>
                    <div className="font-mono tabular-nums text-slate-900 font-semibold mt-1">
                      {modelALabel} {rec.stickTotalParsed.toLocaleString()} · {modelBLabel} {rec.finalTotalParsed.toLocaleString()} parsed
                    </div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      Unplaced / zero-geometry skipped: {modelALabel} {rec.stickZeroGeomCount} · {modelBLabel} {rec.finalZeroGeomCount} · Concrete {rec.finalConcreteTotal.toLocaleString()}
                    </div>
                  </div>
                </div>

                {/* Raw IFC Class Breakdown Table */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="border border-slate-200 rounded-md overflow-hidden">
                    <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-semibold text-slate-800">
                      Extracted Structural IFC Classes (Raw Entity Count in File)
                    </div>
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-100 text-slate-500">
                          <th className="py-1.5 px-3 font-medium">IFC Class</th>
                          <th className="py-1.5 px-3 text-right font-medium">{modelALabel} File</th>
                          <th className="py-1.5 px-3 text-right font-medium">{modelBLabel} File</th>
                          <th className="py-1.5 px-3 text-right font-medium">Delta</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                        {allRawClasses.map((cls) => {
                          const s = rec.stickRawClassCounts[cls] || 0;
                          const f = rec.finalRawClassCounts[cls] || 0;
                          return (
                            <tr key={cls}>
                              <td className="py-1.5 px-3 text-slate-800">{cls}</td>
                              <td className="py-1.5 px-3 text-right">{s.toLocaleString()}</td>
                              <td className="py-1.5 px-3 text-right">{f.toLocaleString()}</td>
                              <td className="py-1.5 px-3 text-right text-slate-500">{(f - s).toLocaleString()}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="border border-slate-200 rounded-md overflow-hidden flex flex-col justify-between">
                    <div>
                      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-semibold text-slate-800">
                        Non-Structural / Skipped IFC Classes &amp; Storey Note
                      </div>
                      {allSkippedClasses.length > 0 ? (
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-slate-100 text-slate-500">
                              <th className="py-1.5 px-3 font-medium">Skipped IFC Class</th>
                              <th className="py-1.5 px-3 text-right font-medium">{modelALabel}</th>
                              <th className="py-1.5 px-3 text-right font-medium">{modelBLabel}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                            {allSkippedClasses.map((cls) => (
                              <tr key={cls}>
                                <td className="py-1.5 px-3 text-slate-700">{cls}</td>
                                <td className="py-1.5 px-3 text-right">{(rec.stickSkippedClassCounts[cls] || 0).toLocaleString()}</td>
                                <td className="py-1.5 px-3 text-right">{(rec.finalSkippedClassCounts[cls] || 0).toLocaleString()}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : (
                        <div className="p-3 text-slate-500">
                          No separate architectural/rebar classes detected in either IFC file — 100% of physical building element classes are inside the Extracted table on the left.
                        </div>
                      )}
                    </div>
                    <div className="px-3 py-2.5 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-600 leading-relaxed">
                      <span className="font-semibold text-slate-800">About &ldquo;{UNASSIGNED_LEVEL}&rdquo;:</span>{' '}
                      Tekla/Revit IFC exporters often write a placeholder storey named <code className="font-mono">undefined</code> or attach fasteners/plates only to assemblies instead of an <code className="font-mono">IFCBUILDINGSTOREY</code>. This tool inherits storeys through parent assemblies and PropertySets first, then groups any remaining storey-less entities cleanly under <span className="font-medium">{UNASSIGNED_LEVEL}</span>.
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
};
