function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
function serializeFinancialExport(bundle, format) {
  if (format === 'json') return JSON.stringify(bundle, null, 2);
  if (format !== 'csv') throw new Error('Unsupported export format.');
  const rows = ['table,row_index,record_json'];
  for (const [table, records] of Object.entries(bundle.data || {})) {
    (records || []).forEach((record, index) => rows.push([csvCell(table), index, csvCell(JSON.stringify(record))].join(',')));
  }
  return `${rows.join('\r\n')}\r\n`;
}
// Yield the same bytes as the buffered serializer, including JSON indentation
// and CSV row indices, without retaining the full bundle.
async function* streamFinancialExportContent(tables, format, exportedAt) {
  if (format !== 'json' && format !== 'csv') throw new Error('Unsupported export format.');
  const json = format === 'json';
  let firstTable = true;
  for await (const [table, records] of tables) {
    if (firstTable) {
      yield json
        ? `{\n  "exported_at": ${JSON.stringify(exportedAt)},\n  "schema_version": 1,\n  "data": {`
        : 'table,row_index,record_json\r\n';
    }
    if (json) yield `${firstTable ? '' : ','}\n    ${JSON.stringify(table)}: [`;
    let index = 0;
    for await (const record of records) {
      if (json) {
        const row = JSON.stringify(record, null, 2).replaceAll('\n', '\n      ');
        yield `${index ? ',' : ''}\n      ${row}`;
      } else {
        yield `${csvCell(table)},${index},${csvCell(JSON.stringify(record))}\r\n`;
      }
      index++;
    }
    if (json) yield index ? '\n    ]' : ']';
    firstTable = false;
  }
  if (firstTable) {
    yield serializeFinancialExport({ exported_at: exportedAt, schema_version: 1, data: {} }, format);
  } else if (json) {
    yield '\n  }\n}';
  }
}

module.exports = { csvCell, serializeFinancialExport, streamFinancialExportContent };
