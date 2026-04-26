import type {
  ChangeType,
  DataChangePayload,
  DragMode,
  SchedulerOptions,
  SchedulerRow,
  SchedulerTask
} from "./types";
import "./styles/scheduler.css";

interface RowMetric {
  rowId: SchedulerRow["id"];
  top: number;
  height: number;
  depth: number;
  hasChildren: boolean;
  isExpanded: boolean;
  allowTask: boolean;
  allowDropTask: boolean;
  parentId: SchedulerRow["id"] | null;
}

interface DragState {
  taskId: SchedulerTask["id"];
  mode: DragMode;
  startClientX: number;
  startClientY: number;
  pointerOffsetPx: number;
  pointerOffsetPy: number;
  originalTask: SchedulerTask;
  previewTask: SchedulerTask;
  previewPixelX: number;
  previewPixelY: number;
  isDragging: boolean;
}

interface SchedulerElements {
  root: HTMLDivElement;
  headerTimeline: HTMLDivElement;
  headerTrack: HTMLDivElement;
  rows: HTMLDivElement;
  rowsInner: HTMLDivElement;
  scroller: HTMLDivElement;
  grid: HTMLDivElement;
}

const DEFAULT_ROW_HEADER_WIDTH = 180;
const DRAG_THRESHOLD = 5;
const REORDER_THRESHOLD = 30;
const RESIZE_HOT_ZONE = 8;
const TASK_HORIZONTAL_INSET = 3;

