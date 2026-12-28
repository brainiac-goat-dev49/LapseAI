import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCloudinaryUploadUrl,
  codePathOf,
  evaluateMathExpression,
  maxSatisfyingVersion,
  normPath,
  parsePackageSpec,
  resolveRef,
  satisfiesSemver,
  splitShellCommands,
  tokenizeShell,
  validateCloudinaryConfig,
} from './desktopLogic.ts';

function makeFakeLookup(entries: Record<string, 'file' | 'dir'>) {
  return {
    exists: (p: string) => Boolean(entries[normPath(p)]),
    isDir: (p: string) => entries[normPath(p)] === 'dir',
    list: (dir: string) => {
      const np = normPath(dir);
      const prefix = np === '/' ? '/' : `${np}/`;
      const out: { name: string; type: 'file' | 'dir' }[] = [];
      for (const [k, v] of Object.entries(entries)) {
        if (k === np || !k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (!rest.includes('/')) out.push({ name: rest, type: v });
      }
      return out;
    },
  };
}

test('normPath handles relative, ~, duplicate slashes, and ..', () => {
  assert.equal(normPath('~'), '/home/user');
  assert.equal(normPath('~/notes.md'), '/home/user/notes.md');
  assert.equal(normPath('/srv//site/css/../index.html'), '/srv/site/index.html');
  assert.equal(normPath('a/b/./c'), '/a/b/c');
});

test('resolveRef and codePathOf map leading slash refs to site webroot', () => {
  const fs = makeFakeLookup({
    '/srv': 'dir',
    '/srv/site': 'dir',
    '/srv/site/index.html': 'file',
    '/srv/site/css': 'dir',
    '/srv/site/css/style.css': 'file',
    '/srv/site/about': 'dir',
    '/srv/site/about/index.html': 'file',
  });
  assert.equal(
    resolveRef(fs, '/srv/site/about/index.html', '/css/style.css'),
    '/srv/site/css/style.css'
  );
  assert.equal(codePathOf(fs, '/srv/site/css/style.css'), '/css/style.css');
  assert.equal(resolveRef(fs, '/srv/site/index.html', 'https://example.com/a.js'), null);
});

test('semver parser and matcher resolve real npm ranges', () => {
  assert.deepEqual(parsePackageSpec('lodash@^4.17.0'), {
    name: 'lodash',
    range: '^4.17.0',
    url: '',
  });
  assert.deepEqual(parsePackageSpec('@scope/pkg@2'), {
    name: '@scope/pkg',
    range: '2',
    url: '',
  });
  assert.equal(satisfiesSemver('4.17.21', '^4.17.0'), true);
  assert.equal(satisfiesSemver('5.0.0', '^4.17.0'), false);
  assert.equal(
    maxSatisfyingVersion(['1.0.0', '1.2.5', '1.3.0-beta.1', '2.0.0'], '^1.0.0'),
    '1.2.5'
  );
});

test('evaluateMathExpression evaluates arithmetic and scientific expressions safely', () => {
  assert.equal(evaluateMathExpression('2 + 3 * 4'), 14);
  assert.equal(evaluateMathExpression('(2 + 3) * 4'), 20);
  assert.equal(evaluateMathExpression('2^3^2'), 512);
  assert.equal(evaluateMathExpression('sqrt(81) + 5!'), 129);
  assert.throws(() => evaluateMathExpression('10 / 0'), /Division by zero/);
  assert.throws(() => evaluateMathExpression('alert(1)'), /Unknown function/);
});

test('shell tokenizer and command splitter preserve quotes and redirects', () => {
  assert.deepEqual(tokenizeShell('echo "hello world" > out.txt'), [
    'echo',
    'hello world',
    '>',
    'out.txt',
  ]);
  assert.deepEqual(splitShellCommands('mkdir app && echo "a;b" >> app/log'), [
    { op: 'start', cmd: 'mkdir app' },
    { op: '&&', cmd: 'echo "a;b" >> app/log' },
  ]);
});

test('Cloudinary BYOV config validation rejects incomplete inputs and builds API URL', () => {
  assert.equal(validateCloudinaryConfig({ cloudName: '', apiKey: '', apiSecret: '' }).valid, false);
  assert.equal(validateCloudinaryConfig({ cloudName: 'my cloud', apiKey: '123', apiSecret: 'abc' }).valid, false);
  assert.equal(validateCloudinaryConfig({ cloudName: 'demo-cloud', apiKey: '12345', apiSecret: 'sec_1' }).valid, true);
  assert.equal(
    buildCloudinaryUploadUrl('demo-cloud', 'auto'),
    'https://api.cloudinary.com/v1_1/demo-cloud/auto/upload'
  );
});
