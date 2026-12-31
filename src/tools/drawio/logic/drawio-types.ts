export type DrawioExportFormat = "png" | "svg";

export interface DrawioRecentFile {
  path: string;
  name: string;
  updatedAt: string;
}

export interface DrawioSnapshot {
  xml: string;
  filePath: string | null;
  fileName: string;
  updatedAt: string;
}

export interface DrawioPendingExport {
  format: DrawioExportFormat;
}

export interface DrawioConversionWarning {
  cellId: string;
  message: string;
}

export interface DrawioSimpleNode {
  id: string;
  parentId: string;
  label: string;
  style: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DrawioSimpleEdge {
  id: string;
  parentId: string;
  source: string;
  target: string;
  label: string;
  style: string;
}
