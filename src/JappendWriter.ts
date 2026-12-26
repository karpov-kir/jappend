import { constants, type Mode, type PathLike } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import fs from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";

import { removeFirstAndLastBrackets } from "./utils.js";

/** Lists the `FileHandle` methods the writer calls. A test can pass an `InMemoryFileHandle`. */
export type MinimalFileHandle = Pick<FileHandle, "read" | "write" | "close" | "stat" | "truncate">;

export interface WriterOptions {
  /**
   * Sets the buffered entry count that makes `append` flush: a positive integer or `Infinity`.
   * Defaults to `1`. A running flush also writes the entries appended while it runs.
   */
  bufferFlushThreshold?: number;
  /**
   * Opens the file. Defaults to `fs.open`. A test can return an `InMemoryFileHandle` instead. Must
   * not open the file in append mode: the writer writes at positions, which Linux ignores there.
   */
  fileOpen?: (path: PathLike, flags?: string | number, mode?: Mode) => Promise<MinimalFileHandle>;
  /** Formats the JSON with newlines and `indent` spaces. Defaults to `true`. */
  pretty?: boolean;
  /** Sets spaces per pretty indent, up to 10. Defaults to 2. */
  indent?: number;
  /**
   * Creates a missing file and starts the array in an empty file. Defaults to `true`. With `false`,
   * a flush to a missing or empty file fails.
   */
  initArray?: boolean;
  /**
   * Makes `append` send a failed threshold flush to `logger` instead of rejecting, so a caller can
   * leave `append` unawaited. Defaults to `false`. `flush` still rejects.
   */
  suppressThresholdFlushErrors?: boolean;
  /**
   * Receives the errors that `suppressThresholdFlushErrors` keeps from `append`. Defaults to
   * `console.error`.
   */
  logger?: {
    error: (message: string) => void;
  };
}

/**
 * Buffers entries and appends them to the JSON array in a file. A flush reads only the end of the
 * file, so memory use does not grow with the file size.
 */
export class JappendWriter {
  private buffer: unknown[] = [];
  private readonly options: Required<WriterOptions>;
  private flushPromise?: Promise<void>;
  private isShutdown = false;

  constructor(
    private readonly filePath: string,
    options: WriterOptions,
  ) {
    validateOptions(filePath, options);
    const pretty = options.pretty ?? true;

    this.options = {
      pretty,
      indent: pretty ? Math.min(options.indent ?? 2, 10) : 0,
      initArray: options.initArray ?? true,
      fileOpen: options.fileOpen ?? fs.open,
      bufferFlushThreshold: options.bufferFlushThreshold ?? 1,
      suppressThresholdFlushErrors: options.suppressThresholdFlushErrors ?? false,
      logger: options.logger ?? {
        error: (message: string) => console.error(message),
      },
    };
  }

  /**
   * Buffers `newData` and flushes when the buffer reaches `bufferFlushThreshold`. After a shutdown
   * flush, drops `newData`.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async append(newData: any) {
    if (this.isShutdown) {
      return;
    }

    this.buffer.push(newData);

    if (this.buffer.length >= this.options.bufferFlushThreshold) {
      try {
        await this.flush();
      } catch (error) {
        if (!this.options.suppressThresholdFlushErrors) {
          throw error;
        }

        this.options.logger.error(`Error flushing buffer on threshold: ${error}`);
      }
    }
  }

  /** Returns the entries as array items, without the brackets, in the writer's format. */
  private formatEntries(dataToWrite: unknown[]) {
    return removeFirstAndLastBrackets(JSON.stringify(dataToWrite, null, this.options.indent));
  }

  /**
   * Writes the buffer until it stays empty, including entries appended while the file closes. Ends
   * the flush in the step that sees the empty buffer, so a later `append` starts a new one.
   */
  private async ensureAllIsFlushed(path: string, queueKey: string) {
    try {
      while (this.buffer.length > 0) {
        await this.writeBufferThroughOneHandle(path);
      }
    } finally {
      if (pendingWrites.get(queueKey) === this.flushPromise) pendingWrites.delete(queueKey);
      this.flushPromise = undefined;
    }
  }

