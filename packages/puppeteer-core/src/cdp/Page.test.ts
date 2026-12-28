/**
 * @license
 * Copyright 2026 Google Inc.
 * SPDX-License-Identifier: Apache-2.0
 */

import {afterEach, describe, it} from 'node:test';

import expect from 'expect';
import sinon from 'sinon';

import type {CDPSessionEvents} from '../api/CDPSession.js';
import type {ElementHandle} from '../api/ElementHandle.js';
import {EventEmitter} from '../common/EventEmitter.js';
import {Deferred} from '../util/Deferred.js';

import type {CdpCDPSession} from './CdpSession.js';
import {MAIN_WORLD} from './IsolatedWorlds.js';
import {CdpPage} from './Page.js';
import type {CdpTarget} from './Target.js';

class MockCDPSession extends EventEmitter<CDPSessionEvents> {
  commands: Array<{method: string; params?: unknown}> = [];
  onSend?: (method: string, params?: unknown) => Promise<unknown>;

  constructor(
    readonly sessionId: string,
    readonly parent?: MockCDPSession,
    readonly ownerTarget?: CdpTarget,
  ) {
    super();
  }

  id(): string {
    return this.sessionId;
  }

  parentSession(): MockCDPSession | undefined {
    return this.parent;
  }

  target(): CdpTarget | undefined {
    return this.ownerTarget;
  }

  connection() {
    return undefined;
  }

  readonly detached = false;

  async send(method: string, params?: unknown): Promise<unknown> {
    this.commands.push({method, params});
    if (this.onSend) {
      return await this.onSend(method, params);
    }
    return {};
  }

  async detach(): Promise<void> {}
}

function createMockCdpPage() {
  const tabTarget = {
    _getTargetInfo: () => {
      return {
        targetId: 'tab-1',
        type: 'tab',
        title: '',
        url: '',
        attached: true,
      };
    },
    _addTabPage: () => {},
    _removeTabPage: () => {},
    isUnloaded: () => {
      return false;
    },
    _childTargets: () => {
      return new Set();
    },
    _isClosedDeferred: Deferred.create<void>(),
  } as unknown as CdpTarget;

  const tabSession = new MockCDPSession('tab-session', undefined, tabTarget);

  const browser = {
    connected: true,
    isNetworkEnabled: () => {
      return true;
    },
    _inputVisualization: () => {
      return false;
    },
    emit: () => {},
  };

  const targetManager = {
    on: () => {},
    off: () => {},
    getChildTargets: () => {
      return [];
    },
  };

  const primaryTarget = {
    _targetManager: () => {
      return targetManager;
    },
    browser: () => {
      return browser;
    },
    browserContext: () => {
      return {emit: () => {}};
    },
  } as unknown as CdpTarget;

  const client = new MockCDPSession('page-session', tabSession, primaryTarget);
  const page = new CdpPage(
    client as unknown as CdpCDPSession,
    primaryTarget,
    () => {
      return undefined;
    },
  );

  return {page, client};
}

async function attachMainFrame(page: CdpPage, client: MockCDPSession) {
  client.emit('Page.frameNavigated', {
    frame: {
      id: 'main-frame',
      loaderId: 'loader-1',
      url: 'about:blank',
      domainAndRegistry: '',
      securityOrigin: 'about:blank',
      mimeType: 'text/html',
      secureContextType: 'Secure',
      crossOriginIsolatedContextType: 'NotIsolated',
      gatedAPIFeatures: [],
    },
    type: 'Navigation',
  });
  await new Promise<void>(resolve => {
    setImmediate(resolve);
  });
  return sinon
    .stub(page.mainFrame().worlds[MAIN_WORLD], 'adoptBackendNode')
    .resolves({
      [Symbol.dispose]() {},
      move() {
        return this;
      },
    } as unknown as ElementHandle<HTMLInputElement>);
}

