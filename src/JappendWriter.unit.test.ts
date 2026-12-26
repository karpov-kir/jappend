import { constants } from "node:fs";
import { describe, expect, test, vi } from "vitest";

import { InMemoryFileHandle } from "../tests/InMemoryFileHandle.js";
import { newJappendWriter } from "./jappend.js";

describe("Entry buffering", () => {
  test(`buffers entries and flushes them to the file when the buffer size is reached`, async () => {
    const inMemoryFileHandle = new InMemoryFileHandle({
      initialContent: JSON.stringify([{ test: [1] }], null, 2),
    });

    vi.spyOn(inMemoryFileHandle, "write");

    const jappendWriter = newJappendWriter("/file", {
      fileOpen: async () => inMemoryFileHandle,
      bufferFlushThreshold: 2,
    });

    await jappendWriter.append({ test: [2] });
    await jappendWriter.append({ test: [3] });

    expect(inMemoryFileHandle.content).toBe(
      JSON.stringify([{ test: [1] }, { test: [2] }, { test: [3] }], null, 2),
    );
    expect(inMemoryFileHandle.write).toHaveBeenCalledTimes(1);
  });

  test("flushes the buffer when the `flush` method is called", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle({
      initialContent: JSON.stringify([{ test: [1] }], null, 2),
    });

    vi.spyOn(inMemoryFileHandle, "write");

    const jappendWriter = newJappendWriter("/file", {
      fileOpen: async () => inMemoryFileHandle,
      bufferFlushThreshold: Infinity,
    });

    await jappendWriter.append({ test: [2] });
    await jappendWriter.append({ test: [3] });

    expect(inMemoryFileHandle.write).toHaveBeenCalledTimes(0);

    await jappendWriter.flush();

    expect(inMemoryFileHandle.content).toBe(
      JSON.stringify([{ test: [1] }, { test: [2] }, { test: [3] }], null, 2),
    );
    expect(inMemoryFileHandle.write).toHaveBeenCalledTimes(1);
  });

  test("does not write if buffer is empty", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle({
      initialContent: JSON.stringify([{ test: [1] }], null, 2),
    });

    vi.spyOn(inMemoryFileHandle, "write");

    const jappendWriter = newJappendWriter("/file", {
      fileOpen: async () => inMemoryFileHandle,
      bufferFlushThreshold: 2,
    });

    await jappendWriter.flush();

    expect(inMemoryFileHandle.write).toHaveBeenCalledTimes(0);
    expect(inMemoryFileHandle.content).toBe(JSON.stringify([{ test: [1] }], null, 2));
  });
});

describe("File handling", () => {
  test.each([
    { initialContent: "", options: {}, flags: constants.O_RDWR | constants.O_CREAT },
    { initialContent: "[]", options: { initArray: false }, flags: "r+" },
  ])("opens with flags $flags and closes once", async ({ initialContent, options, flags }) => {
    const handle = new InMemoryFileHandle({ initialContent });
    const fileOpen = vi.fn(async () => handle);
    const close = vi.spyOn(handle, "close");
    const writer = newJappendWriter("/file", { fileOpen, ...options });

    await writer.append({ test: [1] });

    expect(fileOpen).toHaveBeenCalledWith("/file", flags);
    expect(close).toHaveBeenCalledTimes(1);
  });

  test("closes the file on a failure", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle({
      initialContent: "invalid json",
    });
    const fileOpen = vi.fn(async () => inMemoryFileHandle);
    const jappendWriter = newJappendWriter("/file", {
      fileOpen,
    });

    vi.spyOn(inMemoryFileHandle, "close");

    await expect(jappendWriter.append({ test: [1] })).rejects.toThrow(expect.any(Error));

    expect(inMemoryFileHandle.close).toHaveBeenCalled();
  });
});

describe("Options validation", () => {
  test("throws an error if `filePath` is an empty string", () => {
    expect(() => newJappendWriter(" ")).toThrow(
      'File path must be a non-empty string, but got " "',
    );
  });

  test("throws an error if `bufferFlushThreshold` is not a positive integer", () => {
    expect(() => newJappendWriter("/file", { bufferFlushThreshold: 0 })).toThrow(
      "Entry buffer size must be one of: positive integer, Infinity, or undefined, but got 0",
    );
    expect(() => newJappendWriter("/file", { bufferFlushThreshold: -1 })).toThrow(
      "Entry buffer size must be one of: positive integer, Infinity, or undefined, but got -1",
    );
    expect(() => newJappendWriter("/file", { bufferFlushThreshold: 1.5 })).toThrow(
      "Entry buffer size must be one of: positive integer, Infinity, or undefined, but got 1.5",
    );
  });

  test("throws an error if `indent` is not an integer that is equal or greater than 0", () => {
    expect(() => newJappendWriter("/file", { indent: -1 })).toThrow(
      "Indent must be one of: positive integer, 0, or undefined, but got -1",
    );
    expect(() => newJappendWriter("/file", { indent: 1.5 })).toThrow(
      "Indent must be one of: positive integer, 0, or undefined, but got 1.5",
    );
  });
});

