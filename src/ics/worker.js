import { parentPort, workerData } from 'node:worker_threads';
import { parseCalendar } from './parse.js';

try {
  parentPort.postMessage({ result: parseCalendar(workerData.text, workerData.options) });
} catch {
  parentPort.postMessage({ unreadable: true });
}
