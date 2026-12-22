import type { ElementRole, ParsedIfcElement, Vec3 } from '../types/ifcReview';

export type SteelDisciplineId =
  | 'framing'
  | 'bracing'
  | 'secondary'
  | 'plates'
  | 'connections';

export type SteelSubCategory =
  | 'main_column'
  | 'stub_post'
  | 'main_beam'
  | 'joist_truss'
  | 'vertical_x_brace'
  | 'kicker_strut'
  | 'sag_bridging_tie'
  | 'purlin_girt'
  | 'lintel_pour_stop'
  | 'stair_rail_misc'
  | 'base_cap_plate'
  | 'gusset_plate'
  | 'shear_clip_end_plate'
  | 'stiffener_shim_plate'
  | 'bolt_nut_washer'
  | 'anchor_rod'
  | 'shear_stud'
  | 'weld'
  | 'complex_assembly_embed';

export interface SteelSubCategoryMeta {
  id: SteelSubCategory;
  discipline: SteelDisciplineId;
  label: string;
  shortLabel: string;
  description: string;
  swatchHex: string;
  /** Matches the underlying 3D viewer role swatch */
  defaultChecked: boolean;
}

export interface SteelDisciplineMeta {
  id: SteelDisciplineId;
  label: string;
  subCategories: SteelSubCategory[];
}

export const STEEL_SUBCATEGORY_META: Record<SteelSubCategory, SteelSubCategoryMeta> = {
  main_column: {
    id: 'main_column',
    discipline: 'framing',
    label: 'Columns (Main Tiered)',
    shortLabel: 'Columns',
    description: 'Primary W-shape, HSS, pipe, and built-up tiered structural columns',
    swatchHex: '#06b6d4',
    defaultChecked: true,
  },
  stub_post: {
    id: 'stub_post',
    discipline: 'framing',
    label: 'Posts / Stubs / King Posts',
    shortLabel: 'Posts / Stubs',
    description: 'Vertical posts, king posts, stub columns, hangers, bollards, and mullions',
    swatchHex: '#22d3ee',
    defaultChecked: true,
  },
  main_beam: {
    id: 'main_beam',
    discipline: 'framing',
    label: 'Beams & Girders',
    shortLabel: 'Beams / Girders',
    description: 'Primary wide-flange girders, infill beams, spandrels, and transfer beams',
    swatchHex: '#f43f5e',
    defaultChecked: true,
  },
  joist_truss: {
    id: 'joist_truss',
    discipline: 'framing',
    label: 'Joists & Trusses (OWSJ)',
    shortLabel: 'Joists / Trusses',
    description: 'Open-web steel joists, K/LH/DLH series joists, roof trusses, and chords',
    swatchHex: '#fb7185',
    defaultChecked: true,
  },
  vertical_x_brace: {
    id: 'vertical_x_brace',
    discipline: 'bracing',
    label: 'Vertical / X / Chevron Braces',
    shortLabel: 'Braces (V/X/H)',
    description: 'Diagonal, chevron, X-brace, and horizontal diaphragm bracing members',
    swatchHex: '#a855f7',
    defaultChecked: true,
  },
  kicker_strut: {
    id: 'kicker_strut',
    discipline: 'bracing',
    label: 'Kickers / Knee Braces / Struts',
    shortLabel: 'Kickers / Struts',
    description: 'Diagonal kickers, knee braces, eave struts, drag struts, and collectors',
    swatchHex: '#c084fc',
    defaultChecked: true,
  },
  sag_bridging_tie: {
    id: 'sag_bridging_tie',
    discipline: 'bracing',
    label: 'Sag Rods / Bridging / Ties',
    shortLabel: 'Sag / Bridging',
    description: 'X-bridging, horizontal bridging, sag rods, spreader bars, and tie rods',
    swatchHex: '#e879f9',
    defaultChecked: true,
  },
  purlin_girt: {
    id: 'purlin_girt',
    discipline: 'secondary',
    label: 'Purlins / Girts / Cold-Formed',
    shortLabel: 'Purlins / Girts',
    description: 'Roof purlins, wall girts, C/Z cold-formed sections, and curtain wall steel',
    swatchHex: '#fb923c',
    defaultChecked: true,
  },
  lintel_pour_stop: {
    id: 'lintel_pour_stop',
    discipline: 'secondary',
    label: 'Lintels / Pour Stops / Curbs',
    shortLabel: 'Lintels / Pour Stops',
    description: 'Masonry lintels, bent-plate pour stops, slab edge angles, and shelf angles',
    swatchHex: '#f97316',
    defaultChecked: true,
  },
  stair_rail_misc: {
    id: 'stair_rail_misc',
    discipline: 'secondary',
    label: 'Stairs / Rails / Misc Angles',
    shortLabel: 'Stairs / Rails / Misc',
    description: 'Stair stringers, handrails, guardrails, ladders, grating, dunnage, and misc steel',
    swatchHex: '#fdba74',
    defaultChecked: true,
  },
  base_cap_plate: {
    id: 'base_cap_plate',
    discipline: 'plates',
    label: 'Base Plates & Cap Plates',
    shortLabel: 'Base / Cap Plates',
    description: 'Column base plates, cap plates, sole plates, leveling plates, and bearing plates',
    swatchHex: '#10b981',
    defaultChecked: true,
  },
  gusset_plate: {
    id: 'gusset_plate',
    discipline: 'plates',
    label: 'Gusset & Knife Plates',
    shortLabel: 'Gusset Plates',
    description: 'Brace gusset plates, knife plates, paddle plates, and slotted connection plates',
    swatchHex: '#34d399',
    defaultChecked: true,
  },
  shear_clip_end_plate: {
    id: 'shear_clip_end_plate',
    discipline: 'plates',
    label: 'Shear Tabs / Clips / End Plates',
    shortLabel: 'Shear Tabs / Clips',
    description: 'Single-plate shear tabs, clip angles, end plates, splice plates, seats, and haunches',
    swatchHex: '#059669',
    defaultChecked: true,
  },
  stiffener_shim_plate: {
    id: 'stiffener_shim_plate',
    discipline: 'plates',
    label: 'Stiffeners / Doublers / Shims',
    shortLabel: 'Stiffeners / Plates',
    description: 'Web stiffeners, continuity plates, doubler plates, shims, and general plates',
    swatchHex: '#6ee7b7',
    defaultChecked: true,
  },
  bolt_nut_washer: {
    id: 'bolt_nut_washer',
    discipline: 'connections',
    label: 'Bolts / Nuts / Washers',
    shortLabel: 'Bolts / Washers',
    description: 'High-strength structural bolts (A325/A490/F3125), TC bolts, nuts, and washers',
    swatchHex: '#fbbf24',
    defaultChecked: true,
  },
  anchor_rod: {
    id: 'anchor_rod',
    discipline: 'connections',
    label: 'Anchor Rods / Embedded Bolts',
    shortLabel: 'Anchor Rods',
    description: 'Cast-in-place anchor bolts, threaded rods, allthread, and expansion dowels',
    swatchHex: '#f59e0b',
    defaultChecked: true,
  },
  shear_stud: {
    id: 'shear_stud',
    discipline: 'connections',
    label: 'Shear Studs / Headed Studs',
    shortLabel: 'Shear Studs',
    description: 'Composite deck Nelson shear studs, headed studs, and deformed bar anchors',
    swatchHex: '#fcd34d',
    defaultChecked: true,
  },
  weld: {
    id: 'weld',
    discipline: 'connections',
    label: 'Shop & Field Welds',
    shortLabel: 'Welds',
    description: 'IFC weld seam entities and shop/field weld accessories',
    swatchHex: '#ec4899',
    defaultChecked: true,
  },
  complex_assembly_embed: {
    id: 'complex_assembly_embed',
    discipline: 'connections',
    label: 'Assemblies / Embeds / Complex',
    shortLabel: 'Assemblies / Complex',
    description: 'Steel assemblies, discrete accessories, embed assemblies, and custom parts',
    swatchHex: '#6366f1',
    defaultChecked: true,
  },
};