describe("Error propagation", () => {
  test("propagates errors from writing fails", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle();
    const jappendWriter = newJappendWriter("/file", {
      fileOpen: async () => inMemoryFileHandle,
    });

    vi.spyOn(inMemoryFileHandle, "write").mockImplementation(() => {
      throw new Error("Write error");
    });

    await expect(jappendWriter.append({ test: [1] })).rejects.toThrow(expect.any(Error));
  });
});

describe("Flushing", () => {
  test("flushes the buffer only once when multiple flush calls are made", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle();
    const jappendWriter = newJappendWriter("/file", {
      fileOpen: async () => inMemoryFileHandle,
      bufferFlushThreshold: 5,
    });

    vi.spyOn(inMemoryFileHandle, "write");

    await jappendWriter.append({ test: [1] });
    await jappendWriter.append({ test: [2] });

    expect(inMemoryFileHandle.write).toHaveBeenCalledTimes(0);

    await Promise.all([jappendWriter.flush(), jappendWriter.flush()]);

    expect(inMemoryFileHandle.write).toHaveBeenCalledTimes(1);
    expect(inMemoryFileHandle.content).toBe(
      JSON.stringify([{ test: [1] }, { test: [2] }], null, 2),
    );
  });

  test.each([
    { initialContent: "", expected: [{ test: [2] }, { test: [3] }] },
    {
      initialContent: JSON.stringify([{ test: [1] }], null, 2),
      expected: [{ test: [1] }, { test: [2] }, { test: [3] }],
    },
  ])(
    "includes entries appended during a flush starting with '$initialContent'",
    async ({ initialContent, expected }) => {
      const handle = new InMemoryFileHandle({ initialContent });
      const writer = newJappendWriter("/file", {
        fileOpen: async () => handle,
        bufferFlushThreshold: 5,
      });
      await writer.append({ test: [2] });

      await Promise.all([writer.flush(), writer.append({ test: [3] })]);

      expect(handle.content).toBe(JSON.stringify(expected, null, 2));
    },
  );

  test("opens the file once for entries appended while it writes, and closes it", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle();
    const fileOpen = vi.fn(async () => inMemoryFileHandle);
    const jappendWriter = newJappendWriter("/file", { fileOpen, bufferFlushThreshold: 5 });
    const write = inMemoryFileHandle.write.bind(inMemoryFileHandle);

    vi.spyOn(inMemoryFileHandle, "close");
    vi.spyOn(inMemoryFileHandle, "write").mockImplementationOnce((async (
      bytes: Uint8Array,
      offset?: number | null,
      length?: number | null,
      position?: number | null,
    ) => {
      await jappendWriter.append({ test: [2] });
      return write(bytes, offset, length, position);
    }) as typeof inMemoryFileHandle.write);

    await jappendWriter.append({ test: [1] });
    await jappendWriter.flush();

    expect(inMemoryFileHandle.content).toBe(
      JSON.stringify([{ test: [1] }, { test: [2] }], null, 2),
    );
    expect(fileOpen).toHaveBeenCalledTimes(1);
    expect(inMemoryFileHandle.close).toHaveBeenCalledTimes(1);
  });

  test("writes an entry appended while the file closes in the same flush", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle();
    const fileOpen = vi.fn(async () => inMemoryFileHandle);
    const jappendWriter = newJappendWriter("/file", { fileOpen, bufferFlushThreshold: 5 });

    vi.spyOn(inMemoryFileHandle, "close").mockImplementationOnce(async () => {
      await jappendWriter.append({ test: [2] });
    });

    await jappendWriter.append({ test: [1] });
    await jappendWriter.flush();

    expect(inMemoryFileHandle.content).toBe(
      JSON.stringify([{ test: [1] }, { test: [2] }], null, 2),
    );
    expect(fileOpen).toHaveBeenCalledTimes(2);
    expect(inMemoryFileHandle.close).toHaveBeenCalledTimes(2);
  });

  test("puts back only the failed batch when a later pass on the same file fails", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle();
    const jappendWriter = newJappendWriter("/file", {
      fileOpen: async () => inMemoryFileHandle,
      bufferFlushThreshold: 5,
    });
    const write = inMemoryFileHandle.write.bind(inMemoryFileHandle);
    const stat = inMemoryFileHandle.stat.bind(inMemoryFileHandle);

    vi.spyOn(inMemoryFileHandle, "close");
    vi.spyOn(inMemoryFileHandle, "write").mockImplementationOnce((async (
      bytes: Uint8Array,
      offset?: number | null,
      length?: number | null,
      position?: number | null,
    ) => {
      await jappendWriter.append({ test: [2] });
      return write(bytes, offset, length, position);
    }) as typeof inMemoryFileHandle.write);
    vi.spyOn(inMemoryFileHandle, "stat")
      .mockImplementationOnce((() => stat()) as typeof inMemoryFileHandle.stat)
      .mockRejectedValueOnce(new Error("Stat error"));

    await jappendWriter.append({ test: [1] });

    await expect(jappendWriter.flush()).rejects.toThrow("Stat error");
    expect(inMemoryFileHandle.content).toBe(JSON.stringify([{ test: [1] }], null, 2));
    expect(inMemoryFileHandle.close).toHaveBeenCalledTimes(1);

    await jappendWriter.flush();

    expect(inMemoryFileHandle.content).toBe(
      JSON.stringify([{ test: [1] }, { test: [2] }], null, 2),
    );
  });

  test("keeps the file a valid array when a write fails, and the next flush writes correctly", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle({
      initialContent: JSON.stringify([{ test: [1] }], null, 2),
    });
    const jappendWriter = newJappendWriter("/file", {
      fileOpen: async () => inMemoryFileHandle,
      bufferFlushThreshold: 5,
    });

    vi.spyOn(inMemoryFileHandle, "write").mockRejectedValueOnce(new Error("Write error"));

    await jappendWriter.append({ test: [2] });

    await expect(jappendWriter.flush()).rejects.toThrow("Write error");
    expect(JSON.parse(inMemoryFileHandle.content)).toEqual([{ test: [1] }]);

    await jappendWriter.flush();

    expect(inMemoryFileHandle.content).toBe(
      JSON.stringify([{ test: [1] }, { test: [2] }], null, 2),
    );
  });

  test("preserves a long whitespace tail without writing it all", async () => {
    const initialContent = "[\n  1" + " ".repeat(9000) + "\n]";
    const handle = new InMemoryFileHandle({ initialContent });
    const writes = vi.spyOn(handle, "write");

    await newJappendWriter("/file", { fileOpen: async () => handle }).append(2);

    const total = writes.mock.calls.reduce((sum, [bytes]) => sum + bytes.length, 0);
    expect(total).toBeLessThanOrEqual(4096);
    expect(JSON.parse(handle.content)).toEqual([1, 2]);
    expect(handle.content).toHaveLength(initialContent.length);
  });

  test("writes the bytes of entries with non-ASCII text", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle({
      initialContent: "[\n  1" + " ".repeat(40) + "\n]",
    });
    const jappendWriter = newJappendWriter("/file", { fileOpen: async () => inMemoryFileHandle });

    await jappendWriter.append("ääää");
    await jappendWriter.append("ü€😀");

    expect(JSON.parse(inMemoryFileHandle.content)).toEqual([1, "ääää", "ü€😀"]);
  });

  test("writes the rest of the entries after a short write", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle({
      initialContent: JSON.stringify([{ test: [1] }], null, 2),
    });
    const jappendWriter = newJappendWriter("/file", { fileOpen: async () => inMemoryFileHandle });
    const write = inMemoryFileHandle.write.bind(inMemoryFileHandle);

    vi.spyOn(inMemoryFileHandle, "write").mockImplementationOnce(((
      bytes: Uint8Array,
      offset?: number | null,
      length?: number | null,
      position?: number | null,
    ) =>
      write(
        bytes,
        offset,
        Math.min(Number(length), 3),
        position,
      )) as typeof inMemoryFileHandle.write);

    await jappendWriter.append({ test: [2] });

    expect(inMemoryFileHandle.content).toBe(
      JSON.stringify([{ test: [1] }, { test: [2] }], null, 2),
    );
  });

  test.each([
    ["before the bracket, pretty", "[\n  1" + " ".repeat(100) + "\n]", true],
    ["after the bracket, pretty", "[\n  1\n]" + " \n".repeat(60), true],
    ["before the bracket, flat", "[1" + " ".repeat(100) + "]", false],
    ["after the bracket, flat", "[1]" + " ".repeat(100), false],
  ])("appends to a file with any amount of whitespace %s", async (_, initialContent, pretty) => {
    const inMemoryFileHandle = new InMemoryFileHandle({ initialContent });
    const jappendWriter = newJappendWriter("/file", {
      fileOpen: async () => inMemoryFileHandle,
      pretty,
    });

    await jappendWriter.append(2);
    await jappendWriter.append(3);

    expect(JSON.parse(inMemoryFileHandle.content)).toEqual([1, 2, 3]);
  });

  test("refuses a file that does not end in the array's closing bracket", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle({ initialContent: "[1]x" });
    const jappendWriter = newJappendWriter("/file", { fileOpen: async () => inMemoryFileHandle });

    await expect(jappendWriter.append(2)).rejects.toThrow("does not contain a valid JSON array");
    expect(inMemoryFileHandle.content).toBe("[1]x");
  });

  test("data is not lost if an error occurs during flushing", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle();
    const jappendWriter = newJappendWriter("/file", {
      fileOpen: async () => inMemoryFileHandle,
      bufferFlushThreshold: 5,
    });

    vi.spyOn(inMemoryFileHandle, "write").mockRejectedValueOnce(new Error("Write error"));

    jappendWriter.append({ test: [1] });

    await expect(jappendWriter.flush()).rejects.toThrow("Write error");

    await jappendWriter.flush();

    expect(inMemoryFileHandle.content).toBe(JSON.stringify([{ test: [1] }], null, 2));
  });

  describe("Shutdown", () => {
    test("stops accepting new entries after shutdown", async () => {
      const inMemoryFileHandle = new InMemoryFileHandle();
      const jappendWriter = newJappendWriter("/file", {
        fileOpen: async () => inMemoryFileHandle,
        bufferFlushThreshold: 5,
      });

      await jappendWriter.append({ test: [1] });
      await jappendWriter.append({ test: [2] });

      await Promise.all([
        jappendWriter.flush({
          shutdown: true,
        }),
        jappendWriter.append({
          test: [3],
        }),
      ]);

      expect(inMemoryFileHandle.content).toBe(
        JSON.stringify([{ test: [1] }, { test: [2] }], null, 2),
      );
    });

    test("shutdown is applied even if flushing is in progress", async () => {
      const inMemoryFileHandle = new InMemoryFileHandle();
      const jappendWriter = newJappendWriter("/file", {
        fileOpen: async () => inMemoryFileHandle,
        bufferFlushThreshold: 5,
      });

      await jappendWriter.append({ test: [1] });

      await Promise.all([
        jappendWriter.flush(),
        jappendWriter.flush({
          shutdown: true,
        }),
      ]);

      await jappendWriter.append({ test: [2] });

      await jappendWriter.flush();

      expect(inMemoryFileHandle.content).toBe(JSON.stringify([{ test: [1] }], null, 2));
    });
  });
});

