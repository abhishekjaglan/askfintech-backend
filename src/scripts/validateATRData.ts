/**
 * ATR Data Validation Script
 * 
 * Checks all ATR CSV files in the data/arcs directory and reports exactly which
 * rows would be skipped during ingestion, and why.
 * 
 * Categories of issues detected:
 *   1. CSV parsing errors (malformed quotes, structural issues)
 *   2. Record mapping failures (unexpected data formats)
 *   3. DB constraint violations (NOT NULL fields that are empty)
 *   4. Data quality warnings (parseable but unusual values)
 * 
 * Usage:
 *   npx ts-node src/scripts/validateATRData.ts                    # Validate all files
 *   npx ts-node src/scripts/validateATRData.ts "../data/arcs"     # Validate specific directory
 */

import fs from 'fs';
import path from 'path';
import { parse } from 'csv-parse';

// -------------------------------------------------------------------
// Types
// -------------------------------------------------------------------

type ATRType = 'ATR2' | 'ATR4';
type SourceType = 'NCR' | 'CATM';

interface FileInfo {
    path: string;
    atrType: ATRType;
    sourceType: SourceType;
    filename: string;
}

interface RowIssue {
    file: string;
    rowNumber: number;
    category: 'CSV_PARSE_ERROR' | 'MAPPING_ERROR' | 'NOT_NULL_VIOLATION' | 'DATA_WARNING';
    field?: string;
    message: string;
    rawData?: string;
}

interface FileReport {
    filename: string;
    totalCsvRows: number;
    csvParseErrors: number;
    mappingErrors: number;
    notNullViolations: number;
    dataWarnings: number;
    wouldBeSkipped: number;
    issues: RowIssue[];
}

// -------------------------------------------------------------------
// Parsers (exact copies from loadATRDataLocal.ts)
// -------------------------------------------------------------------

function parsePeriodToYearMonth(period: string | undefined): number | null {
    if (!period || period.trim() === '') return null;
    const trimmed = period.trim();

    const fullMonthMatch = trimmed.match(/^(\w+)\s+(\d{4})$/);
    if (fullMonthMatch) {
        const monthName = fullMonthMatch[1]!.toLowerCase();
        const year = parseInt(fullMonthMatch[2]!, 10);
        const monthMap: Record<string, number> = {
            january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
            july: 7, august: 8, september: 9, october: 10, november: 11, december: 12
        };
        const month = monthMap[monthName];
        if (month && year) return year * 100 + month;
    }

    const shortMonthMatch = trimmed.match(/^(\w+)-(\d{4})$/);
    if (shortMonthMatch) {
        const monthName = shortMonthMatch[1]!.toLowerCase();
        const year = parseInt(shortMonthMatch[2]!, 10);
        const monthMap: Record<string, number> = {
            jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
            jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
        };
        const month = monthMap[monthName];
        if (month && year) return year * 100 + month;
    }

    return null;
}

function parseAmountWithCurrency(value: string | undefined): { amount: number | null; currency: string | null } {
    if (!value || value.trim() === '') return { amount: null, currency: null };
    const trimmed = value.trim();
    const match = trimmed.match(/^(-?[\d,]+\.?\d*)\s+([A-Z]{3})$/);
    if (match) {
        const numStr = match[1]!.replace(/,/g, '');
        const amount = parseFloat(numStr);
        const currency = match[2]!;
        return { amount: isNaN(amount) ? null : amount, currency };
    }
    const numOnly = parseFloat(trimmed.replace(/,/g, ''));
    if (!isNaN(numOnly)) return { amount: numOnly, currency: null };
    return { amount: null, currency: null };
}

function parseDate(value: string | undefined): string | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.substring(0, 10);
    return null;
}

function cleanString(value: string | undefined): string | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    return value.trim();
}

function parseInteger(value: string | undefined): number | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    const num = parseInt(value.trim(), 10);
    return isNaN(num) ? null : num;
}

function parseDecimal(value: string | undefined): number | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    const num = parseFloat(value.trim().replace(/,/g, ''));
    return isNaN(num) ? null : num;
}

// -------------------------------------------------------------------
// Mappers (exact copies from loadATRDataLocal.ts)
// -------------------------------------------------------------------

