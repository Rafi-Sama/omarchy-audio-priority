import QtQuick
import QtTest
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import "Priority.js" as Priority

// The real PanelView on a plain window, over a pretend service: nothing here
// can reach an audio server. Draws every state to a picture, then works the
// panel by mouse and keyboard.
ShellRoot {
  id: root

  property int failures: 0
  property string shots: Quickshell.env("SHOTS")
  property var stubDevices: ({})

  function device(id, name, icon, via, extra) {
    return Object.assign({ id: id, node: id.split("#")[0], name: name, icon: icon, via: via, connected: true, listed: true, jack: false }, extra || {})
  }
  readonly property var gone: ({ connected: false })

  readonly property var outputs: [
    device("headset", "Studio Headphones", "headphones", "bluetooth"),
    device("card#headphones", "Headphones", "headphones", "jack", { connected: false, jack: true }),
    device("dac", "USB Desk Speakers", "speaker", "usb"),
    device("card#speaker", "Speakers", "speaker", "builtin"),
    device("hdmi", "Studio Display", "display", "display")
  ]
  readonly property var inputs: [
    device("podcast", "USB Podcast Microphone", "microphone", "usb"),
    device("headsetmic", "Studio Headphones", "headset", "bluetooth"),
    device("internal", "Internal Microphone", "microphone", "builtin"),
    device("webcam", "HD Webcam", "webcam", "usb")
  ]

  component Stub: QtObject {
    id: stub
    property bool isOutput
    property var list: Priority.emptyList()
    property var present: []
    property string inUse: ""
    property int switches: 0
    readonly property var rows: Priority.rows(list, present, inUse)
    readonly property bool overridden: Priority.overriding(list) !== ""
    function evaluate(pick, automatic) {
      var r = Priority.decide(list, { devices: present, configured: inUse, inUse: inUse, now: Date.now(), paused: service.paused, pick: pick || "", automatic: automatic === true })
      list = r.list
      if (r.target && r.target !== inUse) { inUse = r.target; switches++ }
    }
    function choose(id) { evaluate(id) }
    function automatic() { evaluate("", true) }
    function move(id, to) { list = Priority.move(list, id, to); evaluate() }
    function setNever(id, never) { list = Priority.edit(list, id, { never: never }); evaluate() }
    function forget(id) { list = Priority.forget(list, id); evaluate() }
    function rename(id, name) { list = Priority.edit(list, id, { alias: Priority.cleanText(name) }); evaluate() }
    function load(devices) {
      list = Priority.emptyList(); present = []; inUse = ""
      list = Object.assign(Priority.emptyList(), { devices: devices.map(function(d) { return { id: d.id, name: d.name, icon: d.icon, via: d.via, alias: "", never: false } }) })
      present = devices
      evaluate()
    }
  }

  QtObject {
    id: service
    property bool paused: false
    property bool available: true
    property Stub output: Stub { isOutput: true }
    property Stub input: Stub { isOutput: false }
    function setPaused(value) { paused = value; output.evaluate("", !value); input.evaluate("", !value) }
  }

  function reset() {
    service.paused = false
    service.available = true
    service.output.load(outputs)
    service.input.load(inputs)
    service.output.setNever("hdmi", true)
    service.input.setNever("webcam", true)
    view.service = service
    view.cursorActive = false
    view.cursor = ""
  }

  FloatingWindow {
    id: win
    implicitWidth: 520
    implicitHeight: 860
    color: Commons.Color.background

    BorderSurfaceFrame { id: card }
  }

  component BorderSurfaceFrame: Rectangle {
    readonly property real pad: Style.spacing.popupPadding
    property real maxHeight: Style.space(680)
    width: Style.space(400)
    height: Math.min(maxHeight, view.implicitHeight + pad * 2)
    color: Commons.Color.popups.background
    border.color: Commons.Color.popups.border
    border.width: Math.max(1, Style.space(2))
    radius: Style.cornerRadius
    LayoutMirroring.enabled: Quickshell.env("RTL") === "1"
    LayoutMirroring.childrenInherit: true
  }

  Commons.Translations { id: strings; directory: "file:PLUGIN/i18n" }

  Loader {
    id: loader
    parent: card
    anchors.fill: parent
    anchors.margins: card.pad
    Component.onCompleted: setSource("file:PLUGIN/PanelView.qml", { strings: strings, focus: true })
  }
  readonly property var view: loader.item

  TestEvent { id: events }

  function row(id) {
    function find(item) {
      if (item.target !== undefined && item.row && item.row.id === id) return item
      for (var i = 0; i < item.children.length; i++) { var hit = find(item.children[i]); if (hit) return hit }
      return null
    }
    return find(view)
  }
  function ids(direction) { return direction.list.devices.map(function(d) { return d.id }).join(" ") }
  function check(what, got, want) {
    var ok = JSON.stringify(got) === JSON.stringify(want)
    if (!ok) failures++
    console.log("RESULT " + (ok ? "ok   " : "FAIL ") + " " + what + (ok ? "" : ": got " + JSON.stringify(got) + ", want " + JSON.stringify(want)))
  }
  function key(k, modifiers) { events.keyClick(k, modifiers || Qt.NoModifier, 0) }
  function move(item, x, y) { events.mouseMove(item, x, y, 0, Qt.NoButton, Qt.NoModifier) }
  function shot(name) {
    if (!shots) return
    card.grabToImage(function(result) { result.saveToFile(shots + "/" + name + ".png") }, Qt.size(card.width * 2, card.height * 2))
  }

  property var steps: [
    function() { reset(); view.forceActiveFocus() },
    function() { shot("automatic") },
    function() { check("rows are laid out by rank", outputs.map(function(d) { return Math.round(row(d.id).y / row(d.id).section.step) }), [0, 1, 2, 3, 4]) },

    function() {
      var t = Date.now()
      loader.active = false
      loader.setSource("file:PLUGIN/PanelView.qml", { strings: strings, focus: true, service: service })
      loader.active = true
      console.log("RESULT       (panel content with 9 devices built in " + (Date.now() - t) + " ms)")
    },
    function() { reset(); view.forceActiveFocus() },

    // Keyboard
    function() { key(Qt.Key_Down); check("the first key only shows the cursor", view.cursor, "output/headset") },
    function() { shot("cursor"); key(Qt.Key_Down); key(Qt.Key_Down); key(Qt.Key_Return) },
    function() { check("Enter uses the device", [service.output.inUse, service.output.overridden], ["dac", true]); shot("manual") },
    function() { key(Qt.Key_Up, Qt.ControlModifier); check("Ctrl+Up raises it", ids(service.output), "headset dac card#headphones card#speaker hdmi") },
    function() { check("and the cursor goes along", view.cursor, "output/dac"); key(Qt.Key_N); check("N excludes", service.output.list.devices[1].never, true) },
    function() { key(Qt.Key_N); check("N again allows", service.output.list.devices[1].never, false) },
    function() { key(Qt.Key_Up); key(Qt.Key_Up); check("the way back is a stop for the cursor", view.cursor, "output/"); key(Qt.Key_Space) },
    function() { check("and works", [service.output.inUse, service.output.overridden], ["headset", false]) },
    function() { key(Qt.Key_Up); key(Qt.Key_Up); check("up to the switch", view.cursor, "pause"); key(Qt.Key_Return); check("pause", service.paused, true) },
    function() { shot("paused") },
    function() { key(Qt.Key_Return); check("resume", service.paused, false) },
    function() { for (var i = 0; i < 30; i++) key(Qt.Key_Down); check("the cursor stops at the end", view.cursor, "input/webcam") },
    function() { key(Qt.Key_X); check("X leaves a connected device alone", service.input.list.devices.length, 4) },

    // Renaming
    function() { key(Qt.Key_R) },
    function() { check("R edits the name", view.blocked, true); shot("rename"); key(Qt.Key_A, Qt.ControlModifier); key(Qt.Key_N); key(Qt.Key_X) },
    function() { key(Qt.Key_Return) },
    function() { check("Enter keeps it", [service.input.rows[3].name, view.blocked, view.activeFocus], ["nx", false, true]); key(Qt.Key_R) },
    function() { key(Qt.Key_Z); key(Qt.Key_Escape) },
    function() { check("Escape doesn't", [service.input.rows[3].name, view.blocked, view.activeFocus], ["nx", false, true]) },

    // Mouse
    function() { reset(); move(row("dac"), 60, 10) },
    function() { move(row("dac"), 90, 14); check("moving over a row puts the cursor there", view.cursor, "output/dac") },
    function() { reset() },
    function() { events.mouseClick(row("dac"), 80, 10, Qt.LeftButton, Qt.NoModifier, 0); check("click uses the device", service.output.inUse, "dac") },
    function() { events.mouseClick(row("card#headphones"), 80, 10, Qt.LeftButton, Qt.NoModifier, 0); check("but not an absent one", service.output.inUse, "dac") },
    function() { reset() },
    function() { var r = row("card#speaker"); events.mousePress(r, 80, 10, Qt.LeftButton, Qt.NoModifier, 0); for (var i = 1; i <= 10; i++) events.mouseMove(r, 80, 10 - 4 * i, 0, Qt.LeftButton, Qt.NoModifier) },
    function() { var r = row("card#speaker"); for (var i = 0; i < 12; i++) events.mouseMove(r, 80, 10 - 8, 0, Qt.LeftButton, Qt.NoModifier) },
    function() {},
    function() { var r = row("card#speaker"); check("held: the row is lifted and others make room", [r.dragging, ids(service.output), row("dac").y > 2.5 * r.section.step], [true, "headset card#headphones dac card#speaker hdmi", true]); shot("dragging") },
    function() { var r = row("card#speaker"); r.section.drag("card#speaker", 0) },
    function() { events.mouseRelease(row("card#speaker"), 80, 10, Qt.LeftButton, Qt.NoModifier, 0) },
    function() { check("dropped on top: ranked first and used", [ids(service.output), service.output.inUse], ["card#speaker headset card#headphones dac hdmi", "card#speaker".split("#")[0]]) },
    function() { check("no manual choice came of it", service.output.overridden, false) },
    function() {},
    function() { check("and it settles in its place", row("card#speaker").y, 0) },

    // A device going away during a drag
    function() { reset() },
    function() { var r = row("dac"); r.section.drag("dac", 0); service.output.present = service.output.present.filter(function(d) { return d.id !== "dac" }); service.output.evaluate() },
    function() { row("dac").section.endDrag(true); check("a device unplugged while held keeps its new rank", ids(service.output), "dac headset card#headphones card#speaker hdmi") },
    function() { view.setCursor("output/dac"); key(Qt.Key_X); check("and can now be forgotten", ids(service.output), "headset card#headphones card#speaker hdmi") },
    function() { check("its row is gone", row("dac"), null) },

    // States
    function() { reset(); service.output.load([]); service.input.load([]) },
    function() { shot("no-devices") },
    function() { reset(); service.output.load([outputs[3]]); service.input.load([inputs[2]]) },
    function() { shot("one-device") },
    function() { reset(); service.available = false; service.output.present = []; service.input.present = [] },
    function() { shot("unavailable") },
    function() { view.service = null },
    function() { shot("stopped"); key(Qt.Key_Down); key(Qt.Key_Return); check("no service: keys do nothing", view.cursor, "pause") },
    function() {
      reset()
      var card = [device("card#headphones", "Headphones", "headphones", "jack"), device("card#speaker", "Speakers", "speaker", "builtin", gone)]
      service.output.load([outputs[2], card[0], card[1], outputs[4]])
      service.output.choose("card#headphones")
      service.input.choose("internal")
      view.setCursor("input/internal")
    },
    function() { shot("jack") },
    function() {
      reset()
      var many = []
      for (var i = 0; i < 12; i++) many.push(device("d" + i, i === 1 ? "<b>Bold</b> <img src='file:///etc/hostname'> Buds" : i === 2 ? "An Extremely Long Device Name From A Manufacturer That Could Not Stop Adding Words To It Mark II" : "Output " + i, "speaker", "usb", i % 3 ? {} : gone))
      service.output.load(many)
      view.setCursor("output/d2")
    },
    function() { shot("many"); check("markup in a name is shown as text", row("d1").row.name.indexOf("<b>"), 0) },
    function() { for (var i = 0; i < 30; i++) key(Qt.Key_Down) },
    function() { shot("many-end"); var r = row("webcam"); var y = r.mapToItem(view, 0, 0).y; check("the cursor is scrolled into view", y >= 0 && y + r.height <= view.height + 1, true) },
    function() { view.opened = false; view.opened = true; check("reopening starts at the top, without a cursor", [view.cursorActive, view.cursor], [false, ""]) },
    function() { var r = row("d0"); r.section.drag("d0", view.height) ; },
    function() {}, function() {}, function() {},
    function() { var r = row("d0"); check("dragging to the edge scrolls", r.section.dragTo, 11); r.section.endDrag(true); check("to the far end", ids(service.output).split(" ").pop(), "d0") }
  ]
  property int step: 0

  Timer {
    interval: 260
    running: root.view !== null
    repeat: true
    onTriggered: {
      if (root.step >= root.steps.length) {
        console.log("RESULT done, " + root.failures + " failed")
        Qt.quit()
        return
      }
      try { root.steps[root.step++]() }
      catch (e) { root.failures++; console.log("RESULT FAIL step " + root.step + ": " + e + "\n" + e.stack) }
    }
  }
}
