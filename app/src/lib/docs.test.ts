import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crc32 } from 'node:zlib'
import {
  MAX_FILE_BYTES,
  clipForModel,
  readDocument,
  readDocx,
  readPdf,
  readTextFile,
  splitSections,
} from './docs.ts'

const enc = new TextEncoder()

/** 现场手写最小 PDF：Type0 字体 + ToUnicode 映射，页面上写出“你好”；hasText=false 时页面只画一个方块（模拟扫描件） */
function makePdf(hasText: boolean): Uint8Array {
  const objs: string[] = []
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'
  objs[3] =
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>'
  const s = hasText ? 'BT /F1 24 Tf 20 100 Td <00010002> Tj ET' : '10 10 100 100 re f'
  objs[4] = `<< /Length ${s.length} >>\nstream\n${s}\nendstream`
  objs[5] =
    '<< /Type /Font /Subtype /Type0 /BaseFont /Fake /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>'
  objs[6] =
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Fake /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 1000 >>'
  const cm =
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange 2 beginbfchar <0001> <4F60> <0002> <597D> endbfchar endcmap end end'
  objs[7] = `<< /Length ${cm.length} >>\nstream\n${cm}\nendstream`
  let out = '%PDF-1.4\n'
  const off: number[] = []
  for (let i = 1; i < objs.length; i++) {
    off[i] = out.length
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`
  }
  const x = out.length
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`
  out += off.slice(1).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`
  return enc.encode(out)
}

/** 用不压缩（stored）方式手工打一个 zip 包 */
function makeZip(files: Record<string, string>): Uint8Array {
  const chunks: number[] = []
  const central: number[] = []
  let count = 0
  const u16 = (n: number) => [n & 255, (n >> 8) & 255]
  const u32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]
  for (const [name, content] of Object.entries(files)) {
    const nameB = [...enc.encode(name)]
    const data = enc.encode(content)
    const crc = crc32(data)
    const offset = chunks.length
    chunks.push(
      ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21),
      ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nameB.length), ...u16(0),
      ...nameB, ...data,
    )
    central.push(
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21),
      ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nameB.length), ...u16(0), ...u16(0),
      ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...nameB,
    )
    count++
  }
  const end = [
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(count), ...u16(count),
    ...u32(central.length), ...u32(chunks.length), ...u16(0),
  ]
  return Uint8Array.from([...chunks, ...central, ...end])
}

function makeDocx(paragraphs: string[]): Uint8Array {
  const body = paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('')
  return makeZip({
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels':
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  })
}

// ---------- 文本文件 ----------

test('文本：UTF-8 正常读取', () => {
  const r = readTextFile(enc.encode('# 标题\n正文'), 'a.md')
  assert.deepEqual(r, { ok: true, text: '# 标题\n正文', encoding: 'utf-8', warnings: [] })
})

test('文本：去掉 UTF-8 BOM', () => {
  const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, ...enc.encode('你好')])
  const r = readTextFile(bytes, 'a.txt')
  assert.ok(r.ok)
  assert.equal(r.text, '你好')
})

test('文本：GBK 编码回退', () => {
  // “你好，世界。” 的 GBK 字节
  const gbk = Uint8Array.from([0xc4, 0xe3, 0xba, 0xc3, 0xa3, 0xac, 0xca, 0xc0, 0xbd, 0xe7, 0xa1, 0xa3])
  const r = readTextFile(gbk, 'x.txt')
  assert.ok(r.ok)
  assert.equal(r.encoding, 'gbk')
  assert.equal(r.text, '你好，世界。')
})

test('文本：两种编码都不像时仍用 UTF-8 并给警告', () => {
  const r = readTextFile(new Uint8Array(400).fill(0xff), 'x.txt')
  assert.ok(r.ok)
  assert.equal(r.encoding, 'utf-8')
  assert.ok(r.warnings.length > 0)
})

test('文本：空文件、纯空白、超大、不支持的扩展名', () => {
  for (const b of [new Uint8Array(0), enc.encode('  \n\t ')]) {
    const r = readTextFile(b, 'a.md')
    assert.ok(!r.ok)
    assert.match(r.error, /文件没有可用的文字/)
  }
  const big = readTextFile(new Uint8Array(MAX_FILE_BYTES + 1), 'a.txt')
  assert.ok(!big.ok)
  assert.match(big.error, /10/)
  assert.ok(!readTextFile(enc.encode('x'), 'a.exe').ok)
})

// ---------- 分节与截断 ----------

test('分节：按 # 到 ### 标题切开，保留前言，忽略代码块里的 #', () => {
  const md = '前言\n# 一\n内容1\n## 二\n```\n# 不是标题\n```\n### 三\n内容3\n#### 四级不切'
  const s = splitSections(md, 'md')
  assert.deepEqual(s.map((x) => x.title), ['开头部分', '一', '二', '三'])
  assert.ok(s[2].text.includes('# 不是标题'))
  assert.ok(s[3].text.includes('#### 四级不切'))
  assert.equal(s[1].chars, s[1].text.length)
})

