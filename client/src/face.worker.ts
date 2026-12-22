// Runs face tracking off the page's own thread, so a slow run never stutters the video or the buttons.
import { createLandmarker, pickPoints, type WorkerReply } from './faceModel.ts';

const reply = (msg: WorkerReply) => postMessage(msg);
const fail = (err: unknown) => reply({ type: 'failed', message: String(err) });

const ready = createLandmarker(true);
ready.then(() => reply({ type: 'ready' }), fail);

onmessage = async (e: MessageEvent<{ id: number; frame: ImageBitmap }>) => {
  const { id, frame } = e.data;
  try {
    const landmarker = await ready;
    const start = performance.now();
    const result = landmarker.detectForVideo(frame, start);
    reply({ type: 'result', id, points: pickPoints(result.faceLandmarks[0]), cost: performance.now() - start });
  } catch (err) {
    fail(err);
  } finally {
    frame.close();
  }
};
