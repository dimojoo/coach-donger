import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { copyFile, link, mkdir, mkdtemp, rmdir, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import ffmpeg from 'ffmpeg-static'

// Reject URLs, network paths, playlists and other indirect inputs. FFmpeg
// receives the resolved path as a single argument, never a shell command.
const formats = 'matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,avi,flv,mpegts'
async function input(file, seek = 0) {
  if (typeof file !== 'string' || !file.trim() || /^(?:[a-z][\w+.-]+:|[\\/]{2})/i.test(file)) {
    throw new Error('Choose a local recording.')
  }
  const path = resolve(file)
  if (!(await stat(path).catch(() => null))?.isFile()) throw new Error('Recording not found.')
  return [
    '-protocol_whitelist', 'file', '-format_whitelist', formats,
    '-threads', '4', '-ss', seek.toFixed(6), '-i', path, '-map', '0:V:0'
  ]
}

function run(args, { signal, timeout = 30000, report, info = false } = {}) {
  signal?.throwIfAborted()
  const binary = process.env.FFMPEG_PATH || ffmpeg
  if (!binary) throw new Error('Set FFMPEG_PATH to a local FFmpeg executable.')
  return new Promise((accept, reject) => {
    const child = spawn(binary, [
      '-nostdin', '-hide_banner', '-nostats', '-loglevel', info ? 'info' : 'error', '-n',
      ...(report ? ['-progress', 'pipe:1'] : []), ...args
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = '', pending = '', size = 0, failure
    const chunks = []
    function stop(error) {
      failure ??= error
      child.kill('SIGKILL')
    }
    const timer = setTimeout(() => stop(new Error('FFmpeg timed out.')), timeout)
    const cancel = () => stop(signal.reason)
    signal?.addEventListener('abort', cancel, { once: true })
    child.on('error', () => { failure ??= new Error('Could not run FFmpeg. Check FFMPEG_PATH.') })
    child.stderr.setEncoding('utf8').on('data', part => {
      if (stderr.length < 65536) stderr += part
    })
    child.stdout.on('data', part => {
      if (failure) return
      size += part.length
      if (size > 4 * 1024 * 1024) return stop(new Error('FFmpeg output exceeded the size limit.'))
      if (!report) return chunks.push(part)
      const lines = (pending + part.toString()).split('\n')
      pending = lines.pop()
      for (const line of lines) {
        const match = /^out_time_us=(\d+)/.exec(line)
        if (match) {
          try { report(Number(match[1]) / 1e6) }
          catch (error) { stop(error) }
        }
      }
    })
    child.on('close', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      if (failure) return reject(failure)
      if (code !== 0) {
        const message = /no space left/i.test(stderr)
          ? 'Not enough disk space for the highlights.'
          : 'FFmpeg could not process this recording. Check the video format and selected times.'
        return reject(new Error(message))
      }
      accept({ stderr, data: Buffer.concat(chunks) })
    })
  })
}

export async function probe(file, signal) {
  const source = await input(file)
  const { stderr } = await run([...source, '-c:v', 'copy', '-frames:v', '0', '-f', 'null', '-'], { signal, info: true })
  // H.264's codec tag may also look numeric (e.g. 0x31637661).
  const resolution = /^\s*Stream #0:\d+.*?: Video:.*?, ([1-9]\d*)x([1-9]\d*)\b/m.exec(stderr)
  if (!resolution) throw new Error('No video stream found in the recording.')
  const time = /^\s*Duration: (\d+):(\d+):([\d.]+)/m.exec(stderr)
  let duration = time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : 0
  if (!duration) {
    // Unfinalized WebM recordings may omit the duration. Scan packet
    // timestamps in that case without decoding video or generating frames.
    await run([...source, '-c:v', 'copy', '-f', 'null', '-'], {
      signal, timeout: 120000, report: seconds => { duration = Math.max(duration, seconds) }
    })
  }
  if (!(duration > 0)) throw new Error('Recording has no readable duration.')
  return { duration, width: Number(resolution[1]), height: Number(resolution[2]) }
}

export async function frame(file, timeSeconds, signal) {
  if (!Number.isFinite(timeSeconds) || timeSeconds < 0) throw new Error('Invalid frame time.')
  const { data } = await run([
    ...await input(file, timeSeconds), '-frames:v', '1', '-vf', 'scale=1280:-2:flags=lanczos,setsar=1',
    '-an', '-map_metadata', '-1', '-c:v', 'mjpeg', '-q:v', '2', '-f', 'image2pipe', 'pipe:1'
  ], { signal })
  if (!data.length) throw new Error('No frame available at that recording time.')
  return data
}

// Re-encode a League-rendered WebM clip into a widely playable H.264 MP4.
export async function toMp4(source, destination, { signal, seconds = 60, report } = {}) {
  const target = resolve(destination)
  await run([
    ...await input(source), '-map', '0:a:0?',
    '-map_metadata', '-1', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-pix_fmt', 'yuv420p',
    '-vsync', 'cfr', '-r', '30',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-threads:v', '4',
    '-af', 'aresample=async=1:first_pts=0',
    '-c:a', 'aac', '-ac', '2', '-b:a', '128k', '-shortest', '-movflags', '+faststart', target
  ], {
    signal,
    timeout: Math.max(90_000, seconds * 15_000),
    report: report ? elapsed => report(Math.min(1, elapsed / Math.max(seconds, 1))) : undefined
  })
  return target
}

export async function contactSheet(jpegs, destination, signal) {
  if (!Array.isArray(jpegs) || !jpegs.length || jpegs.length > 16) {
    throw new Error('Expected between 1 and 16 frames for a contact sheet.')
  }
  const target = resolve(destination)
  const parent = resolve(target, '..')
  await mkdir(parent, { recursive: true })
  const staging = await mkdtemp(join(parent, 'sheet-'))
  const files = []
  const tempOut = join(staging, 'sheet.jpg')
  try {
    for (const [i, buf] of jpegs.entries()) {
      signal?.throwIfAborted()
      const f = join(staging, 'img-' + String(i + 1).padStart(2, '0') + '.jpg')
      await writeFile(f, buf, { flag: 'wx', signal })
      files.push(f)
    }
    const n = jpegs.length
    const cols = n <= 2 ? n : n <= 4 ? 2 : 3
    const rows = Math.ceil(n / cols)
    const pattern = join(staging, 'img-%02d.jpg')
    await run([
      '-protocol_whitelist', 'file',
      '-f', 'image2', '-framerate', '1', '-start_number', '1', '-i', pattern,
      '-frames:v', '1',
      '-vf', `scale=640:-2:flags=lanczos,tile=${cols}x${rows}:padding=8:margin=8:color=0x0c1015`,
      '-q:v', '3', tempOut
    ], { signal })
    await unlink(target).catch(() => {})
    await publish(tempOut, target)
    return target
  } finally {
    await Promise.allSettled([...files, tempOut].map(f => unlink(f)))
    await rmdir(staging).catch(() => {})
  }
}

// Publish only complete, playable MP4 files. Both operations fail if another
// export already occupies the destination. Some drives lack hard links.
async function publish(source, destination) {
  try { await link(source, destination) }
  catch (error) {
    if (!['ENOTSUP', 'EPERM', 'EACCES', 'ENOSYS', 'EXDEV'].includes(error.code)) throw error
    await copyFile(source, destination, constants.COPYFILE_EXCL)
  }
}

// The offset is the recording time that corresponds to game time zero.
// Results stay on the game clock even if the recording begins mid-match.
export async function cutHighlights({ file, clips, folder, duration, offset = 0, signal, onProgress }) {
  signal?.throwIfAborted()
  duration ??= (await probe(file, signal)).duration
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(offset)) {
    throw new Error('Invalid recording duration or offset.')
  }
  const windows = clips.map(({ start, end }) => {
    if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error('Invalid highlight times.')
    return { start: Math.max(start, 0, -offset), end: Math.min(end, duration - offset) }
  }).filter(c => c.end > c.start)
  if (!windows.length) return []
  const total = windows.length
  const seconds = windows.reduce((sum, c) => sum + c.end - c.start, 0)
  const output = resolve(folder)
  await mkdir(output, { recursive: true })
  const staging = await mkdtemp(join(output, 'review-'))
  const tempFile = join(staging, 'encoding.mp4')
  const results = []
  let done = 0
  try {
    for (const [i, { start, end }] of windows.entries()) {
      signal?.throwIfAborted()
      const length = end - start
      const index = i + 1
      const progress = value => onProgress?.({ index, total, progress: Math.min(1, value / seconds) })
      progress(done)
      await run([
        ...await input(file, start + offset), '-map', '0:a:0?', '-t', length.toFixed(6),
        '-map_metadata', '-1', '-map_chapters', '-1', '-abort_on', 'empty_output_stream',
        '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-pix_fmt', 'yuv420p',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-threads:v', '4',
        '-c:a', 'aac', '-ac', '2', '-b:a', '128k', '-movflags', '+faststart', tempFile
      ], {
        signal, timeout: Math.max(90000, length * 12000),
        report: elapsed => progress(done + Math.min(length * 0.99, elapsed))
      })
      signal?.throwIfAborted()
      const name = basename(staging) + '-' + String(index).padStart(2, '0') + '-' + Math.floor(start) + 's.mp4'
      const destination = join(output, name)
      await publish(tempFile, destination)
      results.push({ start, end, file: destination })
      await unlink(tempFile)
      done += length
      progress(index === total ? seconds : done)
    }
    return results
  } catch (error) {
    await Promise.allSettled(results.map(c => unlink(c.file)))
    throw error
  } finally {
    await unlink(tempFile).catch(() => {})
    await rmdir(staging).catch(() => {})
  }
}
