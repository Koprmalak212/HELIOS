import { Worker } from 'node:worker_threads';
import { HttpError } from '../validate.js';

const tooComplex = () => new HttpError(422, 'This calendar takes too long to read. Export a shorter period and try again.');

/**
 * Parses in a separate thread that is stopped after `timeout`. A repeat rule that never
 * matches a date, such as "daily, on 30 February", keeps the parser busy forever, and
 * on the main thread that would hang HELIOS for everyone.
 */
export function readCalendar(text, options, timeout = 10_000) {
  if (!/BEGIN:VCALENDAR/i.test(text)) {
    throw new HttpError(400, 'This is not a calendar. Look for a file or link that ends in .ics.');
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.js', import.meta.url), {
      workerData: { text, options },
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    const finish = (settle, value) => {
      clearTimeout(timer);
      settle(value);
      worker.terminate();
    };
    const timer = setTimeout(() => finish(reject, tooComplex()), timeout);
    // Under `npm run dev`, node --watch sends messages of its own over the same channel.
    worker.on('message', ({ result, unreadable }) => {
      if (result) finish(resolve, result);
      if (unreadable) finish(reject, new HttpError(400, 'This calendar is damaged and could not be read. Export it again and retry.'));
    });
    worker.once('error', (error) => finish(reject, error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? tooComplex() : error));
  });
}