describe("Fire-and-forget", () => {
  test("allows appending without awaiting each call", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle();
    const jappendWriter = newJappendWriter("/file", {
      fileOpen: async () => inMemoryFileHandle,
      bufferFlushThreshold: 2,
      suppressThresholdFlushErrors: true,
    });

    jappendWriter.append({ test: [1] });
    jappendWriter.append({ test: [2] });

    await jappendWriter.flush();

    expect(inMemoryFileHandle.content).toBe(
      JSON.stringify([{ test: [1] }, { test: [2] }], null, 2),
    );
  });

  test("suppresses append errors in fire-and-forget mode", async () => {
    const inMemoryFileHandle = new InMemoryFileHandle();
    const logger = {
      error: vi.fn(),
    };
    const jappendWriter = newJappendWriter("/file", {
      fileOpen: async () => inMemoryFileHandle,
      bufferFlushThreshold: 2,
      suppressThresholdFlushErrors: true,
      logger,
    });

    vi.spyOn(inMemoryFileHandle, "write").mockRejectedValueOnce(new Error("Write error"));

    jappendWriter.append({ test: [1] });
    await jappendWriter.append({ test: [2] });

    expect(inMemoryFileHandle.write).toHaveBeenCalledTimes(1);
    expect(inMemoryFileHandle.content).toBe("");

    await jappendWriter.flush();

    expect(inMemoryFileHandle.content).toBe(
      JSON.stringify([{ test: [1] }, { test: [2] }], null, 2),
    );
    expect(logger.error).toHaveBeenCalledWith(
      "Error flushing buffer on threshold: Error: Write error",
    );
  });
});

