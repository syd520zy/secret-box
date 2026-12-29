import { encryptBytes, decryptBytes, type Envelope } from '../src/utils/vault-crypto'

// This one-use UI checkpoint is local only. Never include it in a backup or weekly snapshot.
type Point = { revision: string; box: Envelope }
function localPoint(write?: Point): Promise<Point | undefined> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('anxin.local', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('vault')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result,
        tx = db.transaction('vault', 'readwrite'),
        store = tx.objectStore('vault')
      const read = store.get('resume')
      if (write) store.put(write, 'resume')
      else store.delete('resume')
      tx.oncomplete = () => {
        db.close()
        resolve(read.result)
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error)
      }
    }
  })
}
export async function packView(key: CryptoKey, revision: string, state: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(state))
  try {
    return { revision, box: await encryptBytes(key, bytes, revision, 'offline-resume-v1') }
  } finally {
    bytes.fill(0)
  }
}
export async function unpackView<T>(key: CryptoKey, revision: string, point?: Point): Promise<T | undefined> {
  if (!point || point.revision !== revision) return
  const bytes = await decryptBytes(key, point.box, revision, 'offline-resume-v1')
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T
  } finally {
    bytes.fill(0)
  }
}
let saved: Promise<Point | undefined> | undefined
export function suspendView(key: CryptoKey, revision: string, state: unknown) {
  const encoded = packView(key, revision, state)
  const previous = saved
  saved = encoded
    .then(async (point) => {
      await previous
      await localPoint(point).catch(() => undefined)
      return point
    })
    .catch(() => undefined)
}
export async function takeView<T>(key: CryptoKey, revision: string) {
  const pending = saved
  const point = await pending
  const disk = await localPoint().catch(() => undefined)
  if (pending === saved) saved = undefined
  return unpackView<T>(key, revision, point ?? disk)
}
