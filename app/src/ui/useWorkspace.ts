import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Flow, Workspace } from '../lib/types'
import { promoteNodeToChild } from '../lib/promote'
import {
  clearSubflow,
  createDrawerChild,
  createFlow,
  deleteFlow,
  duplicateFlow,
  exportBackup,
  importBackup,
  loadWorkspace,
  referencesTo,
  renameFlow,
  restoreFromTrash,
  saveWorkspace,
  setActive,
  setSubflow,
  updateFlow,
  type DeleteResult,
  type LinkRef,
} from '../lib/store'

export interface SaveState {
  /** 最近一次保存是否失败；失败时页面要明确提示，不能静默 */
  error: string | null
  savedAt: number | null
}

/**
 * 多流程存档的状态与自动保存。
 * - 任何改动后延迟 ~800ms 写入 localStorage；
 * - 写入失败会保留错误信息，直到下一次成功；
 * - 另一个标签页改过存档时，用 storage 事件提示，而不是悄悄覆盖。
 */
export function useWorkspace(lang: 'zh' | 'en' = 'zh') {
  // 语言只影响「新建时」起的默认名；放进 ref，切换语言不会让下面的 api 重新生成
  const langRef = useRef(lang)
  langRef.current = lang
  const [ws, setWs] = useState<Workspace>(() => loadWorkspace(window.localStorage, { lang }))
  const [save, setSave] = useState<SaveState>({ error: null, savedAt: null })
  const [foreignChange, setForeignChange] = useState(false)
  const timer = useRef<number | null>(null)
  const latest = useRef(ws)
  latest.current = ws
  const firstRun = useRef(true)

  const flush = useCallback(() => {
    if (timer.current) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    const r = saveWorkspace(window.localStorage, latest.current)
    setSave(r.ok ? { error: null, savedAt: Date.now() } : { error: r.error, savedAt: null })
    return r.ok
  }, [])

  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false
      return
    }
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 800)
    return () => {
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [ws, flush])

  // 关闭页面前把还没写的改动写出去
  useEffect(() => {
    const h = () => {
      if (timer.current) flush()
    }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [flush])

  useEffect(() => {
    const h = (e: StorageEvent) => {
      if (e.key === 'studio.workspace' && e.newValue !== null) setForeignChange(true)
    }
    window.addEventListener('storage', h)
    return () => window.removeEventListener('storage', h)
  }, [])

  const active: Flow = useMemo(() => ws.flows.find((f) => f.id === ws.activeId) ?? ws.flows[0], [ws])

  const api = useMemo(
    () => ({
      /** 新建流程并切换过去，返回新流程的编号 */
      create: (init?: string | { code?: string; description?: string; name?: string }): string => {
        const opt = typeof init === 'string' ? { code: init } : (init ?? {})
        let next = createFlow(latest.current, { lang: langRef.current })
        // 起始内容要和新建放在同一次状态更新里，否则切换流程时画布载入的是空白
        if (opt.code !== undefined || opt.description !== undefined) {
          next = updateFlow(next, next.activeId, {
            ...(opt.code !== undefined ? { code: opt.code } : {}),
            ...(opt.description !== undefined ? { description: opt.description } : {}),
          })
        }
        if (opt.name) next = renameFlow(next, next.activeId, opt.name)
        latest.current = next
        setWs(next)
        return next.activeId
      },
      /** 在某主节点的抽屉里新建子节点并切换过去；失败（名字为空、父级不存在、超过一层）返回原因 */
      createChild: (parentId: string, name: string): { ok: true; id: string } | { ok: false; reason: string } => {
        const r = createDrawerChild(latest.current, parentId, name)
        if (!r.ok) return r
        latest.current = r.ws
        setWs(r.ws)
        return { ok: true, id: r.id }
      },
      /** 把某张图里的一个节点变成它抽屉里的子节点，并切换到那个子节点 */
      promote: (flowId: string, nodeId: string) => {
        const r = promoteNodeToChild(latest.current, flowId, nodeId)
        if (!r.ok) return r
        latest.current = r.ws
        setWs(r.ws)
        return r
      },
      rename: (id: string, name: string) => setWs((w) => renameFlow(w, id, name)),
      duplicate: (id: string) => setWs((w) => duplicateFlow(w, id, { lang: langRef.current })),
      remove: (id: string): DeleteResult => {
        const r = deleteFlow(latest.current, id, { lang: langRef.current })
        if (r.ok) setWs(r.ws)
        return r
      },
      restore: (id: string) => setWs((w) => restoreFromTrash(w, id)),
      select: (id: string) => setWs((w) => setActive(w, id)),
      update: (id: string, patch: Partial<Pick<Flow, 'code' | 'description' | 'subflows'>>) =>
        setWs((w) => updateFlow(w, id, patch)),
      link: (flowId: string, nodeId: string, subId: string) => {
        const r = setSubflow(latest.current, flowId, nodeId, subId)
        if (r.ok) setWs(r.ws)
        return r
      },
      unlink: (flowId: string, nodeId: string) => setWs((w) => clearSubflow(w, flowId, nodeId)),
      usedBy: (subId: string): LinkRef[] => referencesTo(latest.current, subId),
      exportAll: () => exportBackup(latest.current),
      importAll: (json: string, mode: 'merge' | 'replace') => {
        const r = importBackup(json, latest.current, mode)
        if (r.ok) setWs(r.ws)
        return r
      },
      /** 立刻写盘（手动导出前、切换流程前可以调用） */
      flush,
      reloadFromDisk: () => {
        setWs(loadWorkspace(window.localStorage, { lang: langRef.current }))
        setForeignChange(false)
      },
      dismissForeign: () => setForeignChange(false),
    }),
    [flush],
  )

  return { ws, active, save, foreignChange, api }
}
