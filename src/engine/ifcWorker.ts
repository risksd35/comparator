import { parseIfcStepFile } from './ifcParser';
import { compareIfcModels } from './ifcComparator';
import type { RfiDoubtItem } from '../types/ifcReview';

export interface IfcWorkerRequest {
  stickFile: File;
  finalFile: File;
  projectName: string;
  projectCode: string;
  notes: string;
  comparisonMode?: 'auto' | 'stick_vs_3d' | 'model_vs_model';
  pdfSheetNames: string[];
  extraRfis: RfiDoubtItem[];
}

export type IfcWorkerMessage =
  | { type: 'progress'; pct: number; stage: string }
  | { type: 'done'; report: ReturnType<typeof compareIfcModels> }
  | { type: 'error'; message: string };

self.onmessage = async (event: MessageEvent<IfcWorkerRequest>) => {
  const {
    stickFile,
    finalFile,
    projectName,
    projectCode,
    notes,
    comparisonMode,
    pdfSheetNames,
    extraRfis,
  } = event.data;

  const postProgress = (pct: number, stage: string) => {
    const msg: IfcWorkerMessage = { type: 'progress', pct, stage };
    self.postMessage(msg);
  };

  try {
    const stickMb = (stickFile.size / (1024 * 1024)).toFixed(1);
    const finalMb = (finalFile.size / (1024 * 1024)).toFixed(1);

    // Parse sequentially so peak string memory only holds one IFC text buffer at a time
    postProgress(3, `Reading Stick IFC (${stickMb} MB)...`);
    let stickText: string | null = await stickFile.text();
    const stickParsed = parseIfcStepFile(stickText, stickFile.name, {
      onProgress: (p, detail) => {
        postProgress(5 + Math.round(p * 0.35), `Stick IFC (${stickMb} MB): ${detail}`);
      },
    });
    stickText = null;

    postProgress(42, `Reading Final 3D IFC (${finalMb} MB)...`);
    let finalText: string | null = await finalFile.text();
    const finalParsed = parseIfcStepFile(finalText, finalFile.name, {
      onProgress: (p, detail) => {
        postProgress(44 + Math.round(p * 0.44), `Final 3D IFC (${finalMb} MB): ${detail}`);
      },
    });
    finalText = null;

    if (stickParsed.elements.length === 0 && finalParsed.elements.length === 0) {
      const errMsg: IfcWorkerMessage = {
        type: 'error',
        message:
          'No structural IFC entities (IFCBEAM, IFCCOLUMN, IFCMEMBER, IFCFOOTING) were found in either file. Verify valid STEP ISO-10303-21 .ifc format.',
      };
      self.postMessage(errMsg);
      return;
    }

    postProgress(90, 'Matching framing & scoring geometry / concrete interfaces...');
    const codeFallback = stickFile.name.replace(/\.ifc$/i, '').slice(0, 12).toUpperCase();
    const report = compareIfcModels(stickParsed, finalParsed, {
      projectName: projectName.trim() || stickFile.name.replace(/\.ifc$/i, ''),
      projectCode: (projectCode.trim() || codeFallback).toUpperCase(),
      notes: notes.trim(),
      comparisonMode,
      pdfSheetNames,
      extraRfis,
      sourceType: 'uploaded_ifc',
      onProgress: postProgress,
    });

    postProgress(100, 'Complete');
    const doneMsg: IfcWorkerMessage = { type: 'done', report };
    self.postMessage(doneMsg);
  } catch (err) {
    const errMsg: IfcWorkerMessage = {
      type: 'error',
      message: err instanceof Error ? err.message : 'Failed to parse uploaded IFC files.',
    };
    self.postMessage(errMsg);
  }
};
