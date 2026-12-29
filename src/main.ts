import { runWorker, type TableRoom } from '@perabel-hub/game-core';
import { execute } from './tichu/tichu.js';

await runWorker<TableRoom>('tichu', execute);
