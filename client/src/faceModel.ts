import type { FaceLandmarker } from '@mediapipe/tasks-vision';

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.1.1/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

/** Loads MediaPipe's face model. Module workers need its ES module build. */
export async function createLandmarker(inWorker: boolean): Promise<FaceLandmarker> {
  // Loaded on demand: MediaPipe is the biggest dependency and only needed once a camera is on.
  const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
  const fileset = await FilesetResolver.forVisionTasks(WASM_URL, inWorker);
  const create = (delegate: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
    });
  return create('GPU').catch(() => create('CPU'));
}

export type Landmark = { x: number; y: number };
/** The only points the card needs, out of the 478 the model returns. */
export interface FacePoints {
  top: Landmark;
  brow: Landmark;
  cheekA: Landmark;
  cheekB: Landmark;
}

export function pickPoints(lm: Landmark[] | undefined): FacePoints | null {
  // FaceMesh landmark indices
  return lm ? { top: lm[10], brow: lm[9], cheekA: lm[234], cheekB: lm[454] } : null;
}

export type WorkerReply =
  | { type: 'ready' }
  | { type: 'failed'; message: string }
  | { type: 'result'; id: number; points: FacePoints | null; cost: number };
