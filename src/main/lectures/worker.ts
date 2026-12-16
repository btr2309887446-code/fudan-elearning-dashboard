import { parentPort, workerData } from 'node:worker_threads';
import { LectureEngine, decodeIndex, derivePassword } from './engine.ts';
let engine = new LectureEngine(workerData.wasmPath, workerData.sourceId);
let staged: LectureEngine | undefined;
// A single queue prevents async WASM initialization from racing subsequent reads.
let queue = Promise.resolve();
parentPort!.on('message', ({ id, method, args }: { id: number; method: string; args: unknown[] }) => {
  queue = queue.then(async () => {
    try {
      let value: unknown;
      if (method === 'begin') {
        if (staged) throw Error('已有待提交的笔记版本');
        staged = engine.candidate(Boolean(args[0]));
      } else if (method === 'discard') {
        staged?.close(); staged = undefined;
      } else if (method === 'commit') {
        if (!staged) throw Error('没有待提交的笔记版本');
        engine.close(); engine = staged; staged = undefined;
      } else if (method === 'stageFile' && staged) {
        value = await staged.loadFile(...args as Parameters<LectureEngine['loadFile']>);
      } else if (method === 'stageCourses' && staged) {
        if (args[0]) staged.retain(args[0] as string[]);
        value = staged.courses();
      } else if (method === 'index') value = decodeIndex(args[0] as Uint8Array, args[1] as string);
      else if (method === 'derive') value = derivePassword(args[0] as string, args[1] as string);
      else if (['load', 'loadFile', 'stats', 'courses', 'list', 'body', 'resources', 'demo', 'retain', 'close'].includes(method))
        value = await (engine[method as keyof LectureEngine] as (...a: unknown[]) => unknown).apply(engine, args);
      else throw new Error('未知课堂内容操作');
      parentPort!.postMessage({ id, value });
    } catch (error) { parentPort!.postMessage({ id, error: error instanceof Error ? error.message : '课堂内容处理失败' }); }
  });
});
