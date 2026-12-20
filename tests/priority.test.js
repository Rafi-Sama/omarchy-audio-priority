// Unit and randomised tests of Priority.js. Run: node --test tests/
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

// Load the QML library the way QML does, minus its pragma.
const source = fs.readFileSync(path.join(__dirname, "../Priority.js"), "utf8").replace(/^\.pragma library/, "")
const loaded = { exports: {} }
new Function("module", source)(loaded)
const P = loaded.exports

const dev = (id, extra = {}) => ({
  id, node: id.split("#")[0], name: id, icon: "speaker", via: "usb", connected: true, listed: true, jack: false, ...extra,
})

// A machine with one audio direction: it keeps the list, the system default
// and the clock, and runs decide() as Service.qml does.
class Machine {
  constructor(ranking = [], options = {}) {
    this.list = P.emptyList()
    this.list.devices = ranking.map(id => ({ id, name: id, icon: "speaker", via: "usb", alias: "", never: (options.never || []).includes(id) }))
    this.present = new Map()
    this.configured = ""
    this.now = 1_000_000
    this.paused = false
    this.switches = 0
  }
  run(pick = "", automatic = false) {
    const devices = [...this.present.values()]
    const configured = devices.some(d => d.node === this.configured) ? this.configured : ""
    const result = P.decide(this.list, { devices, configured, inUse: configured, now: this.now, paused: this.paused, pick, automatic })
    this.list = result.list
    if (result.target && result.target !== configured) { this.configured = result.target; this.switches++ }
    return this
  }
  put(...ids) { for (const id of ids) this.present.set(typeof id === "string" ? id : id.id, typeof id === "string" ? dev(id) : id); return this }
  take(...ids) { for (const id of ids) this.present.delete(id); return this }
  connect(...ids) { return this.wait(10_000).put(...ids).run() }
  disconnect(...ids) { return this.wait(10_000).take(...ids).run() }
  wait(ms) { this.now += ms; return this }
  // Somebody else sets the system default.
  external(node) { this.configured = node; return this.run() }
  pick(id) { return this.run(id) }
  is(id, manual = "") {
    assert.equal(this.configured, id)
    assert.equal(P.overriding(this.list), manual)
    return this
  }
}

const order = m => m.list.devices.map(d => d.id).join(" ")
const ABC = () => new Machine(["Headset", "Speakers", "Monitor"], { never: ["Monitor"] })

test("worked examples from the brief", () => {
  const m = ABC().connect("Speakers").is("Speakers")
  m.connect("Headset").is("Headset")
  m.disconnect("Headset").is("Speakers")
  m.connect("Monitor").is("Speakers")
  m.external("Monitor").is("Monitor", "Monitor")
  m.connect("Headset").is("Headset")
  m.external("Speakers").is("Speakers", "Speakers")
  m.wait(60_000).run().is("Speakers", "Speakers")
  m.disconnect("Speakers").is("Headset")
  m.disconnect("Headset")
  const before = m.switches
  m.wait(10_000).run()
  assert.equal(m.switches, before, "only Monitor is left: nothing is forced")
})

test("every order of connecting and disconnecting ends on the best device", () => {
  const ids = ["A", "B", "C", "D"]
  const permute = xs => xs.length < 2 ? [xs] : xs.flatMap((x, i) => permute(xs.toSpliced(i, 1)).map(p => [x, ...p]))
  for (const come of permute(ids)) for (const go of permute(ids)) {
    const m = new Machine(ids)
    for (const id of come) {
      m.connect(id)
      m.is(ids.find(x => m.present.has(x)))
    }
    for (const id of go.slice(0, 3)) {
      m.disconnect(id)
      m.is(ids.find(x => m.present.has(x)))
    }
  }
})

test("several devices at once", () => {
  const m = new Machine(["A", "B", "C"]).connect("C")
  m.connect("A", "B").is("A")
  m.wait(10_000).take("A").put("B").run().is("B")
  m.wait(10_000).take("B").put("A").run().is("A")
  m.disconnect("A", "C")
  m.connect("C", "B").is("B")
})

