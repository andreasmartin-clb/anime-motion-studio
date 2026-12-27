import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { Router } from 'express'
import multer from 'multer'
import { paths } from '../config.js'
import { checkFfmpegAvailable } from './jobs.js'

const MAX_VIDEO_BYTES = 120 * 1024 * 1024 // 120 MB WebM input cap

const uploadVideo = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, paths.convertDir),
    filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.webm`),
  }),
  limits: { fileSize: MAX_VIDEO_BYTES, files: 1 },
})

function safeDelete(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath)
  } catch {
    // ignore cleanup race
  }
}

export const convertRouter = Router()

/**
 * POST /api/convert-mp4
 * Converts a browser-recorded WebM clip into H.264 MP4 (yuv420p + faststart)
 * using native Linux ffmpeg on InstaBox's 4 vCPU, then immediately deletes both
 * temp files once streaming finishes so the 20 GiB disk stays clean.
 */
convertRouter.post('/convert-mp4', (req, res) => {
  if (!checkFfmpegAvailable()) {
    res.status(503).json({
      error: 'Native ffmpeg belum terpasang di server. Gunakan ekspor WebM atau pasang ffmpeg via setup-instabox.sh.',
    })
    return
  }

  uploadVideo.single('video')(req, res, (uploadErr) => {
    if (uploadErr) {
      res.status(400).json({ error: uploadErr.message || 'Gagal mengunggah video WebM.' })
      return
    }
    if (!req.file) {
      res.status(400).json({ error: 'Field file "video" (WebM) wajib disertakan.' })
      return
    }

    const inputPath = req.file.path
    const outputPath = path.join(paths.convertDir, `${crypto.randomUUID()}.mp4`)
    const fpsRaw = Number(req.body?.fps ?? 30)
    const fps = fpsRaw === 60 ? 60 : 30

    const cleanupBoth = () => {
      safeDelete(inputPath)
      safeDelete(outputPath)
    }

    const args = [
      '-y',
      '-i',
      inputPath,
      '-vf',
      'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-r',
      String(fps),
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-an',
      outputPath,
    ]

    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderrBuf = ''
    proc.stderr.on('data', (chunk) => {
      stderrBuf = (stderrBuf + String(chunk)).slice(-2000)
    })

    const killTimer = setTimeout(() => {
      proc.kill('SIGKILL')
    }, 120_000)

    proc.on('error', (err) => {
      clearTimeout(killTimer)
      cleanupBoth()
      if (!res.headersSent) {
        res.status(500).json({ error: `Gagal menjalankan ffmpeg: ${err.message}` })
      }
    })

    proc.on('close', (code) => {
      clearTimeout(killTimer)
      if (code !== 0 || !fs.existsSync(outputPath)) {
        cleanupBoth()
        if (!res.headersSent) {
          res.status(500).json({
            error: `Konversi MP4 gagal (exit ${code}). ${stderrBuf.split('\n').slice(-2).join(' ')}`,
          })
        }
        return
      }

      res.setHeader('Content-Type', 'video/mp4')
      res.setHeader('Content-Disposition', 'attachment; filename="komamotion_loop.mp4"')

      const stream = fs.createReadStream(outputPath)
      stream.on('close', cleanupBoth)
      stream.on('error', () => {
        cleanupBoth()
        if (!res.headersSent) res.status(500).end()
      })
      res.on('close', cleanupBoth)
      stream.pipe(res)
    })
  })
})
