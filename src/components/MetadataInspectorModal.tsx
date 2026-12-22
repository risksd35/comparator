import React, { useMemo, useState } from 'react';
import { X, RotateCcw, Search } from 'lucide-react';
import type { ElementRole, MetadataGroupSummary, ProjectComparisonReport } from '../types/ifcReview';

interface MetadataInspectorModalProps {
  open: boolean;
  project: ProjectComparisonReport;
  onClose: () => void;
  onUpdateOverrides: (overrides: Record<string, ElementRole>) => void;
}

const ROLE_OPTIONS: Array<{ value: ElementRole; label: string }> = [
  { value: 'steel_column', label: 'Primary Column' },
  { value: 'steel_beam', label: 'Primary Beam' },
  { value: 'steel_brace', label: 'Brace / Member' },
  { value: 'steel_plate', label: 'Plate / Clip / Stiffener' },
  { value: 'secondary_steel', label: 'Secondary / Misc Steel' },
  { value: 'connection_fastener', label: 'Fastener / Stud / Anchor' },
  { value: 'connection_weld', label: 'Weld' },
  { value: 'connection_assembly', label: 'Assembly Wrapper' },
  { value: 'concrete_pier', label: 'Concrete Pier' },
  { value: 'concrete_footing', label: 'Concrete Footing / Cap' },
  { value: 'concrete_pedestal', label: 'Concrete Pedestal' },
  { value: 'concrete_grade_beam', label: 'Concrete Grade Beam' },
  { value: 'concrete_slab', label: 'Concrete Slab / Deck' },
  { value: 'concrete_wall', label: 'Concrete Wall' },
];

type FilterTab = 'columns' | 'beams' | 'reclassified' | 'all';

export const MetadataInspectorModal: React.FC<MetadataInspectorModalProps> = ({
  open,
  project,
  onClose,
  onUpdateOverrides,
}) => {
  const [filterTab, setFilterTab] = useState<FilterTab>('columns');
  const [query, setQuery] = useState('');

  const groups: MetadataGroupSummary[] = project.metadataGroups || [];
  const overrides = project.metadataOverrides || {};
  const is3dVs3d = project.comparisonMode === 'model_vs_model';
  const modelALabel = is3dVs3d ? 'Model A' : 'Stick';
  const modelBLabel = is3dVs3d ? 'Model B' : 'Final 3D';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups.filter((g) => {
      if (filterTab === 'columns' && !g.ifcClass.startsWith('IFCCOLUMN')) return false;
      if (filterTab === 'beams' && !g.ifcClass.startsWith('IFCBEAM')) return false;
      if (filterTab === 'reclassified') {
        const isReclassCol = g.ifcClass.startsWith('IFCCOLUMN') && g.assignedRole !== 'steel_column';
        const isReclassBeam = g.ifcClass.startsWith('IFCBEAM') && g.assignedRole !== 'steel_beam';
        if (!isReclassCol && !isReclassBeam) return false;
      }
      if (!q) return true;
      return (
        g.familyLabel.toLowerCase().includes(q) ||
        g.profileName.toLowerCase().includes(q) ||
        g.materialLabel.toLowerCase().includes(q) ||
        g.sampleMetadata.toLowerCase().includes(q) ||
        g.classificationReason.toLowerCase().includes(q)
      );
    });
  }, [groups, filterTab, query]);

  const overrideCount = Object.keys(overrides).length;

  if (!open) return null;

  const handleRoleChange = (group: MetadataGroupSummary, nextRole: ElementRole) => {
    const next = { ...overrides };
    if (nextRole === group.defaultRole) {
      delete next[group.groupKey];
    } else {
      next[group.groupKey] = nextRole;
    }
    onUpdateOverrides(next);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="metadata-inspector-title"
    >
      <div className="w-full max-w-6xl bg-white border border-slate-200 rounded-lg shadow-xl flex flex-col max-h-[88vh]">
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div>
            <h2 id="metadata-inspector-title" className="text-base font-semibold text-slate-900">
              IFC Metadata Classification Audit &mdash; {project.projectCode}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Extracted from PredefinedType, Type Objects, PropertySets, ElementQuantities, BuildingStoreys, and cross-section geometry. Adjust any family role to recompute totals instantly.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close metadata inspector"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-md p-0.5">
            {(
              [
                ['columns', 'IFCCOLUMN Families'],
                ['beams', 'IFCBEAM Families'],
                ['reclassified', 'Filtered / Excluded'],
                ['all', `All Classes (${groups.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilterTab(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                  filterTab === id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter family, profile, material..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white w-60 focus:outline-none focus:border-slate-900"
              />
            </div>
            {overrideCount > 0 && (
              <button
                type="button"
                onClick={() => onUpdateOverrides({})}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100"
              >
                <RotateCcw className="w-3 h-3" />
                Reset {overrideCount} Override{overrideCount === 1 ? '' : 's'}
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-auto">
          {filtered.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              No IFC metadata families match the selected filter.
            </div>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-slate-600 z-10">
                <tr>
                  <th className="py-2.5 px-3 text-left font-medium">IFC Class / Family / Profile</th>
                  <th className="py-2.5 px-3 text-left font-medium">Section &amp; Length</th>
                  <th className="py-2.5 px-3 text-left font-medium">Extracted IFC Metadata</th>
                  <th className="py-2.5 px-3 text-right font-medium">{modelALabel}</th>
                  <th className="py-2.5 px-3 text-right font-medium">{modelBLabel}</th>
                  <th className="py-2.5 px-3 text-left font-medium">Classification Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((g) => {
                  const isOverridden = overrides[g.groupKey] !== undefined;
                  return (
                    <tr key={g.groupKey} className={isOverridden ? 'bg-amber-50/40' : 'hover:bg-slate-50'}>
                      <td className="py-2.5 px-3 align-top">
                        <div className="font-mono text-[11px] text-slate-500">
                          {g.ifcClass}
                          {g.predefinedType !== '—' ? ` · .${g.predefinedType}.` : ''}
                        </div>
                        <div className="font-medium text-slate-900 mt-0.5 break-all">
                          {g.familyLabel}
                        </div>
                        <div className="font-mono text-[11px] text-slate-600 mt-0.5">
                          Profile: {g.profileName} · {g.materialLabel}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        <div>{g.crossSectionLabel}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Avg len: {g.avgLengthFt > 0 ? `${g.avgLengthFt.toFixed(1)} ft` : '—'}
                        </div>
                        {g.loadBearing !== 'UNSPECIFIED' && (
                          <div className="text-[11px] text-slate-500">
                            LoadBearing: {g.loadBearing}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 align-top text-slate-600 max-w-xs">
                        <div className="line-clamp-2">{g.sampleMetadata}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {g.classificationReason}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums font-medium text-slate-900">
                        {g.stickCount.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums font-medium text-slate-900">
                        {g.finalCount.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <select
                          value={g.assignedRole}
                          onChange={(e) => handleRoleChange(g, e.target.value as ElementRole)}
                          className={`text-xs border rounded px-2 py-1 bg-white focus:outline-none focus:border-slate-900 ${
                            isOverridden ? 'border-amber-500 font-medium text-amber-900' : 'border-slate-300 text-slate-800'
                          }`}
                        >
                          {ROLE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <div className="font-mono tabular-nums">
            Showing {filtered.length} families &middot; Columns: {project.steelCounts.columns.stick.toLocaleString()} {modelALabel} vs {project.steelCounts.columns.final.toLocaleString()} {modelBLabel} &middot; Beams: {project.steelCounts.beams.stick.toLocaleString()} vs {project.steelCounts.beams.final.toLocaleString()}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
