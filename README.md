# Step Scheduler

一个灵活的甘特图/调度器组件，支持任务拖拽、调整大小、时间轴显示等功能。

## 安装

```bash
npm install step-scheduler
```

## 基本使用

```typescript
import { StepScheduler } from 'step-scheduler';
import 'step-scheduler/style.css';

const scheduler = new StepScheduler(container, {
  columns: Array.from({ length: 48 }, (_, i) => ({
    width: 52,
    header: `S${i}`
  })),
  rows: [
    { id: 'r-1', label: 'Design Team', height: 48 },
    { id: 'r-2', label: 'Frontend Team', height: 48 }
  ],
  tasks: [
    { id: 't-1', rowId: 'r-1', startStep: 2, stepCount: 6, label: 'Task 1' }
  ],
  defaultRowHeight: 48,
  snapStep: 1
});
```

## 配置参数

### SchedulerOptions

| 参数 | 类型 | 必填 | 默认值 | 说明 |
|------|------|------|--------|------|
| `columns` | `SchedulerColumn[]` | 是 | - | 时间轴列配置 |
| `rows` | `SchedulerRow[]` | 是 | - | 行配置 |
| `tasks` | `SchedulerTask[]` | 是 | - | 任务配置 |
| `defaultRowHeight` | `number` | 是 | - | 默认行高 |
| `snapStep` | `number` | 是 | - | 吸附步长 |
| `allowOverlap` | `boolean` | 否 | `false` | 是否允许任务重叠 |
| `minStepCount` | `number` | 否 | `1` | 任务最小步数 |
| `maxStepCount` | `number` | 否 | - | 任务最大步数 |
| `showTooltip` | `boolean` | 否 | `true` | 是否显示提示框 |
| `enableTaskClick` | `boolean` | 否 | `false` | 是否启用任务点击事件 |
| `rowHeaderWidth` | `number` | 否 | `180` | 行标题区域宽度 |
| `headerTitle` | `string` | 否 | `"资源"` | 头部标题文本 |
| `renderTooltip` | `(tooltipData: unknown) => string` | 否 | - | 自定义提示框渲染 |
| `onTaskClick` | `(task: SchedulerTask) => void` | 否 | - | 任务点击回调 |
| `onTaskDragStart` | `(task: SchedulerTask, mode: DragMode) => void` | 否 | - | 任务拖拽开始回调 |
| `onTaskDrag` | `(task: SchedulerTask, mode: DragMode) => void` | 否 | - | 任务拖拽中回调 |
| `onTaskDragEnd` | `(task: SchedulerTask, mode: DragMode) => void` | 否 | - | 任务拖拽结束回调 |
| `onTaskResizeStart` | `(task: SchedulerTask, mode: "RESIZE_START" \| "RESIZE_END") => void` | 否 | - | 任务调整大小开始回调 |
| `onTaskResizeEnd` | `(task: SchedulerTask, mode: "RESIZE_START" \| "RESIZE_END") => void` | 否 | - | 任务调整大小结束回调 |
| `onTaskReorder` | `(task: SchedulerTask) => void` | 否 | - | 任务跨行拖拽回调 |
| `onDataChange` | `(payload: DataChangePayload) => void` | 否 | - | 数据变化回调 |

### SchedulerColumn

```typescript
interface SchedulerColumn {
  width: number;  // 列宽度（像素）
  header?: string; // 列头显示文本
}
```

### SchedulerRow

```typescript
interface SchedulerRow {
  id: string;           // 行唯一标识
  label: string;        // 行标签
  height: number;       // 行高
  expanded?: boolean;   // 是否展开（用于有子节点的行）
  allowTask?: boolean;  // 是否允许放置任务
  allowDropTask?: boolean; // 是否允许拖拽任务到该行
  children?: SchedulerRow[]; // 子行
  style?: Record<string, string>; // 自定义样式
}
```

### SchedulerTask

```typescript
interface SchedulerTask {
  id: string;           // 任务唯一标识
  rowId: string;        // 所属行ID
  startStep: number;    // 起始步数
  stepCount: number;    // 步数（宽度）
  label?: string;       // 任务标签
  tooltipData?: unknown; // 提示框数据
  style?: {
    backgroundColor?: string;
    color?: string;
  };
}
```

### DragMode

```typescript
type DragMode = 'MOVE' | 'REORDER' | 'RESIZE_START' | 'RESIZE_END';
```

### DataChangePayload

```typescript
interface DataChangePayload {
  changeType: 'MOVE' | 'RESIZE' | 'REORDER';
  changedTask: SchedulerTask;
  previousTask: SchedulerTask;
}
```

## 功能特性

- **任务拖拽**：支持在时间轴上自由拖拽任务
- **任务调整大小**：支持从两端调整任务宽度
- **吸附功能**：拖拽时自动吸附到最近的刻度
- **跨行拖拽**：支持将任务拖拽到其他行
- **层级行**：支持多级树形结构的行
- **自定义提示框**：支持自定义任务提示框内容
- **任务点击事件**：支持任务点击回调

## 构建

```bash
npm run build
```

## 许可证

MIT
