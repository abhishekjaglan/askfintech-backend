"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
var fs_1 = require("fs");
var path_1 = require("path");
var url_1 = require("url");
var __filename = (0, url_1.fileURLToPath)(import.meta.url);
var __dirname = path_1.default.dirname(__filename);
var file = path_1.default.join(__dirname, 'services', 'catmAnalyticsService.ts');
var content = fs_1.default.readFileSync(file, 'utf8');
var replacements = {
    'journal_entry_header_identifier': 'je_header_id',
    'journal_entry_header_name': 'jrnl_name',
    'journal_entry_batch_name': 'batch_name',
    'journal_entry_created_by_quicklook_id': 'created_by',
    'journal_entry_debit_amount_usd': 'accounted_dr',
    'journal_entry_credit_amount_usd': 'accounted_cr',
    'journal_entry_net_amount_usd': '(COALESCE(accounted_dr, 0) - COALESCE(accounted_cr, 0))',
    'journal_entry_line_description': 'jrnl_line_desc',
    'company_level_1_name': 'segment1',
    'department_level_4_name': 'segment3',
    'natural_account_level_4_name': 'segment4',
    'general_ledger_account_type_name': 'je_category',
    'transaction_currency_code': 'jrnl_ln_curr',
    'company_name': 'segment1',
    'gl_posted_date_utc': 'posted_date',
    'hfm_product_revenue_short_name': 'segment6',
    'ledger_type': 'je_source',
    'accounting_period_year_month': 'period_name',
    'accounting_year': 'period_year'
};
for (var _i = 0, _a = Object.entries(replacements); _i < _a.length; _i++) {
    var _b = _a[_i], mje = _b[0], catm = _b[1];
    var rx = new RegExp(mje, 'g');
    content = content.replace(rx, catm);
}
// Fix parseInt logic for periods
content = content.replace(/const intVals = vals\.map\(v => parseInt\(v, 10\)\)\.filter\(v => !isNaN\(v\)\);/g, 'const intVals = vals;');
content = content.replace(/const intVals = vals\.map\(\(_\, i\)[^;]+;/g, 'const intVals = vals;');
// We also need to fix `intVals` reference types, since it'll map to array of strings now.
// It might complain if the compiler strictly expects numbers in the parameter array, but `any[]` is used for `params`.
fs_1.default.writeFileSync(file, content);
console.log('Script done');