  /**
   * Opens the file once, writes the buffer until it is empty and closes the file. On a failure,
   * puts the entries of the failed write back at the front of the buffer.
   */
  private async writeBufferThroughOneHandle(path: string) {
    // The writer opens the file read-write without append mode. On Linux an append-mode handle
    // writes at the end and ignores the position.
    const fileHandle = await this.options.fileOpen(
      path,
      this.options.initArray ? constants.O_RDWR | constants.O_CREAT : "r+",
    );
    let dataToWrite: unknown[] = [];

    try {
      while (this.buffer.length > 0) {
        dataToWrite = this.buffer;
        this.buffer = [];
        await this.writeEntries(fileHandle, dataToWrite);
      }
    } catch (error) {
      this.buffer = dataToWrite.concat(this.buffer);
      try {
        await fileHandle.close();
      } catch (closeError) {
        throw new AggregateError([error, closeError], "Failed to write and close the JSON array");
      }
      throw error;
    }
    await fileHandle.close();
  }

  /** Replaces the array tail or starts an array after any leading whitespace. */
  private async writeEntries(fileHandle: MinimalFileHandle, dataToWrite: unknown[]) {
    const { size } = await fileHandle.stat();
    const arrayEnd = await findArrayEnd(fileHandle, size);

    if (!arrayEnd) {
      if (!this.options.initArray) {
        throw new Error(NOT_AN_ARRAY);
      }
      await replaceTail(
        fileHandle,
        JSON.stringify(dataToWrite, null, this.options.indent),
        size,
        size,
      );
      return;
    }

    const { closingBracket, valueEnd, lastValueByte } = arrayEnd;
    const comma = lastValueByte === OPENING_BRACKET ? "" : ",";
    const newLine = this.options.pretty ? "\n" : "";
    const indentation = " ".repeat(this.options.indent);
    const insertion = `${comma}${newLine}${indentation}${this.formatEntries(dataToWrite)}${newLine}]`;
    // In pretty mode the writer starts a new line after the last value, so it writes over the
    // whitespace before the bracket.
    const writePosition = this.options.pretty ? valueEnd : closingBracket;
    await replaceTail(fileHandle, insertion, writePosition, size, closingBracket);
  }

  /**
   * Writes the buffered entries to the file. A call made while a flush runs returns that flush.
   * With `shutdown`, later `append` calls drop their data. Only failed and unwritten batches stay
   * buffered. A close error can follow a successful write. Resubmitting it can duplicate entries.
   */
  async flush({ shutdown }: { shutdown?: boolean } = {}): Promise<void> {
    if (shutdown) {
      this.isShutdown = true;
    }

    if (!this.flushPromise && this.buffer.length > 0) {
      // Only normalize the queue key. The filesystem must follow symlinks before handling `..`.
      const path = isAbsolute(this.filePath)
        ? this.filePath
        : `${process.cwd()}${sep}${this.filePath}`;
      const queueKey = resolve(path);
      const previous = pendingWrites.get(queueKey) ?? Promise.resolve();
      const flush = () => this.ensureAllIsFlushed(path, queueKey);
      this.flushPromise = previous.then(flush, flush);
      pendingWrites.set(queueKey, this.flushPromise);
    }

    return this.flushPromise;
  }
}

const pendingWrites = new Map<string, Promise<void>>();
const NOT_AN_ARRAY =
  "The file does not contain a valid JSON array. Please ensure the file contains a valid JSON array before appending data.";
const OPENING_BRACKET = 0x5b;
const CLOSING_BRACKET = 0x5d;

/** Tells whether `byte` is JSON whitespace: space, tab, line feed or carriage return. */
function isJsonWhitespace(byte: number | undefined) {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;
}

