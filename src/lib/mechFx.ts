export type FxRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type RobotArmAction = "place" | "sweep";

export const TASK_CREATED_FX_EVENT = "minaflow:task-created-fx";
export const ROBOT_ARM_EVENT = "minaflow:robot-arm";

function safeId(id: string): string {
  return id.replace(/["\\]/g, "");
}

export function rectOf(el: Element | null | undefined): FxRect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

export function taskSelector(taskId: string): string {
  const id = safeId(taskId);
  return `[data-mf-task-card="${id}"], [data-mf-today-task="${id}"]`;
}

export function firstTaskRect(): FxRect | null {
  return rectOf(document.querySelector("[data-mf-task-card], [data-mf-today-task]"));
}

export function taskRect(taskId: string): FxRect | null {
  return rectOf(document.querySelector(taskSelector(taskId)));
}

export function announceTaskCreatedFx(taskId?: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(TASK_CREATED_FX_EVENT, { detail: { taskId } }));
}

export function announceRobotArm(action: RobotArmAction, rect?: FxRect | null) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(ROBOT_ARM_EVENT, { detail: { action, rect: rect ?? null } }));
}
