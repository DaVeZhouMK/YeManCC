// Section-scoped INI edits: Layout keys in unrelated sections are not touched.
export function rtssIniValue(text: string, section: string, key: string, requireUnique: boolean | 'reject-duplicates' = false): string | null {
  let active = false;
  let value: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const header = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (header) { active = header[1].toLowerCase() === section.toLowerCase(); continue; }
    if (!active) continue;
    const item = line.match(/^\s*([^=;#]+?)\s*=(.*)$/);
    if (item && item[1].toLowerCase() === key.toLowerCase()) {
      if (!requireUnique) return item[2].trim();
      if (value !== null) {
        if (requireUnique === 'reject-duplicates') throw new Error(`RTSS [${section}] ${key} 键重复`);
        // Other strict callers use their existing invalid-value handling.
        return '';
      }
      value = item[2].trim();
    }
  }
  return value;
}
export function setRtssIniValue(text: string, section: string, key: string, value: string): string {
  const lines = text.split(/\r?\n/);
  let active = false, foundSection = false, inserted = false;
  const out: string[] = [];
  for (const line of lines) {
    const header = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (header) {
      if (active && !inserted) { out.push(`${key}=${value}`); inserted = true; }
      active = header[1].toLowerCase() === section.toLowerCase();
      foundSection ||= active;
    }
    const item = active && line.match(/^\s*([^=;#]+?)\s*=/);
    if (item && item[1].toLowerCase() === key.toLowerCase()) {
      if (!inserted) { out.push(`${key}=${value}`); inserted = true; }
    } else out.push(line);
  }
  if (!foundSection) out.push(`[${section}]`);
  if (!inserted) out.push(`${key}=${value}`);
  return out.join('\r\n');
}

export const RTSS_OSD_VISIBLE = 1;
export function inspectRtssSharedFlags(text: string): number | null | 'invalid' {
  let active = false;
  let flags: number | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      const close = line.indexOf(']');
      const name = line.slice(1, close < 0 ? undefined : close).toLowerCase();
      if (close !== line.length - 1 || !name.trim()) return 'invalid';
      if (name !== 'shared' && name.trim() === 'shared') return 'invalid';
      active = name === 'shared';
      continue;
    }
    if (!active) continue;
    const item = raw.match(/^\s*([^=;#]+?)\s*=(.*)$/);
    if (item?.[1].toLowerCase() !== 'flags') continue;
    const value = item[2].trim();
    if (flags !== null || !/^[0-9a-f]{1,8}$/i.test(value)) return 'invalid';
    flags = Number.parseInt(value, 16);
  }
  return flags;
}
export function readRtssSharedFlags(text: string): number | null {
  const flags = inspectRtssSharedFlags(text);
  return flags === 'invalid' ? null : flags;
}