test("a manual choice survives everything that isn't a reason to end it", () => {
  const m = new Machine(["A", "B", "C", "D"], { never: ["B"] }).connect("A", "C").pick("C").is("C", "C")
  m.connect("D").is("C", "C")                 // lower ranked
  m.connect("B").is("C", "C")                 // higher, but never automatic
  m.connect("New").is("C", "C")               // unknown
  m.disconnect("A").is("C")                   // a higher one leaves: C is the best now
  m.wait(800).put("A").run().is("C", "C")     // and was only flapping
  m.disconnect("D").is("C", "C")
  m.list = P.move(m.list, "D", 0)
  m.run().is("C", "C")                        // reordering
  m.disconnect("A").is("C")
  m.connect("A").is("A")                      // higher and newly connected
})

test("picking the best device by hand is the same as automatic", () => {
  const m = new Machine(["A", "B"]).connect("A", "B").pick("B").is("B", "B").pick("A").is("A")
  m.external("B").is("B", "B").external("A").is("A")
})

test("a choice made while another device connects wins over it", () => {
  const m = new Machine(["A", "B", "C"]).connect("B", "C")
  m.wait(10_000).put("A").external("C").is("C", "C")
  m.wait(10_000).run().is("C", "C")
})

test("reordering is followed once the manual choice isn't in the way", () => {
  const m = new Machine(["A", "B", "C"]).connect("A", "B", "C").pick("B").is("B", "B")
  m.disconnect("A").is("B")   // the best one now, so nothing is overridden
  m.list = P.move(m.list, "C", 0)
  m.run().is("C")
})

test("excluded devices are used only by hand", () => {
  const m = new Machine(["A", "B"], { never: ["A"] }).connect("A", "B").is("B")
  m.pick("A").is("A", "A").disconnect("A").is("B").connect("A").is("B")
})

test("flapping: back within five seconds never left", () => {
  const m = new Machine(["A", "B"]).connect("A", "B").pick("B").is("B", "B")
  for (let i = 0; i < 5; i++) {
    m.take("B").run().is("A")
    m.wait(800).put("B").run().is("B", "B")
  }
  // The same for a higher-ranked device: its return is not "newly connected".
  m.take("A").run().is("B").wait(4000).put("A").run().is("B", "B")
  m.take("A").run().wait(6000).put("A").run().is("A")
  // Gone for longer, the manual choice has ended.
  m.pick("B").take("B").run().wait(6000).put("B").run().is("A")
})

test("a flapping headset never causes more than one switch per change", () => {
  const m = new Machine(["BT", "S"]).connect("S", "BT")
  const start = m.switches
  for (let i = 0; i < 20; i++) m.wait(200).take("BT").run().run().wait(200).put("BT").run().run()
  assert.equal(m.switches - start, 40)
})

test("all devices gone and back, as when the audio server restarts", () => {
  const m = new Machine(["A", "B", "C"]).connect("A", "B", "C").pick("B").is("B", "B")
  m.take("A", "B", "C").wait(1000).run()
  m.configured = ""
  // They return one at a time, however long the server was down.
  m.wait(600_000).put("C").run()
  m.wait(300).put("A").run()
  m.wait(300).put("B").run().is("B", "B")
})

test("starting with an empty graph does nothing and keeps the list", () => {
  const m = new Machine(["A", "B"])
  m.run().run()
  assert.equal(m.switches, 0)
  assert.equal(order(m), "A B")
  m.put("B").run().is("B").wait(200).put("A").run().is("A")
})

test("a manual choice survives a restart of the shell", () => {
  const m = new Machine(["A", "B"]).connect("A", "B").pick("B")
  const state = P.parseState(P.serialize({ paused: false, output: m.list, input: P.emptyList() }))
  m.list = state.output
  m.wait(60_000).run().is("B", "B")
})

test("a default changed while the plugin was off counts as a choice", () => {
  const m = new Machine(["A", "B"]).connect("A", "B").is("A")
  m.wait(60_000).external("B").is("B", "B")
})

test("our own change coming back is not a manual choice", () => {
  const m = new Machine(["A", "B"]).connect("B").connect("A").is("A")
  m.run().run().is("A")
})

test("paused: nothing is switched, lists stay current, resuming applies the ranking", () => {
  const m = new Machine(["A", "B"]).connect("B").is("B")
  m.paused = true
  m.connect("A").is("B").connect("New").is("B")
  assert.equal(order(m), "A B New")
  m.pick("New").is("New", "New")
  m.paused = false
  m.run("", true).is("A")
})

test("back to automatic wins even over a choice not noticed yet", () => {
  const m = new Machine(["A", "B"]).connect("A", "B")
  m.configured = "B"
  m.run("", true).is("A").run().is("A")
})