export const ALL_STEEL_SUBCATEGORIES: SteelSubCategory[] = Object.keys(
  STEEL_SUBCATEGORY_META
) as SteelSubCategory[];

export const STEEL_DISCIPLINES: SteelDisciplineMeta[] = [
  {
    id: 'framing',
    label: 'Primary Framing',
    subCategories: ['main_column', 'stub_post', 'main_beam', 'joist_truss'],
  },
  {
    id: 'bracing',
    label: 'Bracing & Lateral',
    subCategories: ['vertical_x_brace', 'kicker_strut', 'sag_bridging_tie'],
  },
  {
    id: 'secondary',
    label: 'Secondary & Misc Steel',
    subCategories: ['purlin_girt', 'lintel_pour_stop', 'stair_rail_misc'],
  },
  {
    id: 'plates',
    label: 'Plates & Connection Steel',
    subCategories: [
      'base_cap_plate',
      'gusset_plate',
      'shear_clip_end_plate',
      'stiffener_shim_plate',
    ],
  },
  {
    id: 'connections',
    label: 'Fasteners, Welds & Complex',
    subCategories: [
      'bolt_nut_washer',
      'anchor_rod',
      'shear_stud',
      'weld',
      'complex_assembly_embed',
    ],
  },
];

export interface PrecisionPreset {
  id: string;
  label: string;
  subCategories: SteelSubCategory[];
}

