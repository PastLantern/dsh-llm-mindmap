import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, link, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const exportPath = /^(?:INDEX\.md|(?:nodes|problems)\/[A-Za-z0-9_-]{1,100}\.md)$/;
const hash = data => createHash('sha256').update(data).digest('hex');

async function fileHash(file) {
  try {
    return hash(await readFile(file));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// Publish without replacing a file that an editor created in the meantime.
async function publish(source, target) {
  try {
    try {
      await link(source, target);
    } catch (error) {
      if (!['ENOTSUP', 'ENOSYS', 'EPERM', 'EXDEV'].includes(error.code)) throw error;
      await copyFile(source, target, constants.COPYFILE_EXCL);
    }
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

async function restorePending(pending, target, savedHash, previousHash) {
  if (!await publish(pending, target) && savedHash !== previousHash && savedHash !== await fileHash(target)) {
    // Two external versions occupy the same name. Keep both in the vault.
    await rename(pending, target.slice(0, -3) + '.conflict-' + randomUUID() + '.md');
  } else {
    await unlink(pending);
  }
}

async function writeNewExport(target, content) {
  const temp = target + '.' + randomUUID() + '.tmp';
  await writeFile(temp, content, { flag: 'wx' });
  try {
    return await publish(temp, target);
  } finally {
    await unlink(temp);
  }
}

export async function syncMarkdownFiles(root, files, previous) {
  const next = {};
  const pendingDir = path.join(path.dirname(root), 'markdown-pending');
  const paths = new Set([...Object.keys(files), ...Object.keys(previous).filter(name => exportPath.test(name))]);
  for (const folder of ['nodes', 'problems']) await mkdir(path.join(root, folder), { recursive: true });

  for (const name of paths) {
    const target = path.join(root, name);
    const pending = path.join(pendingDir, name);
    const oldHash = previous[name];
    const content = files[name];
    const desired = content === undefined ? null : hash(content);
    const interrupted = await fileHash(pending);
    if (interrupted !== null) await restorePending(pending, target, interrupted, oldHash);

    const current = await fileHash(target);
    if (current === desired) {
      if (desired !== null) next[name] = desired;
      continue;
    }
    if (current !== null && current !== oldHash) {
      if (desired !== null && oldHash) next[name] = oldHash;
      continue;
    }
    if (current !== null) {
      await mkdir(path.dirname(pending), { recursive: true });
      await rename(target, pending);
      // Verify the actual file moved aside, including a save during the initial read.
      const moved = await fileHash(pending);
      if (moved !== oldHash) {
        await restorePending(pending, target, moved, oldHash);
        if (desired !== null) next[name] = oldHash;
        continue;
      }
    }
    try {
      if (desired !== null && await writeNewExport(target, content)) next[name] = desired;
    } catch (error) {
      if (current !== null) await restorePending(pending, target, await fileHash(pending), oldHash);
      throw error;
    }
    if (current !== null) await unlink(pending);
  }
  return next;
}
