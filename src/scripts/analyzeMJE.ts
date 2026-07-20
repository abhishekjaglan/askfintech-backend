/**
 * Analyze mjefull.csv around the problematic line 478581.
 * Streams from Azure Blob Storage — only reads up to the target line (~530MB),
 * no need to download the full 10GB file.
 *
 * Usage (from backend/ dir):
 *   node build/scripts/analyzeMJE.js
 */

import { configDotenv } from 'dotenv';
import { Transform } from 'stream';
import type { TransformCallback } from 'stream';
import { BlobServiceClient } from '@azure/storage-blob';

configDotenv();

const CONTAINER_NAME = 'mje';
const BLOB_NAME = 'adle/mjefull.csv';

// ─── What line to examine ────────────────────────────────────────────────
const TARGET_LINE = 478581;
const CONTEXT_BEFORE = 3;
const CONTEXT_AFTER = 3;

// ─── Hex dump utility ────────────────────────────────────────────────────
function hexDump(buf: Buffer, maxLen = 300): string {
    const slice = buf.subarray(0, maxLen);
    return [...slice].map(b => {
        const hex = b.toString(16).padStart(2, '0');
        const ch = (b >= 0x20 && b <= 0x7e) ? String.fromCharCode(b) : '.';
        return `${hex}(${ch})`;
    }).join(' ');
}