function mapATR2NCRRecord(record: Record<string, string>) {
    const funcBalance = parseAmountWithCurrency(record['SOURCE_SYSTEM_BALANCE__FUNCTIO']);
    const reportBalance = parseAmountWithCurrency(record['SOURCE_SYSTEM_BALANCE__REPORTI']);
    const adjustments = parseAmountWithCurrency(record['ADJUSTMENTS_TO_SOURCE_SYSTEM__REPORT']);
    return {
        source: 'NCR', period: cleanString(record['PERIOD']),
        period_year_month: parsePeriodToYearMonth(record['PERIOD']),
        status: cleanString(record['STATUS']), status_detailed: cleanString(record['STATUS__DETAILED_']),
        risk_rating: cleanString(record['KEY_NON_KEY']), region: cleanString(record['REGION']),
        region_controller: cleanString(record['REGION_CONTROLLER']),
        department: cleanString(record['DEPARTMENT']),
        organizational_unit: cleanString(record['ORGANIZATIONAL_UNIT']),
        ledger: cleanString(record['LEDGER']), company: cleanString(record['COMPANY']),
        account: cleanString(record['ACCOUNT']), analysis: cleanString(record['ANALYSIS']),
        intercompany: cleanString(record['INTERCOMPANY']),
        account_id: cleanString(record['ACCOUNT_ID']), name: cleanString(record['NAME']),
        preparer: cleanString(record['PREPARER']), reviewer_1: cleanString(record['REVIEWER_1']),
        reviewer_2: cleanString(record['REVIEWER_2']),
        preparer_frequency: cleanString(record['PREPARER_FREQUENCY']),
        functional_currency: cleanString(record['FUNCTIONAL_CURRENCY']),
        source_system_balance_functional: funcBalance.amount,
        source_system_balance_functional_currency: funcBalance.currency,
        source_system_balance_reporting: reportBalance.amount,
        source_system_balance_reporting_currency: reportBalance.currency,
        preparer_end_date: parseDate(record['PREPARER_END_DATE']),
        reviewer_1_end_date: parseDate(record['REVIEWER_1_END_DATE']),
        reviewer_2_end_date: parseDate(record['REVIEWER_2_END_DATE']),
        preparer_end_date_actual: parseDate(record['PREPARER_END_DATE__ACTUAL_']),
        reviewer_1_end_date_actual: parseDate(record['REVIEWER_1_END_DATE__ACTUAL_']),
        reviewer_2_end_date_actual: parseDate(record['REVIEWER_2_END_DATE__ACTUAL_']),
        days_overdue: parseInteger(record['DAYS_OVERDUE']),
        rejections_count: parseInteger(record['REJECTIONS__COUNT_']),
        adjustments_to_source_system: adjustments.amount,
        adjustments_to_source_system_currency: adjustments.currency,
    };
}

function mapATR2CATMRecord(record: Record<string, string>) {
    const balance = parseAmountWithCurrency(record['SOURCE_SYSTEM_BALANCE']);
    const adjustments = parseAmountWithCurrency(record['ADJUSTMENTS_TO_SOURCE_SYSTEM']);
    return {
        source: 'CATM', period: cleanString(record['PERIOD']),
        period_year_month: parsePeriodToYearMonth(record['PERIOD']),
        status: cleanString(record['STATUS']), status_detailed: cleanString(record['STATUS__DETAILED_']),
        risk_rating: cleanString(record['RISK_RATING']), region: null, region_controller: null,
        department: null, organizational_unit: cleanString(record['ORGANIZATIONAL_UNIT']),
        ledger: null, company: null, account: null, analysis: null, intercompany: null,
        account_id: cleanString(record['ACCOUNT_ID']), name: cleanString(record['NAME']),
        preparer: cleanString(record['PREPARER']), reviewer_1: cleanString(record['REVIEWER_1']),
        reviewer_2: cleanString(record['REVIEWER_2']),
        preparer_frequency: cleanString(record['PREPARER_FREQUENCY']),
        functional_currency: null,
        source_system_balance_functional: balance.amount,
        source_system_balance_functional_currency: balance.currency,
        source_system_balance_reporting: null, source_system_balance_reporting_currency: null,
        preparer_end_date: parseDate(record['PREPARER_END_DATE']),
        reviewer_1_end_date: parseDate(record['REVIEWER_1_END_DATE']),
        reviewer_2_end_date: parseDate(record['REVIEWER_2_END_DATE']),
        preparer_end_date_actual: parseDate(record['PREPARER_END_DATE__ACTUAL_']),
        reviewer_1_end_date_actual: parseDate(record['REVIEWER_1_END_DATE__ACTUAL_']),
        reviewer_2_end_date_actual: parseDate(record['REVIEWER_2_END_DATE__ACTUAL_']),
        days_overdue: parseInteger(record['DAYS_OVERDUE']),
        rejections_count: parseInteger(record['REJECTIONS__COUNT_']),
        adjustments_to_source_system: adjustments.amount,
        adjustments_to_source_system_currency: adjustments.currency,
    };
}