export const PRECISION_PRESETS: PrecisionPreset[] = [
  {
    id: 'all_missing',
    label: 'All Missing Steel',
    subCategories: ALL_STEEL_SUBCATEGORIES,
  },
  {
    id: 'primary_framing',
    label: 'Primary Framing',
    subCategories: ['main_column', 'main_beam', 'joist_truss'],
  },
  {
    id: 'braces_posts',
    label: 'Braces & Posts',
    subCategories: ['stub_post', 'vertical_x_brace', 'kicker_strut', 'sag_bridging_tie'],
  },
  {
    id: 'secondary_steel',
    label: 'Purlins, Girts & Misc',
    subCategories: ['purlin_girt', 'lintel_pour_stop', 'stair_rail_misc'],
  },
  {
    id: 'baseplates_plates',
    label: 'Baseplates & Plates',
    subCategories: [
      'base_cap_plate',
      'gusset_plate',
      'shear_clip_end_plate',
      'stiffener_shim_plate',
    ],
  },
  {
    id: 'bolts_fasteners',
    label: 'Bolts, Anchors & Studs',
    subCategories: ['bolt_nut_washer', 'anchor_rod', 'shear_stud'],
  },
  {
    id: 'welds_complex',
    label: 'Welds & Complex Parts',
    subCategories: ['weld', 'complex_assembly_embed'],
  },
];

export interface SteelTaxonInput {
  role: ElementRole;
  ifcClass: string;
  subCategory?: SteelSubCategory;
  name?: string;
  profileName?: string;
  profileType?: ParsedIfcElement['profileType'];
  predefinedType?: string;
  objectType?: string;
  typeName?: string;
  classificationReason?: string;
  lengthFt?: number;
  start?: Vec3;
  end?: Vec3;
}

const ANCHOR_RE = /\b(ANCHOR|AB[\-\s_]?\d*|J[\-\s]?BOLT|L[\-\s]?BOLT|THREADED\s*ROD|ALLTHREAD|ALL[\-\s]?THREAD|EMBEDDED\s*ROD|EPOXY\s*ANCHOR|EXPANSION|DOWEL)\b/i;
const STUD_RE = /\b(STUD|NELSON|SHEAR\s*CONNECTOR|HEADED|DBA|DEFORMED\s*BAR)\b/i;
const BASEPLATE_RE = /\b(BASE\s*PLATE|BASEPLATE|BASE\s*PL|CAP\s*PLATE|CAPPLATE|SOLE\s*PLATE|LEVELING\s*PLATE|SETTING\s*PLATE|BEARING\s*PLATE|BP[\-\s_]?\d*)\b/i;
const GUSSET_RE = /\b(GUSSET|KNIFE\s*PLATE|PADDLE|TONGUE|BRACE\s*PLATE|GUS[\-\s_]?\d*)\b/i;
const SHEAR_CLIP_RE = /\b(SHEAR\s*TAB|SHEAR\s*PLATE|FIN\s*PLATE|CLIP|END\s*PLATE|ENDPLATE|SPLICE\s*PLATE|FLANGE\s*PLATE|WEB\s*PLATE|MOMENT\s*PLATE|SEAT|HAUNCH|CORBEL|BRACKET|SINGLE\s*PLATE|SINGLE\s*ANGLE|DOUBLE\s*ANGLE|CLEAT)\b/i;
const POST_RE = /\b(POST|KING\s*POST|STUB\s*COLUMN|STANCHION|BOLLARD|NEWEL|PILASTER|JACK\s*POST|HANGER|MULLION)\b/i;
const JOIST_TRUSS_RE = /\b(JOIST|OWSJ|K[\-\s]?SERIES|LH[\-\s]?SERIES|DLH|BAR\s*JOIST|TRUSS|TOP\s*CHORD|BOTTOM\s*CHORD)\b/i;
const KICKER_STRUT_RE = /\b(KICKER|KNEE\s*BRACE|STRUT|DRAG\s*STRUT|COLLECTOR|EAVE\s*STRUT|RAKER|SHORING)\b/i;
const SAG_BRIDGING_RE = /\b(SAG\s*ROD|BRIDGING|X[\-\s]?BRIDGING|TIE\s*ROD|SPREADER|SWAY\s*ROD)\b/i;
const PURLIN_GIRT_RE = /\b(PURLIN|GIRT|ZEE|COLD\s*FORMED|CFS|METAL\s*STUD|CURTAIN\s*WALL|CLADDING)\b/i;
const LINTEL_POUR_RE = /\b(LINTEL|POUR\s*STOP|POURSTOP|EDGE\s*ANGLE|SLAB\s*EDGE|CURB|CLOSURE|SILL|LEDGER|SHELF\s*ANGLE|\bEOS\b)\b/i;
const STAIR_RAIL_RE = /\b(STRINGER|STAIR|RAILING|HANDRAIL|GUARDRAIL|BALUSTER|PICKET|LADDER|GRATING|CATWALK|TREAD)\b/i;

