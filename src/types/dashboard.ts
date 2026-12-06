export type ColumnKind = 'number' | 'date' | 'category' | 'text';

export type IngestionSource = 'upload' | 'api' | 'sftp' | 'gmail' | 'sample';

export interface ColumnProfile {
  key: string;
  label: string;
  kind: ColumnKind;
  nonEmptyCount: number;
  uniqueCount: number;
  numericSum?: number;
  numericAvg?: number;
  numericMin?: number;
  numericMax?: number;
}

export interface ParsedSheet {
  name: string;
  rowCount: number;
  truncated: boolean;
  columns: ColumnProfile[];
  rows: Record<string, string | number | null>[];
}

export interface DatasetSnapshot {
  id: string;
  fileName: string;
  source: IngestionSource;
  sourceDetail?: string;
  uploadedAt: string;
  activeSheet: string;
  sheets: ParsedSheet[];
}

export interface DatasetSummary {
  id: string;
  fileName: string;
  source: IngestionSource;
  sourceDetail?: string;
  uploadedAt: string;
  sheetCount: number;
  totalRows: number;
}

export interface AutomationStatus {
  hasEnvKey: boolean;
  hasGeneratedToken: boolean;
  requiresAuth: boolean;
}

export interface DashboardLatestResponse {
  activeDataset: DatasetSnapshot | null;
  history: DatasetSummary[];
  automation: AutomationStatus;
  confirmationsOverrides?: Record<string, number>;
}

export interface SftpFileEntry {
  name: string;
  size: number;
  modifyTime: string;
}

export interface SftpSyncResult {
  ok: boolean;
  message: string;
  diagnostic?: string;
  files?: SftpFileEntry[];
  dataset?: DatasetSnapshot;
}
