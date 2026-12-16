import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256, sourceId, type ServerConfig, type Publisher, type Device } from './protocol.ts';

export function generate(repo: string, branch = 'data') {
  const source = sourceId(repo, branch);
  const pair = generateKeyPairSync('ed25519');
  const publicKey = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
  const token = () => randomBytes(32).toString('base64url');
  const publisher: Publisher = { sourceId: source, token: token(),
    privateKey: pair.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64') };
  const windows: Device = { publicKey, token: token() };
  const phone: Device = { publicKey, token: token() };
  const server: ServerConfig = { sourceId: source, publicKey, publisherHash: sha256(publisher.token),
    readers: { windows: sha256(windows.token), phone: sha256(phone.token) } };
  return { server, publisher, windows, phone };
}

if (import.meta.main) {
  const [folder, repo = 'btr2309887446-code/Fudan_iCourse_Subscriber', branch = 'data'] = process.argv.slice(2);
  if (!folder) throw Error('请指定新的私密配置目录，放在代码仓库之外');
  await mkdir(folder, { mode: 0o700 });
  for (const [role, data] of Object.entries(generate(repo, branch))) {
    await writeFile(join(folder, role + '.json'), JSON.stringify(data), { flag: 'wx', mode: 0o600 });
  }
  console.log('已生成配置。只把 server.json 放到服务器；其他文件分别交给发布端和对应设备。');
}