describe('CdpPage.waitForFileChooser', () => {
  afterEach(() => {
    sinon.restore();
  });

  it('removes the abort signal listener and disables interception on timeout and resolve', async () => {
    const {page, client} = createMockCdpPage();
    await attachMainFrame(page, client);

    const controller = new AbortController();
    const addSpy = sinon.spy(controller.signal, 'addEventListener');
    const removeSpy = sinon.spy(controller.signal, 'removeEventListener');

    await expect(
      page.waitForFileChooser({signal: controller.signal, timeout: 10}),
    ).rejects.toThrow('Waiting for `FileChooser` failed: 10ms exceeded');

    expect(addSpy.calledOnce).toBe(true);
    expect(
      removeSpy.calledOnceWithExactly('abort', addSpy.firstCall.args[1]),
    ).toBe(true);
    expect(
      client.commands.filter(cmd => {
        return cmd.method === 'Page.setInterceptFileChooserDialog';
      }),
    ).toEqual([
      {method: 'Page.setInterceptFileChooserDialog', params: {enabled: true}},
      {method: 'Page.setInterceptFileChooserDialog', params: {enabled: false}},
    ]);

    client.commands = [];
    const chooserPromise = page.waitForFileChooser({
      signal: controller.signal,
      timeout: 1000,
    });
    client.emit('Page.fileChooserOpened', {
      frameId: 'main-frame',
      mode: 'selectMultiple',
      backendNodeId: 42 as never,
    });
    const chooser = await chooserPromise;

    expect(chooser.isMultiple()).toBe(true);
    expect(addSpy.calledTwice).toBe(true);
    expect(
      removeSpy.calledWithExactly('abort', addSpy.secondCall.args[1]),
    ).toBe(true);
    expect(removeSpy.calledTwice).toBe(true);
    expect(
      client.commands.filter(cmd => {
        return cmd.method === 'Page.setInterceptFileChooserDialog';
      }),
    ).toEqual([
      {method: 'Page.setInterceptFileChooserDialog', params: {enabled: true}},
      {method: 'Page.setInterceptFileChooserDialog', params: {enabled: false}},
    ]);
  });

  it('cleans up abort listener and deferred timeout if enabling interception fails', async () => {
    const {page, client} = createMockCdpPage();
    client.onSend = async (_method, params) => {
      if ((params as {enabled?: boolean})?.enabled === true) {
        throw new Error('Failed to enable file chooser interception');
      }
      return {};
    };

    const controller = new AbortController();
    const addSpy = sinon.spy(controller.signal, 'addEventListener');
    const removeSpy = sinon.spy(controller.signal, 'removeEventListener');

    await expect(
      page.waitForFileChooser({signal: controller.signal, timeout: 30000}),
    ).rejects.toThrow('Failed to enable file chooser interception');

    expect(addSpy.calledOnce).toBe(true);
    expect(
      removeSpy.calledOnceWithExactly('abort', addSpy.firstCall.args[1]),
    ).toBe(true);
    expect(
      client.commands.filter(cmd => {
        return cmd.method === 'Page.setInterceptFileChooserDialog';
      }),
    ).toEqual([
      {method: 'Page.setInterceptFileChooserDialog', params: {enabled: true}},
      {method: 'Page.setInterceptFileChooserDialog', params: {enabled: false}},
    ]);
  });

  it('keeps interception enabled while another waiter remains and cleans up abort listeners', async () => {
    const {page, client} = createMockCdpPage();
    await attachMainFrame(page, client);

    const controller = new AbortController();
    const removeSpy = sinon.spy(controller.signal, 'removeEventListener');

    const first = page.waitForFileChooser({
      signal: controller.signal,
      timeout: 1000,
    });
    const second = page.waitForFileChooser({timeout: 1000});

    controller.abort(new Error('first aborted'));
    await expect(first).rejects.toThrow('first aborted');

    expect(removeSpy.calledOnce).toBe(true);
    expect(
      client.commands.filter(cmd => {
        return cmd.method === 'Page.setInterceptFileChooserDialog';
      }),
    ).toEqual([
      {method: 'Page.setInterceptFileChooserDialog', params: {enabled: true}},
    ]);

    client.emit('Page.fileChooserOpened', {
      frameId: 'main-frame',
      mode: 'selectSingle',
      backendNodeId: 7 as never,
    });
    const chooser = await second;
    expect(chooser.isMultiple()).toBe(false);
    expect(
      client.commands.filter(cmd => {
        return cmd.method === 'Page.setInterceptFileChooserDialog';
      }),
    ).toEqual([
      {method: 'Page.setInterceptFileChooserDialog', params: {enabled: true}},
      {method: 'Page.setInterceptFileChooserDialog', params: {enabled: false}},
    ]);
  });
});
