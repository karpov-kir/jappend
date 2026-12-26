import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { jappend, newJappendWriter } from "./src/jappend.js";

const initialEntryCount = 200000;
const entryCountToWrite = 50000;

const type = process.argv[2];

if (!type) {
  throw new Error(
    "Type argument is required. Use: default | library | buffer | infinite-buffer. Usage: bun performance.ts <type>.",
  );
}

type Entry = {
  test1: number[];
  test2: string;
};

function createEntry(i: number): Entry {
  return { test1: [i], test2: i.toString().repeat(1000) };
}

async function createBigJsonFile() {
  const data = [];
  for (let i = 0; i < initialEntryCount; i++) {
    data.push(createEntry(i));
  }

  await fs.writeFile(bigJsonFilePath, JSON.stringify(data, null, 2));
}

async function verifyBigJsonFile() {
  if (!(await fs.exists(bigJsonFilePath))) {
    throw new Error(`File ${bigJsonFilePath} does not exist.`);
  }

  const data = JSON.parse(await fs.readFile(bigJsonFilePath, "utf-8")) as Entry[];
  if (!Array.isArray(data)) {
    throw new Error(`Data in ${bigJsonFilePath} is not an array.`);
  }

  if (data.length !== initialEntryCount + entryCountToWrite) {
    throw new Error(
      `Expected ${initialEntryCount + entryCountToWrite} entries, but found ${data.length} in ${bigJsonFilePath}.`,
    );
  }
}

async function appendToBigJsonFile(append: (index: number) => Promise<void>) {
  for (let i = initialEntryCount; i < initialEntryCount + entryCountToWrite; i++) {
    await append(i);
  }
}

async function appendBigJsonFileDefault() {
  const newData: Entry[] = [];
  await appendToBigJsonFile(async (i) => {
    newData.push(createEntry(i));
  });

  const existingData = JSON.parse(await fs.readFile(bigJsonFilePath, "utf-8")) as Entry[];
  await fs.writeFile(bigJsonFilePath, JSON.stringify([...existingData, ...newData], null, 2));
}

async function appendBigJsonFileUsingJappend() {
  await appendToBigJsonFile((i) => jappend(bigJsonFilePath, createEntry(i)));
}

const bufferFlushThreshold = 10000;

async function appendBuffered(threshold: number, fireAndForget = false) {
  const writer = newJappendWriter(bigJsonFilePath, {
    bufferFlushThreshold: threshold,
    suppressThresholdFlushErrors: fireAndForget,
  });

  await appendToBigJsonFile(async (i) => {
    const pending = writer.append(createEntry(i));
    if (!fireAndForget) {
      await pending;
    }
  });
  await writer.flush();
}

async function benchmark(label: string, fn: () => Promise<void>) {
  console.log("------");
  console.log(`Starting benchmark: ${label}`);

  console.log(`Creating a big JSON file with ${initialEntryCount} entries`);
  await createBigJsonFile();

  Bun.gc(true);

  const memoryBefore = process.memoryUsage().heapUsed;

  performance.mark("start");
  console.log(`Writing ${entryCountToWrite} entries to the big JSON file`);
  await fn();
  performance.mark("end");

  const memoryAfter = process.memoryUsage().heapUsed;
  const memoryDiffMb = ((memoryAfter - memoryBefore) / 1024 / 1024).toFixed(2);

  await verifyBigJsonFile();

  console.log("Verification of the big JSON file completed successfully");

  console.log(`Time taken: ${performance.measure(label, "start", "end").duration.toFixed(2)} ms`);
  console.log(`Memory change: ${memoryDiffMb} MB`);
}

const directory = await fs.mkdtemp(path.join(tmpdir(), "jappend-benchmark-"));
const bigJsonFilePath = path.join(directory, "bigJsonFile.json");
try {
  if (type === "default" || type === "all") {
    await benchmark(
      "Writing to a big JSON file at once using `JSON.stringify`",
      appendBigJsonFileDefault,
    );
  }

  if (type === "library" || type === "all") {
    await benchmark(
      "Writing to a big file line by line using `jappend`",
      appendBigJsonFileUsingJappend,
    );
  }

  if (type === "fire-and-forget" || type === "all") {
    await benchmark(
      `Writing to a big file line by line using \`JappendWriter\` with ${bufferFlushThreshold} entry buffer (fire-and-forget)`,
      () => appendBuffered(bufferFlushThreshold, true),
    );
  }

  if (type === "buffer" || type === "all") {
    await benchmark(
      `Writing to a big file using \`JappendWriter\` with ${bufferFlushThreshold} entry buffer`,
      () => appendBuffered(bufferFlushThreshold),
    );
  }

  if (type === "infinite-buffer" || type === "all") {
    await benchmark(
      "Writing to a big file at once using `JappendWriter` with infinite entry buffer",
      () => appendBuffered(Infinity),
    );
  }
} finally {
  await fs.rm(directory, { recursive: true });
}
