// Text from images with Windows' own OCR engine (Windows.Media.Ocr), driven through
// Windows PowerShell's WinRT bridge. Fully local: no downloads, no extra binaries.
// Used for scanned PDFs, whose pages are pictures with no text layer.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { run, tempDir } from './util'

const PAGE_END = '<<<WE-PAGE>>>'

const SCRIPT = [
  'param([string]$List)',
  "$ErrorActionPreference = 'Stop'",
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  'Add-Type -AssemblyName System.Runtime.WindowsRuntime',
  '$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]',
  '$null = [Windows.Storage.FileAccessMode, Windows.Storage, ContentType = WindowsRuntime]',
  '$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]',
  '$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]',
  '$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics, ContentType = WindowsRuntime]',
  '$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]',
  '$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]',
  "$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1",
  'function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $null = $t.Wait(-1); $t.Result }',
  '$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()',
  'if ($null -eq $engine) { exit 3 }',
  'foreach ($p in (Get-Content -LiteralPath $List -Encoding UTF8)) {',
  '  if (-not $p) { continue }',
  '  try {',
  '    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])',
  '    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])',
  '    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
  '    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
  '    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])',
  '    foreach ($line in $result.Lines) { [Console]::Out.WriteLine($line.Text) }',
  '    $stream.Dispose()',
  '  } catch { }',
  `  [Console]::Out.WriteLine('${PAGE_END}')`,
  '}'
].join('\r\n')

/**
 * Recognise the text in each PNG, one string per image ('' when nothing was found
 * or OCR isn't available, e.g. no OCR language installed).
 */
export async function ocrImages(pngs: string[], signal?: AbortSignal): Promise<string[]> {
  const none = () => pngs.map(() => '')
  if (process.platform !== 'win32' || !pngs.length) return none()
  const dir = await tempDir('wineasy-ocr-')
  try {
    const script = path.join(dir, 'ocr.ps1')
    const list = path.join(dir, 'pages.txt')
    // BOM: Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page
    await fs.writeFile(script, '﻿' + SCRIPT, 'utf8')
    await fs.writeFile(list, pngs.join('\r\n'), 'utf8')
    const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, list], { signal })
    const pages = out.split(PAGE_END)
    return pngs.map((_, i) => (pages[i] ?? '').replace(/\r/g, '').trim())
  } catch {
    return none()
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}
