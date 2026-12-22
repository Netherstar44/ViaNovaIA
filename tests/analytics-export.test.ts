import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { buildAnalyticsWorkbook, type AccountAnalytics } from '../server/analytics-export.js';

test('analytics export opens as XLSX and retains the account summary', async () => {
  const data: AccountAnalytics = {
    generatedAt: '2026-12-21T12:00:00.000Z', days: 30,
    user: { username: 'fixture', name: 'Cuenta de prueba', businessNames: [], roles: [] },
    general: {
      metrics: {}, trend: [], roleBreakdown: [], categoryBreakdown: [],
      topProducts: [], topServices: [], lowStock: [], recentActivity: [],
    },
    reports: [],
  };
  const bytes = await buildAnalyticsWorkbook(data);
  assert.equal(bytes.subarray(0, 2).toString(), 'PK');
  const reopened = new ExcelJS.Workbook();
  await reopened.xlsx.load(bytes as unknown as Parameters<typeof reopened.xlsx.load>[0]);
  const sheet = reopened.getWorksheet('General');
  assert.ok(sheet);
  assert.equal(sheet.getCell('C9').value, 'Cuenta de prueba');
});
