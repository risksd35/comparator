import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Download,
  Trash2,
  RotateCcw,
  Menu,
  X,
} from 'lucide-react';
import { buildInitialBenchmarkProjects } from './engine/benchmarkProjects';
import {
  buildMultiProjectCsv,
  downloadMetricReviewBundle,
  downloadTextFile,
} from './engine/reportExporter';
import { PortfolioMatrixView } from './components/PortfolioMatrixView';
import { ProjectAuditView } from './components/ProjectAuditView';
import { GeometryDiffCanvas } from './components/GeometryDiffCanvas';
import { RfiPdfTrackerView } from './components/RfiPdfTrackerView';
import { UploadCompareModal } from './components/UploadCompareModal';
import { recomputeReportWithMetadataOverrides } from './engine/ifcComparator';
import { clearProjectIfcSources } from './engine/ifcFileRegistry';
import type { ElementRole, ProjectComparisonReport, RfiDoubtItem } from './types/ifcReview';

const STORAGE_KEY = 'steelspec_metric_review_projects_v1';

type WorkspaceTab = 'portfolio' | 'audit' | 'geometry' | 'rfis';

export default function App() {
  const [projects, setProjects] = useState<ProjectComparisonReport[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ProjectComparisonReport[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const freshBaselines = new Map(
            buildInitialBenchmarkProjects().map((b) => [b.projectCode, b])
          );
          return parsed.map((p) => {
            if (
              p.sourceType === 'benchmark_baseline' &&
              (!p.viewerMembers ||
                p.viewerMembers.length === 0 ||
                p.missingSummary?.fasteners === undefined ||
                p.reconciliation === undefined)
            ) {
              const updated = freshBaselines.get(p.projectCode);
              if (updated) return { ...updated, id: p.id, rfiDoubts: p.rfiDoubts };
            }
            return p;
          });
        }
      }
    } catch {
      // Fallback to baseline projects
    }
    return buildInitialBenchmarkProjects();
  });

  const [selectedId, setSelectedId] = useState<string>(() => projects[0]?.id || '');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('portfolio');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      const stripPrecise = <T extends { preciseParts?: unknown }>(item: T): T => {
        if (!item.preciseParts) return item;
        const copy = { ...item };
        delete copy.preciseParts;
        return copy;
      };
      const compactForStorage = projects.map((p) => {
        let compactViewer = p.viewerMembers;
        if (compactViewer && compactViewer.length > 900) {
          const step = compactViewer.length / 900;
          const sampled = [];
          for (let i = 0; i < 900; i++) {
            sampled.push(stripPrecise(compactViewer[Math.floor(i * step)]));
          }
          compactViewer = sampled;
        } else if (compactViewer) {
          compactViewer = compactViewer.map(stripPrecise);
        }
        return {
          ...p,
          elementDiffs: p.elementDiffs.slice(0, 200),
          stickElementsSample: p.stickElementsSample.slice(0, 200).map(stripPrecise),
          finalElementsSample: p.finalElementsSample.slice(0, 200).map(stripPrecise),
          viewerMembers: compactViewer,
        };
      });
      localStorage.setItem(STORAGE_KEY, JSON.stringify(compactForStorage));
    } catch {
      // Ignore storage quota issues for very large IFC element samples
    }
  }, [projects]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedId) || projects[0],
    [projects, selectedId]
  );

  const handleReportCreated = (report: ProjectComparisonReport) => {
    setProjects((prev) => [report, ...prev]);
    setSelectedId(report.id);
    setActiveTab('audit');
  };

  const handleDeleteProject = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    clearProjectIfcSources(id);
    setProjects((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (selectedId === id && next.length > 0) {
        setSelectedId(next[0].id);
      }
      return next;
    });
  };

  const handleResetBaselines = () => {
    for (const p of projects) {
      clearProjectIfcSources(p.id);
    }
    const fresh = buildInitialBenchmarkProjects();
    setProjects(fresh);
    setSelectedId(fresh[0].id);
  };

  const handleUpdateRfis = (projectId: string, rfis: RfiDoubtItem[], addedSheets?: string[]) => {
    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        const sheets = addedSheets
          ? Array.from(new Set([...p.pdfSheetNames, ...addedSheets]))
          : p.pdfSheetNames;
        return { ...p, rfiDoubts: rfis, pdfSheetNames: sheets };
      })
    );
  };

  const handleUpdateMetadataOverrides = (projectId: string, overrides: Record<string, ElementRole>) => {
    setProjects((prev) =>
      prev.map((p) => (p.id === projectId ? recomputeReportWithMetadataOverrides(p, overrides) : p))
    );
  };

  const handleExportBundle = async () => {
    await downloadMetricReviewBundle(projects);
    setExportNotice(
      'Downloaded metric_review.zip (extract to your Downloads/metric_review folder for executive_summary.md, project_comparison_matrix.csv, HTML report, and project JSONs).'
    );
    setTimeout(() => setExportNotice(null), 6000);
  };

  const handleExportCsv = () => {
    const csv = buildMultiProjectCsv(projects);
    downloadTextFile('metric_review_matrix.csv', csv, 'text/csv');
  };

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
          SteelSpec Review
        </span>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900"
          aria-label="Close sidebar"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 border-b border-slate-200">
        <button
          type="button"
          onClick={() => {
            setUploadOpen(true);
            setMobileNavOpen(false);
          }}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          Compare IFC Models
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
        <div className="px-2 pb-1.5 flex items-center justify-between text-[11px] font-medium text-slate-500">
          <span>Projects ({projects.length})</span>
          <button
            type="button"
            onClick={handleResetBaselines}
            title="Restore default binder benchmarks"
            className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        </div>

        {projects.map((p) => {
          const isActive = activeProject?.id === p.id;
          return (
            <div
              key={p.id}
              onClick={() => {
                setSelectedId(p.id);
                if (activeTab === 'portfolio') setActiveTab('audit');
                setMobileNavOpen(false);
              }}
              className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-md cursor-pointer transition-colors ${
                isActive
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-medium truncate">
                  <span className="font-mono">{p.projectCode}</span>
                  <span className={isActive ? 'text-slate-400' : 'text-slate-400'}>&middot;</span>
                  <span className="truncate">{p.projectName}</span>
                </div>
                <div
                  className={`text-[11px] font-mono tabular-nums mt-0.5 ${
                    isActive ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {p.comparisonMode === 'model_vs_model' ? '3D-A' : 'Stick'} {p.completion.stickModelFidelityPct}% &middot;{' '}
                  {p.comparisonMode === 'model_vs_model' ? '3D-B' : '3D'} {p.completion.overall3dCompletionPct}%
                </div>
              </div>

              {projects.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => handleDeleteProject(p.id, e)}
                  aria-label={`Remove ${p.projectCode}`}
                  className={`p-1 rounded opacity-0 group-hover:opacity-100 transition-opacity ${
                    isActive
                      ? 'text-slate-300 hover:text-white hover:bg-slate-800'
                      : 'text-slate-400 hover:text-red-700 hover:bg-slate-200'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="p-4 border-t border-slate-200 space-y-2">
        <button
          type="button"
          onClick={handleExportBundle}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          Download metric_review (.zip)
        </button>
        <p className="text-[11px] text-slate-500 leading-snug">
          Saves a standalone <span className="font-mono">metric_review/</span> folder to Downloads outside your benchmark repo.
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[272px] shrink-0 bg-white border-r border-slate-200 no-print">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-[272px] bg-white border-r border-slate-200 h-full shadow-xl">
            {sidebarContent}
          </div>
          <div
            className="flex-1 bg-slate-950/30"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header */}
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-6 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md"
              aria-label="Open project menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <nav className="flex items-center gap-2 text-xs text-slate-500 truncate" aria-label="Breadcrumb">
              <button
                type="button"
                onClick={() => setActiveTab('portfolio')}
                className="hover:text-slate-900 font-medium whitespace-nowrap shrink-0"
              >
                Metric Review
              </button>
              <span aria-hidden="true">/</span>
              <span className="text-slate-900 font-semibold truncate">
                {activeTab === 'portfolio'
                  ? 'Portfolio Benchmark Report'
                  : activeProject
                  ? `${activeProject.projectCode} — ${activeProject.projectName}`
                  : 'Select Project'}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setUploadOpen(true)}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Upload &amp; Compare IFC
              </button>
          </div>
        </header>

        {/* Workspace Toolbar */}
        <div className="bg-white border-b border-slate-200 px-6 py-2.5 flex flex-wrap items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md overflow-x-auto">
            {(
              [
                ['portfolio', 'Multi-Project Matrix'],
                ['audit', 'Project Metric Audit'],
                ['geometry', 'Geometry & β_angle Diff'],
                ['rfis', 'RFI & PDF Scan'],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => setActiveTab(tabId)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tabId
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {activeProject && activeTab !== 'portfolio' && (
            <div className="text-xs text-slate-500 font-mono truncate">
              {activeProject.stickFileName} &rarr; {activeProject.finalFileName}
            </div>
          )}
        </div>

        {exportNotice && (
          <div className="mx-6 mt-4 px-4 py-2.5 text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md flex items-center justify-between">
            <span>{exportNotice}</span>
            <button
              type="button"
              onClick={() => setExportNotice(null)}
              className="text-emerald-700 hover:text-emerald-900 font-medium ml-4"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active Viewport */}
        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
          {activeTab === 'portfolio' && (
            <PortfolioMatrixView
              projects={projects}
              selectedProjectId={activeProject?.id || ''}
              onSelectProject={(id) => {
                setSelectedId(id);
                setActiveTab('audit');
              }}
              onExportBundle={handleExportBundle}
              onExportCsv={handleExportCsv}
              onOpenUpload={() => setUploadOpen(true)}
            />
          )}

          {activeTab === 'audit' && activeProject && (
            <ProjectAuditView
              project={activeProject}
              onJumpToGeometry={() => setActiveTab('geometry')}
              onJumpToRfis={() => setActiveTab('rfis')}
              onUpdateMetadataOverrides={handleUpdateMetadataOverrides}
            />
          )}

          {activeTab === 'geometry' && activeProject && (
            <GeometryDiffCanvas key={activeProject.id} project={activeProject} />
          )}

          {activeTab === 'rfis' && activeProject && (
            <RfiPdfTrackerView
              project={activeProject}
              onUpdateRfis={handleUpdateRfis}
            />
          )}
        </main>
      </div>

      <UploadCompareModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onReportCreated={handleReportCreated}
      />
    </div>
  );
}
