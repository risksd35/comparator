import React, { useEffect, useRef, useState } from 'react';
import { FileUp, FileText, Download, X, CheckCircle2, AlertTriangle } from 'lucide-react';
import { parseIfcStepFile } from '../engine/ifcParser';
import { compareIfcModels } from '../engine/ifcComparator';
import { scanStructuralPdfFile, type PdfScanSummary } from '../engine/pdfScanner';
import { generateSyntheticIfcPair } from '../engine/benchmarkProjects';
import { downloadTextFile } from '../engine/reportExporter';
import { registerProjectIfcSources } from '../engine/ifcFileRegistry';
import type { IfcWorkerMessage } from '../engine/ifcWorker';
import type { ProjectComparisonReport } from '../types/ifcReview';

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

interface UploadCompareModalProps {
  open: boolean;
  onClose: () => void;
  onReportCreated: (report: ProjectComparisonReport) => void;
}

export const UploadCompareModal: React.FC<UploadCompareModalProps> = ({
  open,
  onClose,
  onReportCreated,
}) => {
  const [comparisonMode, setComparisonMode] = useState<'auto' | 'stick_vs_3d' | 'model_vs_model'>('auto');
  const [projectName, setProjectName] = useState('');
  const [projectCode, setProjectCode] = useState('');
  const [notes, setNotes] = useState('');
  const [stickFile, setStickFile] = useState<File | null>(null);
  const [finalFile, setFinalFile] = useState<File | null>(null);
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [pdfSummaries, setPdfSummaries] = useState<PdfScanSummary[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressStage, setProgressStage] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  if (!open) return null;

  const handleClose = () => {
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
    setIsProcessing(false);
    onClose();
  };

  const handlePdfSelect = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    setPdfFiles((prev) => [...prev, ...list]);
    const scans: PdfScanSummary[] = [];
    for (const f of list) {
      try {
        const res = await scanStructuralPdfFile(f);
        scans.push(res);
      } catch {
        // Skip unreadable binary
      }
    }
    setPdfSummaries((prev) => [...prev, ...scans]);
  };

  const handleDownloadSampleIfc = () => {
    const { stickIfc, finalIfc } = generateSyntheticIfcPair(
      {
        gridX: [0, 30, 60, 92],
        gridY: [0, 28, 56],
        elevZ: 34.0,
        baseZStick: 0,
        baseZFinal: -1.625,
        xyDriftIn: 11.4,
        zOffsetIn: 4.5,
        rotateCols90: true,
        radialColsDrift: false,
        colProfile: 'W14X176',
        beamProfile: 'W18X35',
        braceProfile: 'L4X4X1/4',
        secondaryCount: 5,
        drilledPiers: 12,
        pierCaps: 6,
        fastenersFinal: 48,
        weldsFinal: 18,
        platesFinal: 20,
        includeConcreteInStick: false,
        missingBeamsInStick: 1,
        setbackIn: 4.0,
      },
      'SAMPLE-BAY'
    );
    downloadTextFile('SAMPLE_rough_stick.ifc', stickIfc, 'application/x-step');
    setTimeout(() => {
      downloadTextFile('SAMPLE_final_3d.ifc', finalIfc, 'application/x-step');
    }, 250);
  };

  const handleRunSampleTest = () => {
    setIsProcessing(true);
    setErrorMsg(null);
    try {
      const { stickIfc, finalIfc } = generateSyntheticIfcPair(
        {
          gridX: [0, 32, 64, 96],
          gridY: [0, 30, 60],
          elevZ: 42.0,
          baseZStick: 0,
          baseZFinal: -1.625,
          xyDriftIn: 8.6,
          zOffsetIn: 3.0,
          rotateCols90: true,
          radialColsDrift: false,
          colProfile: 'W14X193',
          beamProfile: 'W21X44',
          braceProfile: 'HSS8X8X1/2',
          secondaryCount: 4,
          drilledPiers: 12,
          pierCaps: 6,
          fastenersFinal: 56,
          weldsFinal: 22,
          platesFinal: 24,
          includeConcreteInStick: false,
          missingBeamsInStick: 1,
          setbackIn: 4.1,
        },
        'UPLOAD-TEST'
      );
      const stickParsed = parseIfcStepFile(stickIfc, 'sample_stick_model.ifc');
      const finalParsed = parseIfcStepFile(finalIfc, 'sample_final_3d.ifc');
      const report = compareIfcModels(stickParsed, finalParsed, {
        projectName: projectName.trim() || 'Sample Structural Frame Comparison',
        projectCode: (projectCode.trim() || 'TEST-01').toUpperCase(),
        notes: notes.trim() || 'Executed via real STEP IFC parser on synthetic test pair.',
        pdfSheetNames: pdfFiles.map((f) => f.name),
        extraRfis: pdfSummaries.flatMap((s) => s.rfiDoubts),
        sourceType: 'uploaded_ifc',
        comparisonMode,
      });
      registerProjectIfcSources(report.id, { stickText: stickIfc, finalText: finalIfc });
      onReportCreated(report);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to parse sample IFC files.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stickFile || !finalFile) {
      setErrorMsg('Please attach both IFC files before running the comparison.');
      return;
    }
    setIsProcessing(true);
    setProgressPct(2);
    setProgressStage('Starting background IFC worker...');
    setErrorMsg(null);

    try {
      workerRef.current?.terminate();
      const worker = new Worker(new URL('../engine/ifcWorker.ts', import.meta.url), {
        type: 'module',
      });
      workerRef.current = worker;

      worker.onmessage = (msgEvent: MessageEvent<IfcWorkerMessage>) => {
        const payload = msgEvent.data;
        if (payload.type === 'progress') {
          setProgressPct(payload.pct);
          setProgressStage(payload.stage);
        } else if (payload.type === 'done') {
          registerProjectIfcSources(payload.report.id, { stickFile, finalFile });
          worker.terminate();
          workerRef.current = null;
          setIsProcessing(false);
          onReportCreated(payload.report);
          onClose();
        } else if (payload.type === 'error') {
          worker.terminate();
          workerRef.current = null;
          setIsProcessing(false);
          setErrorMsg(payload.message);
        }
      };

      worker.onerror = (err) => {
        worker.terminate();
        workerRef.current = null;
        setIsProcessing(false);
        setErrorMsg(err.message || 'IFC background worker failed while processing files.');
      };

      worker.postMessage({
        stickFile,
        finalFile,
        projectName,
        projectCode,
        notes,
        pdfSheetNames: pdfFiles.map((f) => f.name),
        extraRfis: pdfSummaries.flatMap((s) => s.rfiDoubts),
        comparisonMode,
      });
    } catch (err) {
      setIsProcessing(false);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to start IFC worker.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
    >
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 id="upload-modal-title" className="text-lg font-semibold text-slate-900">
              Compare Structural Steel IFC Models
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Compare Rough Stick vs Final 3D or two full 3D models with connections (bolts, welds, plates).
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close upload dialog"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Comparison Workflow
            </label>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-md">
              {(
                [
                  ['auto', 'Auto-Detect (Recommended)'],
                  ['stick_vs_3d', 'Stick vs Final 3D'],
                  ['model_vs_model', '3D vs 3D (w/ Connections)'],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setComparisonMode(mode)}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    comparisonMode === mode
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {comparisonMode === 'model_vs_model'
                ? 'Compares both framing and connection hardware (bolts, welds, baseplates, gussets) 1-to-1 across Model A and Model B.'
                : comparisonMode === 'stick_vs_3d'
                ? 'Evaluates framing recall against 0-connection rough stick expectations (96.5% automated stick ceiling).'
                : 'Automatically switches to 3D vs 3D connection matching when Model A contains bolts, welds, or multiple connection assemblies.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Project Name
              </label>
              <input
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="e.g., DFW 14 Concourse B"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Project Code
              </label>
              <input
                type="text"
                value={projectCode}
                onChange={(e) => setProjectCode(e.target.value)}
                placeholder="e.g., DFW-15"
                className="w-full px-3 py-2 text-sm font-mono uppercase border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block border border-dashed border-slate-300 hover:border-slate-500 rounded-md p-4 cursor-pointer transition-colors bg-slate-50/60">
              <input
                type="file"
                accept=".ifc"
                className="hidden"
                onChange={(e) => setStickFile(e.target.files?.[0] || null)}
              />
              <div className="flex items-start gap-3">
                <FileUp className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900">
                    {comparisonMode === 'model_vs_model'
                      ? '3D Model A — Base (.ifc)'
                      : 'Rough Stick / Model A (.ifc)'}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 truncate">
                    {stickFile
                      ? stickFile.name
                      : comparisonMode === 'model_vs_model'
                      ? 'Select baseline 3D IFC w/ connections'
                      : 'Select stick or baseline 3D IFC'}
                  </div>
                  {stickFile && (
                    <div className="text-xs font-mono text-emerald-700 mt-1 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {formatFileSize(stickFile.size)} ready
                    </div>
                  )}
                </div>
              </div>
            </label>

            <label className="block border border-dashed border-slate-300 hover:border-slate-500 rounded-md p-4 cursor-pointer transition-colors bg-slate-50/60">
              <input
                type="file"
                accept=".ifc"
                className="hidden"
                onChange={(e) => setFinalFile(e.target.files?.[0] || null)}
              />
              <div className="flex items-start gap-3">
                <FileUp className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900">
                    {comparisonMode === 'model_vs_model'
                      ? '3D Model B — Target (.ifc)'
                      : 'Final Actual 3D / Model B (.ifc)'}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 truncate">
                    {finalFile
                      ? finalFile.name
                      : comparisonMode === 'model_vs_model'
                      ? 'Select target Tekla/Revit 3D IFC'
                      : 'Select Tekla/Revit LOD 350/400 IFC'}
                  </div>
                  {finalFile && (
                    <div className="text-xs font-mono text-emerald-700 mt-1 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {formatFileSize(finalFile.size)} ready
                    </div>
                  )}
                </div>
              </div>
            </label>
          </div>

          <div className="border border-slate-200 rounded-md p-4 bg-slate-50/40">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium text-slate-900">
                  Structural PDFs / Sheet Notes (Optional)
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Scans drawings for (FV), SEE ARCH, BY VENDOR, 75% PROGRESS, TOS/BOD/TOC/T-PIER, and shear studs.
                </p>
              </div>
              <label className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0">
                Attach PDF / TXT
                <input
                  type="file"
                  accept=".pdf,.txt,.md"
                  multiple
                  className="hidden"
                  onChange={(e) => handlePdfSelect(e.target.files)}
                />
              </label>
            </div>
            {pdfSummaries.length > 0 && (
              <div className="mt-3 pt-3 border-t border-slate-200 space-y-1.5">
                {pdfSummaries.map((s, idx) => (
                  <div key={idx} className="flex items-center justify-between text-xs text-slate-600">
                    <span className="flex items-center gap-1.5 font-medium text-slate-800 truncate">
                      <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      {s.fileName}
                    </span>
                    <span className="font-mono text-slate-500 shrink-0">
                      {s.rfiDoubts.length} RFIs · {s.steelProfilesFound.length} profiles
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Reviewer Notes (Optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Note grid stitch sheets, datum assumptions, or delegated design scope..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
            />
          </div>

          {isProcessing && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-800 truncate">{progressStage}</span>
                <span className="font-mono tabular-nums text-slate-600 shrink-0 ml-2">{progressPct}%</span>
              </div>
              <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-slate-900 transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2.5 p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadSampleIfc}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Download Sample .ifc Pair
              </button>
              <button
                type="button"
                onClick={handleRunSampleTest}
                disabled={isProcessing}
                className="px-3 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 underline underline-offset-2 whitespace-nowrap shrink-0"
              >
                Run Sample Test
              </button>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isProcessing}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {isProcessing ? `Processing (${progressPct}%)...` : 'Run IFC Comparison'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