export function classifySteelSubCategory(input: SteelTaxonInput): SteelSubCategory | null {
  if (input.subCategory && STEEL_SUBCATEGORY_META[input.subCategory]) {
    return input.subCategory;
  }
  if (input.role.startsWith('concrete_')) {
    return null;
  }

  const pre = (input.predefinedType || '').trim().toUpperCase();
  const text = [
    input.name,
    input.profileName,
    input.predefinedType,
    input.objectType,
    input.typeName,
    input.classificationReason,
  ]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();

  let isVerticalGeom = false;
  if (input.start && input.end) {
    const horiz = Math.hypot(input.end.x - input.start.x, input.end.y - input.start.y);
    const absDz = Math.abs(input.end.z - input.start.z);
    isVerticalGeom = absDz > 0.05 && absDz >= horiz * 2.5;
  }

  switch (input.role) {
    case 'connection_weld':
      return 'weld';

    case 'connection_fastener':
      if (pre === 'ANCHOR' || ANCHOR_RE.test(text)) return 'anchor_rod';
      if (pre === 'STUD' || STUD_RE.test(text)) return 'shear_stud';
      return 'bolt_nut_washer';

    case 'connection_assembly':
      if (/\bWELD\b/.test(text)) return 'weld';
      if (LINTEL_POUR_RE.test(text)) return 'lintel_pour_stop';
      return 'complex_assembly_embed';

    case 'steel_plate':
      if (LINTEL_POUR_RE.test(text)) return 'lintel_pour_stop';
      if (BASEPLATE_RE.test(text)) return 'base_cap_plate';
      if (GUSSET_RE.test(text)) return 'gusset_plate';
      if (SHEAR_CLIP_RE.test(text)) return 'shear_clip_end_plate';
      return 'stiffener_shim_plate';

    case 'steel_column': {
      const hasMainColToken = /\b(W\d|HP\d|COLUMN)\b/.test(text);
      if (
        pre === 'POST' ||
        pre === 'PILASTER' ||
        POST_RE.test(text) ||
        (input.lengthFt !== undefined && input.lengthFt > 0 && input.lengthFt <= 5.5 && !hasMainColToken)
      ) {
        return 'stub_post';
      }
      return 'main_column';
    }

    case 'steel_beam':
      if (pre === 'JOIST' || JOIST_TRUSS_RE.test(text)) return 'joist_truss';
      if (pre === 'PURLIN' || pre === 'GIRT' || PURLIN_GIRT_RE.test(text)) return 'purlin_girt';
      if (pre === 'LINTEL' || LINTEL_POUR_RE.test(text)) return 'lintel_pour_stop';
      if (pre === 'STRINGER' || STAIR_RAIL_RE.test(text)) return 'stair_rail_misc';
      return 'main_beam';

    case 'steel_brace':
      if (JOIST_TRUSS_RE.test(text)) return 'joist_truss';
      if (KICKER_STRUT_RE.test(text)) return 'kicker_strut';
      if (SAG_BRIDGING_RE.test(text)) return 'sag_bridging_tie';
      return 'vertical_x_brace';

    case 'secondary_steel':
      if (pre === 'POST' || pre === 'MULLION' || pre === 'PILASTER' || POST_RE.test(text)) {
        return 'stub_post';
      }
      if (pre === 'JOIST' || JOIST_TRUSS_RE.test(text)) return 'joist_truss';
      if (KICKER_STRUT_RE.test(text)) return 'kicker_strut';
      if (SAG_BRIDGING_RE.test(text)) return 'sag_bridging_tie';
      if (pre === 'LINTEL' || LINTEL_POUR_RE.test(text)) return 'lintel_pour_stop';
      if (pre === 'PURLIN' || pre === 'GIRT' || PURLIN_GIRT_RE.test(text)) return 'purlin_girt';
      if (SHEAR_CLIP_RE.test(text) && input.lengthFt !== undefined && input.lengthFt < 2.5) {
        return 'shear_clip_end_plate';
      }
      if (STAIR_RAIL_RE.test(text)) return 'stair_rail_misc';
      if (isVerticalGeom && (input.lengthFt === undefined || input.lengthFt <= 14)) {
        return 'stub_post';
      }
      return 'stair_rail_misc';

    default:
      return null;
  }
}

export function getSubCategoryLabel(subCategory: SteelSubCategory | null | undefined): string {
  if (!subCategory) return 'Concrete';
  return STEEL_SUBCATEGORY_META[subCategory]?.label || subCategory;
}

export function getSubCategoryShortLabel(subCategory: SteelSubCategory | null | undefined): string {
  if (!subCategory) return 'Concrete';
  return STEEL_SUBCATEGORY_META[subCategory]?.shortLabel || subCategory;
}
