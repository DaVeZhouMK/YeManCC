import { japaneseLabels } from './japanese'
import { englishLabels } from './english'

const prefixes: Record<string, string> = {
  '总库登记': 'Listed keys', '实体按键': 'Physical keys', '可识别操作': 'Actions',
  '本页当前模式曾收到': 'Detected in this mode', 'RTSS 下发失败': 'RTSS dispatch failed',
}
function clause(text: string): string | undefined {
  const labels = englishLabels()
  if (labels[text]) return labels[text]
  if (!/[一-龥]/.test(text)) return text
  const power = /^(最大|TDP 目标|当前写入回执|本次 TDP 写入回执|预计占用) ([\d.]+) (W|GB)$/.exec(text)
  if (power) {
    const title = power[1] === '最大' ? 'Max' : power[1] === '预计占用' ? 'Estimated' :
      power[1] === 'TDP 目标' ? 'TDP target' : 'Write acknowledged'
    return title + ' ' + power[2] + ' ' + power[3]
  }
  const saving = /^(.+) · 允许下探 ([\d.]+%)$/.exec(text)
  if (saving && labels[saving[1]]) return labels[saving[1]] + ' · up to ' + saving[2] + ' lower'
  const side = /^当前供电为 (AC|DC)，此侧参数仅保存$/.exec(text)
  if (side) return 'Using ' + side[1] + '. Settings for the other power source saved only'
  const invalid = /^TDP 源数据异常，按界面目标 ([\d.]+) W 慢速校对$/.exec(text)
  if (invalid) return 'Invalid TDP data. Slowly reconciling to ' + invalid[1] + ' W'
  const keys = /^(总库登记|实体按键|可识别操作|本页当前模式曾收到|RTSS 下发失败)：([^。；]+)$/.exec(text)
  if (keys) return prefixes[keys[1]] + ': ' + keys[2].replace(/、/g, ', ')
  if (/^已收到 \d+\/\d+$/.test(text)) return text.replace('已收到', 'Detected')
  if (/^\d+\/\d+ 键已接入$/.test(text)) return text.replace('键已接入', 'ready')
  const supply = /^(插电（AC）和电池（DC）|插电（AC）|电池（DC）)(?:配置为|：保存为)「([^」]+)」(，由 Windows 决定)?$/.exec(text)
  if (supply && labels[supply[2]]) return labels[supply[1]] + ': ' + labels[supply[2]] +
    (supply[3] ? '. Windows selects the sleep mode' : '')
  const group = /^(.+) (\d+)核\/(\d+)线程$/.exec(text)
  if (group) return (labels[group[1]] || group[1]) + ' ' + group[2] + 'C/' + group[3] + 'T'
}

// Native receipts combine independently varying sentences. Keep free-form key names
// and error text intact, and leave unrelated strings to the regular label lookup.
export function englishStatus(text: string): string | undefined {
  const count = /^已屏蔽 (\d+|—) 项$/.exec(text)
  if (count) return 'Blocked: ' + (count[1] === '—' ? '—' : Number(count[1]).toLocaleString('en-US'))
  const page = /^第 (\d+\/\d+) 页 · 共 (\d+) 条$/.exec(text)
  if (page) return 'Page ' + page[1] + ' · ' + page[2] + ' total'
  if (/^\d+ (小时|分|秒)( \d+ (分|秒))?$/.test(text))
    return text.replace('小时','h').replace('分','min').replace('秒','s')
  const heat = /^已达到 (\d+) °C 阈值(?:，(外部保护|热保护)降频已触发)?。$/.exec(text)
  if (heat) return 'Reached ' + heat[1] + ' °C.' + (!heat[2] ? '' : heat[2] === '热保护' ? ' Thermal throttling active.' : ' External throttling active.')
  const version = /^(v[\w.+-]+) 已下载并校验，可前往设置 → 更新安装并重启$/.exec(text)
  if (version) return version[1] + ' verified. Install and restart in Settings → Updates.'
  if (text.startsWith('发现新版本 ')) return 'Update available: ' + text.slice(6)
  const running = /^检测到游戏正在运行：(.+)。(手动更新将继续，安装时 YMCC 会重启|手动检查将继续|后台更新已暂停，退出游戏后自动继续)。$/.exec(text)
  if (running) return 'Game running: ' + running[1] + '. ' + englishLabels()[running[2]]
  if (text.startsWith('手动检查：服务器最新版本 ')) return text.replace('手动检查：服务器最新版本 ', 'Latest version: ')
  if (text.endsWith('未确认完成，请检查当前状态后重试。')) return 'Action unconfirmed. Check the status and retry.'
  const attempt = /^正在(下载|校验)更新包（第\s*(\d+)\s*次尝试）$/.exec(text)
  if (attempt) return (attempt[1] === '下载' ? 'Downloading' : 'Verifying') + ' (attempt ' + attempt[2] + ')'
  const error = /^(稍后自动重试：)?(检查失败|下载失败|更新失败|清理未完成|读取失败|读取黑白名单失败|无法开始更新)：(.+)$/s.exec(text)
  if (error) {
    const labels = englishLabels()
    const detail = error[3] === 'Background update paused for game activity' ? 'Game active' :
      error[3] === 'Background update paused after cache cleanup' ? 'Paused after cache cleanup' :
      labels[error[3]] || error[3].replace(/^下载失败，已尝试 (\d+) 次：/, 'After $1 attempts: ')
    return (labels[error[2]] || 'Failed') + ': ' + detail + (error[1] ? ' · Will retry' : '')
  }
  const failed = /^下载失败，已尝试 (\d+) 次：(.+)$/s.exec(text)
  if (failed) return 'Download failed after ' + failed[1] + ' attempts: ' + failed[2]
  const retry = /^稍后自动重试：(.+)$/s.exec(text)
  if (retry) return 'Will retry: ' + (englishLabels()[retry[1]] || retry[1])
  if (/^未能读取野蛮电源设置（错误 .+）$/.test(text)) {
    const code = text.split('错误 ')[1].slice(0,-1)
    return 'Cannot read power settings' + (code === 'undefined' ? '' : ' (' + code + ')')
  }
  let match = /^CCD(?: · )?(全部|\d+)(?:（已保存）| (待确认|失败|未知))?$/.exec(text)
  if (match) {
    const name = match[1] === '全部' ? 'All' : match[1]
    const state = match[2] === '待确认' ? 'Pending' : match[2] === '失败' ? 'Failed' : match[2] ? 'Unknown' : text.endsWith('（已保存）') ? 'Saved' : ''
    return 'CCD · ' + name + (state ? ' (' + state + ')' : '')
  }
  match = /^(\d+) 个逻辑处理器$/.exec(text)
  if (match) return match[1] + ' logical processors'
  match = /^(当前目标|当前设置|当前)：(\d+%)(（已接受）)?$/.exec(text)
  if (match) return (match[1] === '当前目标' ? 'Target: ' : 'Current: ') + match[2] + (match[3] ? ' (accepted)' : '')
  match = /^(v[\w.+-]+) 已下载并校验，可在更新页安装$/.exec(text)
  if (match) return match[1] + ' verified. Install from Updates.'
  match = /^USB\/IP 的 UDE 驱动文件已匹配 HIDM 配套 ([\d.]+)，系统应用仍登记 ([\d.]+)。已保留旧程序，未执行卸载；这不证明内核已加载该文件或虚拟手柄可用。$/.exec(text)
  if (match) return 'UDE matches HIDM ' + match[1] + '. Windows still lists ' + match[2] + '. The old app was kept. This does not confirm the driver is loaded or the virtual controller is ready.'

  const direct = clause(text)
  if (direct !== undefined || !/[。；]/.test(text)) return direct
  const sentences = text.split('。')
  const output: string[] = []
  for (const sentence of sentences) {
    if (!sentence) continue
    const full = clause(sentence)
    if (full !== undefined) { output.push(full); continue }
    const parts = sentence.split('；').map(clause)
    if (parts.includes(undefined)) return undefined
    output.push(parts.join('; '))
  }
  return output.join('. ') + (text.endsWith('。') ? '.' : '')
}