test("first run keeps the device in use, whatever else is there", () => {
  const m = new Machine()
  m.configured = "B"
  m.put("A", "B", "C").run().is("B")
  assert.equal(m.switches, 0)
  assert.equal(order(m), "B A C")
  // Nothing configured: the device really in use goes first.
  const { list, target } = P.decide(P.emptyList(), { devices: [dev("A"), dev("B")], configured: "", inUse: "B", now: 0, paused: false, pick: "" })
  assert.equal(list.devices[0].id, "B")
  assert.equal(target, "B")
})

test("unknown devices join last and don't take over", () => {
  const m = new Machine(["A", "B"]).connect("B").connect("New").is("B")
  assert.equal(order(m), "A B New")
  m.disconnect("B").is("New")
})

test("an unlisted effect source picked by hand stays until it goes", () => {
  const m = new Machine(["A"]).connect("A").put(dev("effect", { listed: false })).external("effect").is("effect", "effect")
  m.connect("New").is("effect", "effect")
  assert.equal(order(m), "A New")
  m.disconnect("effect").is("A")
})

// ---- Jacks: speakers and headphones on one card ----

const jack = (active, node = "card") => [
  dev(node + "#speaker", { connected: active === "speaker" }),
  dev(node + "#headphones", { connected: active === "headphones", jack: true }),
]

test("headphones join above the speakers of their own card", () => {
  const m = new Machine()
  m.configured = "card"
  m.put("hdmi", ...jack("speaker")).run()
  assert.equal(order(m), "card#headphones card#speaker hdmi")
  m.wait(10_000).put(...jack("headphones")).run().is("card")
  assert.equal(m.switches, 0, "same node, so nothing to set")
})

test("a monitor can rank between the headphone jack and the speakers", () => {
  const m = new Machine(["card#headphones", "hdmi", "card#speaker"])
  m.connect("hdmi", ...jack("speaker")).is("hdmi")
  m.connect(...jack("headphones")).is("card")
  m.connect(...jack("speaker")).is("hdmi")
})

test("speakers silenced by headphones say so", () => {
  const list = new Machine(["card#speaker", "card#headphones", "gone"]).list
  assert.deepEqual(P.rows(list, jack("headphones"), "card").map(r => [r.inUse, r.silenced]), [[false, true], [true, false], [false, false]])
  assert.deepEqual(P.rows(list, jack("speaker"), "card").map(r => r.silenced), [false, false, false])
})

test("a hand-picked card stays picked when headphones go into it", () => {
  const m = new Machine(["dac", "card#headphones", "card#speaker"]).connect("dac", ...jack("speaker"))
  m.pick("card#speaker").is("card", "card#speaker")
  m.connect(...jack("headphones")).is("card", "card#headphones")
  m.connect(...jack("speaker")).is("card", "card#speaker")
  m.disconnect("card#speaker", "card#headphones").is("dac")
})

// ---- Edits and rows ----

test("move, rename, exclude, forget", () => {
  let { list } = new Machine(["A", "B", "C"])
  const ids = l => l.devices.map(d => d.id).join("")
  assert.equal(ids(P.move(list, "C", 0)), "CAB")
  assert.equal(ids(P.move(list, "A", 99)), "BCA")
  assert.equal(ids(P.move(list, "A", -5)), "ABC")
  assert.equal(P.move(list, "missing", 0), list)
  assert.equal(P.edit(list, "B", { alias: "Desk" }).devices[1].alias, "Desk")
  assert.equal(ids(P.forget(list, "B")), "AC")
  assert.equal(ids(list), "ABC", "edits never change the list they are given")
})

test("rows number identical devices and mark what is in use", () => {
  const list = new Machine(["usb", "usb.2", "old"]).list
  list.devices[0].name = list.devices[1].name = "Desk Speaker"
  const rows = P.rows(list, [dev("usb"), dev("usb.2")], "usb.2")
  assert.deepEqual(rows.map(r => r.name), ["Desk Speaker", "Desk Speaker (2)", "old"])
  assert.deepEqual(rows.map(r => r.inUse), [false, true, false])
  assert.deepEqual(rows.map(r => r.forgettable), [false, false, true])
})

test("the list is bounded, and present devices are never dropped", () => {
  const m = new Machine(Array.from({ length: P.MAX_DEVICES }, (_, i) => "old" + i)).connect("A", "B")
  assert.equal(m.list.devices.length, P.MAX_DEVICES)
  assert.ok(order(m).endsWith("old97 A B"))
})

