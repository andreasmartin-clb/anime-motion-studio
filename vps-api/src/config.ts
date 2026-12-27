import path from 'node:path'
import fs from 'node:fs'
import dotenv from 'dotenv'

dotenv.config()

const defaultDataDir = path.resolve(process.cwd(), 'data')

export const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  dataDir: path.resolve(process.env.DATA_DIR || defaultDataDir),
  frontendDistDir: path.resolve(
    process.env.FRONTEND_DIST_DIR || path.resolve(process.cwd(), '../frontend/dist')
  ),
  workerSecret: process.env.WORKER_SECRET || 'dev-worker-secret-change-me',
  colabOfflineThresholdMs: Number(process.env.COLAB_OFFLINE_THRESHOLD_SEC || 30) * 1000,
  tempTtlMs: Number(process.env.TEMP_TTL_MINUTES || 60) * 60 * 1000,
  maxTempBytes: Number(process.env.MAX_TEMP_MB || 2048) * 1024 * 1024,
  hfSpaceId: process.env.HF_SPACE_ID || '24yearsold/see-through-demo',
  defaultHfToken: process.env.DEFAULT_HF_TOKEN || '',
  enableHfFallback: process.env.ENABLE_HF_FALLBACK !== 'false',
}

export const paths = {
  dbFile: path.join(config.dataDir, 'queue.sqlite'),
  uploadsDir: path.join(config.dataDir, 'uploads'),
  outputsDir: path.join(config.dataDir, 'outputs'),
  convertDir: path.join(config.dataDir, 'convert'),
}

export function ensureDataDirs(): void {
  for (const dir of [config.dataDir, paths.uploadsDir, paths.outputsDir, paths.convertDir]) {
    fs.mkdirSync(dir, { recursive: true })
  }
}
