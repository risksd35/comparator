export interface RegisteredIfcSources {
  stickFile?: File;
  finalFile?: File;
  stickText?: string;
  finalText?: string;
}

const sourceRegistry = new Map<string, RegisteredIfcSources>();
const textCache = new Map<string, string>();
const MAX_CACHED_TEXTS = 3;

export function registerProjectIfcSources(projectId: string, sources: RegisteredIfcSources): void {
  if (!projectId) return;
  sourceRegistry.set(projectId, sources);
  if (sources.stickText) cacheText(`${projectId}:stick`, sources.stickText);
  if (sources.finalText) cacheText(`${projectId}:final`, sources.finalText);
}

export function clearProjectIfcSources(projectId: string): void {
  sourceRegistry.delete(projectId);
  textCache.delete(`${projectId}:stick`);
  textCache.delete(`${projectId}:final`);
}

function cacheText(key: string, text: string): void {
  if (textCache.has(key)) {
    textCache.delete(key);
  } else if (textCache.size >= MAX_CACHED_TEXTS) {
    const oldest = textCache.keys().next().value;
    if (oldest !== undefined) textCache.delete(oldest);
  }
  textCache.set(key, text);
}

export function hasProjectIfcSource(projectId: string, which: 'stick' | 'final'): boolean {
  const rec = sourceRegistry.get(projectId);
  if (!rec) return false;
  return which === 'stick' ? Boolean(rec.stickFile || rec.stickText) : Boolean(rec.finalFile || rec.finalText);
}

export async function loadProjectIfcText(
  projectId: string,
  which: 'stick' | 'final'
): Promise<string | null> {
  const key = `${projectId}:${which}`;
  const cached = textCache.get(key);
  if (cached !== undefined) return cached;

  const rec = sourceRegistry.get(projectId);
  if (!rec) return null;

  if (which === 'stick') {
    if (rec.stickText) {
      cacheText(key, rec.stickText);
      return rec.stickText;
    }
    if (rec.stickFile) {
      const txt = await rec.stickFile.text();
      cacheText(key, txt);
      return txt;
    }
  } else {
    if (rec.finalText) {
      cacheText(key, rec.finalText);
      return rec.finalText;
    }
    if (rec.finalFile) {
      const txt = await rec.finalFile.text();
      cacheText(key, txt);
      return txt;
    }
  }
  return null;
}
