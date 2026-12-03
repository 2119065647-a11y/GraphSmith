/**
 * 「真实 langgraph 运行」类测试用的环境探测。不依赖任何固定路径。
 *
 * 找 Python 的顺序：
 *   1. 环境变量 STUDIO_TEST_PYTHON（指定哪个 python）
 *   2. app/.venv（可选：python -m venv .venv && .venv/bin/pip install langgraph）
 *   3. 系统里的 python3 / python
 * 找到后还要确认能 import langgraph；不行就整组测试跳过，并给出原因，而不是失败。
 * 这类测试会把生成的 .py 写到系统临时目录，不会写进仓库。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))

function candidates(): string[] {
  const list: string[] = []
  if (process.env.STUDIO_TEST_PYTHON) list.push(process.env.STUDIO_TEST_PYTHON)
  const venv = join(here, '..', '..', '..', '.venv')
  list.push(join(venv, 'Scripts', 'python.exe'), join(venv, 'bin', 'python'))
  list.push('python3', 'python')
  return list
}

function usable(py: string): boolean {
  // 带路径的先看文件在不在；裸命令名交给 spawn 去找
  if (/[\\/]/.test(py) && !existsSync(py)) return false
  const r = spawnSync(py, ['-c', 'import langgraph, sys; sys.stdout.write("ok")'], { encoding: 'utf-8', timeout: 20000 })
  return r.status === 0 && r.stdout.trim() === 'ok'
}

export interface PyEnv {
  /** 可用的 python 命令；没有则为 null */
  py: string | null
  /** node:test 的 skip 选项：可用时是 false，不可用时是一句原因 */
  skip: false | string
  /** 本次运行专用的临时目录（用到时才创建） */
  dir(): string
}

let cached: PyEnv | null = null
let tmp: string | null = null

export function pythonEnv(): PyEnv {
  if (cached) return cached
  const py = candidates().find(usable) ?? null
  cached = {
    py,
    skip: py ? false : '没有装了 langgraph 的 Python：设置 STUDIO_TEST_PYTHON，或在 app 里 python -m venv .venv 后 pip install langgraph',
    dir(): string {
      if (!tmp) tmp = mkdtempSync(join(tmpdir(), 'studio-lg-'))
      return tmp as string
    },
  }
  return cached
}
