import { parse } from 'vue/compiler-sfc'

// Compile presentation slots only. Component props and values used by business logic stay intact.
export function localizedTemplate(source: string, id: string) {
  if (!id.endsWith('.vue') || !id.replace(/\\/g, '/').includes('/src/')) return
  const { template, scriptSetup } = parse(source, {filename:id}).descriptor
  if (!template?.ast || !scriptSetup) return
  const edits: [number, number, string][] = []
  function visit(node: any) {
    const {start, end} = node.loc
    if (node.type === 2 && /[\u3400-\u9fff]/.test(node.content)) {
      edits.push([start.offset,end.offset,'{{ ymccLabel('+JSON.stringify(node.content)+') }}'])
    } else if (node.type === 5) {
      const expr = node.content.loc.source
      if (!/(?:launchDisplayName|gameName|gameTitle|fileName|appName|processName|customName|\.path\b|\.exe\b)/i.test(expr))
        edits.push([start.offset,end.offset,'{{ ymccLabel(('+expr+')) }}'])
    } else if (node.type === 1) {
      for (const prop of node.props) {
        if (node.tagType !== 0 && !['SwitchControl','component','Toggle','Slider'].includes(node.tag)) continue
        if (node.tagType !== 0 && !['title','aria-label'].includes(prop.arg?.content || prop.name)) continue
        if (prop.type === 7 && prop.name === 'bind' && prop.exp && /^(aria-label|title|placeholder|alt)$/.test(prop.arg?.content)) {
          const { start, end, source } = prop.exp.loc
          edits.push([start.offset, end.offset, 'ymccLabel((' + source + '))'])
        }
        if (prop.type === 6 && /^(aria-label|title|placeholder|alt)$/.test(prop.name) && /[\u3400-\u9fff]/.test(prop.value?.content || '')) {
          const quoted = JSON.stringify(prop.value.content).replace(/&/g,'&amp;').replace(/"/g,'&quot;')
          edits.push([prop.loc.start.offset,prop.loc.end.offset,':'+prop.name+'="ymccLabel('+quoted+')"'])
        }
      }
      node.children.forEach(visit)
    }
  }
  template.ast.children.forEach(visit)
  if (!edits.length) return
  const at = scriptSetup.loc.start.offset
  edits.push([at,at,"\nimport { uiText as ymccLabel } from '@/locale/render';\n"])
  for (const [from,to,text] of edits.sort((a,b)=>b[0]-a[0]))
    source = source.slice(0,from) + text + source.slice(to)
  return source
}

export const textSizes = {
  postcssPlugin:'ymcc-type',
  Once(root:any) {
    root.walkDecls((d:any)=>{
      if (d.prop !== 'font-size' && !d.prop.endsWith('-font-size') && d.prop !== 'font') return
      if (/icon|glyph|symbol|chart-node|axis-label/i.test(d.parent.selector || '')) return
      // Only plain text sizes opt into the panel's inherited floor. Keep
      // compound expressions, unit conversions and out-of-panel HUDs intact.
      const px = d.prop === 'font-size' && /^(\d*\.?\d+)px$/.exec(d.value)
      const scaled = d.value.replace(/(\d*\.?\d+)px/, 'calc($1px * var(--text-factor,1))')
      d.value = px && Number(px[1]) >= 8 && Number(px[1]) < 14
        ? 'max(var(--panel-text-min, 0px), ' + scaled + ')'
        : scaled
    })
  }
}
