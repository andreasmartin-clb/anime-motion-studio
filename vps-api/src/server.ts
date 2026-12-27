import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import cors from 'cors'
import rateLimit from 'express-rate-limit'
import { config, ensureDataDirs } from './config.js'
import { startCleanupScheduler } from './cleanup.js'
import { jobsRouter } from './routes/jobs.js'
import { workerRouter } from './routes/worker.js'
import { convertRouter } from './routes/convert.js'

ensureDataDirs()

const app = express()
app.set('trust proxy', 1)

app.use(cors())
app.use(express.json({ limit: '2mb' }))

// Rate limit public submission endpoints while leaving reverse-polling worker fast
const publicApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
})

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, uptimeSec: Math.round(process.uptime()) })
})

app.use('/api/worker', workerRouter)
app.use('/api', publicApiLimiter, jobsRouter)
app.use('/api', publicApiLimiter, convertRouter)

// Serve built frontend/dist on the same single port (3000) for InstaBox Public Port
if (fs.existsSync(config.frontendDistDir)) {
  app.use(
    express.static(config.frontendDistDir, {
      index: 'index.html',
      maxAge: '1h',
    })
  )

  // SPA fallback (Express 5 named wildcard)
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next()
      return
    }
    res.sendFile(path.join(config.frontendDistDir, 'index.html'))
  })
} else {
  app.get('/', (_req, res) => {
    res.status(200).send(
      'KomaMotion VPS API running. Build frontend (frontend/dist) to serve web UI on this port.'
    )
  })
}

// JSON 404 for unknown /api routes
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint tidak ditemukan.' })
})

startCleanupScheduler(10 * 60 * 1000)

app.listen(config.port, config.host, () => {
  console.log(
    `[vps-api] listening on http://${config.host}:${config.port} (dataDir=${config.dataDir})`
  )
})
