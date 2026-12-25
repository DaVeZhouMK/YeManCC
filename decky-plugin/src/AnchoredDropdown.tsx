/** @jsx localizedElement */
import { localizedElement } from './language';
// Steam's gamepad DropDownMenu renderer ignores desktop positioning and opens a
// centered modal. Keep its native trigger, but expand native Focusable options
// in the same QAM row. No popup, portal, global patch or second focus tree.
import type { Choice } from './mirrorClient';
declare const SP_REACT: any;
declare const DFL: any;
const React = SP_REACT;
export function AnchoredDropdown(props:{fallbackFocus?:any; label: any; selectedOption: string; selectedLabel?: string; rgOptions: Choice[]; disabled: boolean;
  opened: boolean; onMenuWillOpen: (show: () => void) => boolean; onCancel: () => void; onChange: (choice: Choice) => void }) {
  const Focusable=DFL.Focusable??props.fallbackFocus;
  const root = React.useRef(null), trigger = React.useRef(null), wasOpen = React.useRef(false);
  const latest = React.useRef(props); latest.current = props;
  const lifetime=React.useRef({active:true}),cycle=React.useRef({opened:props.opened,consumed:false});
  if(cycle.current.opened!==props.opened)cycle.current={opened:props.opened,consumed:false};
  const owned=cycle.current;
  React.useEffect(()=>{lifetime.current.active=true;return()=>{lifetime.current.active=false;};},[]);
  const select=(data:string)=>{
    const current=latest.current;
    if(!lifetime.current.active||cycle.current!==owned||owned.consumed||!current.opened||current.disabled)return;
    const choice=current.rgOptions.find(option=>option.data===data&&!option.disabled);
    if(!choice)return;
    // Native A and mouse click can reach the same activation before React
    // commits the closing state. A menu opening admits at most one selection.
    owned.consumed=true;current.onChange(choice);
  };
  const cancel = (event?: any, owner = props) => { event?.stopPropagation?.(); event?.preventDefault?.(); owner.onCancel(); return true; };
  // Registered while closed, so Steam can cancel even before the conditional
  // options join its native focus tree. The stable callback reads current props.
  const nativeCancel = React.useRef((event?: any) => latest.current.opened ? cancel(event, latest.current) : false);
  // A selected speed menu closes while its trigger is disabled. Return focus
  // once that same trigger becomes available, without another timer or popup.
  const returnFocus = React.useRef(false);
  React.useEffect(() => {
    if (props.opened) {
      returnFocus.current = false;
      const selected = root.current?.querySelector('[role="option"][aria-selected="true"]:not([aria-disabled="true"])');
      (selected || root.current?.querySelector('[role="option"]:not([aria-disabled="true"])'))?.focus();
    } else {
      if (wasOpen.current) returnFocus.current = true;
      if (returnFocus.current && !props.disabled) {
        trigger.current?.element?.focus();
        returnFocus.current = false;
      }
    }
    wasOpen.current = props.opened;
  }, [props.opened, props.disabled]);
  const keys = (event: any) => {
    if (!props.opened) return;
    if (event.key === 'Escape') { cancel(event); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const options = Array.from(root.current?.querySelectorAll('[role="option"]:not([aria-disabled="true"])') || []) as HTMLElement[];
    const current = options.indexOf(root.current?.ownerDocument?.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (current + (event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length;
    options[next]?.focus(); event.preventDefault(); event.stopPropagation();
  };
  // A status (e.g. no speed session) may have no corresponding menu action.
  // Only the native trigger sees that label; focus and selection use rgOptions.
  let triggerOptions = props.rgOptions;
  if (props.selectedLabel) {
    const selected = { data: props.selectedOption, label: props.selectedLabel };
    const index = triggerOptions.findIndex(option => option.data === selected.data);
    triggerOptions = triggerOptions.slice();
    if (index < 0) triggerOptions.push(selected);
    else triggerOptions[index] = { ...triggerOptions[index], label: selected.label };
  }
  return <Focusable ref={root} className="ymcc-anchored-dropdown" data-ymcc-menu-owner="native-scope"
    focusable={false} flow-children="column" onCancel={nativeCancel.current} onKeyDownCapture={keys}>
    <DFL.DropdownItem label={props.label} selectedOption={props.selectedOption} rgOptions={triggerOptions}
      // The native dropdown already highlights its trigger. Avoid a second
      // focus background around the label and trigger, especially in core pairs.
      highlightOnFocus={false}
      controlled={true} childrenContainerWidth="max" bottomSeparator="none" disabled={props.disabled}
      dropDownControlRef={trigger} onMenuWillOpen={() => {
        if(!lifetime.current.active||cycle.current!==owned||latest.current.disabled)return false;
        if(latest.current.opened)latest.current.onCancel();else latest.current.onMenuWillOpen(()=>{});
        return false;
      }}
      // The native popup is intercepted above. Only this opening's visible
      // inline options can select; late native callbacks cannot open and write.
      onChange={(option: Choice) => select(option?.data)} />
    {props.opened && <Focusable className="ymcc-anchored-options" role="listbox" aria-label="方案选项"
      flow-children="column" focusable={false} onCancel={cancel}>
      {props.rgOptions.map(option => <Focusable key={option.data} role="option" aria-selected={option.data === props.selectedOption}
        aria-disabled={!!option.disabled} focusable={!option.disabled} preferredFocus={option.data === props.selectedOption && !option.disabled}
        className="ymcc-anchored-option" onActivate={() => select(option.data)}>
        {option.label}
      </Focusable>)}
      <Focusable role="button" className="ymcc-anchored-option ymcc-anchored-cancel" focusable={true} onActivate={cancel}>取消</Focusable>
    </Focusable>}
  </Focusable>;
}
