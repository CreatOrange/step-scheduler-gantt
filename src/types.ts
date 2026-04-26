export type SchedulerId = string | number;

export interface SchedulerColumn {
  width: number;
  header?: string;
  style?: Partial<CSSStyleDeclaration>;
  data?: Record<string, unknown>;
}

export interface SchedulerRow {
  id: SchedulerId;
  label?: string;
  height?: number;
  style?: Partial<CSSStyleDeclaration>;
  data?: Record<string, unknown>;
  children?: SchedulerRow[];
  expanded?: boolean;
  allowTask?: boolean;
  allowDropTask?: boolean;
}

export interface SchedulerTaskStyle {
  backgroundColor?: string;
  color?: string;
  borderRadius?: string;
}

export interface SchedulerTask {
  id: SchedulerId;
  rowId: SchedulerId;
  startStep: number;
  stepCount: number;
  label?: string;
  tooltipData?: unknown;
  style?: SchedulerTaskStyle;
  data?: Record<string, unknown>;
}

export type DragMode = "MOVE" | "RESIZE_START" | "RESIZE_END" | "REORDER";
export type ChangeType = "add" | "remove" | "update" | "drag" | "resize";

export interface DataChangePayload {
  tasks: SchedulerTask[];
  changedTask: SchedulerTask | null;
  changeType: ChangeType;
  previousState?: SchedulerTask;
}

export interface SchedulerOptions {
  columns: SchedulerColumn[];
  rows: SchedulerRow[];
  tasks: SchedulerTask[];
  allowOverlap?: boolean;
  defaultRowHeight: number;
  snapStep: number;
  minStepCount?: number;
  maxStepCount?: number;
  showTooltip?: boolean;
  enableTaskClick?: boolean;
  rowHeaderWidth?: number;
  headerTitle?: string;
  renderTooltip?: (tooltipData: unknown) => string;
  onTaskClick?: (task: SchedulerTask) => void;
  onTaskDragStart?: (task: SchedulerTask, mode: DragMode) => void;
  onTaskDrag?: (task: SchedulerTask, mode: DragMode) => void;
  onTaskDragEnd?: (task: SchedulerTask, mode: DragMode) => void;
  onTaskResizeStart?: (task: SchedulerTask, mode: "RESIZE_START" | "RESIZE_END") => void;
  onTaskResizeEnd?: (task: SchedulerTask, mode: "RESIZE_START" | "RESIZE_END") => void;
  onTaskReorder?: (task: SchedulerTask) => void;
  onDataChange?: (payload: DataChangePayload) => void;
}
