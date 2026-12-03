/**
 * 把用户导入的文件读成文字，供用户确认后当作“业务描述”。
 * 纯逻辑模块：不碰 DOM，浏览器和 node 都能跑；pdfjs-dist / mammoth 用动态 import 按需加载。
 * 支持：.md .markdown .txt .pdf .docx
 */

/** 单个文件大小上限：10MB */
export const MAX_FILE_BYTES = 10 * 1024 * 1024
/** PDF 最多读取的页数 */
export const MAX_PDF_PAGES = 200

export const SUPPORTED_EXTENSIONS = ['.md', '.markdown', '.txt', '.pdf', '.docx']

export type ReadResult =
  | { ok: true; text: string; encoding?: 'utf-8' | 'gbk'; warnings: string[] }
  | { ok: false; error: string }

export type TextReadResult =
  | { ok: true; text: string; encoding: 'utf-8' | 'gbk'; warnings: string[] }
  | { ok: false; error: string }

const EMPTY_MSG = '文件没有可用的文字'

function extOf(name: string): string {
  const m = /\.[^./\\]+$/.exec(name.trim())
  return m ? m[0].toLowerCase() : ''
}

function tooBig(bytes: Uint8Array): string | null {
  if (bytes.length > MAX_FILE_BYTES) {
    const mb = (bytes.length / 1024 / 1024).toFixed(1)
    return `文件太大（${mb}MB），最多支持 ${MAX_FILE_BYTES / 1024 / 1024}MB`
  }
  return null
}

/** 乱码比例：替换字符 U+FFFD 占全部字符的比例 */
function garbledRatio(s: string): number {
  if (!s.length) return 0
  let n = 0
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 0xfffd) n++
  return n / s.length
}

const GARBLED_LIMIT = 0.005

/** 读取 .md/.markdown/.txt：先 UTF-8（去 BOM），乱码太多则回退 GBK */
export function readTextFile(bytes: Uint8Array, name: string): TextReadResult {
  const ext = extOf(name)
  if (!['.md', '.markdown', '.txt'].includes(ext)) {
    return { ok: false, error: `不是文本文件：${name}，这里只读取 .md、.markdown、.txt` }
  }
  const big = tooBig(bytes)
  if (big) return { ok: false, error: big }
  if (bytes.length === 0) return { ok: false, error: EMPTY_MSG }

  const warnings: string[] = []
  let text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '')
  let encoding: 'utf-8' | 'gbk' = 'utf-8'

  if (garbledRatio(text) > GARBLED_LIMIT) {
    let gbk: string | null = null
    try {
      gbk = new TextDecoder('gbk').decode(bytes)
    } catch {
      gbk = null // 运行环境不支持 GBK 解码
    }
    if (gbk !== null && garbledRatio(gbk) <= GARBLED_LIMIT) {
      text = gbk
      encoding = 'gbk'
    } else {
      warnings.push(
        gbk === null
          ? '文件可能不是 UTF-8 编码，且当前环境无法按 GBK 解码，内容里可能有乱码'
          : '文件编码无法确定（UTF-8 和 GBK 都出现大量乱码），已按 UTF-8 显示，请检查内容是否正常',
      )
    }
  }

  if (!text.trim()) return { ok: false, error: EMPTY_MSG }
  return { ok: true, text, encoding, warnings }
}

export interface Section {
  title: string
  text: string
  chars: number
}

const TXT_SECTION_CHARS = 1500

