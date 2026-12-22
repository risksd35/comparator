import { compareIfcModels } from './ifcComparator';
import { parseIfcStepFile } from './ifcParser';
import type { ProjectComparisonReport, RfiDoubtItem } from '../types/ifcReview';

interface BaySpec {
  gridX: number[]; // feet
  gridY: number[]; // feet
  elevZ: number; // feet
  baseZStick: number;
  baseZFinal: number;
  xyDriftIn: number;
  zOffsetIn: number;
  rotateCols90: boolean;
  radialColsDrift: boolean;
  colProfile: string;
  beamProfile: string;
  braceProfile: string;
  secondaryCount: number;
  drilledPiers: number;
  pierCaps: number;
  fastenersFinal: number;
  weldsFinal: number;
  platesFinal: number;
  includeConcreteInStick: boolean;
  missingBeamsInStick: number;
  setbackIn: number;
}

export function generateSyntheticIfcPair(spec: BaySpec, projectLabel: string): {
  stickIfc: string;
  finalIfc: string;
} {
  const buildIfc = (isFinal: boolean): string => {
    const lines: string[] = [
      'ISO-10303-21;',
      'HEADER;',
      `FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');`,
      `FILE_NAME('${projectLabel}_${isFinal ? 'FINAL_3D' : 'STICK'}.ifc','2026-12-10T09:00:00',('Structural Engine'),('SteelSpec'),'IfcOpenShell','SteelSpec','');`,
      `FILE_SCHEMA(('IFC4'));`,
      'ENDSEC;',
      'DATA;',
      `#1=IFCPROJECT('0x0001',#2,'${projectLabel}',$,$,$,$,(#4),#3);`,
      `#2=IFCOWNERHISTORY($,$,$,.NOCHANGE.,$,$,$,0);`,
      `#3=IFCUNITASSIGNMENT((#5));`,
      `#4=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#6,$);`,
      `#5=IFCCONVERSIONBASEDUNIT(#7,.LENGTHUNIT.,'FOOT',#8);`,
      `#6=IFCAXIS2PLACEMENT3D(#9,#10,#11);`,
      `#7=IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);`,
      `#8=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.3048),#12);`,
      `#9=IFCCARTESIANPOINT((0.,0.,0.));`,
      `#10=IFCDIRECTION((0.,0.,1.));`,
      `#11=IFCDIRECTION((1.,0.,0.));`,
      `#12=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);`,
      `#13=IFCMATERIAL('ASTM A992 Steel');`,
      `#14=IFCMATERIAL('Concrete 4000 PSI');`,
    ];

    let nextId = 20;
    const alloc = () => nextId++;
    const prodIdsSteel: number[] = [];
    const prodIdsConc: number[] = [];

    const addRectOrIExtrusion = (
      x: number,
      y: number,
      z: number,
      dirX: number,
      dirY: number,
      dirZ: number,
      refX: number,
      refY: number,
      refZ: number,
      lengthFt: number,
      profType: 'I' | 'HSS' | 'L' | 'RECT',
      profName: string,
      wFt: number,
      dFt: number
    ) => {
      const ptId = alloc();
      const dirZId = alloc();
      const refXId = alloc();
      const axId = alloc();
      const lpId = alloc();
      const profId = alloc();
      const extDirId = alloc();
      const solidId = alloc();
      const shapeRepId = alloc();
      const prodShapeId = alloc();

      lines.push(`#${ptId}=IFCCARTESIANPOINT((${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}));`);
      lines.push(`#${dirZId}=IFCDIRECTION((${dirX.toFixed(4)},${dirY.toFixed(4)},${dirZ.toFixed(4)}));`);
      lines.push(`#${refXId}=IFCDIRECTION((${refX.toFixed(4)},${refY.toFixed(4)},${refZ.toFixed(4)}));`);
      lines.push(`#${axId}=IFCAXIS2PLACEMENT3D(#${ptId},#${dirZId},#${refXId});`);
      lines.push(`#${lpId}=IFCLOCALPLACEMENT($,#${axId});`);

      if (profType === 'I') {
        lines.push(`#${profId}=IFCISHAPEPROFILEDEF(.AREA.,'${profName}',$,${wFt.toFixed(4)},${dFt.toFixed(4)},0.04,0.06,0.03);`);
      } else if (profType === 'HSS') {
        lines.push(`#${profId}=IFCRECTANGLEHOLLOWPROFILEDEF(.AREA.,'${profName}',$,${wFt.toFixed(4)},${dFt.toFixed(4)},0.03,0.03,0.03);`);
      } else if (profType === 'L') {
        lines.push(`#${profId}=IFCLSHAPEPROFILEDEF(.AREA.,'${profName}',$,${dFt.toFixed(4)},${wFt.toFixed(4)},0.02,0.01,0.01,$,$);`);
      } else {
        lines.push(`#${profId}=IFCRECTANGLEPROFILEDEF(.AREA.,'${profName}',$,${wFt.toFixed(4)},${dFt.toFixed(4)});`);
      }

      lines.push(`#${extDirId}=IFCDIRECTION((0.,0.,1.));`);
      lines.push(`#${solidId}=IFCEXTRUDEDAREASOLID(#${profId},$,#${extDirId},${Math.max(0.1, lengthFt).toFixed(4)});`);
      lines.push(`#${shapeRepId}=IFCSHAPEREPRESENTATION(#4,'Body','SweptSolid',(#${solidId}));`);
      lines.push(`#${prodShapeId}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${shapeRepId}));`);
      return { lpId, prodShapeId };
    };

    // Grid Axes
    const uRefs: number[] = [];
    const vRefs: number[] = [];
    spec.gridX.forEach((gx, idx) => {
      const p1 = alloc();
      const p2 = alloc();
      const pl = alloc();
      const ax = alloc();
      lines.push(`#${p1}=IFCCARTESIANPOINT((${gx.toFixed(3)},-4.,0.));`);
      lines.push(`#${p2}=IFCCARTESIANPOINT((${gx.toFixed(3)},${(spec.gridY[spec.gridY.length - 1] + 4).toFixed(3)},0.));`);
      lines.push(`#${pl}=IFCPOLYLINE((#${p1},#${p2}));`);
      lines.push(`#${ax}=IFCGRIDAXIS('${String.fromCharCode(65 + idx)}',#${pl},.T.);`);
      uRefs.push(ax);
    });
    spec.gridY.forEach((gy, idx) => {
      const p1 = alloc();
      const p2 = alloc();
      const pl = alloc();
      const ax = alloc();
      lines.push(`#${p1}=IFCCARTESIANPOINT((-4.,${gy.toFixed(3)},0.));`);
      lines.push(`#${p2}=IFCCARTESIANPOINT((${(spec.gridX[spec.gridX.length - 1] + 4).toFixed(3)},${gy.toFixed(3)},0.));`);
      lines.push(`#${pl}=IFCPOLYLINE((#${p1},#${p2}));`);
      lines.push(`#${ax}=IFCGRIDAXIS('${idx + 1}',#${pl},.T.);`);
      vRefs.push(ax);
    });
    const gridLp = alloc();
    const gridId = alloc();
    lines.push(`#${gridLp}=IFCLOCALPLACEMENT($,#6);`);
    lines.push(`#${gridId}=IFCGRID('G-${projectLabel}',#2,'Master Grid',$,$,#${gridLp},$,(${uRefs.map((r) => `#${r}`).join(',')}),(${vRefs.map((r) => `#${r}`).join(',')}),$);`);

    const driftFt = isFinal ? 0 : spec.xyDriftIn / 12;
    const zErrFt = isFinal ? 0 : spec.zOffsetIn / 12;

    // Columns at Grid Intersections
    let colIdx = 1;
    for (let xi = 0; xi < spec.gridX.length; xi++) {
      for (let yi = 0; yi < spec.gridY.length; yi++) {
        const gx = spec.gridX[xi] + (isFinal ? 0 : ((xi % 2 === 0 ? 1 : -1) * driftFt * 0.8));
        const gy = spec.gridY[yi] + (isFinal ? 0 : ((yi % 2 === 0 ? -1 : 1) * driftFt * 0.6));
        const baseZ = isFinal ? spec.baseZFinal : spec.baseZStick;
        const topZ = spec.elevZ + zErrFt;
        const h = Math.max(8, topZ - baseZ);

        // Beta angle: final has 90° moment frame orientation on alternate grids or radial
        let refX = 1;
        let refY = 0;
        if (isFinal) {
          if (spec.rotateCols90 && (xi + yi) % 2 === 1) {
            refX = 0;
            refY = 1;
          } else if (spec.radialColsDrift && xi === spec.gridX.length - 1) {
            refX = 0.866;
            refY = 0.5;
          }
        }

        const { lpId, prodShapeId } = addRectOrIExtrusion(
          gx, gy, baseZ,
          0, 0, 1,
          refX, refY, 0,
          h, 'I', spec.colProfile, 1.18, 1.22
        );
        const cid = alloc();
        lines.push(`#${cid}=IFCCOLUMN('COL-${colIdx}',#2,'${spec.colProfile} C-${colIdx} MF',$,'${spec.colProfile}',#${lpId},#${prodShapeId},'C-${colIdx}');`);
        prodIdsSteel.push(cid);

        // Concrete drilled pier / footing at column base
        if (isFinal || spec.includeConcreteInStick) {
          if (colIdx <= spec.drilledPiers) {
            const pier = addRectOrIExtrusion(
              spec.gridX[xi], spec.gridY[yi], spec.baseZFinal - 12,
              0, 0, 1, 1, 0, 0, 12, 'RECT', `DP${36 + (colIdx % 3) * 12}`, 3.0, 3.0
            );
            const pid = alloc();
            lines.push(`#${pid}=IFCPILE('PIER-${colIdx}',#2,'Drilled Pier DP48 T/PIER',$,'DP48',#${pier.lpId},#${pier.prodShapeId},'DP-${colIdx}');`);
            prodIdsConc.push(pid);
          }
          if (isFinal && colIdx <= spec.pierCaps) {
            const cap = addRectOrIExtrusion(
              spec.gridX[xi], spec.gridY[yi], spec.baseZFinal - 2.5,
              0, 0, 1, 1, 0, 0, 2.5, 'RECT', `PC${(colIdx % 4) + 1}`, 5.0, 5.0
            );
            const fId = alloc();
            lines.push(`#${fId}=IFCFOOTING('PC-${colIdx}',#2,'Pier Cap PC${(colIdx % 4) + 1}',$,'PC1',#${cap.lpId},#${cap.prodShapeId},'PC-${colIdx}');`);
            prodIdsConc.push(fId);
          }
        }
        colIdx++;
      }
    }

    // Beams along X and Y
    let beamIdx = 1;
    const setbackFt = isFinal ? spec.setbackIn / 12 : 0;
    for (let yi = 0; yi < spec.gridY.length; yi++) {
      for (let xi = 0; xi < spec.gridX.length - 1; xi++) {
        if (!isFinal && beamIdx > (spec.gridY.length * (spec.gridX.length - 1) + spec.gridX.length * (spec.gridY.length - 1)) - spec.missingBeamsInStick) {
          beamIdx++;
          continue;
        }
        const x1 = spec.gridX[xi] + setbackFt + (isFinal ? 0 : driftFt * 0.7);
        const y1 = spec.gridY[yi] + (isFinal ? 0 : driftFt * 0.5);
        const span = Math.max(4, spec.gridX[xi + 1] - spec.gridX[xi] - 2 * setbackFt);
        const bz = spec.elevZ + (isFinal ? 0 : zErrFt);

        const { lpId, prodShapeId } = addRectOrIExtrusion(
          x1, y1, bz,
          1, 0, 0,
          0, 0, 1,
          span, 'I', spec.beamProfile, 0.75, 1.5
        );
        const bid = alloc();
        lines.push(`#${bid}=IFCBEAM('BM-X-${beamIdx}',#2,'${spec.beamProfile} B-${beamIdx} TOS STUD',$,'${spec.beamProfile}',#${lpId},#${prodShapeId},'B-${beamIdx}');`);
        prodIdsSteel.push(bid);
        beamIdx++;
      }
    }

    for (let xi = 0; xi < spec.gridX.length; xi++) {
      for (let yi = 0; yi < spec.gridY.length - 1; yi++) {
        if (!isFinal && beamIdx > (spec.gridY.length * (spec.gridX.length - 1) + spec.gridX.length * (spec.gridY.length - 1)) - spec.missingBeamsInStick) {
          beamIdx++;
          continue;
        }
        const x1 = spec.gridX[xi] + (isFinal ? 0 : -driftFt * 0.6);
        const y1 = spec.gridY[yi] + setbackFt + (isFinal ? 0 : driftFt * 0.8);
        const span = Math.max(4, spec.gridY[yi + 1] - spec.gridY[yi] - 2 * setbackFt);
        const bz = spec.elevZ + (isFinal ? 0 : zErrFt);

        const { lpId, prodShapeId } = addRectOrIExtrusion(
          x1, y1, bz,
          0, 1, 0,
          0, 0, 1,
          span, 'I', spec.beamProfile, 0.75, 1.5
        );
        const bid = alloc();
        lines.push(`#${bid}=IFCBEAM('BM-Y-${beamIdx}',#2,'${spec.beamProfile} G-${beamIdx} BOD',$,'${spec.beamProfile}',#${lpId},#${prodShapeId},'G-${beamIdx}');`);
        prodIdsSteel.push(bid);
        beamIdx++;
      }
    }

    // Braces (HSS or L-Angles)
    const braceCount = Math.min(4, spec.gridX.length - 1);
    for (let bi = 0; bi < braceCount; bi++) {
      const gx = spec.gridX[bi];
      const gy = spec.gridY[0];
      const isAngle = spec.braceProfile.startsWith('L');
      const { lpId, prodShapeId } = addRectOrIExtrusion(
        gx, gy, spec.baseZFinal,
        0.707, 0, 0.707,
        isFinal ? 0 : 1, isFinal ? 1 : 0, 0,
        18, isAngle ? 'L' : 'HSS', spec.braceProfile, 0.5, 0.5
      );
      const mid = alloc();
      lines.push(`#${mid}=IFCMEMBER('BR-${bi + 1}',#2,'${spec.braceProfile} BR-${bi + 1} ${isAngle ? 'LLV' : ''}',$,'${spec.braceProfile}',#${lpId},#${prodShapeId},'BR-${bi + 1}');`);
      prodIdsSteel.push(mid);
    }

    // Secondary steel & connections only in Final 3D
    if (isFinal) {
      for (let si = 0; si < spec.secondaryCount; si++) {
        const { lpId, prodShapeId } = addRectOrIExtrusion(
          spec.gridX[0] + si * 3, spec.gridY[0], spec.elevZ - 0.5,
          0, 1, 0, 0, 0, 1, 10, 'L', 'L4X4X1/4', 0.33, 0.33
        );
        const sid = alloc();
        lines.push(`#${sid}=IFCMEMBER('SEC-${si + 1}',#2,'L4X4X1/4 X-BRIDGING KICKER',$,'L4X4X1/4',#${lpId},#${prodShapeId},'KB-${si + 1}');`);
        prodIdsSteel.push(sid);
      }

      for (let pi = 0; pi < spec.platesFinal; pi++) {
        const { lpId, prodShapeId } = addRectOrIExtrusion(
          spec.gridX[pi % spec.gridX.length], spec.gridY[pi % spec.gridY.length], spec.baseZFinal,
          0, 0, 1, 1, 0, 0, 0.15, 'RECT', pi < spec.gridX.length ? 'BP-24X34' : 'ST-PLATE', 2.0, 2.83
        );
        const plid = alloc();
        lines.push(`#${plid}=IFCPLATE('PL-${pi + 1}',#2,'${pi < spec.gridX.length ? 'BASEPLATE BP-1' : 'SHEAR TAB PL'}',$,'PL',#${lpId},#${prodShapeId},'PL-${pi + 1}');`);
        prodIdsSteel.push(plid);
      }

      for (let fi = 0; fi < spec.fastenersFinal; fi++) {
        const { lpId, prodShapeId } = addRectOrIExtrusion(
          spec.gridX[fi % spec.gridX.length], spec.gridY[fi % spec.gridY.length], spec.elevZ,
          0, 0, 1, 1, 0, 0, 0.25, 'RECT', 'A325-3/4', 0.08, 0.08
        );
        const fid = alloc();
        lines.push(`#${fid}=IFCMECHANICALFASTENER('BLT-${fi + 1}',#2,'A325 Bolt',$,'A325',#${lpId},#${prodShapeId},'B-${fi + 1}');`);
        prodIdsSteel.push(fid);
      }

      for (let wi = 0; wi < spec.weldsFinal; wi++) {
        const { lpId, prodShapeId } = addRectOrIExtrusion(
          spec.gridX[wi % spec.gridX.length], spec.gridY[wi % spec.gridY.length], spec.elevZ,
          1, 0, 0, 0, 0, 1, 0.5, 'RECT', 'WELD-1/4', 0.04, 0.04
        );
        const wid = alloc();
        lines.push(`#${wid}=IFCWELD('WLD-${wi + 1}',#2,'1/4 Fillet Weld',$,'FILLET',#${lpId},#${prodShapeId},'W-${wi + 1}');`);
        prodIdsSteel.push(wid);
      }

      // Composite slab & pour stop
      const slab = addRectOrIExtrusion(
        spec.gridX[0] - 1, spec.gridY[0] - 1, spec.elevZ,
        0, 0, 1, 1, 0, 0, 0.375, 'RECT', '3" 22ga Composite Deck', spec.gridX[spec.gridX.length - 1] + 2, spec.gridY[spec.gridY.length - 1] + 2
      );
      const slabId = alloc();
      lines.push(`#${slabId}=IFCSLAB('SLAB-1',#2,'Composite Deck + EOS Pour Stop',$,'DECK',#${slab.lpId},#${slab.prodShapeId},'S-1');`);
      prodIdsConc.push(slabId);
    }

    if (prodIdsSteel.length > 0) {
      const relS = alloc();
      lines.push(`#${relS}=IFCRELASSOCIATESMATERIAL('MAT-S',#2,$,$,(${prodIdsSteel.map((i) => `#${i}`).join(',')}),#13);`);
    }
    if (prodIdsConc.length > 0) {
      const relC = alloc();
      lines.push(`#${relC}=IFCRELASSOCIATESMATERIAL('MAT-C',#2,$,$,(${prodIdsConc.map((i) => `#${i}`).join(',')}),#14);`);
    }

    lines.push('ENDSEC;', 'END-ISO-10303-21;');
    return lines.join('\n');
  };

  return {
    stickIfc: buildIfc(false),
    finalIfc: buildIfc(true),
  };
}

export function buildInitialBenchmarkProjects(): ProjectComparisonReport[] {
  const specs: Array<{
    name: string;
    code: string;
    notes: string;
    pdfSheets: string[];
    spec: BaySpec;
    rfis: RfiDoubtItem[];
  }> = [
    {
      name: 'DFW 14 Terminal Expansion',
      code: 'DFW-14',
      notes: 'Sloped Roof BOD (48.06–59.33 ft). Clean main bay; S02-02A/S02-04C sheet stitch drift & W14x211 moment columns unrotated in stick model.',
      pdfSheets: ['S02-02A.pdf', 'S02-04C.pdf', 'S06-06.pdf', 'S07-02.pdf'],
      spec: {
        gridX: [0, 33.333, 66.667, 108.667],
        gridY: [0, 30, 60],
        elevZ: 48.06,
        baseZStick: 0,
        baseZFinal: -1.625, // T/PIER -2'-0" + 1.5" grout + 3" baseplate
        xyDriftIn: 14.5, // ~1.2 ft stitched RMS
        zOffsetIn: 4.5, // SHX {-1 1/2"} & TOC/TOS gap
        rotateCols90: true,
        radialColsDrift: false,
        colProfile: 'W14X211',
        beamProfile: 'W18X40',
        braceProfile: 'L4X4X1/4',
        secondaryCount: 6,
        drilledPiers: 12,
        pierCaps: 6,
        fastenersFinal: 64,
        weldsFinal: 24,
        platesFinal: 28,
        includeConcreteInStick: false,
        missingBeamsInStick: 1,
        setbackIn: 4.2,
      },
      rfis: [
        {
          id: 'dfw-rfi-1',
          category: 'DATUM_SHX',
          sheetRef: 'S07-02 / S02-04',
          summary: 'Level 1 W14x211 columns start at 0\'-0" FF in stick model instead of T/PIER (-2\'-0") + 1.5" grout + 3" baseplate.',
          impact: 'High',
          resolved: false,
          source: 'pdf_scan',
        },
        {
          id: 'dfw-rfi-2',
          category: 'BY_VENDOR',
          sheetRef: 'S02-04 Dunnage',
          summary: 'Horizontal X-bridging (L4x4x1/4) and RTU curb openings marked SEE ARCH / BY VENDOR.',
          impact: 'Medium',
          resolved: false,
          source: 'pdf_scan',
        },
      ],
    },
    {
      name: 'MRMC Main Tower & Radial Wing',
      code: 'MRMC-01',
      notes: 'Clean main tower grids; radial curve W14x145 columns need radial beta_angle orientation and (FV) 1.1004° field verify resolution.',
      pdfSheets: ['S06-01.pdf', 'S06-07.pdf', 'S50-02.pdf', 'S50-10.pdf'],
      spec: {
        gridX: [0, 28, 56, 84],
        gridY: [0, 32, 64],
        elevZ: 36.5,
        baseZStick: -1.5,
        baseZFinal: -1.625,
        xyDriftIn: 5.2,
        zOffsetIn: 1.5,
        rotateCols90: false,
        radialColsDrift: true,
        colProfile: 'W14X145',
        beamProfile: 'W21X50',
        braceProfile: 'HSS8X8X1/2',
        secondaryCount: 5,
        drilledPiers: 12,
        pierCaps: 8,
        fastenersFinal: 58,
        weldsFinal: 20,
        platesFinal: 24,
        includeConcreteInStick: true,
        missingBeamsInStick: 0,
        setbackIn: 3.8,
      },
      rfis: [
        {
          id: 'mrmc-rfi-1',
          category: 'FV',
          sheetRef: 'S50-02',
          summary: 'Radial wing chord angle 1.1004° marked (FV) Field Verify — impacts W14x145 radial beta_angle.',
          impact: 'High',
          resolved: false,
          source: 'pdf_scan',
        },
        {
          id: 'mrmc-rfi-2',
          category: 'SEE_ARCH',
          sheetRef: 'S50-02 EOS',
          summary: 'Composite deck bent-plate pour stop overhangs (10"–24") reference SEE ARCH edge-of-slab.',
          impact: 'Medium',
          resolved: false,
          source: 'pdf_scan',
        },
      ],
    },
    {
      name: 'Mesquite Facility (75% Progress)',
      code: 'MESQ-75',
      notes: '75% progress markup binder with ICF/masonry shear walls, missing section tag (2/C), and slab depression offsets.',
      pdfSheets: ['S06-04.pdf', 'S06-11.pdf', 'S20-01.pdf'],
      spec: {
        gridX: [0, 25, 50],
        gridY: [0, 26, 52],
        elevZ: 24.0,
        baseZStick: 0,
        baseZFinal: -1.25,
        xyDriftIn: 18.2,
        zOffsetIn: 6.0,
        rotateCols90: true,
        radialColsDrift: false,
        colProfile: 'W12X79',
        beamProfile: 'W16X31',
        braceProfile: 'L5X3X5/16',
        secondaryCount: 4,
        drilledPiers: 9,
        pierCaps: 5,
        fastenersFinal: 42,
        weldsFinal: 16,
        platesFinal: 18,
        includeConcreteInStick: false,
        missingBeamsInStick: 3,
        setbackIn: 3.5,
      },
      rfis: [
        {
          id: 'mesq-rfi-1',
          category: 'PROGRESS_75',
          sheetRef: 'S20-01 / S20-02',
          summary: '75% PROGRESS set — unresolved viewport S20-02 and missing section tag (2/C) on ICF shear wall interface.',
          impact: 'High',
          resolved: false,
          source: 'pdf_scan',
        },
      ],
    },
    {
      name: 'Jewel ICF & Steel Frame',
      code: 'JEWEL-02',
      notes: 'High geometric alignment on single clean sheet; primary remaining gap is connections (0 in stick), stair stringers, and thermal breaks.',
      pdfSheets: ['S06-05.pdf', 'S06-13.pdf', 'S530.pdf'],
      spec: {
        gridX: [0, 30, 60],
        gridY: [0, 28, 56],
        elevZ: 28.0,
        baseZStick: -1.25,
        baseZFinal: -1.25,
        xyDriftIn: 0.75,
        zOffsetIn: 0.25,
        rotateCols90: false,
        radialColsDrift: false,
        colProfile: 'W10X49',
        beamProfile: 'W16X26',
        braceProfile: '2L6X6X3/8',
        secondaryCount: 4,
        drilledPiers: 9,
        pierCaps: 4,
        fastenersFinal: 38,
        weldsFinal: 14,
        platesFinal: 16,
        includeConcreteInStick: true,
        missingBeamsInStick: 0,
        setbackIn: 3.2,
      },
      rfis: [
        {
          id: 'jewel-rfi-1',
          category: 'BY_VENDOR',
          sheetRef: 'S530 / 13-S06-04',
          summary: 'Stair stringers and 1" Fabreeka-TIM thermal break pads deferred to delegated design submittal.',
          impact: 'Low',
          resolved: true,
          source: 'pdf_scan',
        },
      ],
    },
  ];

  return specs.map((item) => {
    const { stickIfc, finalIfc } = generateSyntheticIfcPair(item.spec, item.code);
    const stickParsed = parseIfcStepFile(stickIfc, `${item.code}_stick.ifc`);
    const finalParsed = parseIfcStepFile(finalIfc, `${item.code}_final_3d.ifc`);
    return compareIfcModels(stickParsed, finalParsed, {
      projectName: item.name,
      projectCode: item.code,
      notes: item.notes,
      pdfSheetNames: item.pdfSheets,
      extraRfis: item.rfis,
      sourceType: 'benchmark_baseline',
    });
  });
}
