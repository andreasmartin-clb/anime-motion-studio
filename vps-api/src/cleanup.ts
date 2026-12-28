import fs from 'node:fs'
import path from 'node:path'
import { config, paths } from './config.js'
import { deleteJobRecord, failStaleProcessingJobs, listExpiredJobs } from './db.js'

interface FileEntry {
  fullPath: string
  mtimeMs: number
  size: number
}

function collectFiles(dir: string): FileEntry[] {
  if (!fs.existsSync(dir)) return []
  const out: FileEntry[] = []
  for (const name of fs.readdirSync(dir)) {
    const fullPath = path.join(dir, name)
    try {
      const stat = fs.statSync(fullPath)
      if (stat.isFile()) {
        out.push({ fullPath, mtimeMs: stat.mtimeMs, size: stat.size })
      }
    } catch {
      // Ignore files deleted concurrently
    }
  }
  return out
}

function safeUnlink(filePath: string | null | undefined): boolean {
  if (!filePath) return false
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath)
      return true
    }
  } catch {
    // Ignore errors
  }
  return false
}

export function runTempCleanup(): {
  expiredFilesRemoved: number
  capFilesRemoved: number
  remainingBytes: number
} {
  const now = Date.now()
  const cutoffMs = now - config.tempTtlMs
  const cutoffIso = new Date(cutoffMs).toISOString()
  const staleProcessingCutoffIso = new Date(now - 25 * 60 * 1000).toISOString()
  failStaleProcessingJobs(staleProcessingCutoffIso)

  let expiredFilesRemoved = 0
  let capFilesRemoved = 0

  // 1. Clean expired completed/failed DB jobs & their input/output files
  const expiredJobs = listExpiredJobs(cutoffIso)
  for (const job of expiredJobs) {
    if (safeUnlink(job.input_path)) expiredFilesRemoved++
    if (safeUnlink(job.output_psd_path)) expiredFilesRemoved++
    deleteJobRecord(job.id)
  }

  // 2. Clean any orphaned temp files older than TTL across uploads, outputs, and convert dirs
  const allDirs = [paths.uploadsDir, paths.outputsDir, paths.convertDir]
  for (const dir of allDirs) {
    for (const file of collectFiles(dir)) {
      if (file.mtimeMs < cutoffMs) {
        if (safeUnlink(file.fullPath)) expiredFilesRemoved++
      }
    }
  }

  // 3. Enforce hard 2 GB cap (essential for 20 GiB InstaBox /data disk)
  const remaining = allDirs
    .flatMap((dir) => collectFiles(dir))
    .sort((a, b) => a.mtimeMs - b.mtimeMs)

  let totalBytes = remaining.reduce((acc, f) => acc + f.size, 0)
  for (const file of remaining) {
    if (totalBytes <= config.maxTempBytes) break
    if (safeUnlink(file.fullPath)) {
      totalBytes -= file.size
      capFilesRemoved++
    }
  }

  return {
    expiredFilesRemoved,
    capFilesRemoved,
    remainingBytes: Math.max(0, totalBytes),
  }
}

export function startCleanupScheduler(intervalMs = 10 * 60 * 1000): NodeJS.Timeout {
  runTempCleanup()
  const timer = setInterval(() => {
    const res = runTempCleanup()
    if (res.expiredFilesRemoved > 0 || res.capFilesRemoved > 0) {
      console.log(
        `[cleanup] removed expired=${res.expiredFilesRemoved}, overCap=${res.capFilesRemoved}, tempMB=${(
          res.remainingBytes /
          (1024 * 1024)
        ).toFixed(1)}`
      )
    }
  }, intervalMs)
  timer.unref()
  return timer
}
