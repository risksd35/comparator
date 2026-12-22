import type { RfiDoubtItem } from '../types/ifcReview';

export interface PdfScanSummary {
  fileName: string;
  extractedTokensCount: number;
  steelProfilesFound: string[];
  concreteRefsFound: string[];
  datumMarkersFound: string[];
  rfiDoubts: RfiDoubtItem[];
  rawSnippet: string;
}

async function extractTextFromPdfBuffer(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('latin1');
  const raw = decoder.decode(bytes);
  const chunks: string[] = [];

  // 1. Collect readable ASCII parenthesized PDF text literals outside compressed streams
  const literalRegex = /\(([^()\\]{2,200})\)\s*(?:Tj|')/g;
  let m: RegExpExecArray | null;
  while ((m = literalRegex.exec(raw)) !== null) {
    chunks.push(m[1]);
  }

  // 2. Attempt FlateDecode stream decompression using native browser DecompressionStream
  if (typeof DecompressionStream !== 'undefined') {
    const streamRegex = /stream(?:\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)?endstream/g;
    let sm: RegExpExecArray | null;
    let streamCount = 0;
    while ((sm = streamRegex.exec(raw)) !== null && streamCount < 80) {
      streamCount++;
      const dictWindow = raw.slice(Math.max(0, sm.index - 240), sm.index);
      if (dictWindow.includes('/DCTDecode') || dictWindow.includes('/JPXDecode') || dictWindow.includes('/JBIG2Decode')) {
        continue;
      }
      const start = sm.index + sm[0].indexOf(sm[1]);
      const end = start + sm[1].length;
      const slice = bytes.slice(start, end);
      // Validate standard zlib CMF/FLG header before attempting inflate
      const isValidZlibHeader =
        slice.length > 8 &&
        (slice[0] & 0x0f) === 8 &&
        ((slice[0] * 256 + slice[1]) % 31 === 0);
      if (!isValidZlibHeader) continue;

      try {
        const ds = new DecompressionStream('deflate');
        const decompressedStream = new Blob([slice]).stream().pipeThrough(ds);
        const outBuf = await new Response(decompressedStream).arrayBuffer();
        const text = decoder.decode(outBuf);
        const innerLit = /\(([^()]{1,200})\)\s*(?:Tj|'|TJ)/g;
        let lm: RegExpExecArray | null;
        while ((lm = innerLit.exec(text)) !== null) {
          chunks.push(lm[1]);
        }
        const plainWords = text.match(/[A-Z0-9][A-Z0-9\s\-\/\.\(\)'"]{3,60}/g);
        if (plainWords) chunks.push(plainWords.join(' '));
      } catch {
        // Ignore truncated, non-zlib, or encrypted PDF streams safely
      }
    }
  }

  // 3. Fallback: extract printable ASCII sequences from raw PDF
  if (chunks.join(' ').trim().length < 80) {
    const ascii = raw.match(/[A-Za-z0-9\(\)\/\-\.\s'"]{6,120}/g) || [];
    chunks.push(...ascii.filter((s) => /[A-Za-z]{2,}/.test(s)).slice(0, 600));
  }

  return chunks.join(' ').replace(/\s+/g, ' ').trim();
}

export async function scanStructuralPdfFile(file: File): Promise<PdfScanSummary> {
  let text = '';
  if (file.name.toLowerCase().endsWith('.pdf')) {
    const buf = await file.arrayBuffer();
    text = await extractTextFromPdfBuffer(buf);
  } else {
    text = await file.text();
  }
  return analyzeStructuralText(text, file.name);
}

export function analyzeStructuralText(text: string, sourceLabel: string): PdfScanSummary {
  const upper = text.toUpperCase();
  const sheetBase = sourceLabel.replace(/\.(pdf|txt|md)$/i, '');

  const steelProfilesFound = Array.from(
    new Set(
      upper.match(/\b(W\d{1,2}X\d{2,3}|HSS\d+X\d+X[\d/]+|2?L\d+X\d+X[\d/]+|C\d+X\d+\.?\d*|WT\d+X\d+)\b/g) || []
    )
  ).slice(0, 30);

  const concreteRefsFound = Array.from(
    new Set(
      upper.match(/\b(DP\d{2}|PC\d{1,2}|GB\d{1,2}|T\/PIER|PIER CAP|DRILLED PIER|PEDESTAL|ICF WALL|SHEAR WALL)\b/g) || []
    )
  ).slice(0, 20);

  const datumMarkersFound = Array.from(
    new Set(
      upper.match(/\b(TOS|BOD|TOC|T\/PIER|FF|FINISH FLOOR|\{-1\s*1\/2"\})\b/g) || []
    )
  );

  const rfiDoubts: RfiDoubtItem[] = [];
  let idx = 1;

  const pushUnique = (
    category: RfiDoubtItem['category'],
    summary: string,
    impact: RfiDoubtItem['impact'],
    sheetRef = sheetBase
  ) => {
    if (!rfiDoubts.some((r) => r.category === category && r.summary === summary)) {
      rfiDoubts.push({
        id: `rfi-${Date.now()}-${idx++}`,
        category,
        sheetRef,
        summary,
        impact,
        resolved: false,
        source: 'pdf_scan',
      });
    }
  };

  if (/\(FV\)|FIELD VERIFY/i.test(text)) {
    const fvMatches = text.match(/[^.]{0,40}(?:\(FV\)|FIELD VERIFY)[^.]{0,40}/gi) || [];
    for (const frag of fvMatches.slice(0, 4)) {
      pushUnique('FV', `Field verify required: "${frag.trim()}"`, 'High');
    }
  }

  if (/SEE ARCH|ARCHITECTURAL/i.test(text)) {
    const archMatches = text.match(/[^.]{0,35}SEE ARCH[^.]{0,45}/gi) || [];
    if (archMatches.length > 0) {
      for (const frag of archMatches.slice(0, 4)) {
        pushUnique('SEE_ARCH', `Architectural coordination needed: "${frag.trim()}"`, 'High');
      }
    } else {
      pushUnique('SEE_ARCH', 'Drawing references architectural EOS, door openings, or curb dimensions.', 'Medium');
    }
  }

  if (/BY VENDOR|DELEGATED DESIGN|BY OTHERS/i.test(text)) {
    pushUnique('BY_VENDOR', 'Delegated design / vendor scope detected (stairs, joists, RTU curbs, or connections).', 'Medium');
  }

  if (/75%\s*PROGRESS|PRELIMINARY|NOT FOR CONSTRUCTION/i.test(text)) {
    pushUnique('PROGRESS_75', 'Progress/preliminary markup detected — incomplete framing or pending design revisions.', 'High');
  }

  if (/\{-?1\s*1\/2"\}|SLAB DEPRESSION|BOD|TOC|T\/PIER/i.test(text)) {
    pushUnique('DATUM_SHX', 'Datum transition or SHX slab offset detected (verify TOS vs BOD vs TOC vs T/PIER grout/baseplate).', 'High');
  }

  if (/\(\d{2,3}\)\s*STUD|KIPS|SHEAR TAB|MOMENT/i.test(text)) {
    pushUnique('CONNECTION_INPUT', 'Connection design inputs detected (shear studs, end reactions in KIPS, or moment frame callouts).', 'Medium');
  }

  return {
    fileName: sourceLabel,
    extractedTokensCount: text.split(/\s+/).filter(Boolean).length,
    steelProfilesFound,
    concreteRefsFound,
    datumMarkersFound,
    rfiDoubts,
    rawSnippet: text.slice(0, 320),
  };
}