test("retains a large failed batch before later entries", async () => {
  const handle = new InMemoryFileHandle();
  const writer = newJappendWriter("/file", {
    fileOpen: async () => handle,
    bufferFlushThreshold: Infinity,
    pretty: false,
  });
  const error = new Error("stat failed");
  vi.spyOn(handle, "stat").mockRejectedValueOnce(error);
  for (let i = 0; i < 200000; i++) await writer.append(i);
  await expect(writer.flush()).rejects.toBe(error);
  await writer.append("last");
  await writer.flush();
  const entries = JSON.parse(handle.content);
  expect(entries).toHaveLength(200001);
  expect(entries.slice(-2)).toEqual([199999, "last"]);
});

test("fills a short read before scanning the tail", async () => {
  const handle = new InMemoryFileHandle({ initialContent: "[1]" });
  vi.spyOn(handle, "read").mockImplementationOnce(async (buffer) => {
    if (!Buffer.isBuffer(buffer)) throw new Error("expected a buffer");
    return handle.read(buffer, 0, 1, 0);
  });
  await newJappendWriter("/file", { fileOpen: async () => handle, pretty: false }).append(2);
  expect(handle.content).toBe("[1,2]");
});

test("rejects unexpected EOF without writing", async () => {
  const handle = new InMemoryFileHandle({ initialContent: "[1]" });
  vi.spyOn(handle, "read").mockResolvedValueOnce({ bytesRead: 0, buffer: Buffer.alloc(0) });
  await expect(
    newJappendWriter("/file", { fileOpen: async () => handle }).append(2),
  ).rejects.toThrow(/unexpected EOF/i);
  expect(handle.content).toBe("[1]");
});

