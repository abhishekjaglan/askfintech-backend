/**
 * Download mjefull.csv from Azure Blob Storage to local disk.
 * Supports resumable downloads — if the file already exists and is incomplete,
 * it resumes from where it left off using a byte-range request.
 * Retries up to MAX_RETRIES times on network errors.
 *
 * Usage (from backend/ dir):
 *   MJE_TMP_DIR=/tmp node build/scripts/downloadMJE.js
 */

import { configDotenv } from 'dotenv';
import fs from 'fs';
import path from 'path';
import { BlobServiceClient } from '@azure/storage-blob';

configDotenv();

const CONTAINER_NAME = 'mje';
const BLOB_NAME = 'adle/mjefull.csv';
const LOCAL_FILE_NAME = 'mjefull.csv';
const MAX_RETRIES = 10;
const RETRY_DELAY_MS = 5_000;

async function sleep(ms: number) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function downloadSegment(
    blobClient: ReturnType<ReturnType<InstanceType<typeof BlobServiceClient>['getContainerClient']>['getBlobClient']>,
    localFilePath: string,
    startByte: number,
    totalBytes: number,
    overallStart: number,
    totalAlreadyDownloaded: number,
): Promise<void> {
    const totalMB = (totalBytes / (1024 * 1024)).toFixed(2);

    const downloadResponse = await blobClient.download(startByte);
    if (!downloadResponse.readableStreamBody) {
        throw new Error('No readable stream returned from blob download');
    }

    // Append to existing file (for resume), or write fresh
    const writeStream = fs.createWriteStream(localFilePath, {
        flags: startByte > 0 ? 'a' : 'w',
    });

    let segmentDownloaded = 0;
    let lastLog = 0;

    await new Promise<void>((resolve, reject) => {
        const readable = downloadResponse.readableStreamBody!;

        readable.on('data', (chunk: Buffer) => {
            segmentDownloaded += chunk.length;
            const totalDownloaded = totalAlreadyDownloaded + segmentDownloaded;
            const now = Date.now();
            if (now - lastLog > 10_000) {
                const pct = totalBytes > 0 ? ((totalDownloaded / totalBytes) * 100).toFixed(1) : '?';
                const mb = (totalDownloaded / (1024 * 1024)).toFixed(0);
                const elapsed = ((now - overallStart) / 1000).toFixed(0);
                const rate = parseFloat(elapsed) > 0
                    ? ((totalDownloaded / (1024 * 1024)) / parseFloat(elapsed)).toFixed(1)
                    : '0.0';
                console.log(`  ${mb} MB / ${totalMB} MB (${pct}%) — ${elapsed}s — ${rate} MB/s`);
                lastLog = now;
            }
        });

        readable.on('error', (err: Error) => {
            writeStream.close();
            reject(err);
        });

        writeStream.on('error', reject);
        writeStream.on('finish', resolve);

        readable.pipe(writeStream);
    });
}

async function main() {
    const connectionString = process.env.AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE;
    if (!connectionString) {
        console.error('Missing AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE in .env');
        process.exit(1);
    }

    const tmpDir = process.env.MJE_TMP_DIR || '/tmp/az';
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    const localFilePath = path.join(tmpDir, LOCAL_FILE_NAME);

    console.log(`Connecting to Azure Blob Storage...`);
    const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
    const containerClient = blobServiceClient.getContainerClient(CONTAINER_NAME);
    const blobClient = containerClient.getBlobClient(BLOB_NAME);

    const props = await blobClient.getProperties();
    const totalBytes = props.contentLength || 0;
    const totalMB = (totalBytes / (1024 * 1024)).toFixed(2);
    console.log(`Blob size: ${totalMB} MB`);

    // Resume support: check existing file size
    let startByte = 0;
    if (fs.existsSync(localFilePath)) {
        const existing = fs.statSync(localFilePath).size;
        if (existing >= totalBytes) {
            console.log(`✅ File already complete: ${localFilePath} (${(existing / (1024 * 1024)).toFixed(2)} MB)`);
            return;
        }
        startByte = existing;
        const existingMB = (existing / (1024 * 1024)).toFixed(2);
        console.log(`♻️  Resuming from ${existingMB} MB (${((existing / totalBytes) * 100).toFixed(1)}% already downloaded)`);
    } else {
        console.log(`Downloading ${BLOB_NAME} → ${localFilePath} (streaming)...`);
    }

    const overallStart = Date.now();
    let attempt = 0;

    while (attempt <= MAX_RETRIES) {
        try {
            const currentOffset = fs.existsSync(localFilePath)
                ? fs.statSync(localFilePath).size
                : 0;

            if (attempt > 0) {
                const offsetMB = (currentOffset / (1024 * 1024)).toFixed(2);
                console.log(`🔄 Retry ${attempt}/${MAX_RETRIES} — resuming from ${offsetMB} MB...`);
            }

            await downloadSegment(blobClient, localFilePath, currentOffset, totalBytes, overallStart, currentOffset);

            // Verify completion
            const finalSize = fs.statSync(localFilePath).size;
            if (totalBytes > 0 && finalSize < totalBytes) {
                throw new Error(`Incomplete: got ${finalSize} bytes, expected ${totalBytes}`);
            }

            const elapsed = ((Date.now() - overallStart) / 1000).toFixed(1);
            const finalMB = (finalSize / (1024 * 1024)).toFixed(2);
            console.log(`\n✅ Done: ${finalMB} MB in ${elapsed}s → ${localFilePath}`);
            return;

        } catch (err: any) {
            attempt++;
            if (attempt > MAX_RETRIES) {
                console.error(`❌ Download failed after ${MAX_RETRIES} retries:`, err.message);
                process.exit(1);
            }
            console.warn(`⚠️  Download error (attempt ${attempt}/${MAX_RETRIES}): ${err.message}`);
            console.log(`   Waiting ${RETRY_DELAY_MS / 1000}s before retry...`);
            await sleep(RETRY_DELAY_MS);
        }
    }
}

main().catch(err => { console.error('Download failed:', err); process.exit(1); });