// Localize complete labels first; preserve identifiers, paths and numeric readings.
function japaneseText(value:string) {
  const labels=japaneseLabels(), key=value.trim()
  const exact=labels[key]
  if (exact) return value.replace(key,()=>exact)
  if (/[/\\].*\.[a-z0-9]{2,5}$/i.test(key)) return value
  const heat=/^已达到 (\d+) °C 阈值(?:，(外部保护|热保护)降频已触发)?。$/.exec(key)
  if(heat) return heat[1]+' °C 到達'+(!heat[2]?'':heat[2]==='热保护'?'・熱保護による周波数低下':'・外部保護による周波数低下')
  return value.replace(/^已屏蔽 ([\d—]+) 项$/, '遮断済 $1 件')
    .replace(/^已应用 ([\d.]+)× 游戏变速$/, '速度 $1× 適用済')
    .replace(/允许下探 ([\d.]+%)/g, '最大 $1 低減')
    .replace(/(\d+)核\/(\d+)线程/g, '$1C/$2T')
    .replace(/^TDP 目标 /, '目標 TDP ')
    .replace(/^未能读取野蛮电源设置（错误 (.+?)）$/, (_,code)=>'電源設定を取得できません'+(code==='undefined'?'':'（'+code+'）'))
    .replace(/预计占用/g, '推定使用量')

    .replace(/^第 (\d+\/\d+) 页 · 共 (\d+) 条$/, '$1 頁 · 全 $2 件')
    .replace(/^(v[\w.+-]+) 已下载并校验，可前往设置 → 更新安装并重启$/, '$1 検証済。設定 → 更新から導入・再起動できます。')
    .replace(/^(\d+) 个逻辑处理器$/, '論理 CPU $1 個')
    .replace(/^(\d+) 台已连接$/, '$1 台接続済')
    .replace(/^(\d+) 分钟$/, '$1 分')
    .replace(/^(\d+) 小时/, '$1 時間')
    .replace(/^最大 ([\d.]+) W$/, '最大 $1 W')
    .replace(/^(\d+) 个游戏$/, '$1 本')
    .replace(/^(\d+) 个动作$/, '操作 $1 件')
    .replace(/^(.*?)（已保存）$/, '$1（保存済）')
    .split(/( · |：|；|。|\n)/).map(part=>labels[part] || part.replace(/[\u3400-\u9fff]+/g,word=>labels[word]||word)).join('').replace(/，/g, '、')
}

// Shared by Vue and the inert notification renderer, after receipt validation.
export function presentationText<T>(value: T, english: boolean | 'ja'): T | string {
  if (typeof value !== 'string' || !/[\u3400-\u9fff]/.test(value) || !english) return value
  if (english==='ja') return japaneseText(value)
  const labels = englishLabels()
  const clean = value.trim()
  if (labels[clean]) return value.replace(clean, () => labels[clean])
  if (/[/\\].*\.[a-z0-9]{2,5}$/i.test(clean) && !/^(稍后自动重试|检查失败|下载失败|更新失败|清理未完成)：/.test(clean)) return value
  const status = englishStatus(clean)
  if (status !== undefined) return value.replace(clean, () => status)
  return value.replace(/[\u3400-\u9fff]+/g, word => labels[word] || word)
}