test.each(["", "[1]", "[1  ]\n"])(
  "restores %j after a partial write and retries once",
  async (initialContent) => {
    const handle = new InMemoryFileHandle({ initialContent });
    const writer = newJappendWriter("/file", { fileOpen: async () => handle });
    const write = handle.write.bind(handle);
    vi.spyOn(handle, "write")
      .mockImplementationOnce(async () => write("xxxxxx", initialContent ? 2 : 0))
      .mockResolvedValueOnce({ bytesWritten: 0, buffer: "" });
    await expect(writer.append("second")).rejects.toThrow();
    expect(handle.content).toBe(initialContent);
    await writer.flush();
    expect(JSON.parse(handle.content)).toEqual(initialContent ? [1, "second"] : ["second"]);
  },
);

test.each([false, true])(
  "reports write and restoration errors when close fails: %s",
  async (closeFails) => {
    const handle = new InMemoryFileHandle({ initialContent: "[1]" });
    const write = handle.write.bind(handle);
    const failure = new Error("disk full");
    const restore = new Error("restore failed");
    const close = new Error("close failed");
    if (closeFails) vi.spyOn(handle, "close").mockRejectedValueOnce(close);
    vi.spyOn(handle, "write")
      .mockImplementationOnce(async () => write(",", 2))
      .mockRejectedValueOnce(failure)
      .mockRejectedValueOnce(restore);
    await expect(
      newJappendWriter("/file", { fileOpen: async () => handle }).append(2),
    ).rejects.toMatchObject({
      errors: closeFails ? [{ errors: [failure, restore] }, close] : [failure, restore],
    });
  },
);

test("preserves the handle's aggregate error when close also fails", async () => {
  const handle = new InMemoryFileHandle();
  const failure = new AggregateError([], "write failed", { cause: new Error("disk full") });
  const close = new Error("close failed");
  vi.spyOn(handle, "write").mockRejectedValueOnce(failure);
  vi.spyOn(handle, "close").mockRejectedValueOnce(close);

  const writer = newJappendWriter("/file", { fileOpen: async () => handle });
  const error = await writer.append(1).catch((reason: unknown) => reason);
  if (!(error instanceof AggregateError)) throw error;
  expect(error.errors[0]).toBe(failure);
  expect(error.errors[1]).toBe(close);
});

test("a close failure leaves the completed batch on disk and out of the buffer", async () => {
  const handle = new InMemoryFileHandle();
  const writer = newJappendWriter("/file", { fileOpen: async () => handle });
  const error = new Error("close failed");
  vi.spyOn(handle, "close").mockRejectedValueOnce(error);
  await expect(writer.append(1)).rejects.toBe(error);
  await writer.flush();
  expect(JSON.parse(handle.content)).toEqual([1]);
});
