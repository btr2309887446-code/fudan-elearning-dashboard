import { maxEnvelope, publicKey, sha256, validateEnvelope, type BlobInfo, type Device } from '../../../server/protocol.ts';
import type { LectureIndex } from './engine.ts';

export type Mirror = Device & { origin: string };
export type Revision = { sequence: number; commit: string; index: string };

export function parseMirror(url: string, json: string): Mirror {
  try {
    const base = new URL(url);
    const device: Device = JSON.parse(json);
    if (base.protocol !== 'https:' || base.href !== base.origin + '/' || !/^[\w-]{43}$/.test(device.token) ||
        typeof device.token !== 'string' || typeof device.publicKey !== 'string') throw Error();
    publicKey(device.publicKey);
    return { origin: base.origin, token: device.token, publicKey: device.publicKey };
  } catch { throw Error('请填写 HTTPS 服务器根地址，并粘贴此设备的只读配置'); }
}

export function mirrorReader(route: Mirror, transport: typeof fetch, signal: AbortSignal) {
  async function get(path: string, limit: number) {
    let response: Response;
    try {
      response = await transport(route.origin + '/v1/' + path, {
        headers: { Authorization: 'Bearer ' + route.token }, redirect: 'error', credentials: 'omit',
        signal: AbortSignal.any([signal, AbortSignal.timeout(240000)]),
      });
    } catch { throw Error('无法连接笔记服务器，请检查网络和服务器地址'); }
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel();
      throw Error(response.status === 401 || response.status === 403
        ? '服务器拒绝访问，请检查设备只读配置' : '笔记服务器请求失败（' + response.status + '）');
    }
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    try {
      if (Number(response.headers.get('content-length')) > limit) throw Error('文件过大');
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > limit) throw Error('文件过大');
        parts.push(value);
      }
    } catch { throw Error('笔记服务器下载中断或超过文件大小限制'); }
    finally { await reader.cancel().catch(() => {}); }
    return Buffer.concat(parts);
  }
  return {
    async latest(source: string, last?: Revision) {
      const bytes = await get('latest', maxEnvelope);
      let manifest;
      try { manifest = validateEnvelope(JSON.parse(bytes.toString()), source, route.publicKey); }
      catch { throw Error('服务器清单签名或笔记来源不匹配，已保留本地缓存'); }
      const { sequence, commit, index, shards } = manifest;
      if (last && (sequence < last.sequence || (sequence === last.sequence && (commit !== last.commit || index.hash !== last.index)))) {
        throw Error('服务器返回了旧版本或冲突版本，已保留本地缓存');
      }
      return {
        revision: { sequence, commit, index: index.hash }, index,
        check(decoded: LectureIndex) {
          const sizes = new Map(shards.map(s => [s.hash, s.size]));
          if (decoded.shards.some(s => sizes.get(s.sha256) !== s.size)) throw Error('发布清单缺少索引所需的分片');
        },
      };
    },
    async blob(info: BlobInfo) {
      const bytes = await get('blobs/' + info.hash, info.size);
      if (bytes.length !== info.size || sha256(bytes) !== info.hash) throw Error('笔记服务器文件校验失败');
      return bytes;
    },
  };
}
