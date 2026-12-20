// The real service against a private PipeWire. Run through tests/run.sh, never
// directly: it refuses to start without the private server.
const { execFileSync, spawn } = require("node:child_process")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const root = process.env.PRIVATE_AUDIO_ROOT
if (!root || !process.env.XDG_RUNTIME_DIR.startsWith(root) || !process.env.PULSE_SERVER.includes(root)) {
  console.error("ABORT: not inside tests/private-audio.sh")
  process.exit(99)
}
const plugin = path.join(__dirname, "..")
const stateFile = path.join(process.env.XDG_STATE_HOME, "omarchy/audio-priority.json")
const config = path.join(root, "shell")
const sleep = ms => new Promise(r => setTimeout(r, ms))
const sh = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()

// ---- The machine ----
const add = (name, { source = false, description = name, props = "device.api=alsa" } = {}) =>
  sh("pw-cli", "create-node", "adapter", `{ factory.name=support.null-audio-sink node.name="${name}" node.description="${description}" media.class=${source ? "Audio/Source" : "Audio/Sink"} object.linger=true audio.position=[FL FR] ${props} }`)
const remove = name => sh("pw-cli", "destroy", name)
const SPEAKERS = "alsa_output.usb-Desk_Speakers-00", HEADSET = "alsa_output.usb-Headset-00", BT = "bluez_output.00_00_5E_00_53_01.1", MONITOR = "alsa_output.pci-hdmi"
const DESKMIC = "alsa_input.usb-Desk_Mic-00", HEADMIC = "bluez_input.00:00:5E:00:53:01"
const card = playing => fs.writeFileSync(path.join(root, "ports.json"), JSON.stringify({ [SPEAKERS]: {
  properties: { "device.bus": "pci" }, active_port: playing,
  ports: [ { name: "speaker", description: "Speakers", type: "Speaker", availability: "availability unknown" },
           { name: "headphones", description: "Headphones", type: "Headphones", availability: playing === "headphones" ? "available" : "not available" } ] } }))

// ---- The shell ----
let shell, log = ""
async function start() {
  shell = spawn("quickshell", ["-p", config, "--no-color"], { env: { ...process.env, PLUGIN_DIR: plugin, PATH: path.join(root, "bin") + ":" + process.env.PATH } })
  shell.stdout.on("data", d => log += d)
  shell.stderr.on("data", d => log += d)
  await until(() => state().available !== undefined, "the shell starts", 10_000)
}
async function stop() {
  const done = new Promise(r => shell.once("exit", r))
  shell.kill()
  await done
}
const ipc = (...args) => sh("quickshell", "ipc", "-p", config, "call", "test", ...args)
const state = () => { try { return JSON.parse(ipc("state")) } catch { return {} } }
const call = (direction, method, ...args) => ipc("call", direction, method, JSON.stringify({ args }))
const ids = direction => state()[direction].rows.map(r => r.id)

async function until(check, what, timeout = 4000) {
  const end = Date.now() + timeout
  for (;;) {
    let ok = false
    try { ok = check() } catch {}
    if (ok) return
    if (Date.now() > end) throw new Error(`timed out: ${what}\n${JSON.stringify(state(), null, 1)}\n${log.slice(-3000)}`)
    await sleep(25)
  }
}
const sink = () => sh("pactl", "get-default-sink")
const source = () => sh("pactl", "get-default-source")
const sinkIs = (name, what) => until(() => sink() === name && state().output.inUse === name, `${what}: output is ${name}`)
const stays = async (read, name, what) => { await sleep(500); assert.equal(read(), name, what) }

const steps = []
const step = (name, run) => steps.push([name, run])

