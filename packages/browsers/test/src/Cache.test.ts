/**
 * @license
 * Copyright 2024 Google Inc.
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {Browser, BrowserPlatform, Cache} from '../../lib/main.js';

describe('Cache', () => {
  let tmpDir = '/tmp/puppeteer-browsers-test';
  let cache: Cache;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'puppeteer-browsers-test'));
    cache = new Cache(tmpDir);
  });

  afterEach(() => {
    cache.clear();
  });

  it('return empty metadata if .metadata file does not exist', async function () {
    assert.deepStrictEqual(cache.readMetadata(Browser.CHROME), {
      aliases: {},
    });
  });

  it('throw an error if .metadata is malformed', async function () {
    // @ts-expect-error wrong type on purpose;
    cache.writeMetadata(Browser.CHROME, 'metadata');
    assert.throws(() => {
      return cache.readMetadata(Browser.CHROME);
    }, new Error(`.metadata is not an object`));
  });

  it('writes and reads .metadata', async function () {
    cache.writeMetadata(Browser.CHROME, {
      aliases: {
        canary: '123.0.0.0',
      },
    });
    assert.deepStrictEqual(cache.readMetadata(Browser.CHROME), {
      aliases: {
        canary: '123.0.0.0',
      },
    });

    assert.deepStrictEqual(
      cache.resolveAlias(Browser.CHROME, 'canary'),
      '123.0.0.0',
    );
  });

  it('ignores downloaded archives when listing installed browsers', () => {
    const firefox = cache.browserRoot(Browser.FIREFOX);
    fs.mkdirSync(path.join(firefox, 'mac_arm-stable_128.0'), {recursive: true});
    fs.writeFileSync(path.join(firefox, 'stable_129.0-Firefox 129.0.dmg'), '');

    const installed = cache.getInstalledBrowsers();
    assert.strictEqual(installed.length, 1);
    assert.strictEqual(installed[0]?.buildId, 'stable_128.0');
  });

  it('resolves latest', async function () {
    cache.writeMetadata(Browser.CHROME, {
      aliases: {
        canary: '115.0.5789',
        stable: '114.0.5789',
      },
    });

    assert.deepStrictEqual(
      cache.resolveAlias(Browser.CHROME, 'latest'),
      '115.0.5789',
    );
  });

  it('computeExecutablePath does not modify the options', () => {
    cache.computeExecutablePath(
      Object.freeze({
        browser: Browser.CHROME,
        buildId: '123',
        cacheDir: tmpDir,
      }),
    );
  });

  it('prevents path traversal in installationDir and uninstall', () => {
    const siblingDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'puppeteer-browsers-sibling'),
    );
    try {
      const traversalBuildId = `../../../../${path.relative('/', siblingDir)}`;
      assert.throws(() => {
        cache.installationDir(
          Browser.CHROME,
          BrowserPlatform.LINUX,
          traversalBuildId,
        );
      }, /Invalid buildId/);

      assert.throws(() => {
        cache.installationDir(
          Browser.CHROME,
          BrowserPlatform.LINUX,
          '../.metadata',
        );
      }, /Invalid buildId/);

      assert.throws(() => {
        cache.uninstall(
          Browser.CHROME,
          BrowserPlatform.LINUX,
          traversalBuildId,
        );
      }, /Invalid buildId/);

      assert.strictEqual(fs.existsSync(siblingDir), true);
    } finally {
      fs.rmSync(siblingDir, {recursive: true, force: true});
    }
  });

  it('clears old browser versions while keeping the N newest per browser and platform', () => {
    for (const dir of [
      path.join(tmpDir, 'chrome', 'linux-114.0.5735.90'),
      path.join(tmpDir, 'chrome', 'linux-115.0.5790.102'),
      path.join(tmpDir, 'chrome', 'linux-116.0.5845.96'),
      path.join(tmpDir, 'chrome', 'mac_arm-114.0.5735.90'),
      path.join(tmpDir, 'firefox', 'linux-stable_128.0'),
      path.join(tmpDir, 'firefox', 'linux-stable_129.0'),
    ]) {
      fs.mkdirSync(dir, {recursive: true});
    }
    cache.writeMetadata(Browser.CHROME, {
      aliases: {
        old: '114.0.5735.90',
        stable: '116.0.5845.96',
      },
    });

    cache.clear({keep: 1});

    const remaining = cache
      .getInstalledBrowsers()
      .map(b => {
        return `${b.browser}:${b.platform}:${b.buildId}`;
      })
      .sort();
    assert.deepStrictEqual(remaining, [
      'chrome:linux:116.0.5845.96',
      'chrome:mac_arm:114.0.5735.90',
      'firefox:linux:stable_129.0',
    ]);
    assert.deepStrictEqual(cache.readMetadata(Browser.CHROME), {
      aliases: {
        stable: '116.0.5845.96',
      },
    });

    cache.clear({keep: 0});
    assert.deepStrictEqual(cache.getInstalledBrowsers(), []);
  });

  it('throws on invalid keep count in clear()', () => {
    assert.throws(() => {
      cache.clear({keep: -1});
    }, /Invalid keep count/);
    assert.throws(() => {
      cache.clear({keep: 1.5});
    }, /Invalid keep count/);
  });
});
