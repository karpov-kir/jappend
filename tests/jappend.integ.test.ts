import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { afterEach, expect, test } from "vitest";

import { jappend, newJappendWriter } from "../src/jappend.js";

const testDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    testDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true })),
  );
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
  const testJsonFilePath = await createTestJsonFilePath();

  await jappend(testJsonFilePath, { newKey: "newValue" });

  await verifyFileContent(testJsonFilePath, [{ newKey: "newValue" }]);
});

test("fails if file does not exist and `initArray` is `false`", async () => {
  const testJsonFilePath = await createTestJsonFilePath();

  await expect(
    jappend(testJsonFilePath, { newKey: "newValue" }, { initArray: false }),
  ).rejects.toThrow(
    expect.objectContaining({ message: expect.stringContaining("no such file or directory") }),
  );
});

test("flushes streamed entries at the threshold and on shutdown", async () => {
  const testJsonFilePath = await createTestJsonFilePath();
  const jappendWriter = newJappendWriter(testJsonFilePath, {
    bufferFlushThreshold: 3,
  });
  const entries = [
    { id: "first", value: "value-1" },
    { id: "second", value: "value-2" },
    { id: "third", value: "value-3" },
    { id: "fourth", value: "value-4" },
  ];
  await pipeline(Readable.from(entries), async (source) => {
    for await (const entry of source) {
      await jappendWriter.append(entry);
    }
  });

  await verifyFileContent(testJsonFilePath, entries.slice(0, 3));

  await jappendWriter.flush({ shutdown: true });

  await verifyFileContent(testJsonFilePath, entries);
});

async function createTestJsonFilePath() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "jappend-integration-"));
  testDirectories.push(directory);
  return path.join(directory, "data.json");
}

async function createTestJsonFileWithContent(content: unknown) {
  const filePath = await createTestJsonFilePath();
  await fs.writeFile(filePath, JSON.stringify(content, null, 2));
  return filePath;
}

async function verifyFileContent(fileName: string, expectedContent: unknown): Promise<void> {
  const content = await fs.readFile(fileName, "utf8");
  expect(JSON.parse(content)).toEqual(expectedContent);
}
