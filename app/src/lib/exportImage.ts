import mermaid from 'mermaid'

/**
 * 用 mermaid 单独重新渲染一份干净的 SVG（不带编辑时的选中框和手柄），
 * 再画到 canvas 上导出 PNG。PNG 背景填成白色，方便贴进文档。
 */
export async function renderCleanSvg(code: string): Promise<{ svg: string; width: number; height: number }> {
  const id = `export-${Date.now()}`
  // 导出用亮色主题，避免深色底在文档里看不清
  // 文字必须用纯 SVG 的 <text>：默认的 foreignObject（内嵌 HTML）画到 canvas 上会让它“被污染”，toBlob 会被浏览器拒绝。
  // 只设 flowchart.htmlLabels 不够，顶层的 htmlLabels 也要关（实测：只设前者仍有 foreignObject，两个都设为 0 个）。
  mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'strict', htmlLabels: false, flowchart: { htmlLabels: false } } as Parameters<typeof mermaid.initialize>[0])
  const { svg } = await mermaid.render(id, code)
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const el = doc.documentElement
  const vb = el.getAttribute('viewBox')?.split(/[\s,]+/).map(Number)
  let width = Number(el.getAttribute('width')?.replace('px', '')) || 0
  let height = Number(el.getAttribute('height')?.replace('px', '')) || 0
  if (vb && vb.length === 4) {
    width = vb[2]
    height = vb[3]
  }
  if (!width || !height) {
    width = 800
    height = 600
  }
  el.setAttribute('width', String(width))
  el.setAttribute('height', String(height))
  el.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  return { svg: new XMLSerializer().serializeToString(el), width, height }
}

export async function svgToPngBlob(svg: string, width: number, height: number, scale = 2): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('SVG 加载失败'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(width * scale)
    canvas.height = Math.ceil(height * scale)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('生成 PNG 失败'))), 'image/png'),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function downloadBlob(blob: Blob, filename: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function downloadText(text: string, filename: string, mime = 'text/plain') {
  downloadBlob(new Blob([text], { type: `${mime};charset=utf-8` }), filename)
}
