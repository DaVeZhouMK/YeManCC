import { confirmedNoticeRange } from './monitorShortcutNotice';
import type { ShortcutActionFeedback } from './shortcutActionFeedback';
import '../styles/monitorShortcutNotice.css';

const labels = { applied: '已应用', saved: '已保存', pending: '等待确认', failed: '操作失败' };
const icons = {
  applied: 'm5 12 4 4L19 6',
  failed: 'm12 3 10 18H2L12 3zM12 9v5m0 3v.5',
  saved: 'M5 3h12l3 3v15H4V3zM8 3v6h8V3M8 21v-7h8v7',
  pending: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
};

export function createMonitorNoticeCard(feedback: ShortcutActionFeedback, opacity: number): HTMLElement | null {
  if (feedback.actionId === 'mouse.toggle') return null;
  const range = confirmedNoticeRange(feedback);
  const compact = feedback.actionId === 'monitor.template' && feedback.state === 'applied';
  const label = feedback.actionId === 'display.frameRateControl' && feedback.value?.number === 0 ? '不限' : feedback.value?.text ?? '';
  const status = feedback.actionId === 'app.updateReady' ? '下载完成' : labels[feedback.state];
  const result = feedback.state === 'applied' ? label || status : status;
  const detail = range || compact ? '' : feedback.message;

  const card = document.createElement('div');
  card.className = 'shortcut-notice';
  if (compact) card.classList.add('shortcut-notice--compact');
  if (range) card.classList.add('shortcut-notice--adjust');
  if (feedback.state !== 'applied') card.classList.add('shortcut-notice--attention');
  card.style.setProperty('--notice-opacity', String(opacity));
  card.setAttribute('role', 'status');
  card.setAttribute('aria-live', 'polite');
  card.setAttribute('aria-label', `${feedback.title}，${result}${detail ? '，' + detail : ''}`);
  card.dataset.feedbackState = feedback.state;

  const head = document.createElement('div');
  head.className = 'shortcut-notice-head';
  const svg = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(svg, 'svg');
  icon.setAttribute('class', 'shortcut-notice-icon');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const glyph = document.createElementNS(svg, 'path');
  glyph.setAttribute('d', icons[feedback.state]);
  icon.append(glyph);
  const title = document.createElement('strong');
  title.className = 'shortcut-notice-title';
  title.textContent = feedback.title;
  const value = document.createElement('b');
  value.className = 'shortcut-notice-result';
  value.textContent = result;
  head.append(icon, title, value);
  card.append(head);

  if (range) {
    const track = document.createElement('div');
    track.className = 'shortcut-notice-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', feedback.title);
    track.setAttribute('aria-valuemin', String(range.min));
    track.setAttribute('aria-valuemax', String(range.max));
    track.setAttribute('aria-valuenow', String(range.value));
    track.setAttribute('aria-valuetext', label);
    const bar = document.createElement('i');
    bar.style.width = `${(range.value - range.min) / (range.max - range.min) * 100}%`;
    track.append(bar);
    card.append(track);
  } else if (detail) {
    const message = document.createElement('p');
    message.className = 'shortcut-notice-message';
    message.textContent = detail;
    card.append(message);
  }
  return card;
}
