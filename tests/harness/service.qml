import QtQuick
import Quickshell
import Quickshell.Io

// Runs the real Service.qml alone, and lets the integration test drive it.
ShellRoot {
  Loader { id: loader; source: "file://" + Quickshell.env("PLUGIN_DIR") + "/Service.qml" }

  IpcHandler {
    target: "test"
    function setActive(active: bool): void { loader.active = active }
    function call(direction: string, method: string, args: string): void {
      var target = direction === "service" ? loader.item : loader.item[direction]
      target[method].apply(target, JSON.parse(args).args)
    }
    function state(): string {
      var s = loader.item
      if (!s) return JSON.stringify({ loaded: false })
      var of = function(d) { return { rows: d.rows, inUse: d.inUse, overridden: d.overridden } }
      return JSON.stringify({
        loaded: true,
        output: of(s.output),
        input: of(s.input),
        paused: s.paused,
        available: s.available,
        listens: s.listens,
        multiOutputActive: s.multiOutputActive,
        combinedModuleId: s.combinedModuleId,
        combinedSlavesKey: s.combinedSlavesKey,
        pendingCombineTokens: s.pendingCombineTokens
      })
    }
  }
}
