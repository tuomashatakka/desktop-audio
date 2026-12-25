/**
 * How many files can be waited for at once.
 *
 * All of the process shares the threads that do so, every worker included, and there are four
 * unless one asks. A drive on the network that has stopped answering keeps whichever ask it
 * for something, for as long as it likes: a scan alone does that eight times over, and then
 * there is none left to play a file from the disk in this very computer.
 */
const FILE_THREADS = 32

/** For before the first file is read: they are there from then on. */
export function provideFileThreads (): void {
  process.env.UV_THREADPOOL_SIZE ??= String(FILE_THREADS)
}

/** Whether this thread is waiting for a file still. The others know that for themselves. */
export const isReading = (): boolean =>
  process.getActiveResourcesInfo().some(name =>
    name.startsWith('FSReq'))
