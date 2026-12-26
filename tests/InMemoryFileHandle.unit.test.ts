import { expect, test } from "vitest";

import { InMemoryFileHandle } from "./InMemoryFileHandle.js";

const initialContent = "abc\ndef\nghi";

test.each([
  { position: 0, length: 3, expected: "abc" },
  { position: 4, length: 3, expected: "def" },
  { position: 6, length: 5, expected: "f\nghi" },
])("reads $length bytes at position $position", async ({ position, length, expected }) => {
  const handle = new InMemoryFileHandle({ initialContent });
  const buffer = Buffer.alloc(length);

  const { bytesRead, buffer: returned } = await handle.read(buffer, 0, length, position);
  expect(returned).toBe(buffer);

  expect(bytesRead).toBe(length);
  expect(buffer.toString()).toBe(expected);
});

test.each([
  { position: 0, data: "xyz\n", expected: "xyz\ndef\nghi" },
  { position: 4, data: "zxc\n", expected: "abc\nzxc\nghi" },
  { position: undefined, data: "jkl\n", expected: "abc\ndef\nghijkl\n" },
])("writes with position $position", async ({ position, data, expected }) => {
  const handle = new InMemoryFileHandle({ initialContent });

  const { bytesWritten, buffer } = await handle.write(data, position);

  expect(bytesWritten).toBe(data.length);
  expect(buffer).toBe(expected);
});

test(`reads no bytes past the end`, async () => {
  const inMemoryFileHandle = new InMemoryFileHandle({ initialContent: `abc` });
  const buffer = Buffer.alloc(3);

  const { bytesRead } = await inMemoryFileHandle.read(buffer, 0, 3, 10);

  expect(bytesRead).toBe(0);
});

test(`counts bytes, not characters`, async () => {
  const inMemoryFileHandle = new InMemoryFileHandle({ initialContent: `ä` });

  const { size } = await inMemoryFileHandle.stat();

  expect(size).toBe(2);
});