/** 按标题（md）或空行（txt）切章节，长文档可让用户勾选 */
export function splitSections(text: string, kind: 'md' | 'txt'): Section[] {
  const src = text.replace(/\r\n?/g, '\n')
  if (!src.trim()) return []
  const mk = (title: string, body: string): Section => ({ title, text: body, chars: body.length })

  if (kind === 'md') {
    const parts: Array<{ title: string; lines: string[] }> = [{ title: '开头部分', lines: [] }]
    let inFence = false
    for (const line of src.split('\n')) {
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
      const h = !inFence ? /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line) : null
      if (h) parts.push({ title: h[2].trim(), lines: [line] })
      else parts[parts.length - 1].lines.push(line)
    }
    const out = parts
      .map((p) => mk(p.title, p.lines.join('\n').trim()))
      .filter((s) => s.text.length > 0)
    // 没有任何标题：整体算一节
    if (parts.length === 1) return [mk('全文', src.trim())]
    return out
  }

  // txt：按空行分段，再合并到约 1500 字
  const paras: string[] = []
  for (const p of src.split(/\n\s*\n/)) {
    const t = p.trim()
    if (!t) continue
    // 单段超长时硬切，避免一节过大
    for (let i = 0; i < t.length; i += TXT_SECTION_CHARS) paras.push(t.slice(i, i + TXT_SECTION_CHARS))
  }
  const groups: string[] = []
  let cur = ''
  for (const p of paras) {
    if (cur && cur.length + 2 + p.length > TXT_SECTION_CHARS) {
      groups.push(cur)
      cur = p
    } else {
      cur = cur ? `${cur}\n\n${p}` : p
    }
  }
  if (cur) groups.push(cur)
  if (groups.length === 1) return [mk('全文', groups[0])]
  return groups.map((g, i) => mk(`第 ${i + 1} 段`, g))
}

/** 给模型的文字限长：超长时在句末或换行处截断，不从词中间切 */
export function clipForModel(
  text: string,
  maxChars = 8000,
): { text: string; truncated: boolean; originalChars: number } {
  const originalChars = text.length
  if (originalChars <= maxChars) return { text, truncated: false, originalChars }
  const win = text.slice(0, maxChars)
  let cut = -1
  // 优先在句末标点或换行处断开
  const re = /[。！？!?；;\n]|\.(?=\s)/g
  for (let m = re.exec(win); m; m = re.exec(win)) cut = m.index + 1
  if (cut < maxChars * 0.3) {
    // 没有合适的句末：若下一个字符接着一个单词，就退到最近的空白处
    const nextIsWordChar = /[A-Za-z0-9]/.test(text[maxChars] ?? '') && /[A-Za-z0-9]/.test(win[win.length - 1])
    const sp = nextIsWordChar ? Math.max(win.lastIndexOf(' '), win.lastIndexOf('\t')) : -1
    cut = sp > 0 ? sp : maxChars
  }
  return { text: text.slice(0, cut).trimEnd(), truncated: true, originalChars }
}

// ---------------------------------------------------------------- PDF

/** 浏览器里 pdfjs 需要 worker 地址；node 里它会自己回退到“假 worker”，不用设置 */
async function loadPdfjs(): Promise<any> {
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const inBrowser = typeof window !== 'undefined' && typeof document !== 'undefined'
  if (inBrowser && !pdfjs.GlobalWorkerOptions.workerSrc) {
    // 由 vite 把 worker 文件打包并给出地址
    // @ts-ignore 仅在浏览器构建里解析
    const url: any = await import('pdfjs-dist/legacy/build/pdf.worker.mjs?url')
    pdfjs.GlobalWorkerOptions.workerSrc = url.default
  }
  return pdfjs
}

const NO_TEXT_PDF = '这份 PDF 没有可提取的文字（可能是扫描件），暂不支持 OCR'

export async function readPdf(bytes: Uint8Array): Promise<ReadResult> {
  const big = tooBig(bytes)
  if (big) return { ok: false, error: big }
  if (bytes.length === 0) return { ok: false, error: '无法读取这份 PDF：文件是空的' }
  let task: any
  try {
    const pdfjs = await loadPdfjs()
    // pdfjs 会接管传入的缓冲区，所以复制一份
    task = pdfjs.getDocument({
      data: bytes.slice(),
      isEvalSupported: false,
      useSystemFonts: false,
      verbosity: 0,
    })
    const doc = await task.promise
    const warnings: string[] = []
    const total: number = doc.numPages
    const pages = Math.min(total, MAX_PDF_PAGES)
    if (total > MAX_PDF_PAGES) warnings.push(`这份 PDF 共 ${total} 页，只读取了前 ${MAX_PDF_PAGES} 页`)
    const out: string[] = []
    for (let i = 1; i <= pages; i++) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      let line = ''
      for (const it of content.items) {
        if (typeof it.str !== 'string') continue
        line += it.str
        if (it.hasEOL) line += '\n'
      }
      out.push(line.trim())
      page.cleanup?.()
    }
    await doc.destroy?.()
    const text = out.filter(Boolean).join('\n\n')
    if (!text.trim()) return { ok: false, error: NO_TEXT_PDF }
    return { ok: true, text, warnings }
  } catch (e: any) {
    try {
      await task?.destroy?.()
    } catch {
      /* 忽略清理失败 */
    }
    if (e?.name === 'PasswordException') return { ok: false, error: '这份 PDF 已加密，需要密码才能读取，暂不支持' }
    return { ok: false, error: '无法读取这份 PDF，文件可能已损坏' }
  }
}

