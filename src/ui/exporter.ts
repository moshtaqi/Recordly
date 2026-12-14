/**
 * Exports an edited recording. MP4 goes through Mediabunny (decode, draw annotations, encode
 * H.264, keep the audio); GIF samples frames at a fixed rate and encodes them with gifenc.
 */
import { applyPalette, GIFEncoder, quantize } from "gifenc";
import { ALL_FORMATS, BufferSource, CanvasSink, Conversion, Input, Mp4OutputFormat, Output, BufferTarget, QUALITY_HIGH, QUALITY_MEDIUM } from "mediabunny";
import { render, type Ann } from "./annotate";
import { renderInput, type InputLog } from "./inputOverlay";

export interface ExportJob {
  bytes: ArrayBuffer;
  width: number;
  height: number;
  /** Seconds in the source. */
  start: number;
  end: number;
  anns: Ann[];
  input: InputLog | null;
  showInput: boolean;
  format: "mp4" | "gif";
  /** Output height in pixels; 0 keeps the original. */
  outHeight: number;
  gifFps: number;
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
}

function even(n: number) {
  return Math.max(2, Math.round(n / 2) * 2);
}

function outSize(job: ExportJob) {
  if (!job.outHeight || job.outHeight >= job.height) return { w: even(job.width), h: even(job.height) };
  const h = even(job.outHeight);
  return { w: even((job.width * h) / job.height), h };
}

/** Draws one finished frame: source, annotations, clicks and keys, then scales to the output. */
function compositor(job: ExportJob) {
  const full = document.createElement("canvas");
  full.width = job.width;
  full.height = job.height;
  const fctx = full.getContext("2d")!;
  const { w, h } = outSize(job);
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const octx = out.getContext("2d", { willReadFrequently: job.format === "gif" })!;
  octx.imageSmoothingQuality = "high";
  const scratch = document.createElement("canvas");

  return {
    out,
    octx,
    draw(source: CanvasImageSource, tMs: number) {
      render(fctx, source, job.width, job.height, job.anns, { t: tMs }, scratch);
      if (job.showInput && job.input) renderInput(fctx, job.input, tMs, job.width, job.height);
      octx.drawImage(full, 0, 0, w, h);
      return out;
    },
  };
}

export async function exportVideo(job: ExportJob): Promise<Uint8Array> {
  return job.format === "gif" ? exportGif(job) : exportMp4(job);
}

async function exportMp4(job: ExportJob) {
  const input = new Input({ source: new BufferSource(job.bytes), formats: ALL_FORMATS });
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const comp = compositor(job);
  const { w, h } = outSize(job);

  const conversion = await Conversion.init({
    input,
    output,
    trim: { start: job.start, end: job.end },
    video: {
      codec: "avc",
      bitrate: h >= 1080 ? QUALITY_HIGH : QUALITY_MEDIUM,
      forceTranscode: true,
      processedWidth: w,
      processedHeight: h,
      // Timestamps here are already relative to the trimmed start.
      process: (sample) => {
        const tMs = (sample.timestamp + job.start) * 1000;
        const src = sample.toCanvasImageSource();
        return comp.draw(src, tMs);
      },
    },
  });
  if (!conversion.isValid) throw new Error("This recording cannot be exported: " + conversion.discardedTracks.map((d) => d.reason).join(", "));
  conversion.onProgress = (p) => job.onProgress(p);
  const abort = () => conversion.cancel();
  job.signal.addEventListener("abort", abort);
  try {
    await conversion.execute();
  } finally {
    job.signal.removeEventListener("abort", abort);
  }
  if (job.signal.aborted) throw new DOMException("Export cancelled", "AbortError");
  return new Uint8Array(target.buffer!);
}

async function exportGif(job: ExportJob) {
  const input = new Input({ source: new BufferSource(job.bytes), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error("This recording has no video");
  const sink = new CanvasSink(track, { poolSize: 2 });
  const comp = compositor(job);
  const { w, h } = outSize(job);
  const gif = GIFEncoder();
  const step = 1 / job.gifFps;
  const times: number[] = [];
  for (let t = job.start; t < job.end - 1e-6; t += step) times.push(t);
  const delay = Math.round(1000 / job.gifFps);

  // One shared palette from a few frames keeps colours steady and stops flicker between frames.
  let palette: number[][] | null = null;
  let i = 0;
  for await (const wrapped of sink.canvasesAtTimestamps(times)) {
    if (job.signal.aborted) throw new DOMException("Export cancelled", "AbortError");
    const t = times[i++];
    if (!wrapped) continue;
    const frame = comp.draw(wrapped.canvas, t * 1000);
    const rgba = comp.octx.getImageData(0, 0, w, h).data;
    if (!palette || i % 30 === 0) palette = quantize(rgba, 256);
    const index = applyPalette(rgba, palette);
    gif.writeFrame(index, w, h, { palette, delay, repeat: 0 });
    void frame;
    job.onProgress(i / times.length);
    // Let the window breathe between frames.
    if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  gif.finish();
  return gif.bytes();
}
