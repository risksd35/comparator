import React, { useMemo, useState } from 'react';
import { Download, ArrowUpRight, Search, FileSpreadsheet, Printer } from 'lucide-react';
import type { ProjectComparisonReport } from '../types/ifcReview';

interface PortfolioMatrixViewProps {
  projects: ProjectComparisonReport[];
  selectedProjectId: string;
  onSelectProject: (id: string) => void;
  onExportBundle: () => void;
  onExportCsv: () => void;
  onOpenUpload: () => void;
}

export const PortfolioMatrixView: React.FC<PortfolioMatrixViewProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  onExportBundle,
  onExportCsv,
  onOpenUpload,
}) => {
  const [search, setSearch] = useState('');
  const [filterSource, setFilterSource] = useState<'all' | 'uploaded_ifc' | 'benchmark_baseline'>('all');

  const filtered = useMemo(() => {
    return projects.filter((p) => {
      if (filterSource !== 'all' && p.sourceType !== filterSource) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        p.projectName.toLowerCase().includes(q) ||
        p.projectCode.toLowerCase().includes(q) ||
        p.stickFileName.toLowerCase().includes(q)
      );
    });
  }, [projects, search, filterSource]);

  const summary = useMemo(() => {
    if (projects.length === 0) {
      return {
        avgStickFidelity: 0,
        avgOverall3d: 0,
        avgXyRmsIn: 0,
        avgOrientation: 0,
        totalMissingConnections: 0,
        totalOpenRfis: 0,
      };
    }
    const n = projects.length;
    return {
      avgStickFidelity: Math.round((projects.reduce((s, p) => s + p.completion.stickModelFidelityPct, 0) / n) * 10) / 10,
      avgOverall3d: Math.round((projects.reduce((s, p) => s + p.completion.overall3dCompletionPct, 0) / n) * 10) / 10,
      avgXyRmsIn: Math.round((projects.reduce((s, p) => s + p.geometry.xyRmsIn, 0) / n) * 100) / 100,
      avgOrientation: Math.round((projects.reduce((s, p) => s + p.orientation.overallOrientationPct, 0) / n) * 10) / 10,
      totalMissingConnections: projects.reduce((s, p) => s + p.connections.connectionsMissingCount, 0),
      totalOpenRfis: projects.reduce((s, p) => s + p.rfiDoubts.filter((r) => !r.resolved).length, 0),
    };
  }, [projects]);

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Avg Stick Fidelity</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {summary.avgStickFidelity}%
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Automated ceiling 95–98%
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Avg Final 3D Completion</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {summary.avgOverall3d}%
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Includes connections &amp; concrete
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Mean 2D XY RMS Error</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {summary.avgXyRmsIn}&Prime;
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Tekla target &le; 0.25&Prime; (1/4&Prime;)
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs text-slate-500">Avg Orientation Accuracy</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {summary.avgOrientation}%
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Column &beta;_angle &amp; LLV/LLH
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 col-span-2 lg:col-span-1">
          <div className="text-xs text-slate-500">Missing Connections / RFIs</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
            {summary.totalMissingConnections} <span className="text-sm font-normal text-slate-400">/ {summary.totalOpenRfis}</span>
          </div>
          <div className="text-xs text-slate-500 mt-1">
            0 expected in stick baseline
          </div>
        </div>
      </div>

      {/* Filter & Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter projects..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md w-48 focus:outline-none focus:border-slate-900"
            />
          </div>

          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
            {(
              [
                ['all', 'All Projects'],
                ['uploaded_ifc', 'Uploaded IFCs'],
                ['benchmark_baseline', 'Binder Baselines'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setFilterSource(val)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  filterSource === val
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={onExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Print Report
          </button>
          <button
            type="button"
            onClick={onExportBundle}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Save metric_review (.zip)
          </button>
        </div>
      </div>

      {/* Multi-Project Comparison Matrix */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Multi-Project IFC Benchmark Matrix
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any project row to inspect geometry placement, &beta;_angle column orientation, concrete interfaces, and RFIs.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500">
            {filtered.length} of {projects.length} projects
          </span>
        </div>

        {filtered.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm text-slate-600">No projects match the active filter.</p>
            <button
              type="button"
              onClick={onOpenUpload}
              className="mt-3 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
            >
              Compare New IFC Pair
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-4">Project</th>
                  <th className="py-2.5 px-3 text-right">Stick Fidelity</th>
                  <th className="py-2.5 px-3 text-right">3D Completion</th>
                  <th className="py-2.5 px-3 text-right">Steel (Stick / 3D)</th>
                  <th className="py-2.5 px-3 text-right">Missing Conn.</th>
                  <th className="py-2.5 px-3 text-right">Concrete (S / 3D)</th>
                  <th className="py-2.5 px-3 text-right">XY RMS</th>
                  <th className="py-2.5 px-3 text-right">Z RMS</th>
                  <th className="py-2.5 px-3 text-right">Orientation</th>
                  <th className="py-2.5 px-3 text-right">90&deg; Flips</th>
                  <th className="py-2.5 px-4 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filtered.map((p) => {
                  const isSelected = p.id === selectedProjectId;
                  const openRfis = p.rfiDoubts.filter((r) => !r.resolved).length;
                  return (
                    <tr
                      key={p.id}
                      onClick={() => onSelectProject(p.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-slate-100/80' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 flex items-center gap-2">
                          <span className="font-mono">{p.projectCode}</span>
                          <span className="text-slate-400 font-normal">/</span>
                          <span>{p.projectName}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {p.stickFileName} &rarr; {p.finalFileName} · {openRfis} open RFIs
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {p.completion.stickModelFidelityPct.toFixed(1)}%
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        <span
                          className={
                            p.completion.overall3dCompletionPct >= 75
                              ? 'text-emerald-700 font-semibold'
                              : p.completion.overall3dCompletionPct >= 55
                              ? 'text-amber-700 font-semibold'
                              : 'text-red-700 font-semibold'
                          }
                        >
                          {p.completion.overall3dCompletionPct.toFixed(1)}%
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {p.steelCounts.totalAllSteel.stick} / {p.steelCounts.totalAllSteel.final}
                        <div className="text-[11px] text-slate-400">
                          {p.steelCounts.primaryRecallPct}% primary
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {p.connections.connectionsMissingCount}
                        <div className="text-[11px] text-slate-400">
                          stick={p.connections.stickConnectionsCount} {p.connections.stickZeroBaselinePass ? '(OK)' : '(ERR)'}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {p.concreteInterface.stickConcreteCount} / {p.concreteInterface.finalConcreteCount}
                        <div className="text-[11px] text-slate-400">
                          base &Delta; {p.concreteInterface.avgBaseOffsetErrorIn}&Prime;
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        <span
                          className={
                            p.geometry.xyRmsIn <= 0.5
                              ? 'text-emerald-700'
                              : p.geometry.xyRmsIn <= 6
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }
                        >
                          {p.geometry.xyRmsIn.toFixed(2)}&Prime;
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        <span
                          className={
                            p.geometry.zRmsIn <= 0.5
                              ? 'text-emerald-700'
                              : p.geometry.zRmsIn <= 2
                              ? 'text-amber-700'
                              : 'text-red-700'
                          }
                        >
                          {p.geometry.zRmsIn.toFixed(2)}&Prime;
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                        {p.orientation.overallOrientationPct.toFixed(1)}%
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        <span
                          className={
                            p.orientation.columnRotated90Count > 0
                              ? 'text-red-700 font-semibold'
                              : 'text-emerald-700'
                          }
                        >
                          {p.orientation.columnRotated90Count}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectProject(p.id);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
                        >
                          Audit
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Automated Ceiling & Fabrication Gap Summary */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h3 className="text-sm font-semibold text-slate-900">
          Completion Trajectory: Current Stick Model vs Automated Ceiling vs Final LOD 400
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-4 pt-4 border-t border-slate-200 text-xs">
          <div>
            <div className="font-semibold text-slate-900">1. Current Stick Baseline (85%–91% Clean)</div>
            <p className="text-slate-600 mt-1 leading-relaxed">
              Primary W-beams, columns, and braces are extracted on clean sheets, while stitched sheet boundaries (bubble centroids), unrotated W-columns (&beta;_angle = 0&deg;), and missing T/PIER base offsets reduce placement and orientation fidelity.
            </p>
          </div>
          <div>
            <div className="font-semibold text-slate-900">2. Ideal 3D Stick Ceiling (95%–98% Automated)</div>
            <p className="text-slate-600 mt-1 leading-relaxed">
              Achieved via 4 upgrades: Dimension-Chain Grid Solver (&le; 0.25&Prime; XY), Column &beta;_angle + LLV/LLH orientation, TOC/BOD/TOS/T-PIER datum resolver with SHX OCR, and Local-Grid Sub-Plan crop cleanup.
            </p>
          </div>
          <div>
            <div className="font-semibold text-slate-900">3. Final 3D Fabrication Gap (GC / Tekla Layer)</div>
            <p className="text-slate-600 mt-1 leading-relaxed">
              Bridged by adding 0-baseline connections (bolts, welds, shear tabs, baseplates), physical setbacks/copes (bf/2 + 1/2&Prime;), braced frame work points, concrete piers/pour stops, secondary steel, and resolving (FV) / SEE ARCH RFIs.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
