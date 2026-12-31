// The page only requests usernames. URLs and host checks stay in the extension.
export function avatars(request: (name: string) => void) {
  const elements = new Map<string, HTMLElement[]>()
  const pending = new Set<string>()
  const active = new Set<string>()
  const ready = new Map<string, string>()
  let visible = true

  function pump() {
    for (const name of pending) {
      if (!visible || active.size >= 3) return
      pending.delete(name)
      active.add(name)
      request(name)
    }
  }

  const observer = new IntersectionObserver(
    entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const node = entry.target as HTMLElement
        observer.unobserve(node)
        const name = node.dataset.user!
        if (node.isConnected && !ready.has(name) && !active.has(name)) pending.add(name)
      }
      pump()
    },
    { rootMargin: "150px" },
  )

  function display(node: HTMLElement, data: string) {
    if (!data) return
    const picture = document.createElement("img")
    picture.alt = ""
    picture.onload = () => {
      node.style.backgroundColor = "transparent"
      node.replaceChildren(picture)
    }
    picture.src = data
  }

  return {
    add(name: string, node: HTMLElement) {
      node.dataset.user = name
      const nodes = elements.get(name) ?? []
      nodes.push(node)
      elements.set(name, nodes)
      if (ready.has(name)) display(node, ready.get(name)!)
      else observer.observe(node)
    },
    show(name: string, data: string) {
      if (!active.delete(name)) return
      ready.set(name, data)
      for (const node of elements.get(name) ?? []) display(node, data)
      pump()
    },
    setVisible(value: boolean) {
      visible = value
      pump()
    },
    clear() {
      observer.disconnect()
      elements.clear()
      pending.clear()
      active.clear()
      ready.clear()
    },
  }
}
