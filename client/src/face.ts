import type { ForeheadPose } from '../../shared/protocol.ts';
import { createLandmarker, pickPoints, type FacePoints, type Landmark, type WorkerReply } from './faceModel.ts';

interface Detector {
  detect(video: HTMLVideoElement): Promise<{ points: FacePoints | null; cost: number }>;
  /** How long to leave between runs, given what a run costs (ms). */
  interval(cost: number): number;
}

/**
 * Tracking in a background thread. Follows the camera (24 fps) when the device can afford it: the
 * thread rests at least 40% of the time, and slow devices drop to 10 fps.
 */
function workerDetector(): Promise<Detector> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./face.worker.ts', import.meta.url), { type: 'module' });
    const waiting = new Map<number, { resolve(r: { points: FacePoints | null; cost: number }): void; reject(e: Error): void }>();
    let nextId = 0;
    const fail = (message: string) => {
      worker.terminate();
      const err = new Error(message);
      reject(err);
      for (const w of waiting.values()) w.reject(err);
      waiting.clear();
    };
    worker.onerror = (e) => fail(e.message || 'Face tracking worker failed');
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      const msg = e.data;
      if (msg.type === 'failed') return fail(msg.message);
      if (msg.type === 'result') {
        waiting.get(msg.id)?.resolve(msg);
        waiting.delete(msg.id);
        return;
      }
      resolve({
        async detect(video) {
          const frame = await createImageBitmap(video);
          const id = nextId++;
          return new Promise((res, rej) => {
            waiting.set(id, { resolve: res, reject: rej });
            worker.postMessage({ id, frame }, [frame]);
          });
        },
        interval: (cost) => Math.min(100, Math.max(33, cost / 0.6)),
      });
    };
  });
}

/** For browsers that can't run the model in a worker. Each run blocks the page, so it stays at 15 fps. */
async function pageDetector(): Promise<Detector> {
  const landmarker = await createLandmarker(false);
  return {
    async detect(video) {
      const start = performance.now();
      const result = landmarker.detectForVideo(video, start);
      return { points: pickPoints(result.faceLandmarks[0]), cost: performance.now() - start };
    },
    interval: () => 66,
  };
}

let detectorPromise: Promise<Detector> | null = null;
let workerFailed = false;

function loadDetector() {
  detectorPromise ??= (workerFailed ? pageDetector() : workerDetector()).catch((err) => {
    if (workerFailed) throw err;
    return fallBack(err);
  });
  return detectorPromise;
}

function fallBack(err: unknown): Promise<Detector> {
  if (!workerFailed) {
    console.warn('Background face tracking unavailable, using the page instead', err);
    workerFailed = true;
    detectorPromise = pageDetector();
  }
  return detectorPromise!;
}

/**
 * Tracks the face in a local camera track and reports where a forehead card should sit,
 * in coordinates normalized to the raw (unmirrored) frame. Reports null when no face is found.
 */
export class FaceTracker {
  private video = document.createElement('video');
  private stopped = false;
  private busy = false;
  private lastRun = 0;
  private lastFrameTime = -1;
  private cost = 25; // ms per run, averaged
  private runs = 0;
  private frameHandle = 0;

  constructor(track: MediaStreamTrack, private onPose: (pose: ForeheadPose | null) => void) {
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.srcObject = new MediaStream([track]);
    void this.start();
  }

  private async start() {
    try {
      await this.video.play();
      let detector = await loadDetector();
      const run = async () => {
        this.busy = true;
        try {
          const { points, cost } = await detector.detect(this.video);
          if (this.stopped) return;
          // The first runs include one-off setup and say nothing about the steady cost.
          if (++this.runs > 3) this.cost += (cost - this.cost) * 0.1;
          this.onPose(poseFromPoints(points, this.video.videoWidth, this.video.videoHeight));
        } catch (err) {
          if (!this.stopped) detector = await fallBack(err);
        } finally {
          this.busy = false;
        }
      };
      const loop = () => {
        if (this.stopped) return;
        this.frameHandle = requestAnimationFrame(loop);
        const now = performance.now();
        // 4 ms of slack: screen refreshes don't land exactly on the interval.
        if (this.busy || now - this.lastRun < detector.interval(this.cost) - 4 || this.video.readyState < 2) return;
        if (this.video.currentTime === this.lastFrameTime) return; // the camera has nothing new yet
        this.lastFrameTime = this.video.currentTime;
        this.lastRun = now;
        run().catch((err) => {
          console.warn('Face tracking unavailable', err);
          this.stop();
          this.onPose(null);
        });
      };
      loop();
    } catch (err) {
      console.warn('Face tracking unavailable', err);
      this.onPose(null);
    }
  }

  stop() {
    this.stopped = true;
    cancelAnimationFrame(this.frameHandle);
    this.video.srcObject = null;
  }
}

function poseFromPoints(points: FacePoints | null, vw: number, vh: number): ForeheadPose | null {
  if (!points || !vw || !vh) return null;
  // Work in pixels so the aspect ratio doesn't skew angles and distances.
  const px = (p: Landmark) => ({ x: p.x * vw, y: p.y * vh });
  const top = px(points.top);
  const brow = px(points.brow);
  const a = px(points.cheekA);
  const b = px(points.cheekB);
  const [left, right] = a.x < b.x ? [a, b] : [b, a];

  const faceWidth = Math.hypot(right.x - left.x, right.y - left.y);
  const cardWidth = faceWidth * 0.62;
  const angle = Math.atan2(right.y - left.y, right.x - left.x);

  // "Up" along the face, from the brows towards the hairline.
  const upLen = Math.hypot(top.x - brow.x, top.y - brow.y) || 1;
  const up = { x: (top.x - brow.x) / upLen, y: (top.y - brow.y) / upLen };
  // Sit the card on the upper forehead, poking a little above the head like the real game.
  const cx = top.x + up.x * cardWidth * 0.12;
  const cy = top.y + up.y * cardWidth * 0.12;

  return { x: cx / vw, y: cy / vh, w: cardWidth / vw, angle };
}