step("first run keeps the device in use and creates a private file", async () => {
  add(SPEAKERS); add(MONITOR); add(DESKMIC, { source: true })
  sh("pactl", "set-default-sink", MONITOR)
  await start()
  await until(() => ids("output").length === 2, "both outputs listed")
  assert.deepEqual(ids("output"), [MONITOR, SPEAKERS])
  await sinkIs(MONITOR, "first run")
  await until(() => fs.readFileSync(stateFile, "utf8").includes(SPEAKERS), "state saved")
  assert.equal(fs.statSync(stateFile).mode & 0o777, 0o600)
})
step("ranking switches at once", async () => {
  call("output", "move", SPEAKERS, 0)
  await sinkIs(SPEAKERS, "moved to the top")
})
step("a new device joins last without taking over", async () => {
  add(HEADSET)
  await until(() => ids("output").includes(HEADSET), "headset listed")
  assert.equal(ids("output").at(-1), HEADSET)
  await stays(sink, SPEAKERS, "unknown device")
})
step("plug in and unplug follow the ranking, ten times", async () => {
  call("output", "move", HEADSET, 0)
  await sinkIs(HEADSET, "ranked first")
  // From outside, so including the 10 ms or so of each command run here.
  const times = []
  const timed = async (change, name) => {
    await sleep(300)
    const start = performance.now()
    change()
    while (sink() !== name) if (performance.now() - start > 3000) throw new Error(`${name} was not switched to`)
    times.push(Math.round(performance.now() - start))
    await sinkIs(name, "and the service knows")
  }
  for (let i = 0; i < 10; i++) {
    await timed(() => remove(HEADSET), SPEAKERS)
    await timed(() => add(HEADSET), HEADSET)
  }
  const median = list => list.sort((a, b) => a - b)[list.length >> 1]
  console.log(`    unplugged to switched: median ${median(times.filter((_, i) => i % 2 === 0))} ms, plugged in to switched: median ${median(times.filter((_, i) => i % 2))} ms, worst ${Math.max(...times)} ms`)
  assert.ok(Math.max(...times) < 1000)
})
step("a choice made elsewhere stays, until a reason to end it", async () => {
  remove(HEADSET); await sinkIs(SPEAKERS, "unplugged")
  sh("pactl", "set-default-sink", MONITOR)
  await until(() => state().output.overridden, "seen as a manual choice")
  await stays(sink, MONITOR, "manual choice")
  add("unrelated"); await until(() => ids("output").includes("unrelated"), "listed")
  await stays(sink, MONITOR, "manual choice, something else connected")
  // Gone for longer than the five seconds a flap may take.
  await sleep(4000)
  add(HEADSET); await sinkIs(HEADSET, "a higher-ranked device is newly connected")
  assert.equal(state().output.overridden, false)
})
step("Omarchy's own command is respected", async () => {
  const id = sh("bash", "-c", `LC_ALL=C pactl -f json list sinks | jq -r '.[] | select(.name=="${SPEAKERS}").index'`)
  sh("omarchy-audio-output-set-default", id, SPEAKERS)
  await until(() => state().output.overridden, "seen as a manual choice")
  await stays(sink, SPEAKERS, "omarchy-audio-output-set-default")
  call("output", "automatic")
  await sinkIs(HEADSET, "back to automatic")
})
step("playing sound follows, also after Omarchy's command moved it", async () => {
  const player = spawn("pw-cat", ["-p", "--raw", "-"], { stdio: ["pipe", "ignore", "ignore"] })
  player.stdin.on("error", () => {})
  const feed = setInterval(() => player.stdin.write(Buffer.alloc(38400)), 100)
  const playsOn = name => {
    const index = JSON.parse(sh("pactl", "-f", "json", "list", "sinks")).find(s => s.name === name).index
    return JSON.parse(sh("pactl", "-f", "json", "list", "sink-inputs")).some(i => i.sink === index)
  }
  try {
    await until(() => playsOn(HEADSET), "plays on the headset")
    const id = JSON.parse(sh("pactl", "-f", "json", "list", "sinks")).find(s => s.name === SPEAKERS).index
    sh("omarchy-audio-output-set-default", String(id), SPEAKERS)
    await until(() => playsOn(SPEAKERS), "moved by Omarchy")
    call("output", "automatic")
    await until(() => playsOn(HEADSET), "follows back to the headset")
    remove(HEADSET); await until(() => playsOn(SPEAKERS), "follows to the speakers")
    add(HEADSET); await until(() => playsOn(HEADSET), "follows to the headset")
  } finally { clearInterval(feed); player.kill() }
})
step("excluded devices are only used by hand", async () => {
  call("output", "setNever", HEADSET, true); await sinkIs(SPEAKERS, "excluded")
  call("output", "choose", HEADSET); await sinkIs(HEADSET, "chosen by hand")
  call("output", "setNever", HEADSET, false)
  await until(() => !state().output.overridden, "the best device again")
})
step("the microphone is ranked on its own", async () => {
  await until(() => source() === DESKMIC, "desk mic")
  add(BT, { description: "Café <img src=x> Buds", props: "device.api=bluez5" })
  add(HEADMIC, { source: true, props: "node.virtual=false" })
  await until(() => ids("output").includes("bluetooth:00_00_5E_00_53_01") && ids("input").length === 2, "headset listed")
  call("output", "move", "bluetooth:00_00_5E_00_53_01", 0)
  await sinkIs(BT, "Bluetooth takes the sound")
  await stays(source, DESKMIC, "and leaves the microphone")
  assert.ok(!ids("input").some(id => id.includes("monitor")))
  assert.equal(state().output.rows[0].name, "Café <img src=x> Buds")
})
step("a Bluetooth profile change keeps a manual choice", async () => {
  call("output", "move", "bluetooth:00_00_5E_00_53_01", 3)
  await sinkIs(HEADSET, "ranked lower")
  call("output", "choose", "bluetooth:00_00_5E_00_53_01"); await sinkIs(BT, "chosen")
  remove(BT); await sleep(400)
  const other = BT.replace(/1$/, "2")
  add(other, { props: "device.api=bluez5" })
  await sinkIs(other, "same headset under its other name")
  assert.equal(ids("output").filter(id => id.startsWith("bluetooth")).length, 1)
  remove(other); await sinkIs(HEADSET, "gone")
})
step("paused: hands off, resume applies the ranking", async () => {
  call("service", "setPaused", true)
  remove(HEADSET); await until(() => sink() !== HEADSET, "unplugged")
  add(HEADSET); sh("pactl", "set-default-sink", MONITOR)
  await stays(sink, MONITOR, "paused")
  call("service", "setPaused", false)
  await sinkIs(HEADSET, "resumed")
})
step("headphones in a jack count as a device of their own", async () => {
  card("speaker"); remove(MONITOR); add(MONITOR)
  const speaker = SPEAKERS + "#speaker", phones = SPEAKERS + "#headphones"
  await until(() => ids("output").includes(phones) && state().listens, "jack listed and listened to")
  call("output", "forget", SPEAKERS)
  call("output", "move", MONITOR, 0); call("output", "move", phones, 0)
  await sinkIs(MONITOR, "nothing in the jack")
  await sleep(300) // the listener starts
  card("headphones"); fs.appendFileSync(path.join(root, "events"), "Event 'change' on card #49\n")
  await sinkIs(SPEAKERS, "headphones plugged in")
  assert.equal(state().output.rows[0].inUse, true)
  card("speaker"); fs.appendFileSync(path.join(root, "events"), "Event 'change' on card #49\n")
  await sinkIs(MONITOR, "headphones unplugged")
  fs.rmSync(path.join(root, "ports.json")); remove("unrelated")
  await until(() => !state().listens, "stops listening without a jack")
})
step("the list survives a restart of the shell", async () => {
  call("output", "rename", HEADSET, "My  headset"); call("output", "move", HEADSET, 0); await sinkIs(HEADSET, "first")
  call("output", "choose", MONITOR); await sinkIs(MONITOR, "chosen")
  const before = ids("output")
  await stop(); await start()
  await until(() => state().output.rows.some(r => r.inUse), "loaded")
  assert.deepEqual(ids("output"), before)
  assert.equal(state().output.rows[0].name, "My headset")
  await stays(sink, MONITOR, "the manual choice too")
  assert.equal(state().output.overridden, true)
})
step("the audio server restarts", async () => {
  const before = ids("output")
  process.kill(Number(process.env.PRIVATE_AUDIO_PID), "SIGUSR1")
  await until(() => state().available === false || state().output.rows.every(r => !r.connected), "server gone")
  await until(() => { try { return sh("pactl", "info") } catch { return false } }, "server back", 8000)
  add(SPEAKERS); await sleep(200); add(HEADSET); await sleep(200); add(MONITOR); add(DESKMIC, { source: true })
  await sinkIs(MONITOR, "the manual choice survived")
  assert.deepEqual(ids("output"), before)
  call("output", "automatic"); await sinkIs(HEADSET, "automatic again")
  remove(HEADSET); await until(() => sink() !== HEADSET, "unplugged"); add(HEADSET); await sinkIs(HEADSET, "still works")
})
step("nothing runs and nothing is written while idle", async () => {
  await sleep(500)
  const stat = () => fs.readFileSync(`/proc/${shell.pid}/stat`, "utf8").split(" ")
  const before = stat(), mtime = fs.statSync(stateFile).mtimeMs
  await sleep(3000)
  const after = stat(), ticks = (+after[13] + +after[14]) - (+before[13] + +before[14])
  const children = fs.readFileSync(`/proc/${shell.pid}/task/${shell.pid}/children`, "utf8").trim()
  console.log(`    idle for 3 s: ${ticks * 10} ms of CPU, child processes: ${children || "none"}`)
  assert.equal(children, "")
  assert.ok(ticks <= 3)
  assert.equal(fs.statSync(stateFile).mtimeMs, mtime)
})
step("a damaged file is kept aside and replaced", async () => {
  await stop()
  fs.writeFileSync(stateFile, '{"version":1,"output":')
  await start()
  await until(() => ids("output").length === 3, "devices listed afresh")
  await until(() => fs.readFileSync(stateFile, "utf8").includes(HEADSET), "saved again")
  assert.equal(fs.readFileSync(stateFile + ".broken", "utf8"), '{"version":1,"output":')
  assert.equal(fs.statSync(stateFile).mode & 0o777, 0o600)
  await stop()
  fs.writeFileSync(stateFile, "x".repeat(20_000_000)); await start()
  await until(() => fs.statSync(stateFile).size < 10_000, "a huge file too")
  await stop()
  fs.writeFileSync(stateFile, ""); await start()
  await until(() => fs.statSync(stateFile).size > 100, "and an empty one")
})
step("an unreadable file is left alone", async () => {
  await stop()
  fs.chmodSync(stateFile, 0o000)
  await start(); await until(() => ids("output").length === 3, "still works")
  call("output", "move", MONITOR, 0); await sinkIs(MONITOR, "still switches")
  assert.equal(fs.statSync(stateFile).mode & 0o777, 0)
  await stop()
  fs.chmodSync(stateFile, 0o600)
  await start(); await until(() => ids("output").length === 3 && state().available === true, "normal file restored")
})
step("multi-output preserves id on failed unload and unloads on disable", async () => {
  const hasCombined = () => JSON.parse(sh("pactl", "-f", "json", "list", "sinks")).some(s => s.name === "audio_priority_combined")
  call("service", "setMultiOutputIds", [SPEAKERS, MONITOR])
  await until(() => state().multiOutputActive && /^\d+$/.test(state().combinedModuleId) && hasCombined(), "combined sink loaded")
  const loadedId = state().combinedModuleId

  // Failed unload must keep combinedModuleId and route back off the combined sink.
  fs.writeFileSync(path.join(root, "fail-unload"), "1")
  call("service", "clearMultiOutput")
  await until(() => !state().multiOutputActive && sink() !== "audio_priority_combined", "routed off combined sink")
  await sleep(300)
  assert.equal(state().combinedModuleId, loadedId, "failed unload must preserve module id")
  assert.ok(hasCombined(), "sink remained loaded while unload failed")

  // Retrying clearMultiOutput() after the failure resolves unloads cleanly.
  fs.unlinkSync(path.join(root, "fail-unload"))
  call("service", "clearMultiOutput")
  await until(() => state().combinedModuleId === "" && !hasCombined(), "retried unload succeeded")

  // Disabling the plugin while multi-output is ACTIVE (no prior clear) unloads it cleanly.
  call("service", "setMultiOutputIds", [SPEAKERS, MONITOR])
  await until(() => state().multiOutputActive && /^\d+$/.test(state().combinedModuleId) && hasCombined(), "combined sink loaded again")
  ipc("setActive", "false")
  await until(() => state().loaded === false, "service destroyed")
  await until(() => !hasCombined(), "combined sink unloaded on disable while active")
  await until(() => sink() !== "audio_priority_combined", "audio fell back to a real sink")
  ipc("setActive", "true")
  await until(() => state().loaded === true && state().available === true && ids("output").length === 3, "service reloaded")

  // With saved multiOutputIds, reloading re-creates the combined sink; server restart clears stale id.
  await until(() => state().multiOutputActive && /^\d+$/.test(state().combinedModuleId) && hasCombined(), "combined sink restored on reload")
  process.kill(Number(process.env.PRIVATE_AUDIO_PID), "SIGUSR1")
  await until(() => { try { return sh("pactl", "info") } catch { return false } }, "server back", 8000)
  await sleep(300)
  add(SPEAKERS); await sleep(200); add(HEADSET); await sleep(200); add(MONITOR); add(DESKMIC, { source: true })
  await until(() => state().multiOutputActive && /^\d+$/.test(state().combinedModuleId) && hasCombined(), "combined sink reloaded after server restart")
  call("service", "clearMultiOutput")
  await until(() => !state().multiOutputActive && state().combinedModuleId === "" && !hasCombined(), "cleared cleanly after server restart")
})
step("disable while combined sink load is in flight still unloads it without clobbering reload", async () => {
  const combineModules = () => sh("pactl", "list", "modules", "short")
    .split("\n")
    .filter(l => l.split("\t")[1] === "module-combine-sink")
  const hasCombined = () => JSON.parse(sh("pactl", "-f", "json", "list", "sinks")).some(s => s.name === "audio_priority_combined")
  const loadStarted = path.join(root, "load-started")
  const loadFinished = path.join(root, "load-finished")
  const delayLoad = path.join(root, "delay-load")
  const failLoadAfterCreate = path.join(root, "fail-load-after-create")
  const failListModules = path.join(root, "fail-list-modules")
  const resetMarkers = () => {
    for (const f of [loadStarted, loadFinished, delayLoad, failLoadAfterCreate, failListModules, path.join(root, "delayed-load-id")]) {
      if (fs.existsSync(f)) fs.unlinkSync(f)
    }
  }

  // Case 1: disable while load is in flight and completes after loader destruction.
  resetMarkers()
  fs.writeFileSync(delayLoad, "0.4")
  call("service", "setMultiOutputIds", [SPEAKERS, MONITOR])
  await until(() => fs.existsSync(loadStarted) && state().combinedModuleId === "" && state().pendingCombineTokens.length === 1, "load in flight")
  ipc("setActive", "false")
  await until(() => state().loaded === false, "service destroyed during load")
  await until(() => fs.existsSync(loadFinished), "server finished creating combined sink after destroy")
  await until(() => combineModules().length === 0 && !hasCombined(), "late combined sink unloaded by teardown")
  await until(() => sink() !== "audio_priority_combined", "audio not routed to combined sink")

  // Re-enable cleanly and clear saved multi-output before Case 2.
  ipc("setActive", "true")
  await until(() => state().loaded === true && state().available === true && ids("output").length === 3, "service reloaded after Case 1")
  await until(() => state().multiOutputActive && /^\d+$/.test(state().combinedModuleId) && hasCombined(), "combined sink restored after Case 1")
  call("service", "clearMultiOutput")
  await until(() => !state().multiOutputActive && state().combinedModuleId === "" && combineModules().length === 0, "cleared before Case 2")

  // Case 2: quick disable + re-enable while T1 load is in flight must unload T1 and keep T2.
  resetMarkers()
  fs.writeFileSync(delayLoad, "0.4")
  call("service", "setMultiOutputIds", [SPEAKERS, MONITOR])
  await until(() => fs.existsSync(loadStarted) && state().combinedModuleId === "" && state().pendingCombineTokens.length === 1, "T1 load in flight")
  const t1Token = state().pendingCombineTokens[0]
  ipc("setActive", "false")
  await until(() => state().loaded === false, "service destroyed during T1 load")
  ipc("setActive", "true")
  await until(() => state().loaded === true && state().available === true && ids("output").length === 3, "service re-enabled before T1 finished")
  await until(() => state().multiOutputActive && /^\d+$/.test(state().combinedModuleId) && hasCombined(), "T2 loaded")
  const t2Id = state().combinedModuleId
  const t2Line = combineModules().find(l => l.split("\t")[0] === t2Id)
  assert.ok(t2Line && !t2Line.includes(`audio_priority.token=${t1Token}`), "T2 has its own token")
  await until(() => fs.existsSync(loadFinished), "server finished creating T1 after T2 loaded")
  await until(() => {
    const mods = combineModules()
    return mods.length === 1 && mods[0].split("\t")[0] === t2Id
  }, "T1 unloaded while T2 stayed active")
  await sleep(300)
  assert.equal(combineModules().length, 1, "T2 still active after T1 cleanup")
  assert.equal(combineModules()[0].split("\t")[0], t2Id, "remaining module is T2")
  assert.ok(hasCombined(), "combined sink still present for T2")

  call("service", "clearMultiOutput")
  await until(() => !state().multiOutputActive && state().combinedModuleId === "" && combineModules().length === 0 && !hasCombined(), "T2 cleared cleanly")

  // Case 3: failed load after server created module keeps token, and detached cleanup retries past transient list failures.
  resetMarkers()
  fs.writeFileSync(failLoadAfterCreate, "1")
  call("service", "setMultiOutputIds", [SPEAKERS, MONITOR])
  await until(() => fs.existsSync(loadFinished) && state().combinedModuleId === "" && state().pendingCombineTokens.length === 1, "failed load retained token")
  assert.equal(combineModules().length, 1, "module exists after failed load")
  fs.writeFileSync(failListModules, "2")
  ipc("setActive", "false")
  await until(() => state().loaded === false, "service destroyed after failed load")
  await until(() => !fs.existsSync(failListModules), "cleanup retried past transient list failures")
  await until(() => combineModules().length === 0 && !hasCombined(), "module from failed load unloaded despite transient list failures")
  await until(() => sink() !== "audio_priority_combined", "audio not routed to combined sink after Case 3")

  // Re-enable cleanly and clear saved multi-output before Case 4.
  ipc("setActive", "true")
  await until(() => state().loaded === true && state().available === true && ids("output").length === 3, "service reloaded after Case 3")
  await until(() => state().multiOutputActive && /^\d+$/.test(state().combinedModuleId) && hasCombined(), "combined sink restored after Case 3")
  call("service", "clearMultiOutput")
  await until(() => !state().multiOutputActive && state().combinedModuleId === "" && combineModules().length === 0, "cleared before Case 4")

  // Case 4: failed load T1 followed by successful load T2 still cleans up both on disable.
  resetMarkers()
  fs.writeFileSync(failLoadAfterCreate, "1")
  call("service", "setMultiOutputIds", [SPEAKERS, MONITOR])
  await until(() => fs.existsSync(loadFinished) && state().combinedModuleId === "" && state().pendingCombineTokens.length === 1, "T1 failed and retained token")
  const retainedT1 = state().pendingCombineTokens[0]
  call("service", "setMultiOutputIds", [SPEAKERS, HEADSET])
  await until(() => /^\d+$/.test(state().combinedModuleId) && combineModules().length === 2, "T2 loaded while T1 remained")
  assert.ok(state().pendingCombineTokens.includes(retainedT1), "T1 token still retained after T2 succeeded")
  ipc("setActive", "false")
  await until(() => state().loaded === false, "service destroyed after T1+T2")
  await until(() => combineModules().length === 0 && !hasCombined(), "both T1 and T2 unloaded on disable")

  // Re-enable cleanly and clear saved multi-output.
  ipc("setActive", "true")
  await until(() => state().loaded === true && state().available === true && ids("output").length === 3, "service reloaded after Case 4")
  await until(() => state().multiOutputActive && /^\d+$/.test(state().combinedModuleId) && hasCombined(), "combined sink restored after Case 4")
  call("service", "clearMultiOutput")
  await until(() => !state().multiOutputActive && state().combinedModuleId === "" && combineModules().length === 0 && !hasCombined(), "cleared cleanly after Case 4")
})
step("broken symlink state file is refused without overwriting", async () => {
  await stop()
  const savedState = fs.readFileSync(stateFile)
  fs.unlinkSync(stateFile)
  fs.symlinkSync(path.join(root, "does-not-exist"), stateFile)
  await start()
  await until(() => ids("output").length === 3, "still works with broken symlink")
  assert.ok(fs.lstatSync(stateFile).isSymbolicLink(), "broken symlink left untouched")
  await stop()
  fs.unlinkSync(stateFile)
  fs.writeFileSync(stateFile, savedState, { mode: 0o600 })
  await start()
  await until(() => ids("output").length === 3 && state().available === true, "normal state restored")
})
step("device listing enforces exact byte limit and timeout", async () => {
  const modeFile = path.join(root, "list-mode")
  const setMode = m => fs.writeFileSync(modeFile, m)

  // Exact MAX_LISTING_BYTES valid JSON is accepted.
  setMode("exact")
  call("output", "relist")
  await sleep(350)
  assert.equal(state().available, true, "exact 1 MiB listing accepted")
  assert.equal(ids("output").length, 3)

  // 1 byte over MAX_LISTING_BYTES (valid JSON + trailing space) is rejected.
  setMode("over1")
  call("output", "relist")
  await until(() => state().available === false, "1-byte-over listing rejected")
  await until(() => log.includes("device listing exceeded"), "over1 warning logged")

  // 50 MiB single-line stream is rejected cleanly without blowing up memory.
  setMode("huge")
  call("output", "relist")
  await sleep(350)
  assert.equal(state().available, false, "50 MiB listing rejected")

  // Multi-byte UTF-8 > 1 MiB bytes is rejected even though UTF-16 length <= 1 MiB.
  setMode("utf8-over")
  call("output", "relist")
  await sleep(350)
  assert.equal(state().available, false, "utf8-over listing rejected")

  // A hung pactl hits timeout 2 and marks unavailable cleanly.
  setMode("hang")
  call("output", "relist")
  await sleep(2500)
  assert.equal(state().available, false, "hung listing timed out")

  // Recovery once pactl returns normal output.
  fs.unlinkSync(modeFile)
  await until(() => state().available === true && ids("output").length === 3, "recovered after normal listing")
})
step("nothing was logged by the plugin that shouldn't be", async () => {
  const lines = log.split("\n").filter(l => /WARN|ERROR/.test(l) && l.includes(plugin) && !/damaged|could not read|failed to (load|unload) module-combine-sink|device listing exceeded/.test(l))
  assert.deepEqual(lines, [])
})

;(async () => {
  for (const dir of ["bin", "shell"]) fs.mkdirSync(path.join(root, dir))
  fs.copyFileSync(path.join(__dirname, "fake-pactl.sh"), path.join(root, "bin/pactl")); fs.chmodSync(path.join(root, "bin/pactl"), 0o755)
  const omarchy = path.join(process.env.OMARCHY_PATH, "shell")
  for (const item of fs.readdirSync(omarchy)) if (item !== "shell.qml") fs.symlinkSync(path.join(omarchy, item), path.join(config, item))
  fs.copyFileSync(path.join(__dirname, "harness/service.qml"), path.join(config, "shell.qml"))
  let failed = 0
  for (const [name, run] of steps) {
    const t = Date.now()
    try { await run(); console.log(`  ok    ${name} (${Date.now() - t} ms)`) }
    catch (e) { failed++; console.log(`  FAIL  ${name}\n${e.stack}`); break }
  }
  if (shell && shell.exitCode === null) await stop()
  process.exit(failed ? 1 : 0)
})()
