// Quick test for the quote fixer backslash handling
// Run: node build/scripts/testQuoteFixer.js

const { Transform } = require('stream');
const { parse } = require('csv-parse');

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
                        // Count consecutive trailing backslashes
                        if (content.length > 0 && content[content.length - 1] === '\\') {
                            let bsCount = 0;
                            for (let i = content.length - 1; i >= 0 && content[i] === '\\'; i--) {
                                bsCount++;
                            }
                            if (bsCount % 2 === 1) {
                                // ODD: last \ escapes the quote
                                parts.push(content.slice(0, content.length - 1));
                                parts.push('""');
                                fixedCount++;
                                pos = qIdx + 1;
                                continue;
                            }
                            // EVEN: all literal backslashes, quote is NOT escaped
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

// Test cases — covers all patterns found in 500K-line CSV scan
const tests = [
    {
        name: '1. Backslash-escaped quotes with comma (the cascade trigger)',
        input: '"FY 2025_Matter#_2024-63_AOD \\"Lazarevic&Prsic advokati\\", Beograd","Spreadsheet"',
        expectedFields: ['FY 2025_Matter#_2024-63_AOD "Lazarevic&Prsic advokati", Beograd', 'Spreadsheet'],
    },
    {
        name: '2. Backslash-escaped quotes without comma (BECU pattern)',
        input: '"Boeing Employees\' Credit Union (\\"BECU\\")",,"USD"',
        expectedFields: ["Boeing Employees' Credit Union (\"BECU\")", '', 'USD'],
    },
    {
        name: '3. Double-backslash before closing quote (Feb\'25\\\\ pattern)',
        // Field content is: ...Feb'25\ (one literal backslash)
        // The \\\\ in JS string = two backslash chars in the CSV
        input: '"AU_NZ_PH Control Account Correction entries Feb\'25\\\\",,"RM250765"',
        expectedFields: ["AU_NZ_PH Control Account Correction entries Feb'25\\\\", '', 'RM250765'],
    },
    {
        name: '4. Double-backslash closing quote (D SRV 3359 pattern)',
        input: '"D SRV 3359\\\\",,"Spreadsheet"',
        expectedFields: ['D SRV 3359\\\\', '', 'Spreadsheet'],
    },
    {
        name: '5. Backslash-escaped quotes at start AND end of field (Ciena pattern)',
        // "\"Q1 2025 Ciena, ... supplier.\".\""
        input: '"\\"Q1 2025 Ciena, supplier.\\".\\"",,"Spreadsheet"',
        expectedFields: ['"Q1 2025 Ciena, supplier."."', '', 'Spreadsheet'],
    },
    {
        name: '6. 15-inch screen: escaped quote inside field (PCAP-15\\" interior)',
        input: '"CONTROLLER - TOUCHSCREEN- PCAP- 15\\" INTERIOR MFR",,"Spreadsheet"',
        expectedFields: ['CONTROLLER - TOUCHSCREEN- PCAP- 15" INTERIOR MFR', '', 'Spreadsheet'],
    },
    {
        name: '7. Escaped quotes wrapping a phrase then closing (SD & ND pattern)',
        // ...SD & ND \"quarterly billing in advance, no up charge\""
        // The final \" is escaped, then the next " is the actual closing quote
        input: '"SLA # SD & ND \\"quarterly billing in advance, no up charge\\"",,"Spreadsheet"',
        expectedFields: ['SLA # SD & ND "quarterly billing in advance, no up charge"', '', 'Spreadsheet'],
    },
    {
        name: '8. Normal quoted field (no escaping needed)',
        input: '"Hello World","Foo"',
        expectedFields: ['Hello World', 'Foo'],
    },
    {
        name: '9. Unescaped internal quote (Fabric style — no backslash)',
        input: '"Brand(s) "Best Buy"","Next"',
        expectedFields: ['Brand(s) "Best Buy"', 'Next'],
    },
    {
        name: '10. Dec\\"24 — escaped quote in middle of content',
        input: '"Transportation charges -Dec\\"24",,"Spreadsheet"',
        expectedFields: ['Transportation charges -Dec"24', '', 'Spreadsheet'],
    },
];

async function runTest(test) {
    const fixer = createCsvQuoteFixer();
    let output = '';
    
    return new Promise((resolve) => {
        fixer.stream.on('data', (d) => output += d);
        fixer.stream.on('end', () => {
            console.log(`\n=== ${test.name} ===`);
            console.log(`  INPUT:  ${test.input}`);
            console.log(`  FIXED:  ${output}`);
            console.log(`  Quotes fixed: ${fixer.getFixedCount()}`);
            
            parse(output, { relax_quotes: true, skip_records_with_error: true }, (err, records) => {
                if (err) {
                    console.log(`  PARSE ERROR: ${err.message}`);
                    console.log(`  RESULT: FAIL`);
                } else if (records && records[0]) {
                    const fields = records[0];
                    console.log(`  PARSED: ${JSON.stringify(fields)}`);
                    const match = JSON.stringify(fields) === JSON.stringify(test.expectedFields);
                    console.log(`  EXPECTED: ${JSON.stringify(test.expectedFields)}`);
                    console.log(`  RESULT: ${match ? 'PASS ✅' : 'FAIL ❌'}`);
                } else {
                    console.log(`  RESULT: FAIL (no records)`);
                }
                resolve();
            });
        });
        fixer.stream.write(test.input);
        fixer.stream.end();
    });
}

async function main() {
    console.log('Quote Fixer Test Suite');
    console.log('=====================');
    for (const test of tests) {
        await runTest(test);
    }
}

main();