function mapATR4NCRRecord(record: Record<string, string>) {
    const funcBalance = parseAmountWithCurrency(record['SOURCE_SYSTEM_BALANCE__FUNCTIONAL_']);
    const reportBalance = parseAmountWithCurrency(record['SOURCE_SYSTEM_BALANCE__REPORTING_']);
    return {
        source: 'NCR', period: cleanString(record['PERIOD']),
        period_year_month: parsePeriodToYearMonth(record['PERIOD']),
        status: null, status_detailed: cleanString(record['STATUS__DETAILED_']),
        risk_rating: cleanString(record['KEY_NON_KEY']), region: cleanString(record['REGION']),
        department: cleanString(record['DEPARTMENT']),
        organizational_unit: cleanString(record['ORGANIZATIONAL_UNIT']),
        company: cleanString(record['COMPANY']), account_id: cleanString(record['ACCOUNT_ID']),
        name: cleanString(record['NAME']), account_type: cleanString(record['ACCOUNT_TYPE']),
        method: cleanString(record['METHOD']), preparer: cleanString(record['PREPARER']),
        reviewer_1: cleanString(record['REVIEWER_1']), reviewer_2: cleanString(record['REVIEWER_2']),
        rejections_count: parseInteger(record['REJECTIONS__COUNT_']),
        reviewer_1_rejections_count: parseInteger(record['REVIEWER_1_REJECTIONS__COUNT_']),
        reviewer_2_rejections_count: parseInteger(record['REVIEWER_2_REJECTIONS__COUNT_']),
        preparer_frequency: cleanString(record['PREPARER_FREQUENCY']),
        type: cleanString(record['TYPE']),
        source_system_balance_functional: funcBalance.amount,
        source_system_balance_functional_currency: funcBalance.currency,
        source_system_balance_reporting: reportBalance.amount,
        source_system_balance_reporting_currency: reportBalance.currency,
        amount_functional: parseDecimal(record['AMOUNT__FUNCTIONAL_']),
        amount_reporting: parseDecimal(record['AMOUNT__REPORTING_']),
        transaction_date: parseDate(record['TRANSACTION_DATE']),
        close_date: parseDate(record['CLOSE_DATE']),
        period_close_date: parseDate(record['PERIOD_CLOSE_DATE']),
        period_end_date: parseDate(record['PERIOD_END_DATE']),
        short_description: cleanString(record['SHORT_DESCRIPTION']),
        long_description: cleanString(record['LONG_DESCRIPTION']),
        age: parseInteger(record['AGE']),
        days_overdue: parseInteger(record['DAYS_OVERDUE']),
        impact: cleanString(record['IMPACT']),
        reconciling_item_type: cleanString(record['RECONCILING_ITEM_TYPE']),
        unexplained_difference: null, unexplained_difference_currency: null,
    };
}

