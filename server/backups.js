import { createReadStream, existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dayKey, offset } from '../src/model.ts'
import path from 'node:path'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { backup } from './workspace.js'

// A private bucket dedicated to backups, never the public download bucket.
// Record success after PUT. Failed uploads are retried on the next hourly pass.
export function backups(db, pool, dir, env = process.env, client) {
  const { R2_BUCKET: bucket, R2_ENDPOINT: endpoint, R2_ACCESS_KEY_ID: accessKeyId, R2_SECRET_ACCESS_KEY: secretAccessKey } = env
  if ([bucket, endpoint, accessKeyId, secretAccessKey].some(Boolean) && !(bucket && endpoint && accessKeyId && secretAccessKey))
    throw new Error('Incomplete R2 backup configuration')
  const s3 = client ?? (bucket && new S3Client({ endpoint, region: 'auto', credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED', forcePathStyle: true }))
  let running = false
  return async function run() {
    if (running) return
    running = true
    try {
      backup(db, dir, 'accounts')
      for (const { id } of db.prepare('SELECT id FROM workspaces').all()) {
        try { pool.snapshot(id, dir) } catch (error) { console.error('Workspace backup failed', id, error.message) }
      }
      // Also age out snapshots for boards that have since been deleted.
      for (const name of readdirSync(dir)) {
        const day = name.match(/^[0-9a-f-]{36}-(\d{4}-\d\d-\d\d)\.db$/)?.[1]
        if (day && day < offset(dayKey(), -14)) rmSync(path.join(dir, name))
      }
      if (!s3) return
      for (const { name } of db.prepare('SELECT name FROM uploaded').all()) {
        if (!existsSync(path.join(dir, name))) db.prepare('DELETE FROM uploaded WHERE name = ?').run(name)
      }
      for (const name of readdirSync(dir)) {
        if (!/^(accounts|[0-9a-f-]{36})-\d{4}-\d\d-\d\d\.db$/.test(name)) continue
        if (db.prepare('SELECT 1 FROM uploaded WHERE name = ?').get(name)) continue
        const file = path.join(dir, name)
        const stream = createReadStream(file)
        try {
          await s3.send(new PutObjectCommand({ Bucket: bucket, Key: 'duskboard/' + name,
            Body: stream, ContentLength: statSync(file).size, ContentType: 'application/octet-stream' }))
          db.prepare('INSERT OR IGNORE INTO uploaded VALUES (?)').run(name)
        } catch (error) { console.error('Off-site backup failed', name, error.message) }
        finally { stream.destroy() }
      }
    } finally { running = false }
  }
}
