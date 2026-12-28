import Database from 'better-sqlite3'
import { config, ensureDataDirs, paths } from './config.js'

export type JobStatus = 'queued' | 'processing' | 'done' | 'failed'
export type JobProvider = 'colab' | 'hf'

export interface JobRow {
  id: string
  status: JobStatus
  provider: JobProvider
  resolution: number
  seed: number
  split_lr: number
  input_path: string
  output_psd_path: string | null
  error_message: string | null
  created_at: string
  updated_at: string
}

export interface WorkerRow {
  id: string
  last_heartbeat: string
  status: string
}

ensureDataDirs()

export const db = new Database(paths.dbFile)
db.pragma('journal_mode = WAL')
db.pragma('busy_timeout = 5000')

db.exec(`
  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL CHECK(status IN ('queued', 'processing', 'done', 'failed')),
    provider TEXT NOT NULL CHECK(provider IN ('colab', 'hf')),
    resolution INTEGER NOT NULL DEFAULT 768,
    seed INTEGER NOT NULL DEFAULT 42,
    split_lr INTEGER NOT NULL DEFAULT 1,
    input_path TEXT NOT NULL,
    output_psd_path TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_jobs_status_created ON jobs(status, created_at);

  CREATE TABLE IF NOT EXISTS workers (
    id TEXT PRIMARY KEY,
    last_heartbeat TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'online'
  );
`)

export function createJob(params: {
  id: string
  provider: JobProvider
  resolution: number
  seed: number
  splitLr: boolean
  inputPath: string
}): JobRow {
  const now = new Date().toISOString()
  const stmt = db.prepare(`
    INSERT INTO jobs (id, status, provider, resolution, seed, split_lr, input_path, output_psd_path, error_message, created_at, updated_at)
    VALUES (@id, 'queued', @provider, @resolution, @seed, @split_lr, @input_path, NULL, NULL, @created_at, @updated_at)
  `)
  stmt.run({
    id: params.id,
    provider: params.provider,
    resolution: params.resolution,
    seed: params.seed,
    split_lr: params.splitLr ? 1 : 0,
    input_path: params.inputPath,
    created_at: now,
    updated_at: now,
  })
  return getJobById(params.id)!
}

export function getJobById(id: string): JobRow | undefined {
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined
}

export function getQueuePosition(jobId: string): number {
  const job = getJobById(jobId)
  if (!job || job.status !== 'queued') return 0
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM jobs WHERE status = 'queued' AND created_at <= ?`
    )
    .get(job.created_at) as { cnt: number }
  return row.cnt
}

export function recordWorkerHeartbeat(workerId: string, status = 'online'): void {
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO workers (id, last_heartbeat, status)
    VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET last_heartbeat = excluded.last_heartbeat, status = excluded.status
  `).run(workerId, now, status)
}

export function getLatestWorker(): WorkerRow | undefined {
  return db
    .prepare('SELECT * FROM workers ORDER BY last_heartbeat DESC LIMIT 1')
    .get() as WorkerRow | undefined
}

export function isColabWorkerOnline(): { online: boolean; lastHeartbeat: string | null } {
  const worker = getLatestWorker()
  if (!worker) return { online: false, lastHeartbeat: null }
  const ageMs = Date.now() - Date.parse(worker.last_heartbeat)
  return {
    online: ageMs <= config.colabOfflineThresholdMs,
    lastHeartbeat: worker.last_heartbeat,
  }
}

/**
 * Atomically claims the oldest queued Colab job so multiple polls never double-claim.
 */
export const claimNextColabJob = db.transaction((): JobRow | null => {
  const row = db
    .prepare(
      `SELECT * FROM jobs WHERE status = 'queued' AND provider = 'colab' ORDER BY created_at ASC LIMIT 1`
    )
    .get() as JobRow | undefined
  if (!row) return null

  const now = new Date().toISOString()
  db.prepare(
    `UPDATE jobs SET status = 'processing', updated_at = ? WHERE id = ? AND status = 'queued'`
  ).run(now, row.id)

  return { ...row, status: 'processing', updated_at: now }
})

export function markJobProcessing(id: string, provider?: JobProvider): void {
  const now = new Date().toISOString()
  if (provider) {
    db.prepare(
      `UPDATE jobs SET status = 'processing', provider = ?, updated_at = ? WHERE id = ?`
    ).run(provider, now, id)
  } else {
    db.prepare(`UPDATE jobs SET status = 'processing', updated_at = ? WHERE id = ?`).run(now, id)
  }
}

export function markJobDone(id: string, outputPsdPath: string): void {
  const now = new Date().toISOString()
  db.prepare(
    `UPDATE jobs SET status = 'done', output_psd_path = ?, error_message = NULL, updated_at = ? WHERE id = ?`
  ).run(outputPsdPath, now, id)
}

export function markJobFailed(id: string, errorMessage: string): void {
  const now = new Date().toISOString()
  db.prepare(
    `UPDATE jobs SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`
  ).run(errorMessage.slice(0, 1000), now, id)
}

export function getQueueStats(): { queuedCount: number; processingCount: number } {
  const queued = db
    .prepare(`SELECT COUNT(*) AS cnt FROM jobs WHERE status = 'queued'`)
    .get() as { cnt: number }
  const processing = db
    .prepare(`SELECT COUNT(*) AS cnt FROM jobs WHERE status = 'processing'`)
    .get() as { cnt: number }
  return { queuedCount: queued.cnt, processingCount: processing.cnt }
}

export function listExpiredJobs(cutoffIso: string): JobRow[] {
  return db
    .prepare(`SELECT * FROM jobs WHERE updated_at < ? AND status IN ('done', 'failed')`)
    .all(cutoffIso) as JobRow[]
}

export function touchJobUpdatedAt(id: string): void {
  const now = new Date().toISOString()
  db.prepare(`UPDATE jobs SET updated_at = ? WHERE id = ? AND status = 'processing'`).run(now, id)
}

export function failOrphanedColabProcessingJobs(cutoffIso: string): number {
  const now = new Date().toISOString()
  const info = db
    .prepare(
      `UPDATE jobs SET status = 'failed', error_message = 'Worker Colab terputus atau restart saat memproses. Silakan unggah ulang.', updated_at = ?
       WHERE provider = 'colab' AND status = 'processing' AND updated_at < ?`
    )
    .run(now, cutoffIso)
  return info.changes
}

export function failStaleProcessingJobs(cutoffIso: string): number {
  const now = new Date().toISOString()
  const info = db
    .prepare(
      `UPDATE jobs SET status = 'failed', error_message = 'Job kedaluwarsa / worker terputus saat memproses. Silakan unggah ulang.', updated_at = ?
       WHERE status = 'processing' AND updated_at < ?`
    )
    .run(now, cutoffIso)
  return info.changes
}

export function deleteJobRecord(id: string): void {
  db.prepare('DELETE FROM jobs WHERE id = ?').run(id)
}