// ---- Reading the machine ----

const fixture = JSON.stringify(require("./devices.json"))

test("parses real listings: jacks, HDMI, USB, Bluetooth, virtual, monitors", () => {
  const all = P.parseDevices(fixture, true)
  const by = id => all.find(d => d.id === id)
  const card = "alsa_output.pci-0000_00_1f.3.analog-stereo"
  assert.equal(by(card + "#analog-output-speaker").name, "Speakers")
  assert.equal(by(card + "#analog-output-speaker").connected, true)
  assert.equal(by(card + "#analog-output-headphones").connected, false)
  assert.equal(by(card + "#analog-output-headphones").icon, "headphones")
  assert.equal(by(card + "#analog-output-headphones").via, "jack")
  const hdmi = by("alsa_output.pci-0000_01_00.1.hdmi-stereo")
  assert.deepEqual([hdmi.name, hdmi.icon, hdmi.via, hdmi.connected], ["Example Monitor", "display", "display", false])
  const usb = by("alsa_output.usb-Example_Headset-00.analog-stereo")
  assert.deepEqual([usb.name, usb.icon, usb.via, usb.connected], ["Example Headset", "headset", "usb", true])
  const bt = by("bluetooth:00_00_5E_00_53_01")
  assert.deepEqual([bt.icon, bt.via, bt.node], ["headphones", "bluetooth", "bluez_output.00_00_5E_00_53_01.1"])
  assert.equal(bt.name, "Caf\u00e9 <b>Buds</b>")
  assert.equal(by("combined").via, "virtual")
  assert.equal(by("auto_null"), undefined)
})

test("microphones leave out monitors and mark effect sources unlisted", () => {
  const source = (name, extra) => ({ name, description: name, monitor_source: "", ports: [], properties: { "device.api": "alsa" }, ...extra })
  const all = P.parseDevices(JSON.stringify([
    source("sink.monitor", { monitor_source: "sink" }),
    source("alsa_input.usb-Mic"),
    source("alsa_input.usb-Cam", { properties: { "device.api": "alsa", "device.form_factor": "webcam" } }),
    source("rnnoise_source", { properties: { "media.class": "Audio/Source/Virtual" } }),
    source("bluez_input.00:00:5E:00:53:01", { properties: { "node.virtual": "false" } }),
  ]), false)
  assert.deepEqual(all.map(d => [d.id, d.listed, d.icon]), [
    ["alsa_input.usb-Mic", true, "microphone"],
    ["alsa_input.usb-Cam", true, "webcam"],
    ["rnnoise_source", false, "microphone"],
    ["bluetooth:00_00_5E_00_53_01", true, "microphone"],
  ])
})

test("a Bluetooth profile change keeps the identity", () => {
  const id = name => P.parseDevices(JSON.stringify([{ name, ports: [], properties: {} }]), true)[0].id
  const same = ["bluez_output.00_00_5E_00_53_01.1", "bluez_output.00_00_5E_00_53_01.a2dp-sink",
                "bluez_output.00_00_5e_00_53_01.headset-head-unit", "bluez_output.00:00:5E:00:53:01"]
  assert.equal(new Set(same.map(id)).size, 1)
})

test("unreadable listings give null, odd entries are skipped", () => {
  for (const bad of ["", "{", "{}", "null", "Connection failure", " ".repeat(P.MAX_LISTING_BYTES + 1)]) assert.equal(P.parseDevices(bad, true), null)
  assert.equal(P.parseDevices(null, true), null)
  assert.deepEqual(P.parseDevices('[null, 3, {}, {"name": 4}]', true), [])
  assert.deepEqual(P.parseDevices('[{"name":"s1","properties":null,"ports":[null, 3]}]', true).map(d => d.id), ["s1"])
})

