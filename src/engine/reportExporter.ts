import JSZip from 'jszip';
import type { ProjectComparisonReport } from '../types/ifcReview';

function csvEscape(v: string | number | boolean): string {
  const s = String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildMultiProjectCsv(projects: ProjectComparisonReport[]): string {
  const headers = [
    'Project Code',
    'Project Name',
    'Source',
    'Stick File',
    'Final 3D File',
    'Stick Fidelity %',
    'Overall 3D Completion %',
    'Primary Steel Stick Count',
    'Primary Steel Final Count',
    'All Steel Stick Count',
    'All Steel Final Count',
    'Stick Connections (Expected 0)',
    'Final Connections Count',
    'Connections Missing',
    'Concrete Stick Count',
    'Concrete Final Count',
    'Base Elevation Error (in)',
    'XY RMS Error (in)',
    'Z RMS Error (in)',
    'Profile Match %',
    'Orientation Correct %',
    'Column 90deg Flips',
    'Open RFIs',
  ];

  const rows = projects.map((p) => [
    p.projectCode,
    p.projectName,
    p.sourceType,
    p.stickFileName,
    p.finalFileName,
    p.completion.stickModelFidelityPct,
    p.completion.overall3dCompletionPct,
    p.steelCounts.totalPrimarySteel.stick,
    p.steelCounts.totalPrimarySteel.final,
    p.steelCounts.totalAllSteel.stick,
    p.steelCounts.totalAllSteel.final,
    p.connections.stickConnectionsCount,
    p.connections.totalFinalConnections,
    p.connections.connectionsMissingCount,
    p.concreteInterface.stickConcreteCount,
    p.concreteInterface.finalConcreteCount,
    p.concreteInterface.avgBaseOffsetErrorIn,
    p.geometry.xyRmsIn,
    p.geometry.zRmsIn,
    p.geometry.profileExactMatchPct,
    p.orientation.overallOrientationPct,
    p.orientation.columnRotated90Count,
    p.rfiDoubts.filter((r) => !r.resolved).length,
  ]);

  return [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\n');
}

export function buildExecutiveMarkdown(projects: ProjectComparisonReport[]): string {
  const avgStick = projects.length
    ? (projects.reduce((s, p) => s + p.completion.stickModelFidelityPct, 0) / projects.length).toFixed(1)
    : '0.0';
  const avg3d = projects.length
    ? (projects.reduce((s, p) => s + p.completion.overall3dCompletionPct, 0) / projects.length).toFixed(1)
    : '0.0';

  const lines: string[] = [
    '# Metric Review — Structural Steel IFC Stick vs Final 3D Audit',
    '',
    `Generated: ${new Date().toISOString()}`,
    `Projects Reviewed: ${projects.length}`,
    `Portfolio Average Stick Fidelity: ${avgStick}% (Automated Ceiling: 95%–98%)`,
    `Portfolio Average Overall 3D Completion: ${avg3d}%`,
    '',
    '## Multi-Project Summary Matrix',
    '',
    '| Project | Stick Fidelity | 3D Completion | Steel (Stick/Final) | Missing Connections | Concrete (Stick/Final) | XY RMS (in) | Z RMS (in) | Orientation | Col 90° Flips |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];

  for (const p of projects) {
    lines.push(
      `| ${p.projectCode} (${p.projectName}) | ${p.completion.stickModelFidelityPct}% | ${p.completion.overall3dCompletionPct}% | ${p.steelCounts.totalAllSteel.stick}/${p.steelCounts.totalAllSteel.final} | ${p.connections.connectionsMissingCount} (Stick=${p.connections.stickConnectionsCount}) | ${p.concreteInterface.stickConcreteCount}/${p.concreteInterface.finalConcreteCount} | ${p.geometry.xyRmsIn}" | ${p.geometry.zRmsIn}" | ${p.orientation.overallOrientationPct}% | ${p.orientation.columnRotated90Count} |`
    );
  }

  lines.push('', '## Engineering Gap Notes & Upgrade Path');
  for (const p of projects) {
    lines.push(
      `### ${p.projectCode} — ${p.projectName}`,
      `- **Stick vs Final Files**: \`${p.stickFileName}\` vs \`${p.finalFileName}\``,
      `- **Primary Steel Recall**: ${p.steelCounts.primaryRecallPct}% (${p.steelCounts.totalPrimarySteel.stick}/${p.steelCounts.totalPrimarySteel.final}), **Profile Match**: ${p.geometry.profileExactMatchPct}%`,
      `- **Connections**: Stick has ${p.connections.stickConnectionsCount} (${p.connections.stickZeroBaselinePass ? 'PASS 0-baseline' : 'NON-ZERO'}), Final 3D has ${p.connections.totalFinalConnections} (${p.connections.connectionsMissingCount} missing)`,
      `- **Concrete Interface**: Base elevation avg error ${p.concreteInterface.avgBaseOffsetErrorIn}" (T/PIER vs FF check), ${p.concreteInterface.drilledPiersCount} drilled piers, ${p.concreteInterface.pierCapsAndFootingsCount} pier caps/footings`,
      `- **Orientation**: Column β-angle ${p.orientation.columnBetaAngleCorrectPct}%, Beam web ${p.orientation.beamOrientationCorrectPct}%, Angle LLV/LLH ${p.orientation.angleLlvLlhCorrectPct}%`,
      `- **Open RFIs / Doubts**: ${p.rfiDoubts.filter((r) => !r.resolved).length}`,
      ''
    );
  }

  return lines.join('\n');
}

export function buildStandaloneHtmlReport(projects: ProjectComparisonReport[]): string {
  const rowsHtml = projects
    .map(
      (p) => `
      <tr>
        <td><strong>${p.projectCode}</strong><br/><span style="color:#64748b;font-size:12px">${p.projectName}</span></td>
        <td style="text-align:right;font-family:monospace">${p.completion.stickModelFidelityPct}%</td>
        <td style="text-align:right;font-family:monospace">${p.completion.overall3dCompletionPct}%</td>
        <td style="text-align:right;font-family:monospace">${p.steelCounts.totalAllSteel.stick} / ${p.steelCounts.totalAllSteel.final}</td>
        <td style="text-align:right;font-family:monospace">${p.connections.connectionsMissingCount} (Stick=${p.connections.stickConnectionsCount})</td>
        <td style="text-align:right;font-family:monospace">${p.concreteInterface.stickConcreteCount} / ${p.concreteInterface.finalConcreteCount}</td>
        <td style="text-align:right;font-family:monospace">${p.geometry.xyRmsIn}" / ${p.geometry.zRmsIn}"</td>
        <td style="text-align:right;font-family:monospace">${p.orientation.overallOrientationPct}%</td>
      </tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Metric Review — IFC Stick vs Final 3D Report</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 40px; line-height: 1.5; }
    h1 { font-size: 24px; margin-bottom: 4px; }
    p.sub { color: #475569; margin-top: 0; font-size: 14px; }
    table { width: 100%; border-collapse: collapse; margin-top: 24px; font-size: 13px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 10px 8px; text-align: left; }
    th { background: #f8fafc; font-weight: 600; color: #334155; }
  </style>
</head>
<body>
  <h1>Metric Review — Structural Steel IFC Benchmark Report</h1>
  <p class="sub">Generated ${new Date().toLocaleString()} · ${projects.length} projects evaluated</p>
  <table>
    <thead>
      <tr>
        <th>Project</th>
        <th style="text-align:right">Stick Fidelity</th>
        <th style="text-align:right">3D Completion</th>
        <th style="text-align:right">Steel Elements</th>
        <th style="text-align:right">Connections Missing</th>
        <th style="text-align:right">Concrete Interface</th>
        <th style="text-align:right">XY / Z RMS</th>
        <th style="text-align:right">Orientation</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`;
}

export async function downloadMetricReviewBundle(projects: ProjectComparisonReport[]): Promise<void> {
  const zip = new JSZip();
  const root = zip.folder('metric_review');
  if (!root) return;

  root.file('executive_summary.md', buildExecutiveMarkdown(projects));
  root.file('project_comparison_matrix.csv', buildMultiProjectCsv(projects));
  root.file('metric_review_report.html', buildStandaloneHtmlReport(projects));

  const projectsFolder = root.folder('projects');
  if (projectsFolder) {
    for (const p of projects) {
      const slug = p.projectCode.toLowerCase().replace(/[^a-z0-9_-]+/g, '_');
      projectsFolder.file(`${slug}_metrics.json`, JSON.stringify({
        projectCode: p.projectCode,
        projectName: p.projectName,
        stickFileName: p.stickFileName,
        finalFileName: p.finalFileName,
        completion: p.completion,
        steelCounts: p.steelCounts,
        connections: p.connections,
        concreteInterface: p.concreteInterface,
        geometry: p.geometry,
        orientation: p.orientation,
        elementDiffsCount: p.elementDiffs.length,
        elementDiffs: p.elementDiffs.slice(0, 250),
      }, null, 2));
      projectsFolder.file(`${slug}_RFI_Doubts.json`, JSON.stringify(p.rfiDoubts, null, 2));
    }
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'metric_review.zip';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
