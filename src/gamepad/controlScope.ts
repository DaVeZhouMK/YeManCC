import type { SpatialMeasurements } from './spatial';

function hasVisibleBounds(el: HTMLElement, measurements?: SpatialMeasurements): boolean {
  const style = measurements ? measurements.style(el) : getComputedStyle(el);
  if (style.display === 'none' || style.visibility !== 'visible') return false;
  const rect = measurements ? measurements.rect(el) : el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

// New Teleport overlays are appended after any modal still leaving the DOM.
export function topGamepadModal(root: Document | ShadowRoot, measurements?: SpatialMeasurements): HTMLElement | null {
  const modals = root.querySelectorAll<HTMLElement>('[data-gp-modal]');
  for (let i = modals.length - 1; i >= 0; --i) {
    if (hasVisibleBounds(modals[i], measurements)) return modals[i];
  }
  return null;
}

export function isControlAvailable(el: HTMLElement, measurements?: SpatialMeasurements): boolean {
  if (el.matches(':disabled') || el.closest('[aria-disabled="true"], [aria-hidden="true"], [hidden], [inert]')) return false;
  const closedDetails = el.closest('details:not([open])');
  if (closedDetails && !(el.tagName === 'SUMMARY' && el.parentElement === closedDetails)) return false;
  // A submenu can still have dimensions during its leave transition.
  const body = el.closest('[data-gp-game-rules-body], [data-gp-custom-body], [data-gp-timeout-body]');
  if (body && body.closest<HTMLElement>('[data-gp-expanded]')?.dataset.gpExpanded !== 'true') return false;
  return hasVisibleBounds(el, measurements);
}

export function isGamepadFocusCandidate(el: HTMLElement, measurements?: SpatialMeasurements): boolean {
  return !el.closest('[data-gp-ignore]') && isControlAvailable(el, measurements);
}

export const GAMEPAD_DROPDOWN_MENU = '[role="listbox"][data-gp-dropdown-menu]';
const EXPANDED_TRIGGER = '[data-gp-dropdown][aria-expanded="true"][aria-haspopup="listbox"][aria-controls]';

export function ownedDropdownMenu(trigger: HTMLElement, modal: HTMLElement | null, measurements?: SpatialMeasurements): HTMLElement | null {
  if ((modal && !modal.contains(trigger)) || !trigger.matches(EXPANDED_TRIGGER) || !isGamepadFocusCandidate(trigger, measurements)) return null;
  const root = trigger.getRootNode() as Document | ShadowRoot;
  const menu = root.getElementById(trigger.getAttribute('aria-controls') ?? '');
  return menu?.matches(GAMEPAD_DROPDOWN_MENU) && isGamepadFocusCandidate(menu, measurements) ? menu : null;
}

export function openGamepadDropdown(modal: HTMLElement | null, measurements?: SpatialMeasurements, root: Document | ShadowRoot = document) {
  const active = root.activeElement;
  let first: { trigger: HTMLElement; menu: HTMLElement } | null = null;
  for (const trigger of (modal ?? root).querySelectorAll<HTMLElement>(EXPANDED_TRIGGER)) {
    const menu = ownedDropdownMenu(trigger, modal, measurements);
    if (!menu) continue;
    if (active === trigger || menu.contains(active)) return { trigger, menu };
    first ??= { trigger, menu };
  }
  return first;
}

export function gamepadTargetInCurrentLayer(target: HTMLElement, knownModal?: HTMLElement | null): boolean {
  if (!target.isConnected) return false;
  const root = target.getRootNode() as Document | ShadowRoot;
  const modal = knownModal === undefined ? topGamepadModal(root) : knownModal;
  const menu = target.closest(GAMEPAD_DROPDOWN_MENU);
  if (!menu && modal && (target === modal || !modal.contains(target))) return false;
  const openMenu = openGamepadDropdown(modal, undefined, root)?.menu ?? null;
  return menu === openMenu && target !== menu;
}