// ─── Main: Stream from Azure, count lines, dump target area ──────────────
async function main() {
    const connectionString = process.env.AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE;
    if (!connectionString) {
        console.error('Missing AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE in .env');
        process.exit(1);
    }

    console.log('Connecting to Azure Blob Storage...');
    const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
    const containerClient = blobServiceClient.getContainerClient(CONTAINER_NAME);
    const blobClient = containerClient.getBlobClient(BLOB_NAME);

    console.log(`Streaming ${BLOB_NAME} to find line ${TARGET_LINE}...`);
    console.log('(Only reads ~530MB, not the full 10GB)\n');

    const downloadResponse = await blobClient.download(0);
    if (!downloadResponse.readableStreamBody) {
        throw new Error('No readable stream');
    }

    const readable = downloadResponse.readableStreamBody;

    // We'll process the raw bytes (NOT latin1 decoded) to see exact byte values
    let lineNum = 1;  // current line number (1-based)
    let lineStart = 0; // byte offset of the start of the current line in the whole file
    let totalBytes = 0;
    let carry = Buffer.alloc(0); // leftover bytes from previous chunk

    const startCapture = TARGET_LINE - CONTEXT_BEFORE;
    const endCapture = TARGET_LINE + CONTEXT_AFTER;
    const capturedLines: { num: number; offset: number; raw: Buffer }[] = [];
    let done = false;
    const startTime = Date.now();
    let lastLog = 0;

    await new Promise<void>((resolve, reject) => {
        readable.on('data', (chunk: Buffer) => {
            if (done) return;

            const buf = Buffer.concat([carry, chunk]);
            let pos = 0;

            while (pos < buf.length) {
                const nlIdx = buf.indexOf(0x0A, pos); // find \n
                if (nlIdx < 0) {
                    // No more \n in buffer — save remainder for next chunk
                    carry = Buffer.from(buf.subarray(pos));
                    totalBytes += pos;
                    break;
                }

                // We have a complete line: buf[pos..nlIdx] (including \n)
                const lineBytes = buf.subarray(pos, nlIdx + 1);

                if (lineNum >= startCapture && lineNum <= endCapture) {
                    capturedLines.push({
                        num: lineNum,
                        offset: totalBytes + pos,
                        raw: Buffer.from(lineBytes), // copy since buf may be recycled
                    });
                }

                lineNum++;
                pos = nlIdx + 1;

                if (lineNum > endCapture) {
                    done = true;
                    totalBytes += pos;
                    (readable as any).destroy(); // stop downloading
                    resolve();
                    return;
                }
            }

            if (!done) {
                // Progress every 10s
                const now = Date.now();
                if (now - lastLog > 10000) {
                    const mb = ((totalBytes + (carry.length)) / (1024 * 1024)).toFixed(0);
                    console.log(`  ${mb} MB read, at line ${lineNum.toLocaleString()}...`);
                    lastLog = now;
                }
            }
        });

        readable.on('error', reject);
        readable.on('end', () => {
            // Handle last line (no trailing \n)
            if (carry.length > 0 && !done) {
                if (lineNum >= startCapture && lineNum <= endCapture) {
                    capturedLines.push({
                        num: lineNum,
                        offset: totalBytes,
                        raw: Buffer.from(carry),
                    });
                }
            }
            resolve();
        });
    });

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`\nReached target in ${elapsed}s\n`);

    // ─── Display captured lines ──────────────────────────────────────
    console.log('='.repeat(80));
    console.log(`LINES ${startCapture} to ${endCapture} (target: ${TARGET_LINE})`);
    console.log('='.repeat(80));

    for (const line of capturedLines) {
        const marker = line.num === TARGET_LINE ? ' ★★★ TARGET ★★★' : '';
        console.log(`\n--- Line ${line.num} (offset ${line.offset}, ${line.raw.length} bytes)${marker} ---`);

        // Show as latin1 text (first 500 chars)
        const text = line.raw.toString('latin1');
        console.log(`  Text (first 500): ${text.slice(0, 500)}`);

        // Show raw hex (first 500 bytes)
        console.log(`  Hex  (first 500): ${hexDump(line.raw, 500)}`);

        // If this is the target line, also show the LAST 500 bytes
        if (line.num === TARGET_LINE && line.raw.length > 500) {
            console.log(`  ...`);
            console.log(`  Hex (last 500): ${hexDump(line.raw.subarray(line.raw.length - 500), 500)}`);
            console.log(`  Text(last 500): ${line.raw.subarray(line.raw.length - 500).toString('latin1')}`);
        }

        // Count commas and quotes to understand structure
        let commas = 0, quotes = 0, nonAscii = 0;
        for (const b of line.raw) {
            if (b === 0x2C) commas++;
            if (b === 0x22) quotes++;
            if (b >= 0x80) nonAscii++;
        }
        console.log(`  Stats: ${line.raw.length} bytes, ${commas} commas, ${quotes} quotes, ${nonAscii} non-ASCII bytes`);

        // Find all quotes and show 5 bytes before/after each one
        if (line.num === TARGET_LINE) {
            console.log(`\n  Quote positions in target line:`);
            let qCount = 0;
            for (let i = 0; i < line.raw.length; i++) {
                if (line.raw[i] === 0x22) {
                    qCount++;
                    const before = line.raw.subarray(Math.max(0, i - 5), i);
                    const after = line.raw.subarray(i + 1, Math.min(line.raw.length, i + 6));
                    const prevByte = i > 0 ? line.raw[i - 1]! : -1;
                    const nextByte = i + 1 < line.raw.length ? line.raw[i + 1]! : -1;

                    // Flag suspicious patterns
                    let flag = '';
                    if (nextByte >= 0x80) flag = ' ⚠️  NON-ASCII AFTER QUOTE';
                    if (nextByte >= 0 && nextByte < 0x20 && nextByte !== 0x0A && nextByte !== 0x0D) {
                        flag = ' ⚠️  CONTROL CHAR AFTER QUOTE';
                    }
                    // Internal quote followed by comma (ambiguous!)
                    if (nextByte === 0x2C && prevByte !== 0x2C && prevByte !== 0x0A && prevByte !== -1) {
                        // Only flag if previous char wasn't a field delimiter (which would mean this is an opening quote)
                        const prevIsDelim = prevByte === 0x2C || prevByte === 0x0A || prevByte === 0x0D;
                        if (!prevIsDelim) {
                            flag = ' 🔍 QUOTE+COMMA (could be ambiguous)';
                        }
                    }

                    console.log(`    #${qCount} at byte ${i}: before=${hexDump(before)} [22(")] after=${hexDump(after)}${flag}`);
                }
            }
        }
    }

    console.log('\n' + '='.repeat(80));
    console.log('Analysis complete.');
}

main().catch(err => { console.error('Error:', err); process.exit(1); });
