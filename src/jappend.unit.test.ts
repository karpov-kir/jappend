import { expect, test } from "vitest";

import { InMemoryFileHandle } from "../tests/InMemoryFileHandle.js";
import { jappend } from "./jappend.js";

test("writes an initial array if the file is empty and `initArray` is `true`", async () => {
  const inMemoryFileHandle = new InMemoryFileHandle();
  const newData = { test: [3] };

  await jappend("/file", newData, { initArray: true, fileOpen: async () => inMemoryFileHandle });

  expect(inMemoryFileHandle.content).toBe(JSON.stringify([{ test: [3] }], null, 2));
});

const first = { test: [1] };
const second = { test: [2] };
const third = { test: [3] };

test.each([
  { initial: [first, second], value: third, options: {}, spaces: 2 },
  { initial: [first, second], value: third, options: { pretty: false }, spaces: 0 },
  { initial: [first, second], value: third, options: { indent: 4 }, spaces: 4 },
  { initial: [first], value: {}, options: { indent: 12 }, spaces: 10 },
  { initial: [first], value: {}, options: {}, spaces: 2 },
  { initial: [first], value: [second, third], options: {}, spaces: 2 },
  { initial: [first], value: [second, third], options: { pretty: false }, spaces: 0 },
  { initial: [first], value: [second, third], options: { indent: 4 }, spaces: 4 },
  { initial: [first], value: "Hello, World!", options: {}, spaces: 2 },
  { initial: [first], value: " \n ", options: {}, spaces: 2 },
])(
  "appends $value with $spaces spaces of indentation",
  async ({ initial, value, options, spaces }) => {
    const handle = new InMemoryFileHandle({
      initialContent: JSON.stringify(initial, null, spaces),
    });

    await jappend("/file", value, { ...options, fileOpen: async () => handle });

    expect(handle.content).toBe(JSON.stringify([...initial, value], null, spaces));
  },
);

test("rejects an empty file when initArray is false", async () => {
  const handle = new InMemoryFileHandle();

  await expect(
    jappend("/file", third, { initArray: false, fileOpen: async () => handle }),
  ).rejects.toThrow(
    "The file does not contain a valid JSON array. Please ensure the file contains a valid JSON array before appending data.",
  );
});

test("rejects an open error even with reused writer options", async () => {
  const error = new Error("open failed");
  const options = {
    fileOpen: async () => {
      throw error;
    },
    suppressThresholdFlushErrors: true,
    logger: { error() {} },
  };
  await expect(jappend("/file", 1, options)).rejects.toBe(error);
});
