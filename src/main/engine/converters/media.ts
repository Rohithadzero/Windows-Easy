import path from 'node:path'
import { BIN, ProcError, baseOf, run, uniquePath } from '../util'
import type { Ctx } from '../types'

const H264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p']
const AAC = ['-c:a', 'aac', '-b:a', '160k']

/** ffmpeg argument recipes per output extension. */
const RECIPES: Record<string, string[]> = {
  // video. scale filter keeps dimensions even (required by yuv420p)
  mp4: [...H264, '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', ...AAC, '-movflags', '+faststart'],
  mov: [...H264, '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', ...AAC],
  mkv: [...H264, ...AAC],
  webm: ['-c:v', 'libvpx-vp9', '-crf', '33', '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', '-c:a', 'libopus', '-b:a', '128k'],
  avi: ['-c:v', 'mpeg4', '-q:v', '4', '-c:a', 'libmp3lame', '-q:a', '3'],
  gif: ['-vf', "fps=12,scale='min(640,iw)':-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4", '-loop', '0', '-an'],
  // audio
  mp3: ['-vn', '-c:a', 'libmp3lame', '-q:a', '2'],
  wav: ['-vn', '-c:a', 'pcm_s16le'],
  aac: ['-vn', '-c:a', 'aac', '-b:a', '192k', '-f', 'adts'],
  m4a: ['-vn', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'],
  flac: ['-vn', '-c:a', 'flac'],
  ogg: ['-vn', '-c:a', 'libvorbis', '-q:a', '5'],
  opus: ['-vn', '-c:a', 'libopus', '-b:a', '128k']
}

/** "Duration: 00:01:02.50" from ffmpeg's banner → seconds (no separate ffprobe needed). */
export function parseDuration(stderr: string): number {
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr)
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0
}

export { RECIPES }

/** Run ffmpeg input → out with progress reporting (shared by converters and tools). */
export async function runFfmpeg(input: string, out: string, args: string[], ctx: Ctx, speed = 1): Promise<void> {
  let duration = 0
  let head = ''
  try {
    await run(BIN.ffmpeg, ['-hide_banner', '-nostdin', '-y', '-i', input, ...args, '-progress', 'pipe:1', '-nostats', out], {
      signal: ctx.signal,
      onStderr: (chunk) => {
        if (duration || head.length > 20000) return
        head += chunk
        duration = parseDuration(head) / speed
      },
      onStdout: (chunk) => {
        const m = /out_time_us=(\d+)/.exec(chunk) ?? /out_time_ms=(\d+)/.exec(chunk)
        if (m && duration > 0) ctx.progress(Math.min(0.99, Number(m[1]) / 1e6 / duration))
      }
    })
  } catch (e) {
    // inputs without an audio track choke on audio-only recipes; without video on gif etc.
    if (e instanceof ProcError && /matches no streams|does not contain any stream|Output file .* does not contain/i.test(e.stderr)) {
      throw new Error(`This file has no ${args.includes('-vn') ? 'audio' : 'video'} track for that`)
    }
    throw e
  }
}

export async function convertMedia(input: string, fmt: string, ctx: Ctx): Promise<string[]> {
  const recipe = RECIPES[fmt]
  if (!recipe) throw new Error(`Unsupported media format: ${fmt}`)
  const out = await uniquePath(ctx.outDir ?? path.dirname(input), baseOf(input), fmt)
  await runFfmpeg(input, out, recipe, ctx)
  return [out]
}