function deepCopy<T>(value: T): T {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export class StepScheduler {
  private container: HTMLElement;
  private options: Required<
    Pick<
      SchedulerOptions,
      "defaultRowHeight" | "snapStep" | "showTooltip" | "enableTaskClick" | "rowHeaderWidth" | "allowOverlap"
    >
  > &
    Omit<
      SchedulerOptions,
      "defaultRowHeight" | "snapStep" | "showTooltip" | "enableTaskClick" | "rowHeaderWidth" | "allowOverlap"
    >;
  private rows: SchedulerRow[];
  private tasks: SchedulerTask[];
  private selectedTaskId: SchedulerTask["id"] | null = null;
  private hoveredTaskId: SchedulerTask["id"] | null = null;
  private tooltipEl: HTMLDivElement | null = null;
  private dragState: DragState | null = null;
  private reorderTargetRowId: SchedulerRow["id"] | null = null;

  private elements: SchedulerElements;
  private rowMetrics: RowMetric[] = [];
  private columnOffsets: number[] = [];
  private totalTimelineWidth = 0;
  private totalRowsHeight = 0;
  private disposers: Array<() => void> = [];

  constructor(container: HTMLElement, options: SchedulerOptions) {
    if (!container) {
      throw new Error("StepScheduler: container is required");
    }
    this.container = container;
    this.options = {
      ...options,
      defaultRowHeight: options.defaultRowHeight,
      snapStep: options.snapStep,
      showTooltip: options.showTooltip ?? true,
      enableTaskClick: options.enableTaskClick ?? false,
      rowHeaderWidth: options.rowHeaderWidth ?? DEFAULT_ROW_HEADER_WIDTH,
      allowOverlap: options.allowOverlap ?? true
    };

    this.validateOptions();

    this.rows = deepCopy(options.rows);
    this.tasks = deepCopy(options.tasks);
    this.validateTaskList(this.tasks, false);

    this.elements = this.buildDom();
    this.bindEvents();
    this.render();
  }

  addTask(task: SchedulerTask): void {
    const nextTask = deepCopy(task);
    if (nextTask.id === undefined || nextTask.id === null || nextTask.id === "") {
      nextTask.id = this.makeTaskId();
    }
    this.assertUniqueTaskId(nextTask.id);
    this.validateTask(nextTask, false);
    if (!this.options.allowOverlap && this.hasTaskOverlap(nextTask, nextTask.id)) {
      throw new Error(`StepScheduler: addTask causes overlap for task ${String(nextTask.id)}`);
    }
    this.tasks.push(nextTask);
    this.render();
    this.emitDataChange("add", nextTask, undefined);
  }

  removeTask(taskId: SchedulerTask["id"]): void {
    const index = this.tasks.findIndex((task) => task.id === taskId);
    if (index < 0) {
      return;
    }
    const [removed] = this.tasks.splice(index, 1);
    if (this.selectedTaskId === taskId) {
      this.selectedTaskId = null;
    }
    this.render();
    this.emitDataChange("remove", removed, undefined);
  }

  updateTask(taskId: SchedulerTask["id"], updates: Partial<SchedulerTask>): void {
    const index = this.tasks.findIndex((task) => task.id === taskId);
    if (index < 0) {
      throw new Error(`StepScheduler: task ${String(taskId)} not found`);
    }
    const previous = deepCopy(this.tasks[index]);
    const next = { ...this.tasks[index], ...deepCopy(updates), id: taskId };
    this.validateTask(next, false);
    if (!this.options.allowOverlap && this.hasTaskOverlap(next, next.id)) {
      throw new Error(`StepScheduler: updateTask causes overlap for task ${String(next.id)}`);
    }
    this.tasks[index] = next;
    this.render();
    this.emitDataChange("update", next, previous);
  }

  setTasks(tasks: SchedulerTask[]): void {
    const next = deepCopy(tasks);
    this.validateTaskList(next, false);
    this.tasks = next;
    this.render();
    this.emitDataChange("update", null, undefined);
  }

  setRows(rows: SchedulerRow[]): void {
    this.rows = deepCopy(rows);
    this.render();
  }

  getTasks(): SchedulerTask[] {
    return deepCopy(this.tasks);
  }

  getTask(taskId: SchedulerTask["id"]): SchedulerTask | null {
    const task = this.tasks.find((item) => item.id === taskId);
    return task ? deepCopy(task) : null;
  }

  getRows(): SchedulerRow[] {
    return deepCopy(this.rows);
  }

  getSelectedTask(): SchedulerTask | null {
    if (this.selectedTaskId === null) {
      return null;
    }
    return this.getTask(this.selectedTaskId);
  }

  getTaskAt(x: number, y: number): SchedulerTask | null {
    const localX = x - this.options.rowHeaderWidth + this.elements.scroller.scrollLeft;
    const localY = y - this.elements.headerTimeline.offsetHeight + this.elements.scroller.scrollTop;
    for (const task of this.tasks) {
      const renderTask =
        this.dragState && this.dragState.isDragging && this.dragState.taskId === task.id
          ? this.dragState.previewTask
          : task;

      const isMovingTask = this.dragState && this.dragState.isDragging && this.dragState.taskId === task.id && (this.dragState.mode === "MOVE" || this.dragState.mode === "REORDER");
      const previewPixelX = isMovingTask ? this.dragState!.previewPixelX : undefined;
      const previewPixelY = isMovingTask ? this.dragState!.previewPixelY : undefined;
      const rect = this.getTaskRect(renderTask, previewPixelX, previewPixelY);
      if (!rect) {
        continue;
      }
      if (localX >= rect.x && localX <= rect.x + rect.width && localY >= rect.y && localY <= rect.y + rect.height) {
        return deepCopy(task);
      }
    }
    return null;
  }

  scrollToStep(step: number): void {
    const x = this.stepToX(clamp(step, 0, this.options.columns.length - 1));
    this.elements.scroller.scrollLeft = x;
  }

  scrollToRow(rowId: SchedulerRow["id"]): void {
    const index = this.rowMetrics.findIndex((metric) => metric.rowId === rowId);
    if (index < 0) {
      return;
    }
    const metric = this.rowMetrics[index];
    if (!metric) {
      return;
    }
    this.elements.scroller.scrollTop = metric.top;
  }

  selectTask(taskId: SchedulerTask["id"]): void {
    if (!this.tasks.some((task) => task.id === taskId)) {
      return;
    }
    this.selectedTaskId = taskId;
    this.render();
  }

  deselectTask(): void {
    this.selectedTaskId = null;
    this.render();
  }

  destroy(): void {
    this.disposers.forEach((dispose) => dispose());
    this.disposers = [];
    this.container.innerHTML = "";
  }

  private validateOptions(): void {
    if (!Array.isArray(this.options.columns) || this.options.columns.length === 0) {
      throw new Error("StepScheduler: columns is required");
    }
    if (!Array.isArray(this.options.rows)) {
      throw new Error("StepScheduler: rows is required");
    }
    if (!Array.isArray(this.options.tasks)) {
      throw new Error("StepScheduler: tasks is required");
    }
    if (!Number.isInteger(this.options.defaultRowHeight) || this.options.defaultRowHeight <= 0) {
      throw new Error("StepScheduler: defaultRowHeight must be positive integer");
    }
    if (!Number.isInteger(this.options.snapStep) || this.options.snapStep <= 0) {
      throw new Error("StepScheduler: snapStep must be positive integer");
    }
    this.options.columns.forEach((column, index) => {
      if (!Number.isFinite(column.width) || column.width <= 0) {
        throw new Error(`StepScheduler: columns[${index}].width must be > 0`);
      }
    });
  }

  private validateTaskList(tasks: SchedulerTask[], allowOrphanRow: boolean): void {
    const ids = new Set<SchedulerTask["id"]>();
    tasks.forEach((task) => {
      if (ids.has(task.id)) {
        throw new Error(`StepScheduler: duplicate task id ${String(task.id)}`);
      }
      ids.add(task.id);
      this.validateTask(task, allowOrphanRow);
    });
    if (!this.options.allowOverlap) {
      this.assertNoOverlaps(tasks);
    }
  }

  private assertNoOverlaps(tasks: SchedulerTask[]): void {
    for (let i = 0; i < tasks.length; i += 1) {
      for (let j = i + 1; j < tasks.length; j += 1) {
        const a = tasks[i];
        const b = tasks[j];
        if (a.rowId !== b.rowId) {
          continue;
        }
        if (this.rangesOverlap(a.startStep, a.stepCount, b.startStep, b.stepCount)) {
          throw new Error(`StepScheduler: overlap detected between tasks ${String(a.id)} and ${String(b.id)}`);
        }
      }
    }
  }

  private rangesOverlap(aStart: number, aCount: number, bStart: number, bCount: number): boolean {
    const aEnd = aStart + aCount;
    const bEnd = bStart + bCount;
    return aStart < bEnd && bStart < aEnd;
  }

  private hasTaskOverlap(candidate: SchedulerTask, ignoreTaskId?: SchedulerTask["id"]): boolean {
    return this.tasks.some((task) => {
      if (ignoreTaskId !== undefined && task.id === ignoreTaskId) {
        return false;
      }
      if (task.rowId !== candidate.rowId) {
        return false;
      }
      return this.rangesOverlap(candidate.startStep, candidate.stepCount, task.startStep, task.stepCount);
    });
  }

  private resolveNonOverlapStart(candidate: SchedulerTask, direction: "forward" | "backward"): number | null {
    if (this.options.allowOverlap) {
      return candidate.startStep;
    }

    const maxStart = Math.max(this.options.columns.length - candidate.stepCount, 0);
    const desired = clamp(candidate.startStep, 0, maxStart);

    const canPlaceAt = (startStep: number): boolean => {
      const probe: SchedulerTask = { ...candidate, startStep };
      return !this.hasTaskOverlap(probe, candidate.id);
    };

    if (canPlaceAt(desired)) {
      return desired;
    }

    const searchForward = (): number | null => {
      for (let s = desired + 1; s <= maxStart; s += 1) {
        if (canPlaceAt(s)) {
          return s;
        }
      }
      return null;
    };

    const searchBackward = (): number | null => {
      for (let s = desired - 1; s >= 0; s -= 1) {
        if (canPlaceAt(s)) {
          return s;
        }
      }
      return null;
    };

    const primary = direction === "forward" ? searchForward() : searchBackward();
    if (primary !== null) {
      return primary;
    }

    const secondary = direction === "forward" ? searchBackward() : searchForward();
    if (secondary !== null) {
      return secondary;
    }

    return null;
  }

  private validateTask(task: SchedulerTask, allowOrphanRow: boolean): void {
    if (task.id === undefined || task.id === null || task.id === "") {
      throw new Error("StepScheduler: task id is required");
    }
    if (!Number.isInteger(task.startStep) || task.startStep < 0) {
      throw new Error(`StepScheduler: task ${String(task.id)} startStep must be non-negative integer`);
    }
    if (!Number.isInteger(task.stepCount) || task.stepCount <= 0) {
      throw new Error(`StepScheduler: task ${String(task.id)} stepCount must be positive integer`);
    }
    if (task.startStep >= this.options.columns.length) {
      throw new Error(`StepScheduler: task ${String(task.id)} startStep out of columns range`);
    }
    if (task.startStep + task.stepCount > this.options.columns.length) {
      throw new Error(`StepScheduler: task ${String(task.id)} exceeds max step range`);
    }

    const minStepCount = this.options.minStepCount ?? 1;
    const maxStepCount = this.options.maxStepCount;
    if (task.stepCount < minStepCount) {
      throw new Error(`StepScheduler: task ${String(task.id)} below minStepCount`);
    }
    if (maxStepCount !== undefined && task.stepCount > maxStepCount) {
      throw new Error(`StepScheduler: task ${String(task.id)} exceeds maxStepCount`);
    }

    const rowExists = this.rowExists(task.rowId);
    if (!allowOrphanRow && !rowExists) {
      throw new Error(`StepScheduler: task ${String(task.id)} rowId ${String(task.rowId)} not found`);
    }
  }

  private rowExists(rowId: SchedulerRow["id"]): boolean {
    return this.rowExistsRecursive(this.rows, rowId);
  }

  private rowExistsRecursive(rows: SchedulerRow[], rowId: SchedulerRow["id"]): boolean {
    for (const row of rows) {
      if (row.id === rowId) {
        return true;
      }
      if (row.children && row.children.length > 0) {
        if (this.rowExistsRecursive(row.children, rowId)) {
          return true;
        }
      }
    }
    return false;
  }

  private assertUniqueTaskId(id: SchedulerTask["id"]): void {
    if (this.tasks.some((task) => task.id === id)) {
      throw new Error(`StepScheduler: duplicate task id ${String(id)}`);
    }
  }

  private makeTaskId(): string {
    return `task_${Math.random().toString(36).slice(2, 10)}`;
  }

  private buildDom(): SchedulerElements {
    this.container.innerHTML = "";

    const root = document.createElement("div");
    root.className = "ss-root";
    root.style.setProperty("--row-header-width", `${this.options.rowHeaderWidth}px`);

    const header = document.createElement("div");
    header.className = "ss-header";

    const headerLeft = document.createElement("div");
    headerLeft.className = "ss-header-left";
    headerLeft.textContent = this.options.headerTitle ?? "资源";

    const headerTimeline = document.createElement("div");
    headerTimeline.className = "ss-header-timeline";
    const headerTrack = document.createElement("div");
    headerTrack.className = "ss-header-track";
    headerTimeline.appendChild(headerTrack);

    header.append(headerLeft, headerTimeline);

    const body = document.createElement("div");
    body.className = "ss-body";

    const rows = document.createElement("div");
    rows.className = "ss-rows";
    const rowsInner = document.createElement("div");
    rowsInner.className = "ss-rows-inner";
    rows.appendChild(rowsInner);

    const scroller = document.createElement("div");
    scroller.className = "ss-timeline-scroller";
    const grid = document.createElement("div");
    grid.className = "ss-grid";
    scroller.appendChild(grid);

    body.append(rows, scroller);
    root.append(header, body);
    this.container.appendChild(root);

    return { root, headerTimeline, headerTrack, rows, rowsInner, scroller, grid };
  }

  private bindEvents(): void {
    const onScroll = () => {
      this.syncHeaderViewport();
      this.elements.rowsInner.style.transform = `translateY(${-this.elements.scroller.scrollTop}px)`;
    };
    this.elements.scroller.addEventListener("scroll", onScroll);
    this.disposers.push(() => this.elements.scroller.removeEventListener("scroll", onScroll));

    const onResize = () => this.syncHeaderViewport();
    window.addEventListener("resize", onResize);
    this.disposers.push(() => window.removeEventListener("resize", onResize));

    const onMouseMove = (event: MouseEvent) => this.handleMouseMove(event);
    const onMouseUp = (event: MouseEvent) => this.handleMouseUp(event);
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        this.cancelDrag();
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("keydown", onKeydown);
    this.disposers.push(() => window.removeEventListener("mousemove", onMouseMove));
    this.disposers.push(() => window.removeEventListener("mouseup", onMouseUp));
    this.disposers.push(() => window.removeEventListener("keydown", onKeydown));

    const onMouseLeave = () => this.cancelDrag();
    this.elements.scroller.addEventListener("mouseleave", onMouseLeave);
    this.disposers.push(() => this.elements.scroller.removeEventListener("mouseleave", onMouseLeave));
  }

  private render(): void {
    this.computeMetrics();
    this.renderHeader();
    this.renderRows();
    this.renderGrid();
    this.syncHeaderViewport();
  }

  private syncHeaderViewport(): void {
    const scrollbarWidth = this.elements.scroller.offsetWidth - this.elements.scroller.clientWidth;
    this.elements.headerTimeline.style.paddingRight = `${Math.max(scrollbarWidth, 0)}px`;
    this.elements.headerTrack.style.transform = `translateX(${-this.elements.scroller.scrollLeft}px)`;
  }

  private computeMetrics(): void {
    this.columnOffsets = [0];
    for (const column of this.options.columns) {
      this.columnOffsets.push(this.columnOffsets[this.columnOffsets.length - 1] + column.width);
    }
    this.totalTimelineWidth = this.columnOffsets[this.columnOffsets.length - 1] ?? 0;

    this.rowMetrics = [];
    const flatRows = this.flattenRows(this.rows);
    let top = 0;
    for (const row of flatRows) {
      const height = row.height ?? this.options.defaultRowHeight;
      this.rowMetrics.push({
        rowId: row.id,
        top,
        height,
        depth: row.depth,
        hasChildren: row.hasChildren,
        isExpanded: row.expanded,
        allowTask: row.allowTask,
        allowDropTask: row.allowDropTask,
        parentId: row.parentId
      });
      top += height;
    }
    this.totalRowsHeight = top;
  }

  private flattenRows(
    rows: SchedulerRow[],
    depth: number = 0,
    parentId: SchedulerRow["id"] | null = null
  ): Array<SchedulerRow & { depth: number; hasChildren: boolean; expanded: boolean; allowTask: boolean; allowDropTask: boolean; parentId: SchedulerRow["id"] | null }> {
    const result: Array<SchedulerRow & { depth: number; hasChildren: boolean; expanded: boolean; allowTask: boolean; allowDropTask: boolean; parentId: SchedulerRow["id"] | null }> = [];
    for (const row of rows) {
      const hasChildren = Array.isArray(row.children) && row.children.length > 0;
      const expanded = row.expanded !== false;
      const allowTask = row.allowTask !== false;
      const allowDropTask = row.allowDropTask !== false;
      result.push({
        ...row,
        depth,
        hasChildren,
        expanded,
        allowTask,
        allowDropTask,
        parentId
      });
      if (hasChildren && expanded) {
        const children = this.flattenRowChildren(row.children!, depth + 1, row.id);
        result.push(...children);
      }
    }
    return result;
  }

  private flattenRowChildren(
    children: SchedulerRow[],
    depth: number,
    parentId: SchedulerRow["id"]
  ): Array<SchedulerRow & { depth: number; hasChildren: boolean; expanded: boolean; allowTask: boolean; allowDropTask: boolean; parentId: SchedulerRow["id"] | null }> {
    const result: Array<SchedulerRow & { depth: number; hasChildren: boolean; expanded: boolean; allowTask: boolean; allowDropTask: boolean; parentId: SchedulerRow["id"] | null }> = [];
    for (const row of children) {
      const hasChildren = Array.isArray(row.children) && row.children.length > 0;
      const expanded = row.expanded !== false;
      const allowTask = row.allowTask !== false;
      const allowDropTask = row.allowDropTask !== false;
      result.push({
        ...row,
        depth,
        hasChildren,
        expanded,
        allowTask,
        allowDropTask,
        parentId
      });
      if (hasChildren && expanded) {
        const grandchildren = this.flattenRowChildren(row.children!, depth + 1, row.id);
        result.push(...grandchildren);
      }
    }
    return result;
  }

  private renderHeader(): void {
    const { headerTrack } = this.elements;
    headerTrack.innerHTML = "";
    headerTrack.style.width = `${this.totalTimelineWidth}px`;

    this.options.columns.forEach((column, index) => {
      const cell = document.createElement("div");
      cell.className = "ss-header-cell";
      cell.style.width = `${column.width}px`;
      cell.textContent = column.header ?? String(index);
      headerTrack.appendChild(cell);
    });

    for (let i = 1; i < this.columnOffsets.length; i += 1) {
      const line = document.createElement("div");
      line.className = "ss-header-line";
      line.style.left = `${this.columnOffsets[i]}px`;
      headerTrack.appendChild(line);
    }
  }

  private renderRows(): void {
    const { rowsInner } = this.elements;
    rowsInner.innerHTML = "";
    rowsInner.style.height = `${this.totalRowsHeight}px`;

    const flatRows = this.flattenRows(this.rows);
    flatRows.forEach((row, index) => {
      const metric = this.rowMetrics[index];
      const el = document.createElement("div");
      el.className = "ss-row-label";
      el.dataset.rowId = String(row.id);
      el.style.height = `${metric.height}px`;
      if (!metric.allowTask) {
        el.classList.add("ss-row-no-task");
      }
      if (row.style) {
        Object.assign(el.style, row.style);
      }

      const indent = document.createElement("span");
      indent.className = "ss-row-indent";
      indent.style.width = `${metric.depth * 20}px`;
      el.appendChild(indent);

      if (metric.hasChildren) {
        const toggle = document.createElement("span");
        toggle.className = "ss-row-toggle";
        if (metric.isExpanded) {
          toggle.classList.add("is-expanded");
        }
        toggle.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`;
        toggle.addEventListener("click", (e) => {
          e.stopPropagation();
          this.toggleRowExpand(row.id);
        });
        el.appendChild(toggle);
      }

      const label = document.createElement("span");
      label.className = "ss-row-label-text";
      label.textContent = row.label ?? String(row.id);
      el.appendChild(label);

      rowsInner.appendChild(el);
    });
  }

  private toggleRowExpand(rowId: SchedulerRow["id"]): void {
    this.toggleRowExpandRecursive(this.rows, rowId);
    this.render();
  }

  private toggleRowExpandRecursive(rows: SchedulerRow[], rowId: SchedulerRow["id"]): boolean {
    for (const row of rows) {
      if (row.id === rowId) {
        row.expanded = row.expanded === false;
        return true;
      }
      if (row.children && row.children.length > 0) {
        if (this.toggleRowExpandRecursive(row.children, rowId)) {
          return true;
        }
      }
    }
    return false;
  }

  private renderGrid(): void {
    const { grid } = this.elements;
    grid.innerHTML = "";
    this.tooltipEl = null;
    grid.style.width = `${this.totalTimelineWidth}px`;
    grid.style.height = `${this.totalRowsHeight}px`;

    this.rowMetrics.forEach((metric) => {
      const bg = document.createElement("div");
      bg.className = "ss-row-bg";
      if (!metric.allowTask) {
        bg.classList.add("ss-row-no-task-bg");
      }
      if (this.reorderTargetRowId !== null && this.reorderTargetRowId === metric.rowId) {
        bg.classList.add("is-reorder-target");
      }
      bg.style.top = `${metric.top}px`;
      bg.style.height = `${metric.height}px`;
      grid.appendChild(bg);
    });

    for (let i = 1; i < this.columnOffsets.length; i += 1) {
      const line = document.createElement("div");
      line.className = "ss-col-line";
      line.style.left = `${this.columnOffsets[i]}px`;
      grid.appendChild(line);
    }

    if (this.dragState && this.dragState.isDragging && (this.dragState.mode === "MOVE" || this.dragState.mode === "REORDER")) {
      const snapStep = this.options.snapStep;
      const snappedStep = Math.round(this.pixelToStep(this.dragState.previewPixelX) / snapStep) * snapStep;
      const snappedPixelX = this.stepToX(snappedStep);
      const originalRowId = this.dragState.originalTask.rowId;
      const taskHeight = originalRowId ? (this.rowMetrics.find(m => m.rowId === originalRowId)?.height ?? 48) : 48;
      const taskCenterY = this.dragState.previewPixelY + taskHeight / 2;
      const targetRowId = this.pixelToRowId(taskCenterY);
      
      if (targetRowId) {
        const shadowRowMetric = this.rowMetrics.find(m => m.rowId === targetRowId);
        if (shadowRowMetric && this.getRowAllowTask(targetRowId)) {
          const shadowRect = this.getTaskRect({
            ...this.dragState.originalTask,
            rowId: targetRowId,
            startStep: snappedStep
          });
          
          if (shadowRect) {
            const shadowEl = document.createElement("div");
            shadowEl.className = "ss-task-shadow";
            shadowEl.style.left = `${shadowRect.x}px`;
            shadowEl.style.top = `${shadowRect.y}px`;
            shadowEl.style.width = `${shadowRect.width}px`;
            shadowEl.style.height = `${shadowRect.height}px`;
            grid.appendChild(shadowEl);
          }
        }
      }
    }

    for (const task of this.tasks) {
      const renderTask =
        this.dragState && this.dragState.isDragging && this.dragState.taskId === task.id
          ? this.dragState.previewTask
          : task;

      const isMovingTask = this.dragState && this.dragState.isDragging && this.dragState.taskId === task.id && (this.dragState.mode === "MOVE" || this.dragState.mode === "REORDER");
      const previewPixelX = isMovingTask ? this.dragState!.previewPixelX : undefined;
      const previewPixelY = isMovingTask ? this.dragState!.previewPixelY : undefined;
      const rect = this.getTaskRect(renderTask, previewPixelX, previewPixelY);
      if (!rect) {
        continue;
      }

      const taskEl = document.createElement("div");
      taskEl.className = "ss-task";
      if (this.dragState?.taskId === task.id && this.dragState.isDragging) {
        taskEl.classList.add("is-dragging");
      }
      if (this.selectedTaskId === task.id) {
        taskEl.style.outline = "2px solid #94a3b8";
      }
      taskEl.style.left = `${rect.x}px`;
      taskEl.style.top = `${rect.y}px`;
      taskEl.style.width = `${Math.max(rect.width, RESIZE_HOT_ZONE * 2)}px`;
      taskEl.style.height = `${rect.height}px`;
      taskEl.style.setProperty("--row-height", `${rect.rowHeight}px`);

      if (renderTask.style?.backgroundColor) {
        taskEl.style.backgroundColor = renderTask.style.backgroundColor;
      }
      if (renderTask.style?.color) {
        taskEl.style.color = renderTask.style.color;
      }
      if (renderTask.style?.borderRadius) {
        taskEl.style.borderRadius = renderTask.style.borderRadius;
      }

      const label = document.createElement("span");
      label.className = "ss-task-label";
      label.textContent = renderTask.label ?? String(renderTask.id);
      taskEl.appendChild(label);

      const leftHandle = document.createElement("span");
      leftHandle.className = "ss-task-resize-handle ss-task-resize-start";
      const rightHandle = document.createElement("span");
      rightHandle.className = "ss-task-resize-handle ss-task-resize-end";

      taskEl.append(leftHandle, rightHandle);

      taskEl.addEventListener("mousedown", (event) => this.handleTaskMouseDown(event, task));
      taskEl.addEventListener("mouseenter", () => {
        if (this.dragState?.isDragging) {
          return;
        }
        this.hoveredTaskId = task.id;
        this.showTooltipForTask(task.id);
      });
      taskEl.addEventListener("mouseleave", () => {
        if (this.hoveredTaskId === task.id) {
          this.hoveredTaskId = null;
          this.hideTooltip();
        }
      });
      grid.appendChild(taskEl);
    }

    if (!this.dragState?.isDragging && this.hoveredTaskId !== null) {
      this.showTooltipForTask(this.hoveredTaskId);
    }
  }

  private showTooltipForTask(taskId: SchedulerTask["id"]): void {
    if (!this.options.showTooltip || this.dragState?.isDragging) {
      return;
    }
    const task = this.getTaskById(taskId);
    if (!task) {
      this.hideTooltip();
      return;
    }
    const rect = this.getTaskRect(task);
    if (!rect) {
      this.hideTooltip();
      return;
    }

    if (!this.tooltipEl) {
      const el = document.createElement("div");
      el.className = "ss-tooltip";
      this.tooltipEl = el;
      this.elements.grid.appendChild(el);
    }

    this.tooltipEl.innerHTML = this.options.renderTooltip
      ? this.options.renderTooltip(task.tooltipData)
      : this.defaultTooltip(task);
    this.tooltipEl.style.left = `${rect.x}px`;
    const top = rect.y - 4;
    this.tooltipEl.style.top = `${Math.max(top, 4)}px`;
  }

  private hideTooltip(): void {
    if (!this.tooltipEl) {
      return;
    }
    this.tooltipEl.remove();
    this.tooltipEl = null;
  }

  private defaultTooltip(task: SchedulerTask): string {
    if (task.tooltipData === undefined) {
      return `row: ${String(task.rowId)}<br/>start: ${task.startStep}<br/>steps: ${task.stepCount}`;
    }
    if (typeof task.tooltipData === "string") {
      return task.tooltipData;
    }
    return `<pre>${JSON.stringify(task.tooltipData, null, 2)}</pre>`;
  }

  private getTaskRect(task: SchedulerTask, overridePixelX?: number, overridePixelY?: number): { x: number; y: number; width: number; height: number; rowHeight: number } | null {
    const rowIndex = this.rowMetrics.findIndex((metric) => metric.rowId === task.rowId);
    if (rowIndex < 0) {
      return null;
    }
    const row = this.rowMetrics[rowIndex];
    let rawStartX: number;
    let rawEndX: number;
    if (overridePixelX !== undefined) {
      rawStartX = overridePixelX;
      rawEndX = overridePixelX + this.stepToX(task.stepCount) - this.stepToX(0);
    } else {
      rawStartX = this.stepToX(task.startStep);
      rawEndX = this.stepToX(task.startStep + task.stepCount);
    }
    const rawWidth = rawEndX - rawStartX;
    const x = rawStartX + TASK_HORIZONTAL_INSET;
    const width = Math.max(rawWidth - TASK_HORIZONTAL_INSET * 2, RESIZE_HOT_ZONE * 2);
    const y = (overridePixelY ?? row.top) + 5;
    const height = Math.max(row.height - 10, 20);
    return { x, y, width, height, rowHeight: row.height };
  }

  private stepToX(step: number): number {
    const s = clamp(step, 0, this.options.columns.length);
    return this.columnOffsets[s] ?? this.totalTimelineWidth;
  }

  private pixelToStep(pixel: number): number {
    if (pixel <= 0) {
      return 0;
    }
    if (pixel >= this.totalTimelineWidth) {
      return Math.max(this.options.columns.length - 1, 0);
    }
    for (let i = 0; i < this.options.columns.length; i += 1) {
      if (pixel < this.columnOffsets[i + 1]) {
        return i;
      }
    }
    return Math.max(this.options.columns.length - 1, 0);
  }

  private pixelToRowId(pixelY: number): SchedulerRow["id"] | null {
    if (pixelY < 0) {
      return this.rowMetrics[0]?.rowId ?? null;
    }
    let closestRowId: SchedulerRow["id"] | null = null;
    let minDistance = Infinity;
    for (const metric of this.rowMetrics) {
      const rowCenter = metric.top + metric.height / 2;
      const distance = Math.abs(pixelY - rowCenter);
      if (distance < minDistance) {
        minDistance = distance;
        closestRowId = metric.rowId;
      }
    }
    return closestRowId;
  }

  private getRowAllowTask(rowId: SchedulerRow["id"]): boolean {
    for (const metric of this.rowMetrics) {
      if (metric.rowId === rowId) {
        return metric.allowDropTask;
      }
    }
    return true;
  }

  private getTaskById(taskId: SchedulerTask["id"]): SchedulerTask | null {
    return this.tasks.find((task) => task.id === taskId) ?? null;
  }

  private handleTaskMouseDown(event: MouseEvent, task: SchedulerTask): void {
    event.preventDefault();
    const target = event.target as HTMLElement;
    let mode: DragMode = "MOVE";
    if (target.classList.contains("ss-task-resize-start")) {
      mode = "RESIZE_START";
    } else if (target.classList.contains("ss-task-resize-end")) {
      mode = "RESIZE_END";
    }

    const currentTask = this.getTaskById(task.id);
    if (!currentTask) {
      return;
    }

    const taskRect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const originalPixelX = this.stepToX(currentTask.startStep);
    const rowIndex = this.rowMetrics.findIndex((m) => m.rowId === currentTask.rowId);
    const originalPixelY = rowIndex >= 0 ? this.rowMetrics[rowIndex].top : 0;
    this.dragState = {
      taskId: task.id,
      mode,
      startClientX: event.clientX,
      startClientY: event.clientY,
      pointerOffsetPx: event.clientX - taskRect.left,
      pointerOffsetPy: event.clientY - taskRect.top,
      originalTask: deepCopy(currentTask),
      previewTask: deepCopy(currentTask),
      previewPixelX: originalPixelX,
      previewPixelY: originalPixelY,
      isDragging: false
    };
    this.hoveredTaskId = null;
    this.hideTooltip();
    this.reorderTargetRowId = null;
  }

  private handleMouseMove(event: MouseEvent): void {
    if (!this.dragState) {
      return;
    }

    const deltaX = event.clientX - this.dragState.startClientX;
    const deltaY = event.clientY - this.dragState.startClientY;

    if (!this.dragState.isDragging) {
      if (Math.abs(deltaX) <= DRAG_THRESHOLD && Math.abs(deltaY) <= DRAG_THRESHOLD) {
        return;
      }
      this.dragState.isDragging = true;
      this.hoveredTaskId = null;
      this.hideTooltip();
      if (this.dragState.mode === "RESIZE_START" || this.dragState.mode === "RESIZE_END") {
        this.options.onTaskResizeStart?.(deepCopy(this.dragState.originalTask), this.dragState.mode);
      } else {
        this.options.onTaskDragStart?.(deepCopy(this.dragState.originalTask), this.dragState.mode);
      }
    }

    if (this.dragState.mode === "MOVE" && Math.abs(deltaY) > REORDER_THRESHOLD) {
      this.dragState.mode = "REORDER";
    }

    const preview = this.computePreviewTask(event, this.dragState);
    this.dragState.previewTask = preview;

    if (this.dragState.mode === "REORDER" && preview.rowId !== this.reorderTargetRowId) {
      this.reorderTargetRowId = preview.rowId;
      this.options.onTaskReorder?.(deepCopy(preview));
    }

    this.options.onTaskDrag?.(deepCopy(preview), this.dragState.mode);
    this.render();
  }

  private computePreviewTask(event: MouseEvent, state: DragState): SchedulerTask {
    const scrollerRect = this.elements.scroller.getBoundingClientRect();
    const timelineX = this.elements.scroller.scrollLeft + (event.clientX - scrollerRect.left);
    const timelineY = this.elements.scroller.scrollTop + (event.clientY - scrollerRect.top);

    const maxStep = this.options.columns.length;
    const snapStep = this.options.snapStep;
    const minStepCount = this.options.minStepCount ?? 1;
    const maxStepCount = this.options.maxStepCount;
    const original = state.originalTask;

    const next = deepCopy(original);

    if (state.mode === "MOVE" || state.mode === "REORDER") {
      const anchoredX = timelineX - state.pointerOffsetPx;
      const anchoredY = timelineY - state.pointerOffsetPy;
      const rowHeight = this.rowMetrics.find(m => m.rowId === state.originalTask.rowId)?.height ?? 48;
      if (state.mode === "MOVE" || state.mode === "REORDER") {
        state.previewPixelX = clamp(anchoredX, 0, this.totalTimelineWidth - this.stepToX(state.originalTask.stepCount));
        state.previewPixelY = clamp(anchoredY, 0, this.totalRowsHeight - rowHeight);
      }
      next.stepCount = original.stepCount;
      next.rowId = original.rowId;

      if (!this.options.allowOverlap && state.mode !== "MOVE") {
        const direction = event.clientX >= state.startClientX ? "forward" : "backward";
        const resolvedStart = this.resolveNonOverlapStart(next, direction);
        if (resolvedStart === null) {
          return deepCopy(original);
        }
        next.startStep = resolvedStart;
      }
      return next;
    }

    if (state.mode === "RESIZE_START") {
      const cursorStep = this.pixelToStep(timelineX);
      const snappedStart = Math.round(cursorStep / snapStep) * snapStep;
      const fixedEndStep = original.startStep + original.stepCount;
      const maxStart = fixedEndStep - minStepCount;
      next.startStep = clamp(snappedStart, 0, maxStart);
      next.stepCount = fixedEndStep - next.startStep;
      if (maxStepCount !== undefined && next.stepCount > maxStepCount) {
        next.stepCount = maxStepCount;
        next.startStep = fixedEndStep - maxStepCount;
      }
      return next;
    }

    const cursorStep = this.pixelToStep(timelineX);
    const rawEnd = cursorStep + 1;
    const snappedEnd = Math.round(rawEnd / snapStep) * snapStep;
    const minEnd = original.startStep + minStepCount;
    const maxEndByColumns = maxStep;
    const maxEndByOption = maxStepCount !== undefined ? original.startStep + maxStepCount : maxEndByColumns;
    const nextEnd = clamp(snappedEnd, minEnd, Math.min(maxEndByColumns, maxEndByOption));
    next.stepCount = nextEnd - original.startStep;
    return next;
  }

  private handleMouseUp(_event: MouseEvent): void {
    if (!this.dragState) {
      return;
    }

    const state = this.dragState;
    const sourceTask = this.getTaskById(state.taskId);
    this.dragState = null;
    this.reorderTargetRowId = null;

    if (!sourceTask) {
      this.render();
      return;
    }

    if (!state.isDragging) {
      if (this.options.enableTaskClick) {
        this.options.onTaskClick?.(deepCopy(sourceTask));
      }
      this.render();
      return;
    }

    let nextTask = deepCopy(state.previewTask);
    const snapStep = this.options.snapStep;
    if (state.mode === "MOVE" || state.mode === "REORDER") {
      const rawStep = this.pixelToStep(state.previewPixelX);
      const snapped = Math.round(rawStep / snapStep) * snapStep;
      nextTask.startStep = clamp(snapped, 0, this.options.columns.length - nextTask.stepCount);
      const taskHeight = this.rowMetrics.find(m => m.rowId === state.originalTask.rowId)?.height ?? 48;
      const taskCenterY = state.previewPixelY + taskHeight / 2;
      const targetRowId = this.pixelToRowId(taskCenterY);
      if (targetRowId !== null && this.getRowAllowTask(targetRowId)) {
        nextTask.rowId = targetRowId;
      }
    }
    this.validateTask(nextTask, false);
    if (!this.options.allowOverlap && this.hasTaskOverlap(nextTask, nextTask.id)) {
      nextTask = deepCopy(state.originalTask);
    }

    const index = this.tasks.findIndex((task) => task.id === state.taskId);
    if (index < 0) {
      this.render();
      return;
    }

    const previous = deepCopy(this.tasks[index]);
    this.tasks[index] = nextTask;

    const changeType: ChangeType =
      state.mode === "RESIZE_START" || state.mode === "RESIZE_END" ? "resize" : "drag";

    if (state.mode === "RESIZE_START" || state.mode === "RESIZE_END") {
      this.options.onTaskResizeEnd?.(deepCopy(nextTask), state.mode);
    }
    this.options.onTaskDragEnd?.(deepCopy(nextTask), state.mode);

    this.render();
    this.emitDataChange(changeType, nextTask, previous);
  }

  private cancelDrag(): void {
    if (!this.dragState) {
      return;
    }
    this.dragState = null;
    this.reorderTargetRowId = null;
    this.render();
  }

  private emitDataChange(changeType: ChangeType, changedTask: SchedulerTask | null, previousState?: SchedulerTask): void {
    const payload: DataChangePayload = {
      tasks: deepCopy(this.tasks),
      changedTask: changedTask ? deepCopy(changedTask) : null,
      changeType,
      previousState: previousState ? deepCopy(previousState) : undefined
    };
    this.options.onDataChange?.(payload);
  }
}
