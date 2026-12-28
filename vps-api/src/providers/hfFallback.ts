import fs from 'node:fs'
import path from 'node:path'
import { Client } from '@gradio/client'
import { config, paths } from '../config.js'
import { markJobDone, markJobFailed, markJobProcessing, type JobRow } from '../db.js'

const activeHfJobs = new Set<string>()

function extractFileUrl(payload: unknown): string | null {
  if (!payload) return null
  if (typeof payload === 'string' && (payload.startsWith('http://') || payload.startsWith('https://'))) {
    return payload
  }
  if (Array.isArray(payload)) {
    for (const item of payload) {
      const found = extractFileUrl(item)
      if (found) return found
    }
    return null
  }
  if (typeof payload === 'object') {
    const obj = payload as Record<string, unknown>
    if (typeof obj.url === 'string' && obj.url.startsWith('http')) {
      return obj.url
    }
    if (typeof obj.path === 'string' && obj.path.startsWith('http')) {
      return obj.path
    }
    for (const val of Object.values(obj)) {
      const found = extractFileUrl(val)
      if (found) return found
    }
  }
  return null
}

/**
 * Runs fallback inference on Hugging Face Space (24yearsold/see-through-demo)
 * when the user's Colab Free T4 worker has been offline for >30 seconds.
 */
export async function runHfSpaceFallback(job: JobRow, userHfToken?: string): Promise<void> {
  if (activeHfJobs.has(job.id)) return
  activeHfJobs.add(job.id)
  markJobProcessing(job.id, 'hf')

  try {
    if (!config.enableHfFallback) {
      throw new Error(
        'Worker Google Colab sedang offline dan fallback Hugging Face Space dinonaktifkan. Jalankan notebook Colab atau unggah .psd secara manual.'
      )
    }

    const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${label} timeout setelah ${Math.round(ms / 1000)} detik.`)), ms)
        promise.then(
          (v) => {
            clearTimeout(timer)
            resolve(v)
          },
          (e) => {
            clearTimeout(timer)
            reject(e)
          }
        )
      })

    const token = (userHfToken || config.defaultHfToken || '').trim()
    const connectOpts = token ? { hf_token: token as `hf_${string}` } : undefined
    const client = await withTimeout<Client>(
      Client.connect(config.hfSpaceId, connectOpts),
      45_000,
      'Koneksi HF Space'
    )

    const imageBuffer = fs.readFileSync(job.input_path)
    const ext = path.extname(job.input_path).toLowerCase()
    const mime =
      ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.webp'
          ? 'image/webp'
          : 'image/png'
    const imageBlob = new Blob([imageBuffer], { type: mime })

    // Cap resolution to 768 on ZeroGPU fallback to reduce timeout risk
    const safeResolution = Math.min(job.resolution || 768, 768)

    // Inspect available endpoints dynamically so minor Gradio updates do not break fallback
    const apiInfo = await client.view_api().catch(() => null)
    let endpointName: string | number = 0
    if (apiInfo && apiInfo.named_endpoints) {
      const named = Object.keys(apiInfo.named_endpoints)
      const preferred = named.find((k) => /predict|infer|psd|generate|run|split/i.test(k))
      if (preferred) endpointName = preferred
    }

    let result: unknown
    try {
      result = await withTimeout(
        client.predict(endpointName, [imageBlob, safeResolution, job.seed, Boolean(job.split_lr)]),
        180_000,
        'Antrean HF Space ZeroGPU'
      )
    } catch {
      // Retry with minimal single-image signature if Space uses simplified inputs
      result = await withTimeout(
        client.predict(endpointName, [imageBlob]),
        180_000,
        'Antrean HF Space ZeroGPU'
      )
    }

    const psdUrl = extractFileUrl((result as { data?: unknown })?.data ?? result)
    if (!psdUrl) {
      throw new Error(
        'HF Space tidak mengembalikan file PSD. Coba nyalakan worker Google Colab T4 atau unggah file .psd secara manual.'
      )
    }

    const headers: Record<string, string> = {}
    if (token) headers.Authorization = `Bearer ${token}`

    const downloadRes = await fetch(psdUrl, { headers })
    if (!downloadRes.ok) {
      throw new Error(`Gagal mengunduh hasil PSD dari HF Space (HTTP ${downloadRes.status}).`)
    }

    const psdBytes = Buffer.from(await downloadRes.arrayBuffer())
    if (psdBytes.length < 26) {
      throw new Error('File PSD hasil HF Space terlalu kecil / korup.')
    }

    const outPath = path.join(paths.outputsDir, `${job.id}.psd`)
    fs.writeFileSync(outPath, psdBytes)
    markJobDone(job.id, outPath)
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err)
    let friendly = rawMsg
    if (/quota|zerogpu|429|rate limit|gpu duration/i.test(rawMsg)) {
      friendly =
        'Kuota gratis Hugging Face ZeroGPU habis (~1-2x/hari). Nyalakan worker Google Colab T4 gratis (colab-worker/colab_worker.ipynb) atau masukkan HF Token sendiri / unggah PSD manual.'
    } else if (/fetch failed|ENOTFOUND|ECONNREFUSED|timeout/i.test(rawMsg)) {
      friendly =
        'Gagal terhubung ke HF Space (24yearsold/see-through-demo). Jalankan worker Google Colab T4 atau unggah file .psd secara manual.'
    }
    markJobFailed(job.id, friendly)
  } finally {
    activeHfJobs.delete(job.id)
  }
}