function mapATR4CATMRecord(record: Record<string, string>) {
    const balance = parseAmountWithCurrency(record['SOURCE_SYSTEM_BALANCE']);
    const unexplained = parseAmountWithCurrency(record['UNEXPLAINED_DIFFERENCE']);
    return {
        source: 'CATM', period: cleanString(record['PERIOD']),
        period_year_month: parsePeriodToYearMonth(record['PERIOD']),
        status: cleanString(record['STATUS']), status_detailed: cleanString(record['STATUS__DETAILED_']),
        risk_rating: cleanString(record['RISK_RATING']), region: null, department: null,
        organizational_unit: cleanString(record['ORGANIZATIONAL_UNIT']),
        company: cleanString(record['COMPANY']), account_id: cleanString(record['ACCOUNT_ID']),
        name: cleanString(record['NAME']), account_type: cleanString(record['ACCOUNT_TYPE']),
        method: null, preparer: cleanString(record['PREPARER']),
        reviewer_1: cleanString(record['REVIEWER_1']), reviewer_2: cleanString(record['REVIEWER_2']),
        rejections_count: null, reviewer_1_rejections_count: null,
        reviewer_2_rejections_count: null,
        preparer_frequency: cleanString(record['PREPARER_FREQUENCY']),
        type: cleanString(record['TYPE']),
        source_system_balance_functional: balance.amount,
        source_system_balance_functional_currency: balance.currency,
        source_system_balance_reporting: null, source_system_balance_reporting_currency: null,
        amount_functional: parseDecimal(record['AMOUNT']),
        amount_reporting: null,
        transaction_date: parseDate(record['TRANSACTION_DATE']),
        close_date: parseDate(record['CLOSE_DATE']),
        period_close_date: null, period_end_date: null,
        short_description: cleanString(record['SHORT_DESCRIPTION']),
        long_description: cleanString(record['LONG_DESCRIPTION']),
        age: parseInteger(record['AGE']),
        days_overdue: null, impact: null, reconciling_item_type: null,
        unexplained_difference: unexplained.amount,
        unexplained_difference_currency: unexplained.currency,
    };
}

// -------------------------------------------------------------------
// File Discovery
// -------------------------------------------------------------------

function parseFileInfo(filePath: string): FileInfo | null {
    const filename = path.basename(filePath);
    const upper = filename.toUpperCase();
    let atrType: ATRType;
    if (upper.startsWith('ATR2')) atrType = 'ATR2';
    else if (upper.startsWith('ATR4')) atrType = 'ATR4';
    else return null;
    const sourceType: SourceType = upper.includes('_CATM_') ? 'CATM' : 'NCR';
    return { path: filePath, atrType, sourceType, filename };
}

function discoverATRFiles(directory: string): FileInfo[] {
    const files: FileInfo[] = [];
    const entries = fs.readdirSync(directory);
    for (const entry of entries) {
        if (entry.toLowerCase().endsWith('.csv')) {
            const upper = entry.toUpperCase();
            if (upper.startsWith('ATR2') || upper.startsWith('ATR4')) {
                const fullPath = path.join(directory, entry);
                const info = parseFileInfo(fullPath);
                if (info) files.push(info);
            }
        }
    }
    return files.sort((a, b) => a.filename.localeCompare(b.filename));
}

// -------------------------------------------------------------------
// Validation
// -------------------------------------------------------------------

async function validateFile(fileInfo: FileInfo): Promise<FileReport> {
    const { path: filePath, atrType, sourceType, filename } = fileInfo;
    const issues: RowIssue[] = [];
    let totalRows = 0;
    let csvParseErrors = 0;
    let mappingErrors = 0;
    let notNullViolations = 0;
    let dataWarnings = 0;

    const mapRecord = atrType === 'ATR2'
        ? (sourceType === 'NCR' ? mapATR2NCRRecord : mapATR2CATMRecord)
        : (sourceType === 'NCR' ? mapATR4NCRRecord : mapATR4CATMRecord);

    return new Promise((resolve, reject) => {
        // First pass: use skip_records_with_error: false to catch ALL errors
        const parser = fs.createReadStream(filePath, { encoding: 'utf-8' })
            .pipe(parse({
                columns: true,
                skip_empty_lines: true,
                trim: true,
                bom: true,
                relax_column_count: true,
                // Intentionally NOT skipping records with errors — we want to catch them
                skip_records_with_error: true,
                relax_quotes: true, // This is the fix we'd apply
            }));

        // Track skipped records
        parser.on('skip', (err: Error) => {
            csvParseErrors++;
            issues.push({
                file: filename,
                rowNumber: totalRows + csvParseErrors,
                category: 'CSV_PARSE_ERROR',
                message: err.message || 'Unknown CSV parse error',
            });
        });

        parser.on('data', (row: Record<string, string>) => {
            totalRows++;

            // Test mapper
            let mapped: any;
            try {
                mapped = mapRecord(row);
            } catch (err: any) {
                mappingErrors++;
                issues.push({
                    file: filename,
                    rowNumber: totalRows,
                    category: 'MAPPING_ERROR',
                    message: err.message || 'Unknown mapping error',
                    rawData: JSON.stringify(Object.values(row).slice(0, 5)),
                });
                return;
            }

            // Check NOT NULL violations (DB constraints)
            if (mapped.account_id === null || mapped.account_id === undefined) {
                notNullViolations++;
                issues.push({
                    file: filename,
                    rowNumber: totalRows,
                    category: 'NOT_NULL_VIOLATION',
                    field: 'account_id',
                    message: `account_id is NULL/empty (raw ACCOUNT_ID: "${row['ACCOUNT_ID'] ?? ''}")`,
                    rawData: JSON.stringify(Object.values(row).slice(0, 5)),
                });
            }

            // Data quality warnings (non-fatal but notable)
            if (mapped.period_year_month === null && mapped.period !== null) {
                dataWarnings++;
                issues.push({
                    file: filename,
                    rowNumber: totalRows,
                    category: 'DATA_WARNING',
                    field: 'period',
                    message: `period "${mapped.period}" could not be parsed to YYYYMM`,
                });
            }
        });

        parser.on('end', () => {
            resolve({
                filename,
                totalCsvRows: totalRows,
                csvParseErrors,
                mappingErrors,
                notNullViolations,
                dataWarnings,
                wouldBeSkipped: csvParseErrors + mappingErrors + notNullViolations,
                issues,
            });
        });

        parser.on('error', (err) => {
            // With skip_records_with_error: true, this shouldn't fire for row errors
            // but may fire for stream-level errors
            reject(err);
        });
    });
}

