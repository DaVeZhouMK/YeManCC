export type ThemeName = 'blue-black' | 'red-black' | 'cyberpunk';

import { getUiSetting, setUiSettings } from './uiSettings';

function readTheme(): ThemeName {
  return getUiSetting('theme');
}

export function applyTheme(theme: ThemeName): void {
  document.documentElement.dataset.theme = theme;
}

export function getTheme(): ThemeName {
  return readTheme();
}

export async function setTheme(theme: ThemeName): Promise<void> {
  await setUiSettings({ theme });
  if (readTheme() !== theme) throw new Error('主题保存回读不一致');
  applyTheme(theme);
  window.dispatchEvent(new CustomEvent('theme:changed', { detail: { theme } }));
}

applyTheme(readTheme());
window.addEventListener('ui-settings:loaded', () => applyTheme(readTheme()));
window.addEventListener('ui-settings:changed', () => applyTheme(readTheme()));
