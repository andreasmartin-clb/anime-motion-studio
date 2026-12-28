import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Router, type NextFunction, type Request, type Response } from 'express'
import multer from 'multer'
import { config, paths } from '../config.js'
import {
  claimNextColabJob,
  failOrphanedColabProcessingJobs,
  getJobById,
  markJobDone,
  markJobFailed,
  recordWorkerHeartbeat,
  touchJobUpdatedAt,
} from '../db.js'

const MAX_PSD_UPLOAD_BYTES = 128 * 1024 * 1024 // 128 MB max PSD from Colab

function verifyWorkerSecret(req: Request, res: Response, next: NextFunction): void {
  const provided = String(req.header('X-Worker-Secret') || '')
  const expected = config.workerSecret

  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).json({ error: 'Unauthorized worker secret.' })
    return
  }
  next()
}

const psdUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, paths.outputsDir),
    filename: (req, _file, cb) => {
      const safeId = String(req.params.id || crypto.randomUUID()).replace(/[^a-zA-Z0-9_-]/g, '')
      cb(null, `${safeId}.psd`)
    },
  }),
  limits: { fileSize: MAX_PSD_UPLOAD_BYTES, files: 1 },
})

export const workerRouter = Router()
workerRouter.use(verifyWorkerSecret)

workerRouter.post('/heartbeat', (req, res) => {
  const workerId = String(req.header('X-Worker-Id') || 'colab-t4-default').slice(0, 64)
  const status = typeof req.body?.status === 'string' ? req.body.status.slice(0, 32) : 'busy'
  const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId.trim() : ''
  recordWorkerHeartbeat(workerId, status)
  if (jobId) {
    touchJobUpdatedAt(jobId)
  }
  res.json({ ok: true, workerId, status })
})

workerRouter.get('/next-job', (req, res) => {
  const workerId = String(req.header('X-Worker-Id') || 'colab-t4-default').slice(0, 64)
  recordWorkerHeartbeat(workerId, 'online')

  // Idle worker is asking for a new job -> any Colab job stuck in 'processing' for >45s without heartbeat is orphaned
  failOrphanedColabProcessingJobs(new Date(Date.now() - 45_000).toISOString())

  const job = claimNextColabJob()
  if (!job) {
    res.status(204).end()
    return
  }

  res.json({
    id: job.id,
    resolution: job.resolution,
    seed: job.seed,
    splitLr: Boolean(job.split_lr),
    inputUrl: `/api/worker/input/${encodeURIComponent(job.id)}`,
    inputFilename: path.basename(job.input_path),
  })
})

workerRouter.get('/input/:id', (req, res) => {
  const job = getJobById(req.params.id)
  if (!job || !fs.existsSync(job.input_path)) {
    res.status(404).json({ error: 'Input image tidak ditemukan.' })
    return
  }
  res.sendFile(path.resolve(job.input_path))
})

workerRouter.post('/complete/:id', (req, res) => {
  const jobId = req.params.id
  const job = getJobById(jobId)
  if (!job) {
    res.status(404).json({ error: 'Job tidak ditemukan.' })
    return
  }

  psdUpload.single('psd')(req, res, (err) => {
    if (err) {
      res.status(400).json({ error: err.message || 'Gagal menerima upload PSD.' })
      return
    }
    if (!req.file) {
      res.status(400).json({ error: 'Field file "psd" wajib disertakan.' })
      return
    }

    const workerId = String(req.header('X-Worker-Id') || 'colab-t4-default').slice(0, 64)
    recordWorkerHeartbeat(workerId, 'online')
    markJobDone(jobId, req.file.path)

    res.json({ ok: true, id: jobId, status: 'done', size: req.file.size })
  })
})

workerRouter.post('/fail/:id', (req, res) => {
  const jobId = req.params.id
  const job = getJobById(jobId)
  if (!job) {
    res.status(404).json({ error: 'Job tidak ditemukan.' })
    return
  }
  const workerId = String(req.header('X-Worker-Id') || 'colab-t4-default').slice(0, 64)
  recordWorkerHeartbeat(workerId, 'online')

  const message =
    typeof req.body?.error === 'string' && req.body.error.trim()
      ? req.body.error.trim()
      : 'Worker Colab gagal memproses gambar.'

  markJobFailed(jobId, message)
  res.json({ ok: true, id: jobId, status: 'failed' })
})