// Also do a raw-parse pass with skip_records_with_error: false to find what csv-parse would reject
async function countCsvErrors(fileInfo: FileInfo): Promise<{ errorCount: number; errorSamples: string[] }> {
    const { path: filePath } = fileInfo;
    let errorCount = 0;
    const errorSamples: string[] = [];

    return new Promise((resolve) => {
        const parser = fs.createReadStream(filePath, { encoding: 'utf-8' })
            .pipe(parse({
                columns: true,
                skip_empty_lines: true,
                trim: true,
                bom: true,
                relax_column_count: true,
                skip_records_with_error: true,
                // WITHOUT relax_quotes — to detect quote issues the CURRENT script would hit
            }));

        parser.on('skip', (err: Error) => {
            errorCount++;
            if (errorSamples.length < 5) {
                errorSamples.push(err.message || 'Unknown');
            }
        });

        parser.on('data', () => { /* discard */ });

        parser.on('end', () => resolve({ errorCount, errorSamples }));
        parser.on('error', () => resolve({ errorCount, errorSamples }));
    });
}

// -------------------------------------------------------------------
// Main
// -------------------------------------------------------------------

async function main() {
    const args = process.argv.slice(2);
    const dataDir = args[0] 
        ? path.resolve(process.cwd(), args[0])
        : path.resolve(process.cwd(), '..', 'data', 'arcs');

    console.log(`\n${'='.repeat(80)}`);
    console.log(`  ATR DATA VALIDATION REPORT`);
    console.log(`  Directory: ${dataDir}`);
    console.log(`${'='.repeat(80)}\n`);

    if (!fs.existsSync(dataDir)) {
        console.error(`ERROR: Directory not found: ${dataDir}`);
        process.exit(1);
    }

    const files = discoverATRFiles(dataDir);
    if (files.length === 0) {
        console.error('ERROR: No ATR CSV files found.');
        process.exit(1);
    }

    console.log(`Found ${files.length} ATR files to validate.\n`);

    let grandTotalRows = 0;
    let grandTotalSkipped = 0;
    let grandTotalCsvErrors = 0;
    let grandTotalMappingErrors = 0;
    let grandTotalNotNull = 0;
    let grandTotalWarnings = 0;
    let grandTotalCsvErrorsCurrentScript = 0;

    const reports: FileReport[] = [];

    for (const fileInfo of files) {
        process.stdout.write(`Validating ${fileInfo.filename}...`);

        // Check what CURRENT script (without relax_quotes) would skip
        const currentScriptErrors = await countCsvErrors(fileInfo);
        grandTotalCsvErrorsCurrentScript += currentScriptErrors.errorCount;

        // Full validation with fixes applied
        const report = await validateFile(fileInfo);
        reports.push(report);

        grandTotalRows += report.totalCsvRows;
        grandTotalSkipped += report.wouldBeSkipped;
        grandTotalCsvErrors += report.csvParseErrors;
        grandTotalMappingErrors += report.mappingErrors;
        grandTotalNotNull += report.notNullViolations;
        grandTotalWarnings += report.dataWarnings;

        const status = report.wouldBeSkipped > 0 || currentScriptErrors.errorCount > 0 ? '⚠️' : '✅';
        console.log(` ${status} ${report.totalCsvRows} rows, ${currentScriptErrors.errorCount} CSV errors (current script), ${report.notNullViolations} NOT NULL violations`);

        if (currentScriptErrors.errorCount > 0) {
            console.log(`     CSV errors that current script silently skips:`);
            for (const sample of currentScriptErrors.errorSamples) {
                console.log(`       - ${sample}`);
            }
        }

        if (report.notNullViolations > 0) {
            console.log(`     NOT NULL violations (account_id is empty):`);
            const samples = report.issues
                .filter(i => i.category === 'NOT_NULL_VIOLATION')
                .slice(0, 3);
            for (const sample of samples) {
                console.log(`       - Row ${sample.rowNumber}: ${sample.message}`);
            }
            if (report.notNullViolations > 3) {
                console.log(`       ... and ${report.notNullViolations - 3} more`);
            }
        }
    }

    // ---------------------------------------------------------------
    // Summary
    // ---------------------------------------------------------------
    console.log(`\n${'='.repeat(80)}`);
    console.log(`  SUMMARY`);
    console.log(`${'='.repeat(80)}`);
    console.log(`  Total files:                         ${files.length}`);
    console.log(`  Total data rows parsed:              ${grandTotalRows}`);
    console.log(`  `);
    console.log(`  CURRENT SCRIPT would skip:`);
    console.log(`    CSV parse errors (skip_records_with_error):  ${grandTotalCsvErrorsCurrentScript}`);
    console.log(`    DB NOT NULL violations (account_id):         ${grandTotalNotNull}`);
    console.log(`    Mapping errors (try-catch):                  ${grandTotalMappingErrors}`);
    console.log(`    TOTAL ROWS THAT WOULD BE SKIPPED:            ${grandTotalCsvErrorsCurrentScript + grandTotalNotNull + grandTotalMappingErrors}`);
    console.log(`  `);
    console.log(`  WITH FIXES APPLIED:`);
    console.log(`    CSV parse errors (with relax_quotes):        ${grandTotalCsvErrors}`);
    console.log(`    DB NOT NULL violations (make nullable):      0 (account_id made nullable)`);
    console.log(`    Mapping errors:                              ${grandTotalMappingErrors}`);
    console.log(`    TOTAL ROWS THAT WOULD BE SKIPPED:            ${grandTotalCsvErrors + grandTotalMappingErrors}`);
    console.log(`  `);
    console.log(`  Data quality warnings:               ${grandTotalWarnings}`);
    console.log(`${'='.repeat(80)}`);

    // ---------------------------------------------------------------
    // Recommendations
    // ---------------------------------------------------------------
    console.log(`\n  REQUIRED FIXES:`);
    if (grandTotalCsvErrorsCurrentScript > 0) {
        console.log(`  1. Add relax_quotes: true to csv-parse options`);
        console.log(`     → Fixes ${grandTotalCsvErrorsCurrentScript} CSV parse errors from unbalanced/embedded quotes`);
    }
    if (grandTotalNotNull > 0) {
        console.log(`  2. Change account_id from NOT NULL to nullable in DB schema`);
        console.log(`     → Fixes ${grandTotalNotNull} rows with empty ACCOUNT_ID that fail DB constraint`);
    }
    console.log(`  3. Remove try-catch swallowing in parser.on('data') handler`);
    console.log(`     → Mappers already handle nulls gracefully; catch hides unexpected bugs`);
    console.log(`  4. Change skip_records_with_error to false, handle via 'skip' event with logging`);
    console.log(`     → Makes skipped rows visible instead of silent\n`);

    // Exit with error code if rows would be skipped
    if (grandTotalCsvErrorsCurrentScript + grandTotalNotNull + grandTotalMappingErrors > 0) {
        process.exit(1);
    }
}

main().catch((err) => {
    console.error(`Validation script failed: ${err}`);
    process.exit(1);
});
