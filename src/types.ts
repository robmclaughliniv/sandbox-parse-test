export type HeaderFields = {
  saveHeaderVersion: number;
  saveVersion: number;
  buildVersion: number;
  saveName?: string;
  mapName: string;
  mapOptions: string;
  sessionName: string;
  playDurationSeconds: number;
  saveDateTimeTicks: bigint;
  saveDateTimeIso?: string;
  sessionVisibility: number;
  editorObjectVersion?: number;
  modMetadataRaw?: string;
  modFlags?: number;
  saveIdentifier?: string;
  isPartitionedWorld?: number;
  saveDataHash?: string;
  isCreativeModeEnabled?: number;
};

export type ChunkBenchmark = {
  compressedFileSize: number;
  totalDecompressedSize: number;
  chunkCount: number;
  wallTimeMs: number;
};

export type WarningSummary = {
  rawBytesCount: number;
  trailingDataCount: number;
  topWarningTypes: { type: string; count: number }[];
};

export type ProbeStatus = "found" | "not_found" | "partial" | "absent_from_sample";

export type ProbeResult = {
  id: string;
  status: ProbeStatus;
  paths: string[];
  example?: unknown;
  counts?: Record<string, number>;
  notes?: string;
};

export type ParseMetrics = {
  fileName: string;
  headerMs: number;
  chunkMs: number;
  parseMs: number;
  totalMs: number;
  peakHeapMb?: number;
  levelCount: number;
  objectCount: number;
  warnings: WarningSummary;
  header: HeaderFields;
  headerLibraryMatch: boolean;
  chunk: ChunkBenchmark;
  libraryDecompressedSize?: number;
  probes: ProbeResult[];
  classNameShortListCount: number;
  error?: string;
};

export type WorkerRequest =
  | {
      kind: "parse";
      fileName: string;
      buffer: ArrayBuffer;
      runProbes: boolean;
    }
  | { kind: "terminate" };

export type WorkerResponse =
  | { kind: "progress"; message: string }
  | { kind: "metrics"; metrics: ParseMetrics; classNamesFull?: string[] }
  | { kind: "error"; message: string };