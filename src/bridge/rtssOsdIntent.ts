// A new explicit OSD enable supersedes cleanup for the previous OSD, even
// when the enable originates outside the custom HUD editor.
let intent = {};
export function beginRtssOsdEnable(): void { intent = {}; }
export function captureRtssOsdIntent(): () => boolean {
  const captured = intent;
  return () => intent === captured;
}
