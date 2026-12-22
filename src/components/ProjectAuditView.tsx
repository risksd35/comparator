import React, { useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { MetadataInspectorModal } from './MetadataInspectorModal';
import type { ElementRole, ProjectComparisonReport } from '../types/ifcReview';

interface ProjectAuditViewProps {
  project: ProjectComparisonReport;
  onJumpToGeometry: () => void;
  onJumpToRfis: () => void;
  onUpdateMetadataOverrides?: (projectId: string, overrides: Record<string, ElementRole>) => void;
}

function StatusLabel({
  pass,
  warn,
  unverifiedLabel,
}: {
  pass: boolean;
  warn?: boolean;
  unverifiedLabel?: string;
}) {
  if (unverifiedLabel) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
        <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
        {unverifiedLabel}
      </span>
    );
  }
  if (pass) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="w-3.5 h-3.5" />
        Within Target
      </span>
    );
  }
  if (warn) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
        <AlertTriangle className="w-3.5 h-3.5" />
        Needs Tuning
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700">
      <XCircle className="w-3.5 h-3.5" />
      Action Required
    </span>
  );
}

export const ProjectAuditView: React.FC<ProjectAuditViewProps> = ({
  project,
  onJumpToGeometry,
  onJumpToRfis,
  onUpdateMetadataOverrides,
}) => {
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const {
    steelCounts,
    connections,
    concreteInterface,
    geometry,
    orientation,
    completion,
  } = project;

  const openRfiCount = project.rfiDoubts.filter((r) => !r.resolved).length;
  const metadataGroupCount = project.metadataGroups?.length ?? 0;
  const is3dVs3d = project.comparisonMode === 'model_vs_model';
  const modelALabel = is3dVs3d ? 'Model A' : 'Stick';
  const modelBLabel = is3dVs3d ? 'Model B' : 'Final 3D';
  const connRecall =
    connections.totalFinalConnections > 0
      ? (connections.matchedConnectionsCount ?? 0) / connections.totalFinalConnections
      : 1;

  return (
    <div className="space-y-6">
      {/* Completion Score Hero Strip */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xs font-mono text-slate-500">
              {project.projectCode} · {project.stickFileName} vs {project.finalFileName}
              {is3dVs3d ? ' · 3D vs 3D (w/ Connections)' : ''}
            </div>
            <h2 className="text-xl font-semibold text-slate-900 mt-1">
              {project.projectName}
            </h2>
            {project.notes && (
              <p className="text-sm text-slate-600 mt-1 max-w-3xl">{project.notes}</p>
            )}
          </div>

          <div className="flex items-center gap-6">
            <div className="text-right">
              <div className="text-xs text-slate-500">
                {is3dVs3d ? 'Model A Framing Fidelity' : 'Stick Model Fidelity'}
              </div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {completion.stickModelFidelityPct.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-500">
                Ceiling: {completion.idealStickCeilingPct}% ({completion.gapToIdealStickPct}% gap)
              </div>
            </div>
            <div className="h-10 w-px bg-slate-200" />
            <div className="text-right">
              <div className="text-xs text-slate-500">
                {is3dVs3d ? 'Overall 3D Alignment' : 'Final 3D Completion'}
              </div>
              <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {completion.overall3dCompletionPct.toFixed(1)}%
              </div>
              <div className="text-[11px] text-slate-500">
                {is3dVs3d
                  ? `Framing + connection parity (${completion.gapToFinal3dPct}% delta)`
                  : `LOD 350/400 readiness (${completion.gapToFinal3dPct}% remaining)`}
              </div>
            </div>
          </div>
        </div>

        {/* Visual Progress Bar with Automated Ceiling Marker */}
        <div className="mt-5 pt-4 border-t border-slate-200">
          <div className="flex items-center justify-between text-xs text-slate-600 mb-2">
            <span>
              {is3dVs3d
                ? 'Comparison Parity Spectrum (0% -> Model A Framing Fidelity -> 100% Full 3D & Connection Match)'
                : 'Completion Spectrum (0% -> Stick Fidelity -> 96.5% Automated Ceiling -> 100% Tekla/Revit Final 3D)'}
            </span>
            <span className="font-mono tabular-nums">
              {openRfiCount} open RFIs
            </span>
          </div>
          <div className="relative h-3 w-full bg-slate-100 rounded-sm overflow-hidden">
            <div
              className="absolute inset-y-0 left-0 bg-slate-800 transition-all"
              style={{ width: `${Math.min(100, completion.overall3dCompletionPct)}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 border-r-2 border-amber-500 bg-amber-500/20"
              style={{ width: `${Math.min(100, completion.stickModelFidelityPct)}%` }}
            />
            <div
              className="absolute inset-y-0 border-r-2 border-dashed border-emerald-600"
              style={{ left: `${completion.idealStickCeilingPct}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 text-[11px] text-slate-500 mt-2">
            <div className="flex flex-wrap items-center gap-6">
              <span>Solid Dark: {is3dVs3d ? 'Overall 3D Alignment' : 'Overall 3D Completion'} ({completion.overall3dCompletionPct}%)</span>
              <span>Amber Marker: {is3dVs3d ? 'Model A Fidelity' : 'Stick Fidelity'} ({completion.stickModelFidelityPct}%)</span>
              <span>Dashed Green: {is3dVs3d ? 'Target 3D Parity' : 'Automated Stick Ceiling'} ({completion.idealStickCeilingPct}%)</span>
            </div>
            <div className="font-mono">
              Fidelity = 30% Recall ({steelCounts.primaryRecallPct}%) + 35% Placement ({geometry.placementScorePct}%) + 25% Orientation ({orientation.overallOrientationPct}%) + 10% Profile ({geometry.profileExactMatchPct}%) · {geometry.matchedPairsCount} matched pairs
            </div>
          </div>
        </div>
      </div>

      {/* Five Core Engineering Metrics Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Metric 1: Steel Elements */}
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">1. Count of Steel Elements</h3>
              <p className="text-xs text-slate-500 mt-0.5">Primary framing vs plates and delegated secondary steel</p>
            </div>
            <StatusLabel
              pass={
                steelCounts.primaryRecallPct >= 95 &&
                steelCounts.totalPrimarySteel.stick <= Math.max(1, steelCounts.totalPrimarySteel.final) * 1.15
              }
              warn={
                steelCounts.primaryRecallPct >= 85 &&
                steelCounts.totalPrimarySteel.stick <= Math.max(1, steelCounts.totalPrimarySteel.final) * 1.35
              }
            />
          </div>
          <table className="w-full text-xs mt-3">
            <thead>
              <tr className="text-slate-500 border-b border-slate-100">
                <th className="py-1.5 text-left font-medium">Category (IFC Class)</th>
                <th className="py-1.5 text-right font-medium">{modelALabel}</th>
                <th className="py-1.5 text-right font-medium">{modelBLabel}</th>
                <th className="py-1.5 text-right font-medium">Delta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              <tr>
                <td className="py-2 font-sans text-slate-800">Beams (IFCBEAM)</td>
                <td className="py-2 text-right">{steelCounts.beams.stick}</td>
                <td className="py-2 text-right">{steelCounts.beams.final}</td>
                <td className="py-2 text-right text-slate-500">{steelCounts.beams.stick - steelCounts.beams.final}</td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-800">Columns (IFCCOLUMN)</td>
                <td className="py-2 text-right">{steelCounts.columns.stick}</td>
                <td className="py-2 text-right">{steelCounts.columns.final}</td>
                <td className="py-2 text-right text-slate-500">{steelCounts.columns.stick - steelCounts.columns.final}</td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-800">Braces &amp; Members (IFCMEMBER)</td>
                <td className="py-2 text-right">{steelCounts.bracesAndMembers.stick}</td>
                <td className="py-2 text-right">{steelCounts.bracesAndMembers.final}</td>
                <td className="py-2 text-right text-slate-500">{steelCounts.bracesAndMembers.stick - steelCounts.bracesAndMembers.final}</td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-800">Plates &amp; Baseplates (IFCPLATE)</td>
                <td className="py-2 text-right">{steelCounts.plates.stick}</td>
                <td className="py-2 text-right">{steelCounts.plates.final}</td>
                <td className="py-2 text-right text-slate-500">{steelCounts.plates.stick - steelCounts.plates.final}</td>
              </tr>
              <tr>
                <td className="py-2 font-sans text-slate-800">Secondary Steel (Bridging / Kickers / Stairs)</td>
                <td className="py-2 text-right">{steelCounts.secondarySteel.stick}</td>
                <td className="py-2 text-right">{steelCounts.secondarySteel.final}</td>
                <td className="py-2 text-right text-slate-500">{steelCounts.secondarySteel.stick - steelCounts.secondarySteel.final}</td>
              </tr>
              <tr className="bg-slate-50 font-semibold">
                <td className="py-2 px-1 font-sans text-slate-900">Primary Recall / All Steel</td>
                <td className="py-2 text-right">{steelCounts.totalAllSteel.stick}</td>
                <td className="py-2 text-right">{steelCounts.totalAllSteel.final}</td>
                <td className="py-2 text-right">{steelCounts.primaryRecallPct}% / {steelCounts.allSteelRecallPct}%</td>
              </tr>
            </tbody>
          </table>
          {(steelCounts.beamDiagnostics || steelCounts.columnDiagnostics) && (
            <div className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] text-slate-600 space-y-1.5">
              {steelCounts.beamDiagnostics && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono">
                  <span>Raw IFCBEAM: {steelCounts.beamDiagnostics.stickRawIfcBeam} vs {steelCounts.beamDiagnostics.finalRawIfcBeam}</span>
                  <span>&lt;4ft stubs: {steelCounts.beamDiagnostics.stickShortUnder4Ft} vs {steelCounts.beamDiagnostics.finalShortUnder4Ft}</span>
                  {(steelCounts.beamDiagnostics.finalReclassifiedToPlateOrSecondary ?? 0) > 0 && (
                    <span className="text-slate-800">
                      Filtered clips/stiffeners/secondary: {steelCounts.beamDiagnostics.finalReclassifiedToPlateOrSecondary}
                    </span>
                  )}
                  {(steelCounts.beamDiagnostics.finalAggregateSubParts ?? 0) > 0 && (
                    <span>Assembly sub-parts: {steelCounts.beamDiagnostics.finalAggregateSubParts}</span>
                  )}
                  {steelCounts.beamDiagnostics.stickDuplicateBeams > 0 && (
                    <span className="text-amber-700">Stick duplicates: {steelCounts.beamDiagnostics.stickDuplicateBeams}</span>
                  )}
                  {steelCounts.beamDiagnostics.stickMultiSpanContinuous > 0 && (
                    <span>Continuous stick girders: {steelCounts.beamDiagnostics.stickMultiSpanContinuous}</span>
                  )}
                </div>
              )}
              {steelCounts.columnDiagnostics && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono">
                  <span>Raw IFCCOLUMN: {steelCounts.columnDiagnostics.stickRawIfcColumn} vs {steelCounts.columnDiagnostics.finalRawIfcColumn}</span>
                  {steelCounts.columnDiagnostics.stickUniqueColumnLines !== undefined && (
                    <span className="text-slate-800">
                      Unique XY column lines: {steelCounts.columnDiagnostics.stickUniqueColumnLines} vs {steelCounts.columnDiagnostics.finalUniqueColumnLines}
                    </span>
                  )}
                  {(steelCounts.columnDiagnostics.finalStackedMultiTierSegments ?? 0) > 0 && (
                    <span>Multi-tier floor splices: {steelCounts.columnDiagnostics.finalStackedMultiTierSegments}</span>
                  )}
                  {(steelCounts.columnDiagnostics.finalCoLocatedDuplicates ?? 0) > 0 && (
                    <span className="text-amber-700">
                      Co-located wraps/duplicates: {steelCounts.columnDiagnostics.finalCoLocatedDuplicates}
                    </span>
                  )}
                  {steelCounts.columnDiagnostics.finalReclassifiedHardwareOrSecondary > 0 && (
                    <span className="text-slate-800">
                      Filtered studs/anchors/posts: {steelCounts.columnDiagnostics.finalReclassifiedHardwareOrSecondary}
                    </span>
                  )}
                  {steelCounts.columnDiagnostics.finalAggregateSubParts > 0 && (
                    <span>Assembly sub-parts: {steelCounts.columnDiagnostics.finalAggregateSubParts}</span>
                  )}
                </div>
              )}
              {((steelCounts.beamDiagnostics?.finalTopFamilies?.length ?? 0) > 0 ||
                (steelCounts.columnDiagnostics?.finalTopFamilies?.length ?? 0) > 0) && (
                <div className="pt-1 text-[11px] text-slate-500 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {steelCounts.beamDiagnostics?.finalTopFamilies && steelCounts.beamDiagnostics.finalTopFamilies.length > 0 && (
                    <div className="truncate">
                      <span className="font-medium text-slate-700">Top Final IFCBEAM: </span>
                      <span className="font-mono">
                        {steelCounts.beamDiagnostics.finalTopFamilies.slice(0, 3).map((f) => `${f.label} (${f.count})`).join(', ')}
                      </span>
                    </div>
                  )}
                  {steelCounts.columnDiagnostics?.finalTopFamilies && steelCounts.columnDiagnostics.finalTopFamilies.length > 0 && (
                    <div className="truncate">
                      <span className="font-medium text-slate-700">Top Final IFCCOLUMN: </span>
                      <span className="font-mono">
                        {steelCounts.columnDiagnostics.finalTopFamilies.slice(0, 3).map((f) => `${f.label} (${f.count})`).join(', ')}
                      </span>
                    </div>
                  )}
                </div>
              )}
              {project.reconciliation && (
                <div className="text-[11px] text-slate-600 font-mono pt-1">
                  Accounting Check: {modelBLabel} {project.reconciliation.finalFramingMatched} matched + {project.reconciliation.finalFramingMissing} missing = {project.reconciliation.finalFramingTotal} framing &middot;{' '}
                  {modelALabel} {project.reconciliation.stickFramingMatched} matched + {project.reconciliation.stickFramingExtra} extra = {project.reconciliation.stickFramingTotal}
                </div>
              )}
              {metadataGroupCount > 0 && (
                <div className="pt-1.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-4">
                    <button
                      type="button"
                      onClick={() => setInspectorOpen(true)}
                      className="text-xs font-medium text-slate-900 hover:underline underline-offset-2"
                    >
                      Inspect IFC Metadata &amp; Classification ({metadataGroupCount} families) &rarr;
                    </button>
                    <button
                      type="button"
                      onClick={onJumpToGeometry}
                      className="text-xs font-medium text-cyan-800 hover:underline underline-offset-2"
                    >
                      Open 3D Overlay &amp; Trimble Reconciliation &rarr;
                    </button>
                  </div>
                  {Object.keys(project.metadataOverrides || {}).length > 0 && (
                    <span className="text-[11px] font-mono text-amber-700">
                      {Object.keys(project.metadataOverrides || {}).length} custom override(s) active
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Metric 2: Connections Missing / Comparison */}
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {is3dVs3d ? '2. Connections Comparison (3D vs 3D)' : '2. Connections Missing (0 Expected in Stick)'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {is3dVs3d
                  ? 'Matched, missing, and extra bolts, welds, gussets, and baseplates across both 3D models'
                  : 'Bolts, welds, gussets, shear tabs, and Phase 2 connection inputs'}
              </p>
            </div>
            {is3dVs3d ? (
              <StatusLabel
                pass={
                  connRecall >= 0.95 &&
                  (connections.extraConnectionsCount ?? 0) <= Math.max(1, connections.totalFinalConnections) * 0.1
                }
                warn={connRecall >= 0.8}
              />
            ) : (
              <StatusLabel pass={connections.stickZeroBaselinePass} />
            )}
          </div>
          <div className="grid grid-cols-2 gap-4 mt-4">
            <div className="border border-slate-200 rounded-md p-3">
              <div className="text-xs text-slate-500">
                {is3dVs3d ? 'Model A Connections' : 'Stick Model Connections'}
              </div>
              <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                {connections.stickConnectionsCount.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {is3dVs3d
                  ? `${(connections.matchedConnectionsCount ?? 0).toLocaleString()} matched · ${(connections.extraConnectionsCount ?? 0).toLocaleString()} extra in Model A`
                  : connections.stickZeroBaselinePass
                  ? 'Matches 0-connection stick rule'
                  : 'Unexpected connector entities in stick'}
              </div>
            </div>
            <div className="border border-slate-200 rounded-md p-3">
              <div className="text-xs text-slate-500">
                {is3dVs3d ? 'Missing in Model A (vs B)' : 'Missing vs Final 3D'}
              </div>
              <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                {connections.connectionsMissingCount.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {connections.totalFinalConnections.toLocaleString()} total in {modelBLabel.toLowerCase()} model
              </div>
            </div>
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-600">Fasteners &amp; Bolts (IFCMECHANICALFASTENER)</span>
              <span className="font-mono tabular-nums text-slate-900">{connections.finalFastenersAndBolts.toLocaleString()}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Welds (IFCWELD)</span>
              <span className="font-mono tabular-nums text-slate-900">{connections.finalWelds.toLocaleString()}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Gusset / Shear Tab / Base Plates (IFCPLATE)</span>
              <span className="font-mono tabular-nums text-slate-900">{connections.finalGussetsAndPlates.toLocaleString()}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Phase 2 Inputs (Shear Studs / Moment Frame Flags)</span>
              <span className="font-mono tabular-nums text-slate-900">
                {connections.shearStudsDetected} studs · {connections.momentFlagsDetected} MF
              </span>
            </div>
          </div>
        </div>

        {/* Metric 3: Concrete-to-Steel Interface */}
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">3. Concrete Connections &amp; Interface</h3>
              <p className="text-xs text-slate-500 mt-0.5">Drilled piers, pier caps, grade beams, composite slabs, T/PIER base offsets</p>
            </div>
            <StatusLabel
              unverifiedLabel={
                concreteInterface.finalConcreteCount === 0 &&
                concreteInterface.stickConcreteCount === 0 &&
                concreteInterface.columnBaseElevationTotal === 0
                  ? 'No Concrete / Unmatched'
                  : undefined
              }
              pass={
                concreteInterface.columnBaseElevationTotal > 0 &&
                concreteInterface.avgBaseOffsetErrorIn <= 0.5 &&
                concreteInterface.concreteInterfaceScorePct >= 85
              }
              warn={
                concreteInterface.columnBaseElevationTotal > 0 &&
                concreteInterface.avgBaseOffsetErrorIn <= 3 &&
                concreteInterface.concreteInterfaceScorePct >= 45
              }
            />
          </div>
          <div className="mt-3 space-y-2 text-xs">
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Concrete Elements ({modelALabel} / {modelBLabel})</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {concreteInterface.stickConcreteCount} / {concreteInterface.finalConcreteCount}
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Drilled Piers (DP) &amp; Pier Caps / Footings (PC)</span>
              <span className="font-mono tabular-nums text-slate-900">
                {concreteInterface.drilledPiersCount} piers · {concreteInterface.pierCapsAndFootingsCount} caps/ftgs
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Pedestals / Grade Beams / Shear Walls</span>
              <span className="font-mono tabular-nums text-slate-900">
                {concreteInterface.pedestalsAndGradeBeamsCount} · {concreteInterface.concreteWallsCount} walls
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Composite Slabs &amp; EOS Pour Stops</span>
              <span className="font-mono tabular-nums text-slate-900">
                {concreteInterface.compositeSlabsCount} slabs · {concreteInterface.pourStopOverhangCount} EOS
              </span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-slate-600">Column Base Datum Error (T/PIER + 1.5&Prime; grout vs 0&prime;-0&Prime; FF)</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {concreteInterface.columnBaseElevationTotal > 0
                  ? `${concreteInterface.avgBaseOffsetErrorIn}″ avg (${concreteInterface.columnBaseElevationMatches}/${concreteInterface.columnBaseElevationTotal} aligned)`
                  : '0 columns matched'}
              </span>
            </div>
          </div>
        </div>

        {/* Metric 4 & 5: Geometric Dimensions, Placement & Orientation */}
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">4 &amp; 5. Geometry Placement &amp; Orientation (&beta;_angle)</h3>
              <p className="text-xs text-slate-500 mt-0.5">2D XY grid drift, Z datum accuracy, setbacks, and W-column / LLV-LLH rotation</p>
            </div>
            <StatusLabel
              unverifiedLabel={geometry.matchedPairsCount === 0 ? '0 Matched Pairs' : undefined}
              pass={
                geometry.matchedPairsCount > 0 &&
                geometry.matchedPairsCount / Math.max(1, steelCounts.totalPrimarySteel.stick) >= 0.75 &&
                geometry.xyRmsIn <= 0.5 &&
                geometry.zRmsIn <= 0.5 &&
                orientation.columnRotated90Count === 0 &&
                orientation.overallOrientationPct >= 90
              }
              warn={
                geometry.matchedPairsCount > 0 &&
                geometry.matchedPairsCount / Math.max(1, steelCounts.totalPrimarySteel.stick) >= 0.4 &&
                geometry.xyRmsIn <= 6
              }
            />
          </div>
          <div className="mt-3 space-y-2 text-xs">
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">2D Position &amp; Length RMS Error (Target &le; 0.25&Prime;)</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {geometry.xyRmsIn.toFixed(2)}&Prime; ({geometry.xyRmsFt.toFixed(3)} ft) · max {geometry.xyMaxDriftIn.toFixed(1)}&Prime;
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Vertical Elevation Z RMS Error (TOS / BOD / TOC / SHX)</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {geometry.zRmsIn.toFixed(2)}&Prime; ({geometry.zRmsFt.toFixed(3)} ft) · max {geometry.zMaxErrorIn.toFixed(1)}&Prime;
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">CL-to-CL Setback / Cope Delta &amp; Profile Match</span>
              <span className="font-mono tabular-nums text-slate-900">
                {geometry.avgLengthSetbackIn.toFixed(1)}&Prime; avg setback · {geometry.profileExactMatchPct}% profile match
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Column &beta;_angle Accuracy (90&deg; Strong/Weak Axis Flips)</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {orientation.columnBetaAngleCorrectPct}% · {orientation.columnRotated90Count} flipped 90&deg;
              </span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-slate-600">Beam Web &amp; Angle LLV / LLH Orientation</span>
              <span className="font-mono tabular-nums text-slate-900">
                Beams {orientation.beamOrientationCorrectPct}% · Angles {orientation.angleLlvLlhCorrectPct}%
              </span>
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-200 flex items-center justify-between">
            <button
              type="button"
              onClick={onJumpToGeometry}
              className="text-xs font-medium text-slate-900 hover:underline underline-offset-2"
            >
              Open 3D Missing-Elements &amp; &beta;_angle Viewer &rarr;
            </button>
            <button
              type="button"
              onClick={onJumpToRfis}
              className="text-xs font-medium text-slate-700 hover:text-slate-900 hover:underline underline-offset-2"
            >
              Review {openRfiCount} Open RFIs &rarr;
            </button>
          </div>
        </div>
      </div>

      {metadataGroupCount > 0 && (
        <MetadataInspectorModal
          open={inspectorOpen}
          project={project}
          onClose={() => setInspectorOpen(false)}
          onUpdateOverrides={(overrides) => {
            onUpdateMetadataOverrides?.(project.id, overrides);
          }}
        />
      )}
    </div>
  );
};