test('分节：没有标题整体算一节；空文本没有章节', () => {
  const s = splitSections('只是一段话\n没有标题', 'md')
  assert.equal(s.length, 1)
  assert.equal(s[0].text, '只是一段话\n没有标题')
  assert.deepEqual(splitSections('  ', 'md'), [])
})

test('分节：txt 按空行分段并合并到约 1500 字', () => {
  const para = '甲'.repeat(600)
  const s = splitSections([para, para, para, para, para].join('\n\n'), 'txt')
  assert.equal(s.length, 3) // 两段 | 两段 | 一段
  for (const x of s) assert.ok(x.chars <= 1500)
  assert.equal(splitSections('短文\n\n也短', 'txt').length, 1)
})

test('截断：短文不动，长文在句号处截断，不切词', () => {
  assert.deepEqual(clipForModel('你好', 10), { text: '你好', truncated: false, originalChars: 2 })
  const r = clipForModel('第一句话。第二句话。第三句话很长很长很长', 12)
  assert.equal(r.truncated, true)
  assert.equal(r.text, '第一句话。第二句话。')
  assert.equal(r.originalChars, 20)
  assert.equal(clipForModel('hello wonderful world', 10).text, 'hello')
})

// ---------- PDF ----------

test('PDF：真实抽取中文文字', async () => {
  const r = await readPdf(makePdf(true))
  assert.ok(r.ok, JSON.stringify(r))
  assert.equal(r.text.trim(), '你好')
})

test('PDF：没有文字（扫描件）给出 OCR 提示', async () => {
  const r = await readPdf(makePdf(false))
  assert.ok(!r.ok)
  assert.match(r.error, /扫描件.*OCR/)
})

test('PDF：损坏文件提示无法读取', async () => {
  const r = await readPdf(enc.encode('这不是 PDF'))
  assert.ok(!r.ok)
  assert.match(r.error, /无法读取/)
})

// ---------- docx ----------

test('docx：真实抽取纯文字', async () => {
  const r = await readDocx(makeDocx(['第一段', '第二段 &amp; 符号']))
  assert.ok(r.ok, JSON.stringify(r))
  assert.match(r.text, /第一段/)
  assert.match(r.text, /第二段 & 符号/)
})

test('docx：损坏文件与空文档', async () => {
  const bad = await readDocx(enc.encode('不是 zip'))
  assert.ok(!bad.ok)
  assert.match(bad.error, /无法读取/)
  const empty = await readDocx(makeDocx(['']))
  assert.ok(!empty.ok)
  assert.match(empty.error, /没有可用的文字/)
})

// ---------- 总入口 ----------

test('总入口：按扩展名分派', async () => {
  const a = await readDocument({ name: 'a.MD', bytes: enc.encode('# 好') })
  assert.ok(a.ok && a.text === '# 好')
  const b = await readDocument({ name: 'b.pdf', bytes: makePdf(true) })
  assert.ok(b.ok && b.text.trim() === '你好')
  const c = await readDocument({ name: 'c.docx', bytes: makeDocx(['内容']) })
  assert.ok(c.ok && c.text.includes('内容'))
})

test('总入口：不支持的格式列出支持项；超大文件拒绝', async () => {
  const r = await readDocument({ name: 'a.xlsx', bytes: enc.encode('x') })
  assert.ok(!r.ok)
  for (const ext of ['.md', '.txt', '.pdf', '.docx']) assert.ok(r.error.includes(ext))
  const big = await readDocument({ name: 'a.pdf', bytes: new Uint8Array(MAX_FILE_BYTES + 1) })
  assert.ok(!big.ok)
})
