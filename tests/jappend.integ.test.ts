import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { beforeAll, expect, test } from "vitest";

import { jappend, newJappendWriter } from "../src/jappend.js";

let scratchDirectory: string;

beforeAll(async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "jappend-integration-"));
  scratchDirectory = directory;
  return () => fs.rm(directory, { recursive: true });
});

test("appends an entry to a json file", async () => {
  const testJsonFilePath = await createTestJsonFileWithContent([]);

  await jappend(testJsonFilePath, { newKey: "newValue" });

  await verifyFileContent(testJsonFilePath, [{ newKey: "newValue" }]);
});

test("appends multiple entries", async () => {
  const testJsonFilePath = await createTestJsonFileWithContent([{ existingKey: "existingValue" }]);

  await jappend(testJsonFilePath, { newKey1: "newValue1" });
  await jappend(testJsonFilePath, ["Hello", "World"]);

  await verifyFileContent(testJsonFilePath, [
    { existingKey: "existingValue" },
    { newKey1: "newValue1" },
    ["Hello", "World"],
  ]);
});

test("appends after entries with non-ASCII text", async () => {
  const testJsonFilePath = await createTestJsonFileWithContent([]);

  await jappend(testJsonFilePath, "ääää");
  await jappend(testJsonFilePath, { emoji: "😀" });
  await jappend(testJsonFilePath, 2, { pretty: false });

  await verifyFileContent(testJsonFilePath, ["ääää", { emoji: "😀" }, 2]);
});

test("creates a new file if it does not exist", async () => {
  const testJsonFilePath = createTestJsonFilePath();

  await jappend(testJsonFilePath, { newKey: "newValue" });

  await verifyFileContent(testJsonFilePath, [{ newKey: "newValue" }]);
});

test("fails if file does not exist and `initArray` is `false`", async () => {
  const testJsonFilePath = createTestJsonFilePath();

  await expect(
    jappend(testJsonFilePath, { newKey: "newValue" }, { initArray: false }),
  ).rejects.toThrow(
    expect.objectContaining({ message: expect.stringContaining("no such file or directory") }),
  );
});

test("flushes streamed entries at the threshold and on shutdown", async () => {
  const testJsonFilePath = createTestJsonFilePath();
  const jappendWriter = newJappendWriter(testJsonFilePath, {
    bufferFlushThreshold: 3,
  });
  const entries = [
    { id: "first", value: "value-1" },
    { id: "second", value: "value-2" },
    { id: "third", value: "value-3" },
    { id: "fourth", value: "value-4" },
  ];
  for await (const entry of Readable.from(entries)) {
    await jappendWriter.append(entry);
  }

  await verifyFileContent(testJsonFilePath, entries.slice(0, 3));

  await jappendWriter.flush({ shutdown: true });

  await verifyFileContent(testJsonFilePath, entries);
});

function createTestJsonFilePath() {
  return path.join(scratchDirectory, `${randomUUID()}.json`);
}

async function createTestJsonFileWithContent(content: unknown) {
  const filePath = createTestJsonFilePath();
  await fs.writeFile(filePath, JSON.stringify(content, null, 2));
  return filePath;
}

async function verifyFileContent(fileName: string, expectedContent: unknown): Promise<void> {
  const content = await fs.readFile(fileName, "utf8");
  expect(JSON.parse(content)).toEqual(expectedContent);
}

test("serializes concurrent appends across both APIs", async () => {
  const file = await createTestJsonFileWithContent([]);
  await Promise.all([jappend(file, 1), newJappendWriter(file).append(2), jappend(file, 3)]);
  await verifyFileContent(file, [1, 2, 3]);
});

test("follows a directory symlink before traversing its parent", async () => {
  const target = path.join(scratchDirectory, "target");
  const child = path.join(target, "child");
  const link = path.join(scratchDirectory, "link");
  await fs.mkdir(child, { recursive: true });
  await fs.symlink(child, link, "dir");
  const other = await createTestJsonFileWithContent([]);
  const name = path.basename(other);

  await jappend(`${link}/../${name}`, 1);

  await verifyFileContent(other, []);
  await verifyFileContent(path.join(target, name), [1]);
});

test.each([undefined, fs.open.bind(fs)])(
  "keeps the queued destination across chdir with opener %s",
  async (fileOpen) => {
    const original = process.cwd();
    const file = await createTestJsonFileWithContent([]);
    const other = await fs.mkdtemp(path.join(scratchDirectory, "other-"));
    try {
      process.chdir(scratchDirectory);
      const pending = jappend(path.basename(file), 1, { fileOpen });
      process.chdir(other);
      await pending;
      await verifyFileContent(file, [1]);
    } finally {
      process.chdir(original);
    }
  },
);
