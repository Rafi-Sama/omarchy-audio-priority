# Audio Priority

An [Omarchy](https://omarchy.org) shell plugin that always uses your best connected audio device. Rank your outputs and microphones once; when something is plugged in or unplugged, sound moves to the best one that is there.

![The panel in a dark and a light theme, with a device picked by hand on the right](preview.png)

- **Two rankings**, one for outputs and one for microphones, so headphones can win as an output without taking over from a better microphone.
- **Your own choice wins**, whether you make it here, in Omarchy's audio panel or anywhere else.
- **Never automatic** for devices you only want to pick yourself, such as a monitor's speakers.
- **Headphones in the jack** rank separately from the laptop's own speakers, when the sound card reports them.
- Everything by mouse or by keyboard, in your theme, on any side of the screen.

## Install

```bash
omarchy plugin add https://github.com/Rafi-Sama/omarchy-audio-priority --enable
```

Your current devices are ranked first, so nothing changes until you reorder the list or connect something.

## Use

Click the bar icon, which shows the kind of output in use. Right-click it to pause or resume.

| To | Mouse | Keyboard |
|---|---|---|
| Change the ranking | Drag a row | `Ctrl`+`↑` / `Ctrl`+`↓` |
| Use a device now | Click a connected row | `Enter` |
| Go back to the ranking | **Use ranking** | `↑` to the button, `Enter` |
| Rename a device | Pencil | `R` |
| Never use it automatically | Crossed circle | `N` |
| Forget a device that is gone | Cross | `X` or `Delete` |
| Pause automatic switching | The switch, or right-click the bar icon | `↑` to the switch, `Enter` |

To open the panel from a key binding, use this command:

```bash
omarchy shell io.github.rafi-sama.audio-priority toggle
```

### When you pick a device by hand

**A device you pick by hand stays in use until it disconnects, or until a higher-ranked device is newly connected.**

- The panel says when a device was picked by hand, and **Use ranking** goes back.
- A device that is back within five seconds doesn't count as disconnected or newly connected. Bluetooth headsets drop out for a moment when a call switches their microphone on.
- New devices join at the bottom, so they never take over. Headphones in a jack join just above the speakers of the same card.
- When only never-automatic devices are left, nothing is switched and the system decides.

## Requirements

Omarchy 4.6 with the PipeWire setup it ships. Nothing else is needed, and the plugin never uses the network.

## Limitations

- **Jacks** rank separately only on sound cards that report what is plugged in. On other cards, headphones and speakers are one device.
- **Monitors** count as connected as soon as their audio link is there, even when they have no speakers. Mark those as never automatic.
- **Two identical USB devices** without serial numbers can swap places when they are plugged in in a different order. Renaming and ranking then apply to the port order, not to the device.
- **Changing a sound card's profile**, for example from stereo to surround, makes it a new device in the list. Bluetooth profiles don't have this problem.
- **Virtual microphones** from apps aren't listed, but stay in use if you pick one elsewhere.
- **Apps that choose their own device** keep it. Audio Priority sets the system default.
- Don't run it next to another plugin or script that also sets the default device; each would take the other's changes for yours.

## Troubleshooting

**Sound went to the wrong device.** Open the panel. If it says you picked a device by hand, click **Use ranking**. If it says paused, turn the switch on.

**One app doesn't follow.** It probably has its own output setting. Set that to the default device.

**"The audio server isn't answering."** The plugin keeps trying and continues by itself. `wpctl status` shows whether PipeWire is running.

**Start over.** Disable the plugin, delete the file below, and enable the plugin.

## Remove

```bash
omarchy plugin remove io.github.rafi-sama.audio-priority
rm ~/.local/state/omarchy/audio-priority.json*
```

The first command is enough to make it stop: audio goes on as the system decides. The second deletes the rankings. They hold device names and, for Bluetooth, addresses; only you can read the file and it never leaves your computer.

## Development

| File | What it does |
|---|---|
| `Priority.js` | Every decision, as pure functions: ranking, manual choices, reading devices, the saved file |
| `Service.qml` | Listens to PipeWire, asks `Priority.js`, sets the default, saves |
| `BarWidget.qml` | The bar icon and its popup |
| `PanelView.qml`, `DeviceList.qml`, `DeviceRow.qml` | The panel |

```bash
tests/run.sh      # everything, in under a minute; -v shows the details
tests/panel.sh ~/pictures   # saves a picture of every panel state; THEME=nord and RTL=1 change the look
```

The tests never touch your own audio. They start a private PipeWire without hardware and stop if they would reach another one. They need Node.js on top of what Omarchy ships.

## Thanks

No code was taken from other plugins, but these shaped the idea: [Sound Switcher](https://github.com/solkkku/omarchy-audio-switcher) (dragging to reorder, returning to a device when it is back), [Advanced Audio Control](https://github.com/luoshuu/omarchy-audio-control) (your own names for devices) and [Advanced Bluetooth Audio](https://github.com/luoshuu/omarchy-bluetooth-audio) (saying clearly what happens on connect). They do things this one doesn't, such as volumes and profiles.

[MIT](LICENSE)