test("listing parsing enforces byte, node, device, and port limits", () => {
  const manyNodes = Array.from({ length: P.MAX_LISTING_NODES + 50 }, (_, i) => ({
    name: `node_${i}`, description: `Node ${i}`, ports: [], properties: { "device.api": "alsa" }
  }))
  const parsedNodes = P.parseDevices(JSON.stringify(manyNodes), true)
  assert.equal(parsedNodes.length, P.MAX_DEVICES)

  const paddedNodes = [
    ...Array.from({ length: P.MAX_LISTING_NODES }, (_, i) => ({
      name: `sink_${i}`, monitor_source: `sink_${i}`, ports: [], properties: { "device.api": "alsa" }
    })),
    { name: "after_limit", ports: [], properties: { "device.api": "alsa" } }
  ]
  assert.deepEqual(P.parseDevices(JSON.stringify(paddedNodes), false), [])

  const manyPorts = Array.from({ length: P.MAX_NODE_PORTS + 20 }, (_, i) => ({
    name: `port_${i}`, description: `Port ${i}`, availability: i === 0 ? "available" : "not available"
  }))
  const parsedPorts = P.parseDevices(JSON.stringify([{
    name: "card", description: "Card", active_port: "port_0", ports: manyPorts, properties: { "device.api": "alsa", "device.bus": "pci" }
  }]), true)
  assert.equal(parsedPorts.length, P.MAX_NODE_PORTS)

  // Empty or overly long node/port names are rejected cleanly.
  assert.deepEqual(P.parseDevices(JSON.stringify([
    { name: "", ports: [], properties: {} },
    { name: "x".repeat(513), ports: [], properties: {} },
  ]), true), [])
  const badPorts = P.parseDevices(JSON.stringify([{
    name: "card2", description: "Card 2",
    ports: [
      { name: "", availability: "available" },
      { name: "y".repeat(513), availability: "available" },
      { name: 123, availability: "available" },
      { name: "ok_1", description: "OK 1", availability: "available" },
      { name: "ok_2", description: "OK 2", availability: "not available" }
    ],
    active_port: "ok_1",
    properties: { "device.api": "alsa", "device.bus": "pci" }
  }]), true)
  assert.deepEqual(badPorts.map(d => d.id), ["card2#ok_1", "card2#ok_2"])

  // Exact MAX_LISTING_BYTES valid JSON is accepted; MAX_LISTING_BYTES + 1 is rejected.
  const exact = "[]" + " ".repeat(P.MAX_LISTING_BYTES - 2)
  assert.deepEqual(P.parseDevices(exact, true), [])
  assert.equal(P.parseDevices(exact + " ", true), null)

  // Thousands of tiny empty nodes / ports under MAX_LISTING_BYTES remain fast and bounded.
  const tinyNodes = JSON.stringify(Array.from({ length: 10000 }, () => ({})))
  assert.ok(tinyNodes.length < P.MAX_LISTING_BYTES)
  assert.deepEqual(P.parseDevices(tinyNodes, true), [])
  const tinyPorts = JSON.stringify([{ name: "p", ports: Array.from({ length: 10000 }, () => ({})), properties: { "device.api": "alsa" } }])
  assert.ok(tinyPorts.length < P.MAX_LISTING_BYTES)
  assert.deepEqual(P.parseDevices(tinyPorts, true).map(d => d.id), ["p"])
})

test("device names are cleaned and bounded", () => {
  assert.equal(P.cleanText("a\u0000b\n\tc \u202Eevil\u2028"), "a b c evil")
  assert.equal(P.cleanText("x".repeat(5000)).length, 120)
  assert.equal(P.cleanText(null), "")
})

// ---- Remembering ----

test("state survives a round trip", () => {
  const m = new Machine(["A", "B"], { never: ["B"] }).connect("A", "B").pick("B")
  m.list = { ...P.edit(m.list, "A", { alias: "Desk" }), gone: {} }
  const state = { paused: true, output: m.list, input: P.emptyList() }
  assert.deepEqual(P.parseState(P.serialize(state)), state)

  const multiState = { paused: false, output: m.list, input: P.emptyList(), multiOutput: ["A", "B"] }
  assert.deepEqual(P.parseState(P.serialize(multiState)), multiState)

  const cleaned = P.parseState(JSON.stringify({
    version: 1, output: {}, input: {},
    multiOutput: ["A", 123, "", "A", "B"]
  }))
  assert.deepEqual(cleaned.multiOutput, ["A", "B"])
})

