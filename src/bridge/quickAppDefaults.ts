export const SCREEN_DOWNLOAD_PATH = 'C:\\SOFT\\YeMan\\PowerControl\\关闭屏幕切为节能.vbs';

/**
 * User-confirmed five-app baseline captured on 2026-10-07.
 * Used for new/missing configuration only: persisted arrays (including []) win.
 * Return fresh objects so callers cannot mutate the product defaults.
 */
export function createDefaultQuickApps(): { apps: Array<{ name: string; path: string }> } {
  return {
    apps: [
      { name: "此电脑", path: "C:\\Windows\\explorer.exe" },
      { name: "edge浏览器", path: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe" },
      { name: "任务管理器", path: "C:\\Windows\\System32\\Taskmgr.exe" },
      { name: "关屏下载", path: SCREEN_DOWNLOAD_PATH },
      { name: "复古键盘", path: "C:\\Windows\\system32\\osk.exe" },
    ],
  };
}

/** The native startup dispatcher resolves fixed IDs before custom files. */
export function reservedStartupId(fixed: object, id: string): boolean {
  return Object.prototype.hasOwnProperty.call(fixed, id.toLowerCase());
}

/** Separate legacy records for one executable must not grant independent launches. */
export function duplicateStartupPaths(rows: readonly { exe: string }[]): Set<string> {
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const row of rows) {
    const path = quickAppPathKey(row.exe);
    if (seen.has(path)) duplicates.add(path);
    seen.add(path);
  }
  return duplicates;
}

/** Compare shared-list paths without changing their stored spelling. */
export function quickAppPathKey(path: string): string {
  return path.trim().replace(/\//g, '\\').toLowerCase();
}
