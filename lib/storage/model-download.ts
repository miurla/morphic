import {
  createDownload,
  DownloadError,
  type Experimental_DownloadFunction
} from 'ai'
import http from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'

import { MAX_UPLOAD_FILE_SIZE } from '@/lib/utils/attachment-limits'

import { getObjectKeyFromSignedUrl, getS3InternalEndpoint } from './r2-client'

/** Nothing the app stored is larger than an upload; the rest is headroom. */
export const MAX_STORAGE_DOWNLOAD_BYTES = MAX_UPLOAD_FILE_SIZE + 1024 * 1024

// For a storage server that stops answering while nobody cancels the turn.
const STORAGE_DOWNLOAD_TIMEOUT_MS = 60 * 1000

const guardedDownload = createDownload()

function isStorageUrl(url: URL): boolean {
  return (
    !!process.env.S3_ENDPOINT &&
    getObjectKeyFromSignedUrl(url.toString()) !== undefined
  )
}

/**
 * Sends the presigned request to the configured storage, wherever that is.
 *
 * Only the path and query come from the URL. They keep the signature, so the
 * storage still decides whether this object may be read. The address comes from
 * the configuration, which is why it may be a private one.
 *
 * This is not `fetch` because the signature covers the public host, and `fetch`
 * silently replaces a `Host` header with the host it connects to.
 */
function requestStorage(
  url: URL,
  abortSignal?: AbortSignal
): Promise<http.IncomingMessage> {
  const target = new URL(getS3InternalEndpoint() || process.env.S3_ENDPOINT!)
  target.pathname = url.pathname
  target.search = url.search

  const hostname = target.hostname.replace(/^\[|\]$/g, '')
  const timeout = AbortSignal.timeout(STORAGE_DOWNLOAD_TIMEOUT_MS)
  const options: https.RequestOptions = {
    headers: { Host: url.host },
    signal: abortSignal ? AbortSignal.any([abortSignal, timeout]) : timeout,
    // Taken from the Host header by default, which would check the internal
    // endpoint's certificate against the public name.
    servername: isIP(hostname) ? '' : hostname
  }

  return new Promise((resolve, reject) => {
    const { request } = target.protocol === 'https:' ? https : http
    request(target, options).on('response', resolve).on('error', reject).end()
  })
}

async function downloadFromStorage(url: URL, abortSignal?: AbortSignal) {
  const urlText = url.toString()

  try {
    const response = await requestStorage(url, abortSignal)

    try {
      // Redirects are not followed: they could lead anywhere, and the storage
      // has no reason to send one.
      const statusCode = response.statusCode ?? 0
      if (statusCode < 200 || statusCode >= 300) {
        throw new DownloadError({
          url: urlText,
          statusCode,
          statusText: response.statusMessage
        })
      }

      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of response) {
        size += chunk.length
        if (size > MAX_STORAGE_DOWNLOAD_BYTES) {
          throw new DownloadError({
            url: urlText,
            statusCode,
            message: `Download of ${urlText} exceeded maximum size of ${MAX_STORAGE_DOWNLOAD_BYTES} bytes.`
          })
        }
        chunks.push(chunk)
      }

      return {
        data: new Uint8Array(Buffer.concat(chunks)),
        mediaType: response.headers['content-type']
      }
    } finally {
      response.destroy()
    }
  } catch (error) {
    if (DownloadError.isInstance(error)) throw error
    throw new DownloadError({ url: urlText, cause: error })
  }
}

/**
 * Downloads the files a model cannot fetch by URL itself.
 *
 * The SDK's own download refuses private addresses, which is what protects this
 * server from URLs a user puts in a message, but also rules out storage on a
 * private network. Only objects in the configured bucket are exempt from it.
 *
 * The SDK does not hand its abort signal to a custom download function, so the
 * caller has to pass it.
 */
export const downloadModelFiles = (
  files: Parameters<Experimental_DownloadFunction>[0],
  abortSignal?: AbortSignal
): ReturnType<Experimental_DownloadFunction> =>
  Promise.all(
    files.map(({ url, isUrlSupportedByModel }) => {
      if (isUrlSupportedByModel) return null
      return isStorageUrl(url)
        ? downloadFromStorage(url, abortSignal)
        : guardedDownload({ url, abortSignal })
    })
  )
