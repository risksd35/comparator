import React, { useState } from 'react';
import { FileText, Download, Plus, CheckCircle2, Circle } from 'lucide-react';
import { scanStructuralPdfFile, analyzeStructuralText } from '../engine/pdfScanner';
import { downloadTextFile } from '../engine/reportExporter';
import type { ProjectComparisonReport, RfiDoubtItem } from '../types/ifcReview';

interface RfiPdfTrackerViewProps {
  project: ProjectComparisonReport;
  onUpdateRfis: (projectId: string, rfis: RfiDoubtItem[], addedSheets?: string[]) => void;
}

const CATEGORY_LABELS: Record<RfiDoubtItem['category'], string> = {
  FV: '(FV) Field Verify',
  SEE_ARCH: 'SEE ARCH Coordination',
  BY_VENDOR: 'BY VENDOR / Delegated',
  PROGRESS_75: '75% Progress / Hold',
  DATUM_SHX: 'Datum / SHX Offset',
  GRID_DRIFT: 'Grid Chain Drift',
  CONNECTION_INPUT: 'Connection / β_angle',
};

export const RfiPdfTrackerView: React.FC<RfiPdfTrackerViewProps> = ({
  project,
  onUpdateRfis,
}) => {
  const [newSheet, setNewSheet] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [newCategory, setNewCategory] = useState<RfiDoubtItem['category']>('FV');
  const [newImpact, setNewImpact] = useState<RfiDoubtItem['impact']>('High');
  const [pasteText, setPasteText] = useState('');
  const [scanStatus, setScanStatus] = useState<string | null>(null);

  const toggleResolved = (id: string) => {
    const next = project.rfiDoubts.map((r) =>
      r.id === id ? { ...r, resolved: !r.resolved } : r
    );
    onUpdateRfis(project.id, next);
  };

  const handleAddManual = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSummary.trim()) return;
    const item: RfiDoubtItem = {
      id: `manual-${Date.now()}`,
      category: newCategory,
      sheetRef: newSheet.trim() || 'General',
      summary: newSummary.trim(),
      impact: newImpact,
      resolved: false,
      source: 'manual',
    };
    onUpdateRfis(project.id, [item, ...project.rfiDoubts]);
    setNewSheet('');
    setNewSummary('');
  };

  const handlePdfUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const discovered: RfiDoubtItem[] = [];
    const sheets: string[] = [];
    for (const f of Array.from(files)) {
      sheets.push(f.name);
      try {
        const scan = await scanStructuralPdfFile(f);
        discovered.push(...scan.rfiDoubts);
      } catch {
        // Keep sheet linked even if binary stream could not be decoded
      }
    }
    onUpdateRfis(project.id, [...discovered, ...project.rfiDoubts], sheets);
    setScanStatus(
      `Scanned ${sheets.length} structural document(s): detected ${discovered.length} RFI / coordination flags.`
    );
  };

  const handleScanPastedNotes = () => {
    if (!pasteText.trim()) return;
    const scan = analyzeStructuralText(pasteText, 'Structural Sheet Notes');
    onUpdateRfis(project.id, [...scan.rfiDoubts, ...project.rfiDoubts]);
    setScanStatus(
      `Scanned pasted sheet notes: detected ${scan.rfiDoubts.length} RFI flags and ${scan.steelProfilesFound.length} steel profiles.`
    );
    setPasteText('');
  };

  const handleDownloadRfiJson = () => {
    downloadTextFile(
      `${project.projectCode}_RFI_Doubts.json`,
      JSON.stringify(project.rfiDoubts, null, 2),
      'application/json'
    );
  };

  const openCount = project.rfiDoubts.filter((r) => !r.resolved).length;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* PDF & Structural Notes Scanner */}
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Structural PDF &amp; Note Scanner
            </h3>
            <FileText className="w-4 h-4 text-slate-400" />
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Scan structural PDF sheets or callout text for (FV), SEE ARCH, BY VENDOR, 75% PROGRESS, TOS/BOD/TOC/T-PIER, and shear stud notes.
          </p>

          <label className="block w-full text-center px-4 py-3 border border-dashed border-slate-300 hover:border-slate-500 rounded-md cursor-pointer text-xs font-medium text-slate-700 bg-slate-50/70 transition-colors">
            Upload Structural PDF / Text Sheets
            <input
              type="file"
              accept=".pdf,.txt,.md"
              multiple
              className="hidden"
              onChange={(e) => handlePdfUpload(e.target.files)}
            />
          </label>

          <div className="space-y-2 pt-2 border-t border-slate-200">
            <label className="block text-xs font-medium text-slate-700">
              Or Paste Drawing Notes / Callout Text
            </label>
            <textarea
              rows={3}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="e.g., 1.1004 deg (FV), SEE ARCH FOR RTU CURB, SLAB DEPRESSION {-1 1/2&quot;}, (143) SHEAR STUDS..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md focus:outline-none focus:border-slate-900"
            />
            <button
              type="button"
              onClick={handleScanPastedNotes}
              className="w-full px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
            >
              Scan Notes for RFIs
            </button>
          </div>

          {scanStatus && (
            <div className="p-2.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md">
              {scanStatus}
            </div>
          )}

          {project.pdfSheetNames.length > 0 && (
            <div className="pt-2 border-t border-slate-200">
              <div className="text-xs font-medium text-slate-700 mb-1.5">Linked Sheets</div>
              <div className="text-xs font-mono text-slate-500 space-y-1">
                {project.pdfSheetNames.map((s, idx) => (
                  <div key={idx} className="truncate">&bull; {s}</div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* RFI / Doubts Checklist */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                GC &amp; Fabricator Coordination Checklist (RFI_Doubts.json)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {openCount} open items · {project.rfiDoubts.length - openCount} resolved
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadRfiJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export RFI_Doubts.json
            </button>
          </div>

          {/* Add manual RFI row */}
          <form onSubmit={handleAddManual} className="p-4 bg-slate-50/60 border-b border-slate-200 flex flex-wrap items-center gap-2">
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as RfiDoubtItem['category'])}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            >
              {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newSheet}
              onChange={(e) => setNewSheet(e.target.value)}
              placeholder="Sheet (e.g. S50-02)"
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md w-32 bg-white"
            />
            <input
              type="text"
              value={newSummary}
              onChange={(e) => setNewSummary(e.target.value)}
              placeholder="Describe RFI, missing section tag, or field-verify doubt..."
              className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            />
            <select
              value={newImpact}
              onChange={(e) => setNewImpact(e.target.value as RfiDoubtItem['impact'])}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add RFI
            </button>
          </form>

          <div className="divide-y divide-slate-200 flex-1 overflow-y-auto max-h-[420px]">
            {project.rfiDoubts.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No RFIs or coordination doubts logged for this project yet.
              </div>
            ) : (
              project.rfiDoubts.map((item) => (
                <div
                  key={item.id}
                  onClick={() => toggleResolved(item.id)}
                  className="px-5 py-3.5 flex items-start gap-3 hover:bg-slate-50 cursor-pointer transition-colors"
                >
                  <button
                    type="button"
                    aria-label={item.resolved ? 'Mark unresolved' : 'Mark resolved'}
                    className="mt-0.5 text-slate-500 hover:text-slate-900 shrink-0"
                  >
                    {item.resolved ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <Circle className="w-4 h-4 text-slate-400" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <span className="font-semibold text-slate-700">
                        {CATEGORY_LABELS[item.category]}
                      </span>
                      <span aria-hidden="true">&middot;</span>
                      <span className="font-mono">{item.sheetRef}</span>
                      <span aria-hidden="true">&middot;</span>
                      <span
                        className={
                          item.impact === 'High'
                            ? 'text-red-700 font-medium'
                            : item.impact === 'Medium'
                            ? 'text-amber-700 font-medium'
                            : 'text-slate-600'
                        }
                      >
                        {item.impact} Impact
                      </span>
                      <span aria-hidden="true">&middot;</span>
                      <span>{item.source === 'ifc_audit' ? 'IFC Diff Audit' : item.source === 'pdf_scan' ? 'PDF Scan' : 'Manual'}</span>
                    </div>
                    <p
                      className={`text-xs mt-1 ${
                        item.resolved ? 'line-through text-slate-400' : 'text-slate-800'
                      }`}
                    >
                      {item.summary}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