test("damaged state is refused, odd parts of good state are dropped", () => {
  for (const bad of ["", "{", "[]", "null", "{}", '{"version":1}', '{"version":2,"output":{},"input":{}}', " ".repeat(2_000_000)])
    assert.equal(P.parseState(bad), null)
  const { output, paused } = P.parseState(JSON.stringify({
    version: 1, paused: "yes", input: {},
    output: { manual: 7, connected: [1, "A"], gone: "x", devices: [
      null, { id: 3 }, { id: "A", name: null, icon: "<img>", via: "x", never: "yes", extra: 1 }, { id: "A" },
      ...Array.from({ length: 500 }, (_, i) => ({ id: "d" + i })) ] },
  }))
  assert.equal(paused, false)
  assert.deepEqual(output.devices[0], { id: "A", name: "A", icon: "speaker", via: "other", alias: "", never: false })
  assert.ok(output.devices.length <= P.MAX_DEVICES)
  assert.deepEqual([output.manual, output.connected], ["", ["A"]])
})

// ---- Rules that must always hold ----

test("randomised: the rules hold over 200,000 steps", () => {
  let seed = Number(process.env.SEED || 20261218)
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n }
  const ids = ["A", "B", "C", "D", "E", "F"]
  let overridden = 0, manualSteps = 0
  for (let run = 0; run < 400; run++) {
    const m = new Machine(ids.slice(0, 4), { never: ids.filter(() => random(5) === 0) })
    // When each device was last there, as an independent record of the rule.
    const last = {}
    let outage = null
    for (let step = 0; step < 500; step++) {
      const before = { manual: m.list.manual, overriding: P.overriding(m.list), ids: new Set(m.present.keys()) }
      let picked = ""
      m.wait([50, 800, 4000, 6000, 60_000][random(5)])
      const here = [...m.present.keys()]
      const action = random(12)
      if (action < 4) m.put(ids[random(6)])
      else if (action < 8) m.take(ids[random(6)])
      else if (action === 8) { m.put(ids[random(6)]); m.take(ids[random(6)]) }
      else if (action === 9 && here.length) picked = here[random(here.length)]
      else if (action === 10) m.list = P.move(m.list, ids[random(6)], random(6))
      else if (action === 11) m.list = P.edit(m.list, ids[random(6)], { never: random(3) === 0 })
      for (const id of before.ids) if (!m.present.has(id)) last[id] = m.now
      const external = picked && random(2)
      if (external) m.configured = picked
      const switches = m.switches
      m.run(external ? "" : picked)

      const where = `run ${run} step ${step}`
      if (m.present.size === 0) { assert.equal(m.switches, switches, where); Object.keys(last).forEach(id => delete last[id]); outage ??= before.ids; continue }
      // Whatever an outage took is only noticed missing once something is back.
      for (const id of outage ?? []) if (!m.present.has(id)) last[id] = m.now; else delete last[id]
      const was = outage ?? before.ids
      const seen = { ...last }
      outage = null
      const record = id => m.list.devices.find(d => d.id === id)
      // The chosen device is always connected.
      if (m.switches !== switches || m.list.manual && m.present.has(m.list.manual)) assert.ok(m.present.has(m.configured), where)
      // An excluded device is never chosen automatically.
      if (m.switches !== switches && !picked && m.configured !== m.list.manual) assert.ok(!record(m.configured).never, where)
      // Automatic means the best one.
      const best = m.list.devices.find(d => !d.never && m.present.has(d.id))
      if (best && !m.present.has(m.list.manual)) assert.equal(m.configured, best.id, where)
      // A pick is always honoured.
      if (picked) assert.equal(m.configured, picked, where)
      // The same input again never switches or changes anything.
      const frozen = JSON.stringify(m.list), count = m.switches
      m.run()
      assert.equal(m.switches, count, where)
      assert.equal(JSON.stringify(m.list), frozen, where)
      // A manual choice ends only for a qualifying reason.
      if (before.manual && !picked) {
        manualSteps++
        if (m.list.manual !== before.manual) {
          overridden++
          const rank = id => m.list.devices.findIndex(d => d.id === id)
          const left = !before.ids.has(before.manual) || !m.present.has(before.manual)
          const higher = [...m.present.keys()].some(id => !was.has(id) && !record(id).never && rank(id) < rank(before.manual)
            && !(seen[id] !== undefined && m.now - seen[id] <= P.RETURN_MS))
          const edited = action >= 10 // and nothing was overridden then
          assert.ok(left || higher || edited && !before.overriding, `${where}: ${before.manual} was overridden for no reason: ${JSON.stringify({ before: [...before.ids], now: [...m.present.keys()], seen, t: m.now, list: m.list })}`)
        }
      }
    }
  }
  assert.ok(overridden > 500 && manualSteps > 10_000, `the test exercised the rule (${overridden} of ${manualSteps})`)
})
