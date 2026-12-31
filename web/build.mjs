import octicons from "@primer/octicons"
import { names } from "./icons.ts"

const icons = Object.fromEntries(names.map(name => [name, octicons[name].toSVG()]))
const result = await Bun.build({
  entrypoints: ["web/main.ts"],
  format: "iife",
  minify: true,
  define: { OCTICONS: JSON.stringify(icons) },
})
if (!result.success) throw new AggregateError(result.logs)
const css = await Bun.file("web/style.css").text()
const script = (await result.outputs[0].text()).replace(/<\/script/gi, "<\\/script")
await Bun.write(
  "dist/conversation.html",
  `<style>${css}</style><main>Select an issue or pull request in the sidebar.</main><script>${script}</script>`,
)
