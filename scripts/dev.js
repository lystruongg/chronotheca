import { spawn } from 'node:child_process'
import path from 'node:path'

const isWindows = process.platform === 'win32'
const nodeBin = process.execPath
const viteBin = path.resolve(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js')

const children = []

function startProcess(label, command, args) {
  const child = spawn(command, args, {
    stdio: 'inherit',
    env: process.env,
    windowsHide: false,
  })
  child.on('exit', (code, signal) => {
    if (signal) return
    if (code && code !== 0) {
      console.error(`[${label}] exited with code ${code}`)
    }
  })
  children.push(child)
  return child
}

startProcess('server', nodeBin, ['--watch', '--watch-path=server', 'server/index.js'])
startProcess('vite', nodeBin, [viteBin])

function shutdown() {
  for (const child of children) {
    if (!child.killed) {
      child.kill(isWindows ? undefined : 'SIGTERM')
    }
  }
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
