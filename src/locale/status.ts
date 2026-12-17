import english from './en.json'

const labels: Record<string, string> = english
const prefixes: Record<string, string> = {
  '总库登记': 'Listed keys', '实体按键': 'Physical keys', '可识别操作': 'Actions',
  '本页当前模式曾收到': 'Detected in this mode', 'RTSS 下发失败': 'RTSS dispatch failed',
}
function clause(text: string): string | undefined {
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
