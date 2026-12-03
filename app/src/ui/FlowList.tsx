import { useRef, useState } from 'react'
import type { Flow, Workspace } from '../lib/types'
import { useI18n } from '../i18n'

interface Props {
  ws: Workspace
  /** 每个流程被多少处引用，用来显示「被引用」标记 */
  usedCount: (id: string) => number
  onSelect: (id: string) => void
  onCreate: () => void
  /** 在某个主节点的抽屉里新建子节点（名字由用户在行内输入） */
  onCreateChild: (parentId: string, name: string) => void
  onRename: (id: string, name: string) => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
  onRestore: (id: string) => void
  onExportOne: () => void
  onExportAll: () => void
  onImportBackup: (file: File) => void
}

/**
 * 左栏顶部：抽屉式的流程列表。
 * 顶层是「主节点」，每个主节点可以展开它的抽屉，抽屉里是只属于它的子节点（只有一层）。
 */
export function FlowList(p: Props) {
  const { t } = useI18n()
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [trashOpen, setTrashOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [adding, setAdding] = useState<string | null>(null)
  const [childDraft, setChildDraft] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const mains = p.ws.flows.filter((f) => !f.parentId)
  const kidsOf = (id: string) => p.ws.flows.filter((f) => f.parentId === id)
  const activeFlow = p.ws.flows.find((f) => f.id === p.ws.activeId)
  // 当前选中的是某个抽屉子节点时，它所属的主节点要保持展开，否则看不到自己选的是哪个
  const forceOpen = activeFlow?.parentId

  const toggle = (id: string) =>
    setOpen((cur) => {
      const n = new Set(cur)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const commit = () => {
    if (editing && draft.trim()) p.onRename(editing, draft.trim())
    setEditing(null)
  }
  const commitChild = (parentId: string) => {
    const name = childDraft.trim()
    setAdding(null)
    setChildDraft('')
    if (name) p.onCreateChild(parentId, name)
  }

  const row = (f: Flow, isChild: boolean) => {
    const used = p.usedCount(f.id)
    const on = f.id === p.ws.activeId
    const kids = isChild ? [] : kidsOf(f.id)
    const expanded = !isChild && (open.has(f.id) || forceOpen === f.id || adding === f.id)
    return (
      <li key={f.id} role="option" aria-selected={on} className={`${on ? 'on' : ''}${isChild ? ' child' : ''}`}>
        <div className="flow-row">
          {!isChild ? (
            <button
              className="ghost caret"
              onClick={() => toggle(f.id)}
              aria-expanded={expanded}
              aria-label={expanded ? t.drawerCollapse : t.drawerExpand}
              title={expanded ? t.drawerCollapse : t.drawerExpand}
            >
              {expanded ? '▾' : '▸'}
            </button>
          ) : (
            <span className="caret-gap" aria-hidden="true">└</span>
          )}
          {editing === f.id ? (
            <input
              type="text"
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit()
                if (e.key === 'Escape') setEditing(null)
              }}
              aria-label={t.flowRename}
            />
          ) : (
            <button
              className="flow-name"
              onClick={() => p.onSelect(f.id)}
              onDoubleClick={() => { setEditing(f.id); setDraft(f.name) }}
              title={f.name}
            >
              <span className="nm">{f.name}</span>
              {!isChild && kids.length > 0 && <span className="tag-sub">{kids.length} {t.drawerKeepOpen}</span>}
              {used > 0 && <span className="tag-sub">{t.flowUsedBy(used)}</span>}
            </button>
          )}
          {on && editing !== f.id && (
            <span className="row-actions">
              {!isChild && (
                <button
                  className="ghost"
                  onClick={() => { setOpen((c) => new Set(c).add(f.id)); setAdding(f.id); setChildDraft('') }}
                  title={t.drawerNewTitle}
                >＋</button>
              )}
              <button className="ghost" onClick={() => { setEditing(f.id); setDraft(f.name) }} title={t.flowRename}>✎</button>
              <button className="ghost" onClick={() => p.onDuplicate(f.id)} title={t.flowDuplicate}>⧉</button>
              <button className="ghost danger" onClick={() => p.onDelete(f.id)} title={t.flowDelete}>🗑</button>
            </span>
          )}
        </div>
        {expanded && (
          <ul className="drawer" role="group">
            {kids.map((k) => row(k, true))}
            {kids.length === 0 && adding !== f.id && <li className="drawer-empty">{t.drawerEmpty}</li>}
            {adding === f.id ? (
              <li className="drawer-add">
                <input
                  type="text"
                  autoFocus
                  value={childDraft}
                  placeholder={t.drawerNamePlaceholder}
                  aria-label={t.drawerNewTitle}
                  onChange={(e) => setChildDraft(e.target.value)}
                  onBlur={() => commitChild(f.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitChild(f.id)
                    if (e.key === 'Escape') { setAdding(null); setChildDraft('') }
                  }}
                />
              </li>
            ) : (
              <li>
                <button className="ghost add-child" onClick={() => { setAdding(f.id); setChildDraft('') }} title={t.drawerNewTitle}>{t.drawerAdd}</button>
              </li>
            )}
          </ul>
        )}
      </li>
    )
  }

  return (
    <div className="flowlist">
      <div className="col-title">
        <span>{t.flowsTitle}</span>
        <span className="row">
          <button className="ghost" onClick={p.onCreate} title={t.flowNew}>＋ {t.flowNew}</button>
          <span className="menu-wrap">
            <button className="ghost" onClick={() => setMenuOpen((v) => !v)} aria-haspopup="menu" aria-expanded={menuOpen} title={t.flowBackup}>⋯</button>
            {menuOpen && (
              <div className="menu" role="menu" onMouseLeave={() => setMenuOpen(false)}>
                <button role="menuitem" onClick={() => { setMenuOpen(false); p.onExportOne() }}>{t.flowExportOne}</button>
                <button role="menuitem" onClick={() => { setMenuOpen(false); p.onExportAll() }}>{t.flowBackupExport}</button>
                <button role="menuitem" onClick={() => { setMenuOpen(false); fileRef.current?.click() }}>{t.flowBackupImport}</button>
                <button role="menuitem" onClick={() => { setMenuOpen(false); setTrashOpen((v) => !v) }}>
                  {t.flowTrash}{p.ws.trash.length ? ` (${p.ws.trash.length})` : ''}
                </button>
              </div>
            )}
          </span>
        </span>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) p.onImportBackup(f)
          e.target.value = ''
        }}
      />
      <ul className="flows" role="listbox" aria-label={t.flowsTitle}>
        {mains.map((f) => row(f, false))}
      </ul>
      {trashOpen && (
        <div className="trash">
          <div className="label">{t.flowTrash}</div>
          {p.ws.trash.length === 0 ? (
            <div className="hint">{t.flowTrashEmpty}</div>
          ) : (
            p.ws.trash.map(({ flow }) => (
              <div key={flow.id} className="trash-row">
                <span className="nm" title={flow.name}>{flow.parentId ? '└ ' : ''}{flow.name}</span>
                <button className="ghost" onClick={() => p.onRestore(flow.id)}>{t.flowRestore}</button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}
