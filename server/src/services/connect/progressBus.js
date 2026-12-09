import { EventEmitter } from 'node:events';
class ProgressBus extends EventEmitter {}
export const progressBus = new ProgressBus();
