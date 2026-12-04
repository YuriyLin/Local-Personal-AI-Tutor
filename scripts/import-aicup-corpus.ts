import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { embeddingModel, ollamaUrl } from '../src/config.js';
import { ingestDocument } from '../src/ingest.js';
import {
  loadStore,
  persistStoreNow,
  store,
  type ChunkRecord,
  type CoursePlanRecord,
  type DocumentRecord,
  type FolderRecord,
} from '../src/store.js';
import { loadVectorCache, saveVectorCacheNow, setVector, vectorKeyFor } from '../src/vectorStore.js';

export const DEFAULT_CORPUS_DIR = process.env.BIIBO_CORPUS_DIR || path.resolve('AI CUP');
export const AICUP_COURSE_TITLE = 'AI CUP 2026 太陽能板瑕疵檢測與根因分析';

export interface CorpusFileSpec {
  relPath: string;
  kind: 'pdf' | 'text';
}

export interface CorpusFolderSpec {
  folderName: string;
  official: boolean;
  files: CorpusFileSpec[];
}

export const AICUP_CORPUS_SPEC: readonly CorpusFolderSpec[] = [
  {
    folderName: '00-課程資料',
    official: true,
    files: [
      { relPath: '00-課程資料/競賽與課程導覽摘要.md', kind: 'text' },
      { relPath: '00-課程資料/README.md', kind: 'text' },
      { relPath: '00-課程資料/【AI CUP 2026 】 AI CUP 2026  課程影片.md', kind: 'text' },
      { relPath: '00-課程資料/AICUP2026_瑕疵檢測與根因分析_課程投影片.pdf', kind: 'pdf' },
    ],
  },
  {
    folderName: '01-競賽說明',
    official: true,
    files: [
      { relPath: '01-競賽說明/資料集描述.md', kind: 'text' },
      { relPath: '01-競賽說明/上傳格式說明.md', kind: 'text' },
    ],
  },
  {
    folderName: '02-理解Baseline',
    official: false,
    files: [
      { relPath: '論文與資源/01-理解Baseline/pipeline實作走讀.md', kind: 'text' },
      { relPath: '論文與資源/01-理解Baseline/PRB-FPN.md', kind: 'text' },
      { relPath: '論文與資源/01-理解Baseline/Qwen2.5.md', kind: 'text' },
      { relPath: '論文與資源/01-理解Baseline/YOLOv7.md', kind: 'text' },
    ],
  },
];

export interface CliArgs {
  corpusDir: string;
  warmVectors: boolean;
  configureLocalOllama: boolean;
  dryRun: boolean;
}

export function parseCliArgs(argv: string[]): CliArgs {
  let corpusDir = DEFAULT_CORPUS_DIR;
  let warmVectors = false;
  let configureLocalOllama = false;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--warm-vectors') {
      warmVectors = true;
    } else if (arg === '--configure-local-ollama') {
      configureLocalOllama = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--corpus-dir') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --corpus-dir.');
      }
      corpusDir = next;
      i += 1;
    } else if (arg.startsWith('--corpus-dir=')) {
      const val = arg.slice('--corpus-dir='.length);
      if (!val) {
        throw new Error('Missing value for --corpus-dir.');
      }
      corpusDir = val;
    } else if (arg === '--help' || arg === '-h') {
      throw new Error(
        'Usage: import-aicup-corpus.ts [--corpus-dir <path>] [--warm-vectors] [--configure-local-ollama] [--dry-run]'
      );
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return { corpusDir, warmVectors, configureLocalOllama, dryRun };
}

function uuidHex(): string {
  return crypto.randomUUID().replace(/-/g, '');
}

function formatBackupTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function isPureImagePdfDocument(doc: DocumentRecord): boolean {
  if (doc.kind !== 'pdf') return false;
  if (!doc.blocks.length) return true;
  if (doc.blocks.every((b) => /^\(PDF Page \d+\)$/.test(b.text.trim()))) {
    return true;
  }
  const nonPlaceholderText = doc.blocks
    .map((b) => b.text.replace(/\(PDF Page \d+\)/g, '').trim())
    .join('');
  return nonPlaceholderText.length < 20;
}

