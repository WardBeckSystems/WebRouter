# Web Router

The Ward-Beck Systems **Web Router**: the XTM's routing rack, 9 inputs × 12 outputs, and its two receivers.

| Inputs (rows) | Outputs (columns) |
|---|---|
| CH 1 Soundcard In · CH 2 Browser Tab · CH 3–6 POD-33 REF 1–4 · CH 7 Bit Buddy (ABS-1 Bit Spitter) · CH 8 Network · CH 9 MoIP | MTR 1–4 (the meter's INPUT 1–4 keys) · HW 1 Speakers · HW 2 Cue/HP · MXL67-1 Repeater (5.1) · MXL67-2 POD-33 1 kHz (5.1) · MXL67-3 POD-33 400 / 100 Hz (5.1) · MXL67-4 Bit Spitter (5.1) · MXL67-5 Network loop out · MXL67-6 MoIP loop out |

One input per output: a crosspoint replaces the output's source; OFF (under the output's last crosspoint) empties it, Ctrl+Z puts it back. Every crosspoint is a
button; one that cannot be made is a ghost (`canRoute()`). Without the TAP only CH 1 / CH 2 to the meters and
speakers remain (the other rows and columns are hidden). MXL67-2 / -3 take only a POD-33 row, MXL67-4 only the Bit Buddy, each loop out only its own receiver; a
loopback sound card input never feeds HW 1 / HW 2, a receiver on the TAP's own stream never goes out again.
HW 1 and HW 2 have no grid column: their M475As (Monitoring rack, `monitorLinks()`) choose the input.

## The rack

Only modules (3U); each output module's two key columns are staggered 5 px up / 5 px down:

| Module | |
|---|---|
| **RX-8** + **MP8** (was M498), two modules | INPUTS: a two-line red dot-matrix screen per input, its name, then what feeds it (the device, the tab's title, the tone and level, the pattern, the stream; a longer one scrolls); the MP8's VUs in a zigzag from screw to screw, overlapping, each with the input's yellow alias on its bezel, its wire curving back to its row of crosspoints. A row whose stream has more than two channels shows a bar per channel (5.1 / 7.1 / 7.1.4 named by speaker). A failed receiver row goes red, the TAP's message its tooltip |
| Output modules | two outputs to a module: the first's VU at the top, the second's at the bottom, their crosspoints side by side. The MXL67 meters show a bar per channel of the flow they send. MXL67-3's name switches 400 / 100 Hz; an MXL67 tag opens its transmitter |
| HW OUT | the hardware grid (`hw-outputs.ts`): TAP outputs and hardware inputs down, every sound card output across, each crosspoint a PipeWire loopback. Hidden in the rack (every output has its M475A) |

Every VU has a green PHASE needle (L/R correlation). Click an input's strip or meter to play it on the meters.

**Receivers** (`mountReceivers()`, the XTM's receivers view): CH 8 Network and CH 9 MoIP. Each listens to one
stream: an announced AES67 / RAVENNA / SAP session, any MXL audio flow of any domain (grouped by domain, with the
writer's age; ● METER = on the meters, ⇄ ROUTED = the other receiver's), an address : port, or a pasted SDP. Its
eye (radar screen), then its **AMS-81** fold-down to stereo as four pair modules (1/2 … 7/8): a pan, a fader with its
channel's meter beside it, CH ON. Presets A–D (tap recalls, hold 0.7 s stores the stream, faders, CH ONs and pans)
and Lo/Ro. A fault shows as two lines of big yellow blinking dot matrix (`setDotAlarm`).

Rest the pointer on any control for its API call (the XTM's API card); a crosspoint in the page gives its console
call, e.g. `xtmWebRouter.toggleCrosspoint(row, col)`.

## Files

| File | |
|---|---|
| `src/web-router.ts` | the router: the grid and its wires, routing, receivers' and AMS-81s' state, POD-33 / Bit Buddy state, metering, TAP polling; calls the module files |
| `src/m498.ts` | **RX-8 + MP8** INPUTS (two modules): each input's screen and meter, line 2 of its screen, the screens fanned to their VUs |
| `src/output-module.ts` | an **output module** (two outputs): its meters, tags and names, head and foot, the crosspoints |
| `src/receiver.ts` | a **receiver**'s module (presets, stream picker, hand-entered stream, eye, pair keys) and its picker's list |
| `src/ams81.ts` | the **AMS-81** pair modules: P&G fader, Elma pan knob, CH ON; their keys and mix as drawn and handled, their API card |
| `src/hw-outputs.ts` | **HW OUT**: the module and its grid (`/api/hw`) |
| `src/kit.ts` | shared: `INPUTS`, `OUTPUTS`, `RECEIVERS`, `MXL_FLOW`, the row and column numbers the modules agree on |
| `src/vu-meter.ts` | the strip VU (L black, R red, PHASE green), or the host's meter art in miniature |
| `src/types.ts` | `WebRouterAudio`, `WebRouterOptions`, `Pod33Config`, `BitBuddyConfig`, `RouterLink` |
| `src/web-router.css` | layout; theme rules live in the XTM's `css/themes/<theme>.css` |
| `src/index.ts` | exports `WebRouter`, `INPUTS`, `OUTPUTS`, `RECEIVERS`, `MXL_FLOW` (other racks offer the router's outputs by these flow names) and the VU helpers |

## Use

```ts
import { WebRouter } from './WebRouter/src';
import './WebRouter/src/web-router.css';

const router = new WebRouter(document.getElementById('routingStage')!, {
  audio,                                  // engine implementing WebRouterAudio
  daemonUrl: 'http://localhost:8467',     // the Ward-Beck Audio Tap (default)
  onFlowHint, onOpenFlow, onOpenReceivers, onMeterInput, onPlayFlow, meterArt,
}).mount();
router.mountReceivers(receiversEl, drawEye, meters);
new MonitorView(el, { links: router.monitorLinks() });

// every animation frame:
router.render({ vuDb: [left, right], phaseCorrelation });
```

`render()` and the receivers' meters and eyes run only while on screen.

Public: `mount()`, `mountReceivers()`, `mountHardware()`, `monitorLinks()`, `render()`, `refresh()`,
`toggleCrosspoint(row, col)`, `canRoute()`, `selectInput(i)`, `markInput(i)`, `routeToSpeakers(i)`,
`setMeterInputs()`, `applyPreset(name)` (`broadcast`, `pod33`, `bitbuddy`, `all`), `setSpeakerLevel(v)`,
`setSoundCard(id)`, `setReceiver(row, stream)`, `setPod33(on)`, `setPod33Config()`, `setPod33Output(n, patch)`,
`playPod33Output(n)`, `refToneMeter(host, n)`, `setBitBuddy(on)`, `setBitBuddyConfig()`, `setBitBuddyFile()`,
`transmitterNames()`, `routedFrom()`, `onChange(cb)`, `setAudio()`, `destroy()`.

The router imports three helpers from the XTM (`src/views/xtm/lib/dot-name.ts`, `src/app/api-hover.ts`,
`src/modules/visible-loop.ts`), so it builds only as the XTM's submodule.

## Audio Tap endpoints

The [Ward-Beck Audio Tap](https://github.com/WardBeckSystems/Ward-Beck-Audio-Tap) (Rust) does the audio. Without it
the router is the tab and the sound card only.

| Endpoint | |
|---|---|
| `GET` / `POST /api/bitbuddy`, `POST /api/bitbuddy/file` | the one shared Bit Buddy (polled every 1.5 s) and its looped file |
| `POST /api/test_tone` | the POD-33 output being played |
| `POST /api/mxl/low_tone` | MXL67-3 at 400 or 100 Hz |
| `GET` / `POST /api/aes67` | the transmitters; their names and `routed_from` (SDP `i=`) follow what is routed into them |
| `GET /api/aoip/multicast`, `GET /api/status` | the streams a receiver can pick: SAP sessions, every MXL audio flow |
| `GET` / `POST /api/receiver`, `GET` / `POST /api/ams81` | the two receivers and their AMS-81s |
| `GET /api/testpoint` | what is on the meters |
| `GET /api/mxl/rings?bins=60` | each input's and output's own level, every channel |
| `POST /api/force_speakers` | `routeToSpeakers()` |
| `GET` / `POST /api/hw` | the HW OUT grid |

## Used by

- [XTM.WBSps.ca](https://github.com/WardBeckSystems/XTM.WBSps.ca): the `WebRouter/` submodule, the **routing** view
  in the footer's OUTPUTS drop-up and the **receivers** view in INPUTS.

Test procedure and link check: [TEST.md](TEST.md).

---

© 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the [Apache License 2.0](LICENSE). Ward-Beck Systems is a trademark ([Ward-Beck.ca](https://ward-beck.ca)).
