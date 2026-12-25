import { shallowRef } from 'vue'
import { presentationText } from '../../src/locale/status'

declare const SP_REACT: any
declare const DFL: any

type Translation = boolean | 'ja'
const hudLanguage = shallowRef<Translation>(false)
export function monitorLocale() {
  return hudLanguage.value === 'ja' ? 'ja' : hudLanguage.value ? 'en' : 'zh-CN'
}
export function uiText<T>(value:T) { return presentationText(value,hudLanguage.value) }

const listeners = new Set<(value:Translation)=>void>()
export function setDeckyLanguage(lang:'en'|'ja'|'zh-CN') {
  const next = lang==='ja' ? 'ja' : lang === 'en'
  if (next === hudLanguage.value) return

  hudLanguage.value = next
  for (const notify of listeners) notify(next)
}
export function useDeckyLanguage() {
  const [, update] = SP_REACT.useState(hudLanguage.value)
  SP_REACT.useLayoutEffect(() => {
    listeners.add(update)
    update(hudLanguage.value)
    return () => { listeners.delete(update) }
  }, [])
}

function text(value:unknown) {
  return typeof value === 'string' ? uiText(value) : value
}

// Scoped JSX factory, not a Steam/React patch. Never translate control IDs,
// selected values, application names, tracks, game titles or device names.
export function localizedElement(type:any, props:any, ...children:any[]) {
  if (hudLanguage.value && type !== 'style' && type !== 'bdi' && props?.className !== 'music-title' &&
      !(props?.className === 'ymcc-profile-game' && props.title)) {
    for (const key of ['label','selectedLabel','title','aria-label','placeholder','description']) {
      if (typeof props?.[key] !== 'string') continue
      const translated = text(props[key])
      if (translated !== props[key]) props = {...props,[key]:translated}
    }
    if (Array.isArray(props?.rgOptions) && type === DFL.DropdownItem)
      props = {...props,rgOptions:props.rgOptions.map((o:any)=>({...o,label:text(o.label)}))}
    for (let i=0; i<children.length; ++i) children[i]=text(children[i])
  }
  return SP_REACT.createElement(type, props, ...children)
}