async function resolveEmbeddingModelTag(): Promise<{ modelName: string; digest: string }> {
  const baseUrl = ollamaUrl();
  const modelName = embeddingModel();
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/api/tags`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    throw new Error(
      `Cannot reach Ollama at ${baseUrl} for --warm-vectors: ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!res.ok) {
    throw new Error(`Ollama /api/tags returned HTTP ${res.status} while checking embedding model "${modelName}".`);
  }
  const data = (await res.json()) as { models?: Array<{ name?: string; digest?: string }> };
  const match = (data.models || []).find(
    (m) => m.name === modelName || m.name === `${modelName}:latest`
  );
  if (!match?.digest) {
    throw new Error(
      `Embedding model "${modelName}" (or "${modelName}:latest") is not installed in Ollama at ${baseUrl}.`
    );
  }
  return { modelName, digest: match.digest };
}

async function embedBatch(texts: string[], modelName: string): Promise<Float32Array[]> {
  const baseUrl = ollamaUrl();
  const res = await fetch(`${baseUrl}/api/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: modelName, input: texts, truncate: false }),
    redirect: 'manual',
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    throw new Error(`Ollama /api/embed returned HTTP ${res.status}.`);
  }
  const data = (await res.json()) as { embeddings?: unknown };
  if (!Array.isArray(data.embeddings) || data.embeddings.length !== texts.length) {
    throw new Error('Ollama /api/embed returned invalid embeddings payload.');
  }

  return data.embeddings.map((rawVec) => {
    if (!Array.isArray(rawVec) || rawVec.length === 0) {
      throw new Error('Ollama /api/embed returned an empty embedding vector.');
    }
    const vec = new Float32Array(rawVec.length);
    let normSq = 0;
    for (let i = 0; i < rawVec.length; i += 1) {
      const val = Number(rawVec[i]);
      if (!Number.isFinite(val)) {
        throw new Error('Ollama /api/embed returned a non-finite value.');
      }
      vec[i] = val;
      normSq += val * val;
    }
    const norm = Math.sqrt(normSq);
    if (norm === 0) {
      throw new Error('Ollama /api/embed returned a zero vector.');
    }
    for (let i = 0; i < vec.length; i += 1) {
      vec[i] /= norm;
    }
    return vec;
  });
}

function removeDocumentAndChunks(docId: string): void {
  store.documents.delete(docId);
  store.documentInfo.delete(docId);
  store.assets.delete(docId);
  for (const [chunkId, chunk] of store.chunks.entries()) {
    if (chunk.document_id === docId) {
      store.chunks.delete(chunkId);
    }
  }
}

export async function runImport(args: CliArgs): Promise<{
  backupPath: string | null;
  courseId: string;
  importedDocIds: string[];
  skippedFiles: string[];
  warmedChunks: number;
}> {
  const dataDir = path.join(process.cwd(), 'data');
  const storeFile = path.join(dataDir, 'biibo-store.json');
  if (!fs.existsSync(storeFile) || !fs.statSync(storeFile).isFile()) {
    throw new Error(`Store file not found: ${storeFile}`);
  }

  const corpusDir = path.resolve(args.corpusDir);
  if (!fs.existsSync(corpusDir) || !fs.statSync(corpusDir).isDirectory()) {
    throw new Error(`Corpus directory not found: ${corpusDir}`);
  }

  const resolvedFiles: Array<{
    folderName: string;
    official: boolean;
    relPath: string;
    fullPath: string;
    kind: 'pdf' | 'text';
  }> = [];
  const missingFiles: string[] = [];

  for (const folder of AICUP_CORPUS_SPEC) {
    for (const file of folder.files) {
      const fullPath = path.join(corpusDir, ...file.relPath.split('/'));
      if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
        missingFiles.push(fullPath);
      } else {
        resolvedFiles.push({
          folderName: folder.folderName,
          official: folder.official,
          relPath: file.relPath,
          fullPath,
          kind: file.kind,
        });
      }
    }
  }

  if (missingFiles.length > 0) {
    throw new Error(
      `Missing ${missingFiles.length} required AI CUP corpus file(s):\n  - ${missingFiles.join('\n  - ')}`
    );
  }

  let embedMeta: { modelName: string; digest: string } | null = null;
  if (args.warmVectors) {
    embedMeta = await resolveEmbeddingModelTag();
  }

  if (!loadStore()) {
    throw new Error(`Failed to load store from ${storeFile}.`);
  }

  if (args.dryRun) {
    console.log(`[dry-run] Validated store (${storeFile}) and all ${resolvedFiles.length} corpus files.`);
    console.log(`[dry-run] Course: "${AICUP_COURSE_TITLE}" with ${AICUP_CORPUS_SPEC.length} folders.`);
    if (args.warmVectors && embedMeta) {
      console.log(`[dry-run] Embedding model ready: ${embedMeta.modelName} (${embedMeta.digest.slice(0, 12)})`);
    }
    if (args.configureLocalOllama) {
      console.log('[dry-run] Would configure settings: provider=ollama, model=qwen3.5:9b-q4_K_M, retriever=hybrid, mode=hint');
    }
    return {
      backupPath: null,
      courseId: '',
      importedDocIds: [],
      skippedFiles: [],
      warmedChunks: 0,
    };
  }

  const backupName = `biibo-store.before-aicup-import.${formatBackupTimestamp()}.json`;
  const backupPath = path.join(dataDir, backupName);
  fs.copyFileSync(storeFile, backupPath);
  console.log(`[import-aicup] Backup created: ${backupPath}`);

  let course: CoursePlanRecord | undefined = [...store.coursePlans.values()].find(
    (plan) => plan.course_title === AICUP_COURSE_TITLE
  );
  let rootFolderId = course?.root_folder_id ?? null;

  if (!rootFolderId || !store.folders.has(rootFolderId)) {
    const existingRoot = [...store.folders.values()].find(
      (f) => f.parent_id === null && f.name === AICUP_COURSE_TITLE
    );
    if (existingRoot) {
      rootFolderId = existingRoot.id;
    } else {
      rootFolderId = uuidHex();
      store.folders.set(rootFolderId, {
        id: rootFolderId,
        name: AICUP_COURSE_TITLE,
        parent_id: null,
      });
    }
  }

  const nowIso = new Date().toISOString();
  if (!course) {
    const courseId = uuidHex();
    course = {
      id: courseId,
      root_folder_id: rootFolderId,
      course_title: AICUP_COURSE_TITLE,
      summary: 'AI CUP 2026 太陽能板瑕疵檢測與根因分析競賽資料、評分規範與 Baseline 實作解析',
      source_name: 'AI CUP 2026 Corpus Import',
      parser_engine: 'text',
      workspace_type: 'project',
      overview_note_id: null,
      overview_document_id: null,
      weeks: [],
      exams: [],
      schedule: {
        color: 'mint',
        weekdays: [],
        start_date_override: null,
        location: '',
        manual_override: false,
      },
      updated_at: nowIso,
    };
    store.coursePlans.set(courseId, course);
  } else {
    course.root_folder_id = rootFolderId;
    course.workspace_type = 'project';
    if (
      course.schedule &&
      !course.schedule.manual_override &&
      course.schedule.weekdays.length === 1 &&
      course.schedule.weekdays[0] === 1
    ) {
      course.schedule.weekdays = [];
    }
    course.updated_at = nowIso;
  }

  const folderIds = new Map<string, string>();
  for (const folderSpec of AICUP_CORPUS_SPEC) {
    let folder: FolderRecord | undefined = [...store.folders.values()].find(
      (f) => f.parent_id === rootFolderId && f.name === folderSpec.folderName
    );
    if (!folder) {
      folder = {
        id: uuidHex(),
        name: folderSpec.folderName,
        parent_id: rootFolderId,
        official: folderSpec.official,
      };
      store.folders.set(folder.id, folder);
    } else {
      folder.official = folderSpec.official;
    }
    folderIds.set(folderSpec.folderName, folder.id);
  }

  const importedDocIds: string[] = [];
  const skippedFiles: string[] = [];

  for (const item of resolvedFiles) {
    const raw = fs.readFileSync(item.fullPath);
    const docName = path.posix.basename(item.relPath);
    const prevActiveDocs = [...store.documents.values()]
      .filter((d) => d.active && d.name === docName && d.kind === item.kind && d.original_id === null)
      .map((d) => d.id);
    const docExistedBefore = new Set(store.documents.keys());

    const docId = await ingestDocument({
      name: docName,
      raw,
      kind: item.kind,
      official: item.official,
    });
    const doc = store.documents.get(docId);

    if (item.kind === 'pdf' && doc && isPureImagePdfDocument(doc)) {
      console.warn(
        `[import-aicup] Warning: skipping pure-image PDF "${item.relPath}" (only placeholder or <20 chars extracted).`
      );
      if (!docExistedBefore.has(docId) || isPureImagePdfDocument(doc)) {
        removeDocumentAndChunks(docId);
      }
      for (const prevId of prevActiveDocs) {
        const prevDoc = store.documents.get(prevId);
        if (prevDoc) prevDoc.active = true;
      }
      skippedFiles.push(item.relPath);
      continue;
    }

    const folderId = folderIds.get(item.folderName) ?? rootFolderId;
    const existingInfo = store.documentInfo.get(docId);
    store.documentInfo.set(docId, {
      document_id: docId,
      summary: existingInfo?.summary ?? null,
      folder_id: folderId,
    });

    importedDocIds.push(docId);
    console.log(
      `[import-aicup] Imported "${docName}" -> folder "${item.folderName}" (official=${item.official}, id=${docId})`
    );
  }

  let warmedChunks = 0;
  if (args.warmVectors && embedMeta) {
    loadVectorCache(dataDir);
    const importedSet = new Set(importedDocIds);
    const targetChunks: ChunkRecord[] = [];
    for (const chunk of store.chunks.values()) {
      const doc = store.documents.get(chunk.document_id);
      if (!doc || !doc.active) continue;
      if (!importedSet.has(chunk.document_id)) continue;
      const key = vectorKeyFor(embedMeta.digest, chunk.id, chunk.section, chunk.text);
      if (!store.vectors.has(key)) {
        targetChunks.push(chunk);
      }
    }

    for (let i = 0; i < targetChunks.length; i += 24) {
      const batch = targetChunks.slice(i, i + 24);
      const vecs = await embedBatch(
        batch.map((c) => `${c.section}\n${c.text}`),
        embedMeta.modelName
      );
      batch.forEach((chunk, idx) => {
        const key = vectorKeyFor(embedMeta!.digest, chunk.id, chunk.section, chunk.text);
        setVector(key, vecs[idx]);
        warmedChunks += 1;
      });
    }
    saveVectorCacheNow(dataDir);
    console.log(`[import-aicup] Warmed ${warmedChunks} vector(s) using ${embedMeta.modelName}.`);
  }

  if (args.configureLocalOllama) {
    store.settings = {
      ...store.settings,
      provider: 'ollama',
      model: 'qwen3.5:9b-q4_K_M',
      retriever: 'hybrid',
      mode: 'hint',
    };
    console.log(
      '[import-aicup] Configured store.settings: provider=ollama, model=qwen3.5:9b-q4_K_M, retriever=hybrid, mode=hint'
    );
  }

  persistStoreNow();
  console.log(
    `[import-aicup] Done. Course ID=${course.id}, imported=${importedDocIds.length}, skipped=${skippedFiles.length}.`
  );

  return {
    backupPath,
    courseId: course.id,
    importedDocIds,
    skippedFiles,
    warmedChunks,
  };
}

const isEntrypoint =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  runImport(parseCliArgs(process.argv.slice(2))).catch((err) => {
    console.error(`[import-aicup] Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
