import axios from 'axios'

const waveformRequests = new Map()

const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms))

async function requestWaveform(assetId, updateStatus) {
  const started = await axios.post('/api/editing-media/waveform-jobs', { asset_id: assetId })
  let result = started.data
  const jobId = result.job_id
  const deadline = Date.now() + 5 * 60 * 1000
  updateStatus(result.status)

  while (result.status === 'processing') {
    if (Date.now() >= deadline) throw new Error('波形生成超时')
    await wait(1200)
    const response = await axios.get(`/api/editing-media/waveform-jobs/${encodeURIComponent(jobId)}`)
    result = response.data
    updateStatus(result.status)
  }

  if (result.status === 'no_audio') return { status: 'no_audio', url: null }
  if (result.status !== 'ready' || !result.waveform_url) throw new Error(result.error || '波形生成失败')
  const image = await axios.get(result.waveform_url, { responseType: 'blob' })
  if (!image.data?.size) throw new Error('波形图片为空')
  return { status: 'ready', url: URL.createObjectURL(image.data) }
}

export function subscribeToWaveform(assetId, onStatus) {
  if (!assetId) {
    onStatus?.('no_audio')
    return { promise: Promise.resolve({ status: 'no_audio', url: null }), unsubscribe() {} }
  }

  let request = waveformRequests.get(assetId)
  if (!request) {
    request = { status: 'queued', listeners: new Set(), promise: null }
    request.promise = requestWaveform(assetId, (status) => {
      request.status = status
      request.listeners.forEach((listener) => listener(status))
    }).then((result) => {
      request.status = result.status
      request.listeners.forEach((listener) => listener(result.status))
      return result
    }).catch((error) => {
      request.status = 'failed'
      request.listeners.forEach((listener) => listener('failed'))
      waveformRequests.delete(assetId)
      throw error
    })
    waveformRequests.set(assetId, request)
  }

  if (onStatus) {
    request.listeners.add(onStatus)
    onStatus(request.status)
  }
  return {
    promise: request.promise,
    unsubscribe: () => request.listeners.delete(onStatus),
  }
}