/**
 * Finds the final non-whitespace `]` and the preceding non-whitespace byte.
 * Does not validate the preceding JSON. Returns undefined for whitespace alone.
 */
async function findArrayEnd(fileHandle: MinimalFileHandle, size: number) {
  let closingBracket: number | undefined;

  for await (const { position, byte } of bytesFromTheEnd(fileHandle, size)) {
    if (isJsonWhitespace(byte)) {
      continue;
    }
    if (closingBracket === undefined) {
      if (byte !== CLOSING_BRACKET) {
        throw new Error(NOT_AN_ARRAY);
      }
      closingBracket = position;
      continue;
    }
    return { closingBracket, valueEnd: position + 1, lastValueByte: byte };
  }

  if (closingBracket !== undefined) {
    throw new Error(NOT_AN_ARRAY);
  }
  return undefined;
}

/**
 * Yields the bytes before `end` from the last to the first, with their positions. A byte of `]` or
 * JSON whitespace never occurs inside a multi-byte UTF-8 character, so the search decodes nothing.
 */
async function* bytesFromTheEnd(fileHandle: MinimalFileHandle, end: number) {
  const chunk = Buffer.alloc(4096);

  for (let chunkEnd = end; chunkEnd > 0;) {
    const start = Math.max(0, chunkEnd - chunk.length);
    const length = chunkEnd - start;

    await readAll(fileHandle, chunk.subarray(0, length), start);
    for (let i = length - 1; i >= 0; i--) {
      yield { position: start + i, byte: chunk[i] };
    }
    chunkEnd = start;
  }
}

async function readAll(file: MinimalFileHandle, bytes: Buffer, position: number) {
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, position + offset);
    if (!bytesRead) throw new Error("Unexpected EOF while reading the JSON array");
    offset += bytesRead;
  }
}

async function replaceTail(
  file: MinimalFileHandle,
  text: string,
  position: number,
  size: number,
  bracket?: number,
) {
  const bytes = Buffer.from(text);
  const original = Buffer.alloc(Math.min(size - position, bytes.length));
  await readAll(file, original, position);

  const { bytesWritten } = await file.write(bytes, 0, bytes.length, position);
  if (!bytesWritten) throw new Error("No bytes written to the JSON array");
  try {
    await writeAll(file, bytes, position, bytesWritten);
    // Only the old bracket can be non-whitespace beyond the new array.
    if (bracket !== undefined && bracket >= position + bytes.length) {
      await writeAll(file, Buffer.from(" "), bracket);
    }
  } catch (error) {
    try {
      await writeAll(file, original, position);
      if (position + bytes.length > size) await file.truncate(size);
    } catch (restoreError) {
      throw new AggregateError(
        [error, restoreError],
        "Failed to restore the JSON array after a write error",
      );
    }
    throw error;
  }
}

async function writeAll(
  fileHandle: MinimalFileHandle,
  bytes: Buffer,
  position: number,
  written = 0,
) {
  while (written < bytes.length) {
    const { bytesWritten } = await fileHandle.write(
      bytes,
      written,
      bytes.length - written,
      position + written,
    );

    if (bytesWritten === 0) {
      throw new Error(`Wrote ${written} of ${bytes.length} bytes: the file system took no more`);
    }

    written += bytesWritten;
  }
}

function validateOptions(filePath: string, options: WriterOptions) {
  if (!filePath.trim()) {
    throw new Error(`File path must be a non-empty string, but got "${filePath}"`);
  }

  const threshold = options.bufferFlushThreshold;
  if (
    threshold !== undefined &&
    threshold !== Infinity &&
    (!Number.isInteger(threshold) || threshold < 1)
  ) {
    throw new Error(
      `Entry buffer size must be one of: positive integer, Infinity, or undefined, but got ${threshold}`,
    );
  }

  const indent = options.indent;
  if (indent !== undefined && (!Number.isInteger(indent) || indent < 0)) {
    throw new Error(`Indent must be one of: positive integer, 0, or undefined, but got ${indent}`);
  }
}