// ---------------------------------------------------------------- docx

/** docx 解压后的总大小上限。正常文档（含图片）远小于此；超过多半是 zip 炸弹。 */
export const MAX_DOCX_UNZIPPED_BYTES = 100 * 1024 * 1024
const MAX_DOCX_ENTRIES = 5000

/**
 * 只读 zip 尾部的「中央目录」，累加各条目声明的解压大小，在真正解压之前拦下炸弹。
 * 不解压任何数据，开销是 O(条目数)。返回错误文案；没问题返回 null（读不懂的结构交给后面的解析去报错）。
 */
export function checkZipBomb(bytes: Uint8Array): string | null {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // 结束记录（EOCD）在文件尾部，注释最长 65535 字节，从后往前找签名
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) return null
  const count = dv.getUint16(eocd + 10, true)
  let p = dv.getUint32(eocd + 16, true)
  if (count > MAX_DOCX_ENTRIES) return `这份 Word 文档内部文件数量异常（${count} 个），已拒绝读取`
  let total = 0
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50) return null
    total += dv.getUint32(p + 24, true)
    if (total > MAX_DOCX_UNZIPPED_BYTES) {
      return `这份 Word 文档解压后超过 ${MAX_DOCX_UNZIPPED_BYTES / 1024 / 1024}MB，疑似压缩炸弹，已拒绝读取`
    }
    p += 46 + dv.getUint16(p + 28, true) + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true)
  }
  return null
}

export async function readDocx(bytes: Uint8Array): Promise<ReadResult> {
  const big = tooBig(bytes)
  if (big) return { ok: false, error: big }
  if (bytes.length === 0) return { ok: false, error: '无法读取这份 Word 文档：文件是空的' }
  const bomb = checkZipBomb(bytes)
  if (bomb) return { ok: false, error: bomb }
  try {
    const mod: any = await import('mammoth')
    const mammoth = mod.default ?? mod
    const copy = bytes.slice()
    // 浏览器版 mammoth 认 arrayBuffer，node 版认 buffer，两个都给
    const input: any = { arrayBuffer: copy.buffer }
    // Buffer 只在 Node 里存在（测试环境）；用 globalThis 取，避免类型检查依赖 @types/node，浏览器里取到 undefined 就跳过
    const NodeBuffer = (globalThis as { Buffer?: { from(b: ArrayBufferLike, off: number, len: number): unknown } }).Buffer
    if (NodeBuffer) input.buffer = NodeBuffer.from(copy.buffer, copy.byteOffset, copy.length)
    const res = await mammoth.extractRawText(input)
    const text: string = (res.value ?? '').trim()
    if (!text) return { ok: false, error: `这份 Word 文档${EMPTY_MSG.replace('文件', '')}` }
    const warnings: string[] = (res.messages ?? []).map((m: any) => String(m.message ?? m))
    return { ok: true, text, warnings }
  } catch {
    return { ok: false, error: '无法读取这份 Word 文档，文件可能已损坏，或不是 .docx 格式（旧版 .doc 不支持）' }
  }
}

// ---------------------------------------------------------------- 总入口

export async function readDocument(file: { name: string; bytes: Uint8Array }): Promise<ReadResult> {
  const ext = extOf(file.name)
  if (!SUPPORTED_EXTENSIONS.includes(ext)) {
    return { ok: false, error: `不支持的文件格式「${ext || file.name}」，目前支持：${SUPPORTED_EXTENSIONS.join('、')}` }
  }
  const big = tooBig(file.bytes)
  if (big) return { ok: false, error: big }
  if (ext === '.pdf') return readPdf(file.bytes)
  if (ext === '.docx') return readDocx(file.bytes)
  return readTextFile(file.bytes, file.name)
}
