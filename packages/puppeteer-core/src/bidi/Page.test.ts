/**
 * @license
 * Copyright 2026 Google Inc.
 * SPDX-License-Identifier: Apache-2.0
 */

import {afterEach, describe, it} from 'node:test';

import expect from 'expect';
import sinon from 'sinon';

import {EventEmitter} from '../common/EventEmitter.js';

import type {BidiBrowserContext} from './BrowserContext.js';
import type {BrowsingContext} from './core/BrowsingContext.js';
import {BidiPage} from './Page.js';

function createMockBrowsingContext() {
  const emitter = new EventEmitter<{
    closed: {reason: string};
    filedialogopened: {
      column: string;
      element?: {sharedId: string; handle?: string};
      multiple: boolean;
    };
  }>();

  let listenerCount = 0;
  const browsingContext = {
    id: 'ctx-1',
    url: 'about:blank',
    defaultViewport: null,
    userContext: {
      browser: {
        cdpSupported: false,
        session: {
          send: async () => {
            return {};
          },
          on: () => {},
          off: () => {},
        },
      },
    },
    children: new Set(),
    cdpSession: {
      id: () => {
        return 'cdp-1';
      },
      send: async () => {
        return {};
      },
      on: () => {},
      off: () => {},
      once: () => {},
    },
    defaultRealm: {
      on: () => {},
      off: () => {},
    },
    windowRealm: {
      on: () => {},
      off: () => {},
    },
    createWindowRealm: () => {
      return {
        on: () => {},
        off: () => {},
        dispose: () => {},
      };
    },
    on(event: string, listener: (...args: any[]) => void) {
      if (event === 'filedialogopened') {
        listenerCount++;
      }
      return emitter.on(event as any, listener);
    },
    off(event: string, listener: (...args: any[]) => void) {
      if (event === 'filedialogopened') {
        listenerCount--;
      }
      return emitter.off(event as any, listener);
    },
    once(event: string, listener: (...args: any[]) => void) {
      return emitter.once(event as any, listener);
    },
  };

  return {
    browsingContext: browsingContext as unknown as BrowsingContext,
    emitter,
    getFileDialogListenerCount: () => {
      return listenerCount;
    },
  };
}

function createMockBrowserContext(): BidiBrowserContext {
  return {
    browser: () => {
      return {
        cdpSupported: false,
        defaultViewport: null,
        session: {
          send: async () => {
            return {};
          },
          on: () => {},
          off: () => {},
        },
      };
    },
  } as unknown as BidiBrowserContext;
}

describe('BidiPage.waitForFileChooser', () => {
  afterEach(() => {
    sinon.restore();
  });

  it('removes the filedialogopened listener when waitForFileChooser times out', async () => {
    const {browsingContext, getFileDialogListenerCount} =
      createMockBrowsingContext();
    const page = BidiPage.from(
      createMockBrowserContext(),
      browsingContext,
      () => {
        return undefined;
      },
    );

    await expect(page.waitForFileChooser({timeout: 10})).rejects.toThrow(
      'Waiting for `FileChooser` failed: 10ms exceeded',
    );
    expect(getFileDialogListenerCount()).toBe(0);
  });

  it('ignores filedialogopened events without an element and resolves on the next valid one', async () => {
    const {browsingContext, emitter, getFileDialogListenerCount} =
      createMockBrowsingContext();
    const page = BidiPage.from(
      createMockBrowserContext(),
      browsingContext,
      () => {
        return undefined;
      },
    );

    const chooserPromise = page.waitForFileChooser({timeout: 1000});
    expect(getFileDialogListenerCount()).toBe(1);

    emitter.emit('filedialogopened', {
      column: '0',
      multiple: false,
    });
    expect(getFileDialogListenerCount()).toBe(1);

    emitter.emit('filedialogopened', {
      column: '0',
      element: {sharedId: 'shared-1', handle: 'handle-1'},
      multiple: true,
    });

    const chooser = await chooserPromise;
    expect(chooser.isMultiple()).toBe(true);
    expect(getFileDialogListenerCount()).toBe(0);
  });

  it('removes the abort signal listener when waitForFileChooser resolves or times out', async () => {
    const {browsingContext, emitter, getFileDialogListenerCount} =
      createMockBrowsingContext();
    const page = BidiPage.from(
      createMockBrowserContext(),
      browsingContext,
      () => {
        return undefined;
      },
    );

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
    expect(getFileDialogListenerCount()).toBe(0);

    const chooserPromise = page.waitForFileChooser({
      signal: controller.signal,
      timeout: 1000,
    });
    emitter.emit('filedialogopened', {
      column: '0',
      element: {sharedId: 'shared-1', handle: 'handle-1'},
      multiple: false,
    });
    await chooserPromise;

    expect(addSpy.calledTwice).toBe(true);
    expect(
      removeSpy.calledWithExactly('abort', addSpy.secondCall.args[1]),
    ).toBe(true);
    expect(removeSpy.calledTwice).toBe(true);
    expect(getFileDialogListenerCount()).toBe(0);
  });

  it('resolves concurrent waitForFileChooser calls with the same chooser and removes all listeners', async () => {
    const {browsingContext, emitter, getFileDialogListenerCount} =
      createMockBrowsingContext();
    const page = BidiPage.from(
      createMockBrowserContext(),
      browsingContext,
      () => {
        return undefined;
      },
    );

    const first = page.waitForFileChooser({timeout: 1000});
    const second = page.waitForFileChooser({timeout: 1000});
    expect(getFileDialogListenerCount()).toBe(2);

    emitter.emit('filedialogopened', {
      column: '0',
      element: {sharedId: 'shared-1', handle: 'handle-1'},
      multiple: true,
    });

    const [chooser1, chooser2] = await Promise.all([first, second]);
    expect(chooser1).toBe(chooser2);
    expect(getFileDialogListenerCount()).toBe(0);
  });
});
