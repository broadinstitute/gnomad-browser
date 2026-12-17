import { beforeEach, jest } from '@jest/globals'

// Fake only the date, set outside holiday mode, so existing snapshots don't change based on the date the tests run.
beforeEach(() => {
  jest.useFakeTimers({
    now: new Date('2026-06-01T12:00:00Z'),
    // Recheck against Jest's FakeableAPI type when upgrading Jest, or new timer APIs get faked.
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  })
})
