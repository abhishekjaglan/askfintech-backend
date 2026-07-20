// Run the quote fixer + csv-parse against the full CSV and count results
// Usage: node testRealCsv.cjs [csvPath]
const { Transform } = require('stream');
const { parse } = require('csv-parse');
const fs = require('fs');

function createCsvQuoteFixer() {
    let inQuoted = false;
    let carry = '';
    let fixedCount = 0;
    const isGarbageOrWs = (ch) => {
        const code = ch.charCodeAt(0);
        return code === 0x20 || code === 0x09 || code >= 0x80 || (code < 0x20 && code !== 0x0A && code !== 0x0D);
    };
    const stream = new Transform({
        decodeStrings: false,
        transform(chunk, enc, cb) {
            const input = carry + chunk;
            carry = '';
            const parts = [];
            let pos = 0;
            while (pos < input.length) {
                if (!inQuoted) {
                    const qIdx = input.indexOf('"', pos);
                    if (qIdx < 0) { parts.push(input.slice(pos)); pos = input.length; }
                    else { parts.push(input.slice(pos, qIdx + 1)); inQuoted = true; pos = qIdx + 1; }
                } else {
                    const qIdx = input.indexOf('"', pos);
                    if (qIdx < 0) { parts.push(input.slice(pos)); pos = input.length; }
                    else {
                        const content = input.slice(pos, qIdx);
                        if (content.length > 0 && content[content.length - 1] === '\\') {
                            let bsCount = 0;
                            for (let i = content.length - 1; i >= 0 && content[i] === '\\'; i--) {
                                bsCount++;
                            }
                            if (bsCount % 2 === 1) {
                                parts.push(content.slice(0, content.length - 1));
                                parts.push('""');
                                fixedCount++;
                                pos = qIdx + 1;
                                continue;
                            }
                        }
                        parts.push(content);
                        if (qIdx + 1 >= input.length) { carry = input.slice(qIdx); pos = input.length; }
                        else {
                            const nextCh = input[qIdx + 1];
                            if (nextCh === ',' || nextCh === '\n' || nextCh === '\r') {
                                parts.push('"'); inQuoted = false; pos = qIdx + 1;
                            } else if (isGarbageOrWs(nextCh)) {
                                let peek = qIdx + 2;
                                while (peek < input.length && isGarbageOrWs(input[peek])) peek++;
                                if (peek >= input.length) { carry = input.slice(qIdx); pos = input.length; }
                                else if (input[peek] === ',' || input[peek] === '\n' || input[peek] === '\r') {
                                    parts.push('"'); inQuoted = false; pos = peek;
                                } else { parts.push('""'); fixedCount++; pos = qIdx + 1; }
                            } else { parts.push('""'); fixedCount++; pos = qIdx + 1; }
                        }
                    }
                }
            }
            this.push(parts.join('')); cb();
        },
        flush(cb) { if (carry.length > 0) this.push(carry); cb(); }
    });
    return { stream, getFixedCount: () => fixedCount };
}

const csvPath = process.argv[2] || '/tmp/az/mjefull.csv';

let recordCount = 0;
let skipCount = 0;
const startTime = Date.now();

const fixer = createCsvQuoteFixer();

// Decode as latin1 (match production pipeline)
const latin1Decoder = new Transform({
    transform(chunk, encoding, cb) {
        // chunk is a Buffer — decode as latin1 to get string
        this.push(chunk.toString('latin1'));
        cb();
    }
});

const parser = parse({
    skip_records_with_error: true,
    relax_quotes: true,
    relax_column_count: true,
    max_record_size: 524_288,
    trim: true,
});

parser.on('data', () => { recordCount++; });
parser.on('data', (record) => {
    recordCount++;
    // Progress every 500k records
    if (recordCount % 500_000 === 0 && recordCount > 0) {
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        console.log(`  ... ${recordCount.toLocaleString()} records, ${skipCount} skipped (${elapsed}s)`);
    }
});
parser.on('skip', (err) => {
    skipCount++;
    if (skipCount <= 50) {
        console.log(`  SKIP #${skipCount} (after record ${recordCount.toLocaleString()}): ${err.message.slice(0, 200)}`);
    } else if (skipCount % 1000 === 0) {
        console.log(`  ... ${skipCount.toLocaleString()} total skips (at record ${recordCount.toLocaleString()})`);
    }
});
parser.on('end', () => {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`\n=== RESULTS ===`);
    console.log(`  Records parsed: ${recordCount.toLocaleString()}`);
    console.log(`  Records skipped: ${skipCount.toLocaleString()}`);
    console.log(`  Quotes fixed: ${fixer.getFixedCount().toLocaleString()}`);
    console.log(`  Time: ${elapsed}s`);
    if (skipCount === 0) {
        console.log(`  STATUS: ALL RECORDS PARSED SUCCESSFULLY ✅`);
    } else {
        console.log(`  STATUS: ${skipCount} RECORDS SKIPPED ⚠️`);
    }
});
parser.on('error', (err) => {
    console.error(`PARSER ERROR: ${err.message}`);
});

console.log(`Processing ${csvPath} (all lines)...`);
console.log(`File size: ${(fs.statSync(csvPath).size / (1024*1024*1024)).toFixed(2)} GB`);

const pipeline = fs.createReadStream(csvPath)
    .pipe(latin1Decoder)
    .pipe(fixer.stream);

pipeline.pipe(parser);
