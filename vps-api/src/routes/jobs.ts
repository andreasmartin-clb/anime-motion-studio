import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { Router } from 'express'
import multer from 'multer'
import { paths } from '../config.js'
import {
  createJob,
  failOrphanedColabProcessingJobs,
  getJobById,
  getQueuePosition,
  getQueueStats,
  isColabWorkerOnline,
  markJobFailed,
  type JobRow,
} from '../db.js'
import { runHfSpaceFallback } from '../providers/hfFallback.js'

const MAX_IMAGE_BYTES = 10 * 1024 * 1024 // 10 MB

const ALLOWED_MIMES: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
}

let cachedFfmpegAvailable: boolean | null = null
export function checkFfmpegAvailable(): boolean {
  if (cachedFfmpegAvailable !== null) return cachedFfmpegAvailable
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 3000 })
    cachedFfmpegAvailable = true
  } catch {
    cachedFfmpegAvailable = false
  }
  return cachedFfmpegAvailable
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, paths.uploadsDir),
    filename: (_req, file, cb) => {
      const ext = ALLOWED_MIMES[file.mimetype] || '.png'
      cb(null, `${crypto.randomUUID()}${ext}`)
    },
  }),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIMES[file.mimetype]) {
      cb(new Error('Format gambar tidak didukung. Gunakan PNG, JPG, atau WebP.'))
      return
    }
    cb(null, true)
  },
})

function serializeJob(job: JobRow) {
  return {
    id: job.id,
    status: job.status,
    provider: job.provider,
    queuePosition: job.status === 'queued' ? getQueuePosition(job.id) : 0,
    resolution: job.resolution,
    seed: job.seed,
    splitLr: Boolean(job.split_lr),
    errorMessage: job.error_message,
    createdAt: job.created_at,
    updatedAt: job.updated_at,
  }
}

export const jobsRouter = Router()

jobsRouter.get('/status', (_req, res) => {
  failOrphanedColabProcessingJobs(new Date(Date.now() - 90_000).toISOString())
  const { online, lastHeartbeat } = isColabWorkerOnline()
  const stats = getQueueStats()
  res.json({
    colabOnline: online,
    activeMode: online ? 'colab' : 'hf-fallback',
    lastHeartbeat,
    queuedCount: stats.queuedCount,
    processingCount: stats.processingCount,
    ffmpegAvailable: checkFfmpegAvailable(),
  })
})

jobsRouter.post('/jobs', (req, res) => {
  upload.single('image')(req, res, (uploadErr) => {
    if (uploadErr) {
      res.status(400).json({
        error:
          uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'Ukuran gambar melebihi batas maksimal 10 MB.'
            : uploadErr.message || 'Gagal mengunggah gambar.',
      })
      return
    }

    if (!req.file) {
      res.status(400).json({ error: 'Field gambar ("image") wajib disertakan.' })
      return
    }

    const rawRes = Number(req.body?.resolution ?? 768)
    const resolution = rawRes === 1024 ? 1024 : 768
    const rawSeed = Number(req.body?.seed ?? 42)
    const seed = Number.isFinite(rawSeed) ? Math.max(0, Math.min(2147483647, Math.trunc(rawSeed))) : 42
    const splitLr = String(req.body?.split_lr ?? 'true').toLowerCase() !== 'false'
    const userHfToken = typeof req.body?.hf_token === 'string' ? req.body.hf_token.trim() : undefined

    const { online: colabOnline } = isColabWorkerOnline()
    const provider = colabOnline ? 'colab' : 'hf'
    const jobId = crypto.randomUUID()

    const job = createJob({
      id: jobId,
      provider,
      resolution,
      seed,
      splitLr,
      inputPath: req.file.path,
    })

    if (provider === 'hf') {
      void runHfSpaceFallback(job, userHfToken)
    }

    res.status(202).json(serializeJob(job))
  })
})

jobsRouter.get('/jobs/:id', (req, res) => {
  const job = getJobById(req.params.id)
  if (!job) {
    res.status(404).json({ error: 'Job tidak ditemukan atau sudah kedaluwarsa.' })
    return
  }
  res.json(serializeJob(job))
})

jobsRouter.get('/jobs/:id/psd', (req, res) => {
  const job = getJobById(req.params.id)
  if (!job) {
    res.status(404).json({ error: 'Job tidak ditemukan.' })
    return
  }
  if (job.status !== 'done' || !job.output_psd_path || !fs.existsSync(job.output_psd_path)) {
    res.status(409).json({ error: 'File PSD belum siap atau sudah dibersihkan.' })
    return
  }

  const safeName = `seethrough_${path.basename(job.id, path.extname(job.id)).slice(0, 12)}.psd`
  res.setHeader('Content-Type', 'image/vnd.adobe.photoshop')
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`)
  fs.createReadStream(job.output_psd_path).pipe(res)
})

jobsRouter.post('/jobs/:id/cancel', (req, res) => {
  const job = getJobById(req.params.id)
  if (!job) {
    res.status(404).json({ error: 'Job tidak ditemukan.' })
    return
  }
  if (job.status === 'queued' || job.status === 'processing') {
    markJobFailed(job.id, 'Dibatalkan oleh pengguna.')
  }
  const updated = getJobById(job.id)!
  res.json(serializeJob(updated))
})
