# Desktop mouse exclusive input: admission and field validation

The trial is off by default and limited to a GPD Win5. Launch the test
package's `YeManCC.exe` from an elevated PowerShell that sets
`$env:YMCC_DESKTOP_MOUSE_EXCLUSIVE = '1'`, after exiting the previous instance.
Use virtual gamepad Off. For JoyXoff, use only one connected Xbox controller;
its exact configured executable must already be on the normal HidHide
application allowlist. The trial does not
add a JoyXoff exemption or change the inverse mode. Restart without the
environment variable to use the normal desktop mouse path.

The desktop mouse and the virtual gamepad need the same ownership guarantees,
but they do not have the same input and return paths. Do not interpret a
successful HidHide command or a device-list match as exclusive input.

## Reusable boundary

- Reuse the input host owner, exact physical target resolution, durable
  before-hide duty and matched return/readback. Do not create a second writer.
- Pin the selected mapper source to the exact physical endpoints before writing.
  A slot number or matching VID/PID is insufficient. Do not select a virtual
  controller or hide sibling keyboard, mouse, sensor or vendor endpoints.
- Include any separately verified same-root XUSB game endpoint in the proof.
  The original HID target pair does not by itself prove XInput suppression.
- Do not use virtual START to acquire a desktop lease. It can publish a new
  endpoint. Do not use the virtual teardown's all-hidden-device sweep as the
  desktop lease's scoped return. Return only the duty acquired by that lease.
- The trial waits for a post-refresh input sample from the same physical
  XUSB route. Before enabling this by default, field validation must also prove
  that matching input is absent from an independent unlisted reader. JoyXoff
  is a separate process; confirming that it runs does not prove it can read
  the selected device.
- On an unproven read, return any acquired duty without claiming exclusivity.
  A stale result, replug or source change must not authorize the old device or
  silently transfer the lease. Virtual/SteamDeck ownership, summon, confirmed
  game, suspend, explicit Off and exit all take precedence over new acquisition.

## Field checks

Use one known physical Xbox controller, no virtual target, and a confirmed
normal HidHide allowlist. Record the exact physical HID and XUSB paths, driver
version, allowlist readback and current provider. Do not add the observer's
PowerShell executable to the allowlist. A phase label is not evidence of an
actual hide or return.

The existing read-only probe can collect slot transitions and changed control
values. It never starts or stops a provider, changes drivers, or writes HidHide:

```powershell
.\tools\xinput_physical_observation_probe.ps1 -DurationSeconds 15 -Phase baseline -OutputPath "$env:TEMP\ymcc-xinput-baseline.json"
```

Repeat with distinct output paths using `during-transition` (observer already
open), `after-hide` (fresh process), and `after-return` (fresh process). Within
each phase perform the same left-stick gesture and A/X sequence. Compare the
old reader and a fresh unlisted reader; neither an unchanged packet nor PnP
enumeration alone proves suppression. `NO_XINPUT_CONTROLLER` at baseline cannot
qualify the experiment. The collector samples XInput only; compare the Windows
behavior and the chosen provider's matching live input separately.

For the provider, hold the stick while pressing A/X on the taskbar and in a
folder. Exercise Start11 with fast motion entirely inside the menu and then
crossing its boundary. Repeat with JoyXoff and YMCC separately; test game
launch, YMCC summon, sleep/resume, Off and exit for source return. Test with
Steam and Windows Gamepad Cursor separately to avoid attributing all competing
input to either. Preserve the non-exclusive prior build as a control.
