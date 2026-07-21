/**
 * Quick test: parse the full MJE CSV with skip_records_with_error
 * to verify the fix works past the problematic line 1199844.
 */
const fs = require('fs');
const { parse } = require('csv-parse');
const { Transform } = require('stream');

function createCsvQuoteFixer() {
    let inQuoted = false;
    let carry = '';
    let fixedCount = 0;
    const stream = new Transform({
        decodeStrings: false,
        transform(chunk, _enc, cb) {
            const input = carry + chunk;
            carry = '';
            const parts = [];
            let pos = 0;
            while (pos < input.length) {
                if (inQuoted === false) {
                    const qi = input.indexOf('"', pos);
                    if (qi < 0) { parts.push(input.slice(pos)); pos = input.length; }
                    else { parts.push(input.slice(pos, qi + 1)); inQuoted = true; pos = qi + 1; }
                } else {
                    const qi = input.indexOf('"', pos);
                    if (qi < 0) { parts.push(input.slice(pos)); pos = input.length; }
                    else {
                        parts.push(input.slice(pos, qi));
                        if (qi + 1 >= input.length) { carry = input.slice(qi); pos = input.length; }
                        else {
                            const nc = input[qi + 1];
                            if (nc === ',' || nc === '\n' || nc === '\r') {
                                parts.push('"'); inQuoted = false; pos = qi + 1;
                            } else {
                                parts.push('""'); fixedCount++; pos = qi + 1;
                            }
                        }
                    }
                }
            }
            this.push(parts.join(''));
            cb();
        },
        flush(cb) { if (carry.length) this.push(carry); cb(); }
    });
    return { stream, getFixedCount: () => fixedCount };
}

const { stream: qf, getFixedCount } = createCsvQuoteFixer();
let rows = 0;
let skipped = 0;

const parser = fs.createReadStream('/tmp/mjefull_reload.csv', { encoding: 'latin1' })
    .pipe(qf)
    .pipe(parse({
        columns: true,
        skip_empty_lines: true,
        relax_column_count: true,
        relax_quotes: true,
        skip_records_with_error: true,
        max_record_size: 10_485_760,
        bom: true,
    }));

parser.on('skip', () => { skipped++; });
parser.on('data', () => {
    rows++;
    if (rows % 1000000 === 0) console.log((rows / 1e6) + 'M rows...');
});
parser.on('end', () => {
    console.log('DONE: ' + rows + ' rows, ' + skipped + ' skipped, ' + getFixedCount() + ' quote-fixed');
});
parser.on('error', (e) => console.error('FATAL:', e.message));
