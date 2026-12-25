import { confirmedNoticeRange, type NoticeRange } from './monitorShortcutNotice';
import type { ShortcutActionFeedback } from './shortcutActionFeedback';
import '../styles/monitorShortcutNotice.css';

const englishStates = { applied:'Applied', saved:'Saved', pending:'Pending', failed:'Failed' };
const labels = { applied: '已应用', saved: '已保存', pending: '等待确认', failed: '操作失败' };
const icons = {
  applied: 'm5 12 4 4L19 6',
  failed: 'm12 3 10 18H2L12 3zM12 9v5m0 3v.5',
  saved: 'M5 3h12l3 3v15H4V3zM8 3v6h8V3M8 21v-7h8v7',
  pending: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
};

function updateNoticeTrack(track: HTMLElement, label: string, range: NoticeRange) {
  track.setAttribute('aria-valuemin', String(range.min));
  track.setAttribute('aria-valuemax', String(range.max));
  track.setAttribute('aria-valuenow', String(range.value));
  track.setAttribute('aria-valuetext', label);
  const bar = track.firstElementChild as HTMLElement;
  bar.style.transform = 'scaleX(' + (range.value - range.min) / (range.max - range.min) + ')';
}

export function updateMonitorNoticeSlider(card: HTMLElement, feedback: ShortcutActionFeedback): boolean {
  if (card.dataset.sliderAction !== feedback.actionId) return false;
  const range = confirmedNoticeRange(feedback);
  const title = card.querySelector('.shortcut-notice-title');
  const result = card.querySelector('.shortcut-notice-result');
  const track = card.querySelector<HTMLElement>('.shortcut-notice-track');
  if (!range || !track || !result || title?.textContent !== feedback.title) return false;
  const label = feedback.value!.text;
  if (result.textContent !== label) {
    result.textContent = label;
    card.setAttribute('aria-label', feedback.title + '，' + label);
  }
  updateNoticeTrack(track, label, range);
  return true;
}

export function createMonitorNoticeCard(feedback: ShortcutActionFeedback, opacity: number): HTMLElement {
  if(feedback.actionId==='monitor.mouseMode'){
    const ns='http://www.w3.org/2000/svg', card=document.createElement('div'), icon=document.createElementNS(ns,'svg'), glyph=document.createElementNS(ns,'path'), title=document.createElement('strong');
    card.className='mouse-mode-notice';card.dataset.mouseModeNotice='';
    card.setAttribute('role','status');card.setAttribute('aria-live','polite');card.setAttribute('aria-label',feedback.title);
    icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');
    glyph.setAttribute('d',feedback.value?.text==='mouse'?'M6 10a6 6 0 0 1 12 0v4a6 6 0 0 1-12 0zm6-6v6':'M8 7h8c2 0 3 1 4 4l1 4c.5 2-1 3-2.5 2L16 15H8l-2.5 2C4 18 2.5 17 3 15l1-4c1-3 2-4 4-4zm0 3v4m-2-2h4m6 0h.01m2-2h.01');
    icon.append(glyph);
    title.textContent=feedback.title;card.append(icon,title);return card;
  }
  const range = confirmedNoticeRange(feedback);
  const compact = feedback.actionId === 'monitor.template' && feedback.state === 'applied';
  const label = feedback.value?.text ?? '';
  const ja = document.documentElement.lang === 'ja';
  const en = document.documentElement.lang === 'en';
  const japaneseStates = {applied:'適用済', saved:'保存済', pending:'確認待ち', failed:'操作失敗'};
  const status = feedback.actionId === 'app.updateReady' ? (ja ? '取得完了' : en ? 'Downloaded' : '下载完成') : (ja ? japaneseStates : en ? englishStates : labels)[feedback.state];
  const result = feedback.state === 'applied'
    ? feedback.actionId === 'display.frameRateControl' ? (ja ? '送信済' : en ? 'Sent' : '已下发') : label || status
    : status;
  const detail = range || compact ? '' : feedback.message;

  const card = document.createElement('div');
  card.className = 'shortcut-notice';
  const alert = feedback.actionId === 'monitor.cpuAlert' && feedback.origin === 'monitor';
  if (alert) card.classList.add('shortcut-notice--thermal');
  if (compact) card.classList.add('shortcut-notice--compact');
  if (range) {
    card.classList.add('shortcut-notice--adjust');
    card.dataset.sliderAction = feedback.actionId;
  }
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
  glyph.setAttribute('d', alert ? icons.failed : icons[feedback.state]);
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
    track.append(document.createElement('i'));
    updateNoticeTrack(track, label, range);
    card.append(track);
  } else if (detail) {
    const message = document.createElement('p');
    message.className = 'shortcut-notice-message';
    message.textContent = detail;
    card.append(message);
  }
  return card;
}
