import { getPolicyGame, isPolicyGameCurrent } from './gamePolicyTarget';

// Presentation only: never start or await detection from a manual action.
export function updateGameNotice(manual?: 'check' | 'install'): string {
  const target = isPolicyGameCurrent() ? getPolicyGame() : null;
  if (!target?.pid) return '';
  const name = target.name?.trim().slice(0, 64) || `PID ${target.pid}`;
  const action = manual === 'install' ? '手动更新将继续，安装时 YMCC 会重启'
    : manual === 'check' ? '手动检查将继续' : '后台更新已暂停，退出游戏后自动继续';
  return `检测到游戏正在运行：${name}。${action}。`;
}
